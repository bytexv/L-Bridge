"""Isolated packaging canaries. No network or real profile required."""

from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run
from zipfile import ZipFile
import unittest
import build
import build_mac
import shutil
import json


class Packaging(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.project = self.root / "project"
        self.project.mkdir()
        self.dest = self.root / "stage"
        self.git("init", "-q")
        (self.project / "main.go").write_text("package main")
        self.commit()

    def git(self, *args):
        run(
            [
                "git",
                "-c",
                "user.name=fixture",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgSign=false",
                *args,
            ],
            cwd=self.project,
            check=True,
        )

    def commit(self):
        self.git("add", ".")
        self.git("commit", "-qm", "fixture")

    def test_canaries(self):
        for name in ["secrets.go", "web/secret.js", "docs/preview.png", "old/release.txt"]:
            path = self.project / name
            path.parent.mkdir(exist_ok=True)
            path.write_text("private canary")
        build.stage_source(self.project, self.dest)
        archive = self.root / "source.zip"
        build.archive(self.dest, archive)
        with ZipFile(archive) as z:
            self.assertEqual(z.namelist(), ["main.go"])
            self.assertEqual(z.read("main.go"), b"package main")
        with self.assertRaisesRegex(ValueError, "empty release"):
            build.package_local(self.project, self.dest)
        self.commit()
        with self.assertRaisesRegex(ValueError, "explicitly allow"):
            build.stage_source(self.project, self.root / "other")

    def test_optional_model_requires_pinned_inputs(self):
        fake = self.root / "assets"
        fake.mkdir()
        source = self.root / "source"
        (source / "scripts").mkdir(parents=True)
        spec = Path(__file__).with_name("offline.json")
        shutil.copyfile(spec, source / "scripts/offline.json")
        for name in json.loads(spec.read_text())["inputs"]:
            (fake / name).write_bytes(b"wrong offline payload")
        with self.assertRaisesRegex(ValueError, "changed offline input"):
            build_mac.stage_offline(source, fake, self.dest)

    def test_dirty(self):
        (self.project / "main.go").write_text("changed")
        with self.assertRaisesRegex(ValueError, "tracked changes"):
            build.stage_source(self.project, self.dest)

    def test_link(self):
        try:
            (self.project / "README.md").symlink_to("main.go")
        except OSError as exc:
            self.skipTest(str(exc))
        self.commit()
        with self.assertRaisesRegex(ValueError, "symbolic link"):
            build.stage_source(self.project, self.dest)

    def test_executable_mismatch(self):
        (self.root / "L-Bridge.exe").write_bytes(b"MZstandalone")
        with ZipFile(self.root / "L-Bridge-Claude-Windows.mcpb", "w") as z:
            z.writestr("server/L-Bridge.exe", b"MZstale")
        with self.assertRaisesRegex(ValueError, "Executable mismatch"):
            build.verify_windows(self.root)


if __name__ == "__main__":
    unittest.main()
