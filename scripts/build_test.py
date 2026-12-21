"""Isolated packaging canaries. No network or real profile required."""

from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import run
from zipfile import ZipFile
import unittest
import build
import build_mac
import compact
import speech
import verify_release
from unittest.mock import patch
import hashlib
import shutil
import json
import re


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

    def test_mac_deployment_targets(self):
        load_command = "      cmd LC_BUILD_VERSION\n platform MACOS\n    minos {}\n      sdk 26.2\n"
        build_mac.verify_target(load_command.format("13.0"), "13.0", exact=True)
        build_mac.verify_target(load_command.format("13.0.0"), "13.3")
        for bad in ("", load_command.format("26.2"), load_command.format("13.3.1"),
                    load_command.format("13.3").replace("MACOS", "IOS")):
            with self.assertRaises(ValueError):
                build_mac.verify_target(bad, "13.3")
        with self.assertRaises(ValueError):
            build_mac.verify_target(load_command.format("13.0"), "13.3", exact=True)

    def test_offline_runtime_cannot_claim_intel_support(self):
        with self.assertRaisesRegex(ValueError, "Apple silicon"):
            build_mac.package_mac(self.project, self.dest, self.root / "models", universal=True)
        self.assertFalse(self.dest.exists())

    def test_speech_inputs_and_stage(self):
        cache = self.root / "voice inputs"
        cache.mkdir()
        clip = cache / "fixture.zip"
        sample = b"offline-test"
        clip.write_bytes(sample)
        expected = ("https://example.invalid/fixture.zip", hashlib.sha256(sample).hexdigest())
        with patch.dict(speech.os.environ, {"LBRIDGE_SPEECH_ASSETS": str(cache)}):
            self.assertEqual(sample, speech.get_input(expected))
            clip.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "checksum"):
                speech.get_input(expected)
            voice = self.project / "web" / "voice"
            voice.mkdir(parents=True)
            with self.assertRaisesRegex(ValueError, "empty"):
                speech.prepare_voice(self.project)
            if speech.os.name != "nt":
                clip.unlink()
                clip.symlink_to(self.project/"main.go")
                with self.assertRaisesRegex(ValueError, "regular"):
                    speech.get_input(expected)
                voice.rmdir()
                voice.parent.rmdir()
                voice.parent.symlink_to(cache,target_is_directory=True)
                with self.assertRaisesRegex(ValueError, "symlink"):
                    speech.prepare_voice(self.project)

    def test_desktop_help_links(self):
        # The native views only pass known, user-clicked links to the system.
        urls = re.compile(r"""https://[^'"\s<>`]+""")
        pages = (build.PROJECT / "web").glob("*.js")
        expected = {link for page in pages for link in urls.findall(page.read_text(encoding="utf-8"))}
        self.assertIn("https://github.com/bytexv/L-Bridge/releases", expected)
        for name in ("window_darwin.m", "window_windows.go"):
            native = (build.PROJECT / name).read_text(encoding="utf-8")
            self.assertEqual(set(re.findall(r'"(https://[^"]+)"', native)), expected, name)

    def test_link(self):
        try:
            (self.project / "README.md").symlink_to("main.go")
        except OSError as exc:
            self.skipTest(str(exc))
        self.commit()
        with self.assertRaisesRegex(ValueError, "symbolic link"):
            build.stage_source(self.project, self.dest)

    def test_stable_manifest(self):
        folder = self.root / "payloads"
        folder.mkdir()
        for name in verify_release.PAYLOADS:
            (folder / name).write_bytes(name.encode() * 128)
        manifest = "".join(
            f"{verify_release.sha256(folder / name)}  {name}\n" for name in verify_release.PAYLOADS
        ).encode("ascii")
        sums = folder / "SHA256SUMS.txt"
        sums.write_bytes(manifest)
        verify_release.verify_manifest(folder)
        exe_line = next(line for line in manifest.splitlines(True) if line.endswith(b"  L-Bridge.exe\n"))
        for bad in (manifest + exe_line, manifest.replace(b"  L-Bridge.exe", b" *L-Bridge.exe"),
                    manifest.replace(exe_line, b"")):
            sums.write_bytes(bad)
            with self.assertRaisesRegex(ValueError, "manifest mismatch"):
                verify_release.verify_manifest(folder)
        sums.write_bytes(manifest)
        (folder / "state.json").write_bytes(b"private canary")
        with self.assertRaisesRegex(ValueError, "inventory"):
            verify_release.verify_manifest(folder)
        (folder / "state.json").unlink()
        (folder / "L-Bridge.exe").write_bytes(b"changed" * 256)
        with self.assertRaisesRegex(ValueError, "manifest mismatch"):
            verify_release.verify_manifest(folder)

    def test_compact_public_assets(self):
        folder = self.root / "compact"
        folder.mkdir()
        for name in compact.PAYLOADS:
            (folder / name).write_bytes(name.encode() * 128)
        sums = folder / compact.SUMS
        raw = compact.checksums(folder)
        sums.write_bytes(raw)
        compact.verify_inventory(folder)
        for bad in (raw + raw, raw.replace(b"  L-Bridge.exe", b" *L-Bridge.exe"), raw[:-1]):
            sums.write_bytes(bad)
            with self.assertRaisesRegex(ValueError, "checksum"):
                compact.verify_inventory(folder)
        sums.write_bytes(raw)
        canary = folder / "easy.json"
        canary.write_text("fixture")
        with self.assertRaisesRegex(ValueError, "inventory"):
            compact.verify_inventory(folder)
        canary.unlink()
        mac = folder / compact.DMG
        mac.write_bytes(b"changed" * 256)
        with self.assertRaisesRegex(ValueError, "checksum"):
            compact.verify_inventory(folder)
        mac.unlink()
        try:
            mac.symlink_to(folder / compact.EXE)
        except OSError as exc:
            self.skipTest(str(exc))
        with self.assertRaisesRegex(ValueError, "Regular"):
            compact.verify_inventory(folder)

    def test_executable_mismatch(self):
        (self.root / "L-Bridge.exe").write_bytes(b"MZstandalone")
        with ZipFile(self.root / "L-Bridge-Claude-Windows.mcpb", "w") as z:
            z.writestr("server/L-Bridge.exe", b"MZstale")
        with self.assertRaisesRegex(ValueError, "Executable mismatch"):
            build.verify_windows(self.root)


if __name__ == "__main__":
    unittest.main()
