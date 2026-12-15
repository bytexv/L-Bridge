"""Build an ad-hoc signed Apple silicon application from the exact Git tree."""

import argparse
import json
import tarfile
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


def file_hash(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def verify_target(description, minimum, *, exact=False):
    # vtool can show multiple builds in a file. Verify the selected arm64 slice.
    targets = re.findall(r"^\s*minos\s+(\d+\.\d+(?:\.\d+)?)\s*$", description, re.M)
    if len(targets) != 1 or not re.search(r"^\s*platform\s+MACOS\s*$", description, re.M):
        raise ValueError("Missing macOS deployment target")
    def numeric(s):
        return tuple(map(int, (s.split(".") + ["0"])[:3]))
    actual, advertised = numeric(targets[0]), numeric(minimum)
    if actual > advertised or (exact and actual != advertised):
        raise ValueError(f"Expected macOS {minimum} compatibility, found {targets[0]}")


def verify_binary(path, minimum, *, exact=False):
    description = subprocess.check_output(
        ["/usr/bin/xcrun", "vtool", "-arch", "arm64", "-show-build", path], text=True
    )
    verify_target(description, minimum, exact=exact)


def stage_offline(source, assets, dest):
    # Read only the pins from the reviewed source checkout. Never extract a
    # member by its own path or accept a symlink from a binary distribution.
    spec = json.loads((source / "scripts/offline.json").read_text())
    assets = pathlib.Path(assets)
    if not assets.is_dir() or assets.is_symlink():
        raise ValueError("Choose a directory of verified model inputs")
    dest.mkdir()
    for name, meta in spec["inputs"].items():
        item = assets / name
        if item.is_symlink() or not item.is_file() or file_hash(item) != meta["sha256"]:
            raise ValueError("Missing or changed offline input: " + name)
        if not name.endswith(".tar.gz"):
            shutil.copyfile(item, dest / name)
            if file_hash(dest / name) != meta["sha256"]:
                raise ValueError("Changed offline asset during copy")
    with tarfile.open(assets / "llama-b13335-bin-macos-arm64.tar.gz", "r:gz") as t:
        for name, meta in spec["runtime"].items():
            member = t.getmember(meta["member"])
            if not member.isfile():
                raise ValueError("Expected regular runtime file: " + name)
            output = dest / name
            with t.extractfile(member) as src, output.open("xb") as dst:
                shutil.copyfileobj(src, dst)
            if file_hash(output) != meta["sha256"]:
                raise ValueError("Runtime checksum mismatch: " + name)
            if name == "llama-server":
                output.chmod(0o755)
            if name == "llama-server" or name.endswith(".dylib"):
                run("/usr/bin/codesign", "--verify", "--strict", output)


def package_mac(project, output, assets=None):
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
        minimum = "13.3" if assets else "13.0"
        if assets:
            runtime = resources / "OfflineReview"
            stage_offline(source, assets, runtime)
            for executable in [runtime / "llama-server", *runtime.glob("*.dylib")]:
                verify_binary(executable, minimum)
        # Include the target in cgo's build cache key. Otherwise an object
        # compiled for the SDK default may survive a deployment-target change.
        flags = f"-O2 -g -mmacosx-version-min={minimum}"
        env = dict(
            os.environ, GOOS="darwin", GOARCH="arm64", CGO_ENABLED="1", GOFLAGS="", GOWORK="off",
            MACOSX_DEPLOYMENT_TARGET=minimum, CGO_CFLAGS=flags + " -Werror=unguarded-availability-new",
            CGO_CXXFLAGS=flags, CGO_LDFLAGS=flags, CGO_CPPFLAGS="",
        )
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
        verify_binary(binary, minimum, exact=True)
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
                    "LSMinimumSystemVersion": minimum,
                    "NSHighResolutionCapable": True,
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
            f"L-Bridge {version} for Apple silicon • Desktop release candidate\n\n"
            f"Move L-Bridge RC.app to Applications and double-click it. Requires macOS {minimum}+.\n"
            "Choose Connect my apps. Review the selection and click Connect & open.\n"
            "If an app was already running, save your work, quit it fully and reopen it.\n"
            "Enable L-Bridge if asked, then start a local chat. No API key needed.\n"
            "Use Connections to check responses or remove a connection.\n\n"
            "Closing the window leaves the service available for desktop apps.\n"
            "Choose Settings → Stop local bridge to stop it.\n\n"
            "This candidate uses its own L-Bridge RC profile. Start with a test folder.\n"
            "Review the folder and access before creating a goal. Desktop handoff is\n"
            "in Connections. For managed runs, use Team & tools. Keys are optional.\n\n"
            "Ad-hoc signed for local testing only. No Developer ID or notarization.\n"
            "If macOS blocks the app, use a trusted local build. Keep protections on.\n"
        )
        if assets:
            with (folder / "START-HERE.txt").open("a") as note:
                note.write(
                    "\nThis copy includes Qwen3 0.6B. Create a goal and choose Ask local model.\n"
                    "Choose Built in, review the text, then click Ask model. No account needed.\n"
                    "See the guide for credits, limitations and third-party licenses.\n"
                )
        package = base / ("L-Bridge-Offline-macOS-arm64.zip" if assets else "L-Bridge-macOS-arm64.zip")
        archive(folder, package, commit_time(project, commit))
        with zipfile.ZipFile(package) as z:
            member = binary.relative_to(folder).as_posix()
            if (
                z.testzip() is not None
                or not ((z.getinfo(member).external_attr >> 16) & 0o111)
                or z.read(member) != binary.read_bytes()
            ):
                raise ValueError("Damaged Mac package")
            if assets:
                helper = (resources / "OfflineReview" / "llama-server").relative_to(folder).as_posix()
                if not ((z.getinfo(helper).external_attr >> 16) & 0o111):
                    raise ValueError("The offline runtime lost its executable permission")
        output.mkdir(exist_ok=True)
        with package.open("rb") as payload, (output / package.name).open("xb") as out:
            shutil.copyfileobj(payload, out)
        print("Built", package.name, commit, file_hash(package))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", nargs="?", default=PROJECT / "dist")
    parser.add_argument(
        "--offline-inputs",
        type=pathlib.Path,
        help="Directory containing the pinned model, runtime archive and licenses",
    )
    args = parser.parse_args()
    package_mac(PROJECT, args.output, args.offline_inputs)
