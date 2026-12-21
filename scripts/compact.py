"""Create or verify the compact pair of stable downloads on a Mac.

Supply clean build.py and build_mac.py --universal output directories. The app
files come from a strict allowlist. The only alias is made here for installation.
"""

import argparse
import os
import plistlib
import re
import shutil
import subprocess
import tempfile
import zipfile
from contextlib import contextmanager
from pathlib import Path

from build import ALLOWED, PROJECT, verify_windows
from build_mac import verify_slices
from verify_release import EXE, MAC, SUMS, require, sha256, verify_members

DMG = "L-Bridge.dmg"
PAYLOADS = sorted([EXE, DMG])
APP = "L-Bridge.app"
MAC_FILES = {
    "Info.plist",
    "MacOS/L-Bridge",
    "Resources/L-Bridge.icns",
    "_CodeSignature/CodeResources",
}


def identity():
    def git(*args):
        return subprocess.check_output(["git", *args], cwd=PROJECT).decode().strip()

    commit = git("rev-parse", "HEAD")
    require(
        not git("status", "--porcelain", "--untracked-files=no"),
        "Commit tracked edits first",
    )
    require(
        set(git("ls-tree", "-r", "--name-only", commit).splitlines()) == ALLOWED,
        "Source allowlist mismatch",
    )
    version = re.search(
        r'^const version = "([^"]+)"', git("show", commit + ":store.go"), re.MULTILINE
    )[1]
    require(
        re.fullmatch(r"(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}", version),
        "Expected a stable version",
    )
    return version, commit


def checksums(folder):
    return "".join(f"{sha256(folder / name)}  {name}\n" for name in PAYLOADS).encode(
        "ascii"
    )


def verify_inventory(folder):
    require(folder.is_dir() and not folder.is_symlink(), "Expected a real directory")
    paths = list(folder.iterdir())
    require(
        {p.name for p in paths} == set(PAYLOADS + [SUMS]),
        "Unexpected compact inventory",
    )
    require(
        all(p.is_file() and not p.is_symlink() for p in paths), "Regular files required"
    )
    require(
        all(1024 <= (folder / p).stat().st_size <= 200 * 1024 * 1024 for p in PAYLOADS),
        "Unexpected size",
    )
    require(
        (folder / SUMS).read_bytes() == checksums(folder),
        "Invalid compact checksum file",
    )


def verify_app(app, version, commit):
    contents = app / "Contents"
    require(not app.is_symlink() and contents.is_dir(), "Expected a real app")
    require(
        all(not p.is_symlink() and (p.is_file() or p.is_dir()) for p in app.rglob("*")),
        "Bad app member",
    )
    require(
        {p.relative_to(app).as_posix() for p in app.rglob("*")}
        == {
            "Contents",
            "Contents/MacOS",
            "Contents/Resources",
            "Contents/_CodeSignature",
        }
        | {"Contents/" + name for name in MAC_FILES},
        "Unexpected Mac app inventory",
    )
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    require(
        info.get("CFBundleIdentifier") == "com.bytexv.lbridge",
        "Unexpected Mac identifier",
    )
    require(
        info.get("LBridgeBuild") == {"version": version, "commit": commit},
        "Incorrect Mac build",
    )
    require(
        info["CFBundleShortVersionString"] == info["CFBundleVersion"] == version,
        "Mac version mismatch",
    )
    require(
        info["CFBundleDisplayName"]
        == info["CFBundleName"]
        == info["CFBundleExecutable"]
        == "L-Bridge",
        "Mac label mismatch",
    )
    require(info["LSMinimumSystemVersion"] == "13.0", "Mac minimum version mismatch")
    binary = contents / "MacOS/L-Bridge"
    require(os.access(binary, os.X_OK), "Lost Mac executable permission")
    subprocess.run(
        [
            "/usr/bin/codesign",
            "--verify",
            "--deep",
            "--strict",
            "--all-architectures",
            app,
        ],
        check=True,
    )
    verify_slices(binary, {"x86_64", "arm64"}, "13.0")
    return sha256(binary)


