"""Build a locally signed Universal or Apple silicon app from the exact Git tree."""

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
from speech import prepare_voice


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def file_hash(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def verify_target(description, minimum, *, exact=False):
    # vtool can show multiple builds in a file. Verify one slice at a time.
    targets = re.findall(r"^\s*minos\s+(\d+\.\d+(?:\.\d+)?)\s*$", description, re.M)
    if len(targets) != 1 or not re.search(r"^\s*platform\s+MACOS\s*$", description, re.M):
        raise ValueError("Missing macOS deployment target")
    def numeric(s):
        return tuple(map(int, (s.split(".") + ["0"])[:3]))
    actual, advertised = numeric(targets[0]), numeric(minimum)
    if actual > advertised or (exact and actual != advertised):
        raise ValueError(f"Expected macOS {minimum} compatibility, found {targets[0]}")


def verify_binary(path, minimum, *, arch="arm64", exact=False):
    description = subprocess.check_output(
        ["/usr/bin/xcrun", "vtool", "-arch", arch, "-show-build", path], text=True
    )
    verify_target(description, minimum, exact=exact)


def build_executable(source, binary, commit, minimum, universal):
    # Include the target in cgo's build cache key. Otherwise an object
    # compiled for the SDK default may survive a deployment-target change.
    flags = f"-O2 -g -mmacosx-version-min={minimum}"
    env = dict(
        os.environ, GOOS="darwin", CGO_ENABLED="1", GOFLAGS="", GOWORK="off",
        CC="clang", MACOSX_DEPLOYMENT_TARGET=minimum, CGO_CPPFLAGS="",
        CGO_CFLAGS=flags + " -Werror=unguarded-availability-new",
        CGO_CXXFLAGS=flags, CGO_LDFLAGS=flags,
    )
    targets = {"arm64": "arm64"}
    if universal:
        targets["x86_64"] = "amd64"
    slices = []
    for arch, goarch in targets.items():
        thin = source.parent / f"bridge-{arch}"
        run(
            "go", "build", "-trimpath", f"-ldflags=-s -w -X main.buildCommit={commit}",
            "-o", thin, ".", env=dict(env, GOARCH=goarch, GOAMD64="v1", GOARM64="v8.0"),
            cwd=source,
        )
        verify_binary(thin, minimum, arch=arch, exact=True)
        if commit.encode("ascii") not in thin.read_bytes():
            raise ValueError(f"Missing source identity for {arch}")
        slices.append(thin)
    if universal:
        run("/usr/bin/xcrun", "lipo", "-create", *slices, "-output", binary)
    else:
        slices[0].rename(binary)
    return targets


def verify_slices(binary, targets, minimum):
    actual = subprocess.check_output(["/usr/bin/xcrun", "lipo", "-archs", binary], text=True)
    if set(actual.split()) != set(targets):
        raise ValueError("Mac application architecture mismatch")
    for arch in targets:
        verify_binary(binary, minimum, arch=arch, exact=True)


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


def package_mac(project, output, assets=None, *, universal=False):
    if universal and assets:
        raise ValueError("Offline review requires the Apple silicon edition")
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
        preview = "-rc." in version
        app_name = "L-Bridge RC" if preview else "L-Bridge"
        app = folder / (app_name + ".app")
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
        prepare_voice(source)
        targets = build_executable(source, binary, commit, minimum, universal)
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
                    "CFBundleIdentifier": "com.bytexv.lbridge.rc" if preview else "com.bytexv.lbridge",
                    "CFBundleExecutable": binary.name,
                    "CFBundleIconFile": "L-Bridge.icns",
                    "CFBundleName": app_name,
                    "CFBundleDisplayName": app_name,
                    "CFBundlePackageType": "APPL",
                    "CFBundleShortVersionString": version.split("-")[0],
                    "CFBundleVersion": version.split("-")[0],
                    "LBridgeBuild": {"version": version, "commit": commit},
                    "LSMinimumSystemVersion": minimum,
                    "NSMicrophoneUsageDescription": "Dictate a prompt or a change. Audio is transcribed on this Mac and discarded.",
                    "NSHighResolutionCapable": True,
                }
            )
        )
        run("/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none", app)
        run("/usr/bin/codesign", "--verify", "--strict", "--deep", "--all-architectures", app)
        verify_slices(binary, targets, minimum)
        if subprocess.check_output([binary, "--version"], text=True).strip() != f"{version} {commit}":
            raise ValueError("Application identity mismatch")
        for name in ["README.md", "PRIVACY.md", "TERMS.md", "TESTING.md", "CHANGELOG.md", "docs"]:
            item = source / name
            if item.is_dir():
                shutil.copytree(item, folder / name)
            else:
                shutil.copyfile(item, folder / name)
        (folder / "BUILD.txt").write_text(f"{version} {commit}\n")
        machines = "Intel and Apple silicon Macs" if universal else "Apple silicon"
        (folder / "START-HERE.txt").write_text(
            f"L-Bridge {version} for {machines} • Desktop\n\n"
            f"Move {app.name} to Applications and double-click it. Requires macOS {minimum}+.\n"
            "Start in Easy > Chat. Choose Connect agents for CLI sign-in or select Local\n"
            "in the model list. Chat, Work and Code are text only. Work together uses\n"
            "three requests for a shared answer. Cross-check and Compare use two.\n"
            "In Advanced, choose a folder and access. Work together runs in parallel.\n"
            "Cross-check runs in the order you select. Open Saved files to inspect edits.\n"
            "For desktop clients, use Advanced > Connect my apps. Review and confirm.\n"
            "If an app was already running, save your work, quit it fully and reopen it.\n"
            "Enable L-Bridge if asked, then start a local chat. No API key needed.\n"
            "Use Connections to check responses or remove a connection.\n\n"
            "Choose System, Light or Dark in the sidebar. Use Models & limits for managed runs.\n"
            "Dictate in English on this Mac. Review your draft before sending.\n"
            "Use Cue with project text, screenshots or a chosen window (macOS 14+).\n\n"
            "Closing the window leaves the service available for desktop apps.\n"
            "Choose Settings → Stop local bridge to stop it.\n\n"
            f"This app uses the {app_name} profile. Back up existing data before upgrading.\n"
            "Stop an older bridge before opening this copy. See docs/GUIDE.md for recovery.\n"
            "For an existing preview profile, see Keep a preview workspace in that guide.\n"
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
        name = "L-Bridge-macOS-universal.zip" if universal else "L-Bridge-macOS-arm64.zip"
        package = base / ("L-Bridge-Offline-macOS-arm64.zip" if assets else name)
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
    variants = parser.add_mutually_exclusive_group()
    variants.add_argument("--universal", action="store_true", help="Include Intel and Apple silicon")
    variants.add_argument(
        "--offline-inputs",
        type=pathlib.Path,
        help="Directory containing the pinned model, runtime archive and licenses",
    )
    args = parser.parse_args()
    package_mac(PROJECT, args.output, args.offline_inputs, universal=args.universal)
