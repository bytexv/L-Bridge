"""Read-only check of a staged stable download set. No network or install required."""

import argparse
import hashlib
import json
import plistlib
import re
import stat
import subprocess
import zipfile
from pathlib import Path, PurePosixPath

from build import ALLOWED, PROJECT, verify_windows


EXE = "L-Bridge.exe"
WINDOWS = "L-Bridge-Windows.zip"
CLAUDE = "L-Bridge-Claude-Windows.mcpb"
OPENAI = "L-Bridge-OpenAI-Windows.zip"
MAC = "L-Bridge-macOS-universal.zip"
OFFLINE = "L-Bridge-Offline-macOS-arm64.zip"
SOURCE = "L-Bridge-Source.zip"
GUIDE = "L-Bridge-Quick-Start.pdf"
SUMS = "SHA256SUMS.txt"
PAYLOADS = sorted((EXE, WINDOWS, CLAUDE, OPENAI, MAC, OFFLINE, SOURCE, GUIDE))


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_manifest(folder):
    require(not folder.is_symlink() and folder.is_dir(), "Invalid release directory")
    files = list(folder.iterdir())
    require({item.name for item in files} == set(PAYLOADS + [SUMS]), "Unexpected release inventory")
    require(all(not p.is_symlink() and p.is_file() for p in files), "Regular files required")
    require(1024 <= (folder / EXE).stat().st_size <= 200 * 1024 * 1024, "EXE outside updater bounds")
    manifest = "".join(f"{sha256(folder / name)}  {name}\n" for name in PAYLOADS)
    require((folder / SUMS).read_bytes() == manifest.encode("ascii"), "Checksum or manifest mismatch")


def verify_members(archive):
    seen = set()
    for item in archive.infolist():
        name = item.filename
        path = PurePosixPath(name)
        require(
            name.casefold() not in seen and not path.is_absolute()
            and ".." not in path.parts and path.as_posix() == name
            and "\\" not in name and ":" not in name and not item.is_dir()
            and not stat.S_ISLNK(item.external_attr >> 16),
            "Unsafe or duplicate member: " + name,
        )
        seen.add(name.casefold())
    require(archive.testzip() is None, "Corrupt archive")


def verify(folder):
    verify_manifest(folder)

    def git(*args):
        return subprocess.check_output(["git", *args], cwd=PROJECT)

    commit = git("rev-parse", "HEAD").decode().strip()
    names = set(git("ls-tree", "--name-only", "-rz", commit).decode().strip("\0").split("\0"))
    require(names == ALLOWED, "Source allowlist must match the entire commit")
    with zipfile.ZipFile(folder / SOURCE) as source:
        verify_members(source)
        require(set(source.namelist()) == names, "Source ZIP inventory mismatch")
        for path in sorted(names):
            require(source.read(path) == git("show", commit + ":" + path), "Unexpected source: " + path)
        version = re.search(r'^const version = "([^"]+)"', source.read("store.go").decode(), re.M)[1]
    require(re.fullmatch(r"(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}", version), "Expected stable version")
    build = version + " " + commit
    exe_id = subprocess.check_output(["go", "tool", "buildid", folder / EXE], cwd=PROJECT, text=True)
    require(exe_id.strip() == commit, "Windows executable identity mismatch")
    verify_windows(folder)
    for name in (WINDOWS, CLAUDE, OPENAI, MAC, OFFLINE):
        with zipfile.ZipFile(folder / name) as package:
            verify_members(package)
            if name in (WINDOWS, MAC, OFFLINE):
                require(package.read("BUILD.txt").decode().strip() == build, name + " build mismatch")
                require(version in package.read("START-HERE.txt").decode().splitlines()[0], name + " label")
            if name in (CLAUDE, OPENAI, WINDOWS):
                root = "OpenAI-local-source/plugins/l-bridge/" if name == WINDOWS else ""
                manifests = ["manifest.json"] if name == CLAUDE else ["plugin.json", ".codex-plugin/plugin.json"]
                for path in manifests:
                    data = json.loads(package.read(root + path))
                    require(data["version"] == version and data["name"] == "l-bridge", name + " " + path)
            if name in (MAC, OFFLINE):
                app = "L-Bridge.app/Contents/"
                info = plistlib.loads(package.read(app + "Info.plist"))
                require(info["LBridgeBuild"] == {"commit": commit, "version": version}, name + " commit")
                require(info["CFBundleShortVersionString"] == info["CFBundleVersion"] == version, name)
                require(info["CFBundleIdentifier"] == "com.bytexv.lbridge", name + " bundle identifier")
                require(info["CFBundleName"] == info["CFBundleDisplayName"] == "L-Bridge", name + " app name")
                require(package.getinfo(app + "MacOS/L-Bridge").external_attr >> 16 & 0o111, name + " mode")
                helper = app + "Resources/OfflineReview/llama-server"
                require((helper in package.namelist()) == (name == OFFLINE), name + " edition")
    require((folder / GUIDE).read_bytes().startswith(b"%PDF-"), "Expected a PDF guide")
    print("PASS", build, "verified", len(PAYLOADS), "files, stable names, manifest and build identities")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    verify(parser.parse_args().folder)
