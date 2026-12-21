"""Use the actual packaged Browse handler. Close only the test bridge and its picker."""

import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import expect, sync_playwright


def wait(predicate, seconds=12):
    start = time.monotonic()
    while time.monotonic() - start < seconds:
        val = predicate()
        if val:
            return val
        time.sleep(0.05)
    raise AssertionError("Timed out waiting for expected transition")


def picker(pid):
    return subprocess.run(
        ["/usr/bin/pgrep", "-x", "-P", str(pid), "osascript"],
        check=False,
        capture_output=True,
        text=True,
    ).stdout.strip()


def main():
    if sys.platform != "darwin" or len(sys.argv) != 2 or not __debug__:
        raise SystemExit(
            "Usage on macOS: python3 scripts/picker_smoke.py '/path/to/L-Bridge.app'"
        )
    project_root = Path(__file__).resolve().parents[1]
    sha = subprocess.check_output(
        ["git", "-C", project_root, "rev-parse", "HEAD"], text=True
    ).strip()
    app = Path(sys.argv[1]).resolve(strict=True)
    exe = app / "Contents/MacOS/L-Bridge"
    assert subprocess.check_output([exe, "--version"], text=True).strip().endswith(sha)

    with (
        tempfile.TemporaryDirectory(dir="/tmp", prefix="LBridge Picker ") as home,
        sync_playwright() as pw,
    ):
        root = Path(home)
        profile = root / "Test profile"
        project = root / "Picker 資料"
        project.mkdir()
        browser = pw.chromium.launch(channel="chrome", headless=True)
        process = subprocess.Popen(
            [exe, "--no-open", "--data-dir", profile, "--port", "0"],
            env={"PATH": "/usr/bin:/bin", "HOME": home, "LBRIDGE_HOME": str(profile)},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            endpoint = profile / "endpoint.json"
            wait(endpoint.is_file)
            ep = json.loads(endpoint.read_text())
            assert process.pid == ep["pid"] and ep["url"].startswith(
                "http://127.0.0.1:"
            )
            url = ep["url"] + "/#token=" + ep["token"]
            first = browser.new_page()
            second = browser.new_page()
            for view in [first, second]:
                try:
                    view.goto(url)
                except PlaywrightError:
                    raise AssertionError(
                        "Could not open the disposable dashboard"
                    ) from None
                if view.locator("#easy-input").count():
                    view.locator("[data-interface=advanced]").click()
                expect(view.locator("#prompt")).to_be_visible()
                assert "#" not in view.url
            first.fill("#title", "Keyboard")
            first.fill("#prompt", "Never submit this draft.")
            first.fill("#root", str(project))
            first.locator("#browse-folder").click()
            expect(first.locator("#browse-folder")).to_be_disabled()
            expect(first.locator("#open-text")).to_be_disabled()
            expect(first.locator("#input-feedback")).to_contain_text("system dialog")
            child = wait(lambda: picker(ep["pid"]))
            print(
                "PASS Browse created a native macOS child and guarded selection",
                flush=True,
            )
            second.locator("#browse-folder").click()
            expect(second.locator("#input-feedback")).to_contain_text("already open")
            assert picker(ep["pid"]) == child
            expect(first.locator("#root")).to_have_value(str(project))
            expect(first.locator("#prompt")).to_have_value("Never submit this draft.")
            print(
                "PASS second window cannot open a competing picker or change the draft",
                flush=True,
            )
            second.locator(".nav [data-page=settings]").click()
            second.once("dialog", lambda d: d.accept())
            second.locator("[data-action=shutdown]").click()
            assert process.wait(timeout=12) == 0
            assert not endpoint.exists()
            wait(
                lambda: (
                    subprocess.run(
                        ["/bin/ps", "-p", child, "-o", "pid="],
                        check=False,
                        capture_output=True,
                    ).returncode
                    != 0
                )
            )
            print(
                "PASS stopping from another window dismissed the actual Mac picker and exited cleanly",
                flush=True,
            )
        finally:
            if process.poll() is None:
                try:
                    subprocess.run(
                        [exe, "--no-open", "--stop", "--data-dir", profile],
                        check=False,
                        capture_output=True,
                        timeout=16,
                    )
                finally:
                    if process.poll() is None:
                        process.terminate()
                    process.wait(timeout=10)
            browser.close()


if __name__ == "__main__":
    main()
