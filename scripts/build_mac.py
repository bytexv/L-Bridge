"""Build an ad-hoc signed Apple silicon application from the exact Git tree."""

import hashlib
import os
import pathlib
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

from build import PROJECT, archive, stage_source, commit_time


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def package_mac(project, output):
    if sys.platform != "darwin":
        raise RuntimeError("Requires macOS, Xcode Command Line Tools and Go")
    output = pathlib.Path(output).absolute()
    if output.is_symlink() or (output.exists() and any(output.iterdir())):
        raise ValueError("Choose an empty release directory")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as stage:
        base = pathlib.Path(stage)
        source = base / "source"
        commit = stage_source(project, source)
        version = re.search(r'const version = "([^"]+)"', (source / "store.go").read_text())[1]
        folder = base / "delivery"
        app = folder / "L-Bridge RC.app"
        contents = app / "Contents"
        binary = contents / "MacOS" / "L-Bridge"
        binary.parent.mkdir(parents=True)
        resources = contents / "Resources"
        resources.mkdir()
        env = dict(os.environ, GOOS="darwin", GOARCH="arm64", CGO_ENABLED="1", GOFLAGS="", GOWORK="off")
        run(
            "go",
            "build",
            "-trimpath",
            f"-ldflags=-s -w -X main.buildCommit={commit}",
            "-o",
            binary,
            ".",
            env=env,
            cwd=source,
        )
        icons = base / "L-Bridge.iconset"
        icons.mkdir()
        for size in [16, 32, 128, 256, 512]:
            for scale, suffix in [(1, ""), (2, "@2x")]:
                pixels = str(size * scale)
                run(
                    "/usr/bin/sips",
                    "-s",
                    "format",
                    "png",
                    "-z",
                    pixels,
                    pixels,
                    source / "web/icon.svg",
                    "--out",
                    icons / f"icon_{size}x{size}{suffix}.png",
                    stdout=subprocess.DEVNULL,
                )
        run("/usr/bin/iconutil", "-c", "icns", icons, "-o", resources / "L-Bridge.icns")
        (contents / "Info.plist").write_bytes(
            plistlib.dumps(
                {
                    "CFBundleIdentifier": "com.bytexv.lbridge.rc",
                    "CFBundleExecutable": binary.name,
                    "CFBundleIconFile": "L-Bridge.icns",
                    "CFBundleName": "L-Bridge RC",
                    "CFBundleDisplayName": "L-Bridge RC",
                    "CFBundlePackageType": "APPL",
                    "CFBundleShortVersionString": version.split("-")[0],
                    "CFBundleVersion": version.split("-")[0],
                    "LBridgeBuild": {"version": version, "commit": commit},
                    "LSUIElement": True,
                }
            )
        )
        run("/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", app)
        run("/usr/bin/codesign", "--verify", "--strict", "--deep", app)
        if subprocess.check_output([binary, "--version"], text=True).strip() != f"{version} {commit}":
            raise ValueError("Application identity mismatch")
        for name in ["README.md", "PRIVACY.md", "TESTING.md", "CHANGELOG.md", "docs"]:
            item = source / name
            if item.is_dir():
                shutil.copytree(item, folder / name)
            else:
                shutil.copyfile(item, folder / name)
        (folder / "BUILD.txt").write_text(f"{version} {commit}\n")
        (folder / "START-HERE.txt").write_text(
            f"L-Bridge {version} for Apple silicon • Unpublished candidate\n\n"
            "Extract this folder and keep L-Bridge RC.app in a stable location.\n"
            "Double-click it to open the dashboard in your browser. To quit,\n"
            "choose Settings → Stop local bridge. Reopening the app opens a tab.\n\n"
            "This candidate uses its own L-Bridge RC profile. Start with a test folder.\n"
            "Review the folder and access before creating a goal. Desktop handoff is\n"
            "in Connections. For managed runs, use Team & tools. Keys are optional.\n\n"
            "Ad-hoc signed for local testing only. No Developer ID or notarization.\n"
            "If macOS blocks the app, use a trusted local build. Keep protections on.\n"
        )
        package = base / "L-Bridge-macOS-arm64.zip"
        archive(folder, package, commit_time(project, commit))
        with zipfile.ZipFile(package) as z:
            member = binary.relative_to(folder).as_posix()
            if (
                z.testzip() is not None
                or not ((z.getinfo(member).external_attr >> 16) & 0o111)
                or z.read(member) != binary.read_bytes()
            ):
                raise ValueError("Damaged Mac package")
        output.mkdir(exist_ok=True)
        with (output / package.name).open("xb") as out:
            out.write(package.read_bytes())
        print("Built", package.name, commit, hashlib.sha256(package.read_bytes()).hexdigest())


if __name__ == "__main__":
    package_mac(PROJECT, sys.argv[1] if len(sys.argv) > 1 else PROJECT / "dist")