@contextmanager
def mounted(image):
    image = image.resolve()
    subprocess.run(
        ["/usr/bin/hdiutil", "verify", image], check=True, stdout=subprocess.DEVNULL
    )
    with tempfile.TemporaryDirectory(prefix="bridge-volume-") as temporary:
        mount = Path(temporary) / "payload"
        mount.mkdir()
        subprocess.run(
            [
                "/usr/bin/hdiutil",
                "attach",
                "-nobrowse",
                "-readonly",
                "-noautoopen",
                "-mountpoint",
                mount,
                image,
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        try:
            yield mount
        finally:
            subprocess.run(
                ["/usr/bin/hdiutil", "detach", mount],
                check=True,
                stdout=subprocess.DEVNULL,
            )


def verify(folder, ref=None):
    verify_inventory(folder)
    version, commit = identity()
    exe = folder / EXE
    with exe.open("rb") as f:
        require(f.read(2) == b"MZ", "Invalid PE header")
    build = subprocess.check_output(["go", "tool", "buildid", exe], text=True).strip()
    require(build == commit, "Unexpected Windows build")
    with mounted(folder / DMG) as volume:
        names = {p.name for p in volume.iterdir()}
        require(
            names - {".fseventsd", ".Trashes", ".Spotlight-V100"}
            == {APP, "Applications"},
            "Unexpected disk image inventory " + str(names),
        )
        target = volume / "Applications"
        require(
            target.is_symlink() and os.readlink(target) == "/Applications",
            "Missing Applications link",
        )
        digest = verify_app(volume / APP, version, commit)
        if ref:
            require(digest == ref, "Mac executable changed during packaging")
    print(
        "PASS",
        version,
        commit,
        "Windows identity, Universal app, read-only disk image, compact inventory and SHA-256",
    )
    print("Mac executable", digest)


def package(folder, windows, mac):
    require(
        not folder.is_symlink()
        and (not folder.exists() or (folder.is_dir() and not any(folder.iterdir()))),
        "Choose a new or empty output directory",
    )
    version, commit = identity()
    for f in [windows / EXE, mac / MAC, windows / "BUILD.txt"]:
        require(f.is_file() and not f.is_symlink(), "Unexpected build input")
    verify_windows(windows)
    label = version + " " + commit
    require(
        (windows / "BUILD.txt").read_text().strip() == label, "Windows kit mismatch"
    )
    folder.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=folder.parent) as tmp:
        stage = Path(tmp) / "stage"
        out = Path(tmp) / "verified"
        out.mkdir()
        with zipfile.ZipFile(mac / MAC) as z:
            verify_members(z)
            require(z.read("BUILD.txt").decode().strip() == label, "Mac kit mismatch")
            prefix = APP + "/Contents/"
            names = {name for name in z.namelist() if name.startswith(APP + "/")}
            require(names == {prefix + x for x in MAC_FILES}, "Unexpected app member")
            for name in names:
                target = stage / name
                target.parent.mkdir(exist_ok=True, parents=True)
                target.write_bytes(z.read(name))
                target.chmod(0o755 if name.endswith("/MacOS/L-Bridge") else 0o644)
        digest = verify_app(stage / APP, version, commit)
        (stage / "Applications").symlink_to("/Applications", target_is_directory=True)
        subprocess.run(
            [
                "/usr/bin/hdiutil",
                "create",
                "-quiet",
                "-fs",
                "HFS+",
                "-srcfolder",
                stage,
                "-volname",
                "L-Bridge",
                "-format",
                "UDZO",
                "-imagekey",
                "zlib-level=9",
                out / DMG,
            ],
            check=True,
        )
        shutil.copyfile(windows / EXE, out / EXE)
        require(
            sha256(windows / EXE) == sha256(out / EXE), "EXE changed during packaging"
        )
        (out / SUMS).write_bytes(checksums(out))
        verify(out, digest)
        folder.mkdir(exist_ok=True)
        for name in PAYLOADS + [SUMS]:
            with (out / name).open("rb") as src, (folder / name).open("xb") as dest:
                shutil.copyfileobj(src, dest)
        verify_inventory(folder)
        print(checksums(folder).decode(), end="")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--windows", type=Path)
    parser.add_argument("--mac", type=Path)
    args = parser.parse_args()
    if args.windows and args.mac:
        package(args.folder, args.windows, args.mac)
    elif args.windows or args.mac:
        parser.error("Provide both build directories, or neither to verify only")
    else:
        verify(args.folder)
