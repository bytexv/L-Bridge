"""Launch the packaged executable twice with a disposable profile and a private browser.

Run after scripts/build.py with Python 3.11+, Playwright and Chrome installed.
The browser launch is intercepted by --no-open. No provider or desktop app is used.
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import expect, sync_playwright


def open_service(binary, profile, root, browser, commit, reopen):
    environment = dict(os.environ, HOME=str(root), LBRIDGE_HOME=str(profile),
                       CODEX_HOME=str(root / ".codex"), APPDATA=str(root / "AppData"))
    for key in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        environment.pop(key, None)
    args = [binary, "--no-open", "--port", "0", "--data-dir", profile]
    process = subprocess.Popen(
        args,
        cwd=root,
        env=environment,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    endpoint = profile / "endpoint.json"
    try:
        deadline = time.monotonic() + 25
        while not endpoint.is_file():
            assert process.poll() is None, (
                "Standalone application exited before it was ready"
            )
            assert time.monotonic() < deadline, "Timed out waiting for the test profile"
            time.sleep(0.05)
        ep = json.loads(endpoint.read_text(encoding="utf-8"))
        assert ep["pid"] == process.pid and ep["url"].startswith("http://127.0.0.1:")
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

        def state():
            req = urllib.request.Request(
                ep["url"] + "/api/state",
                headers={"Authorization": "Bearer " + ep["token"]},
            )
            with opener.open(req, timeout=8) as response:
                return json.load(response)

        info = state()
        expected_platform = "windows" if sys.platform == "win32" else sys.platform
        assert info["commit"] == commit and info["platform"] == expected_platform
        source = Path(__file__).resolve().parents[1] / "store.go"
        version = re.search(r'const version = "([^"]+)"', source.read_text(encoding="utf-8"))[1]
        assert info["version"] == version
        assert Path(info["executable"]).samefile(binary)
        assert Path(info["data_dir"]).samefile(profile)
        assert not info["busy"]
        page = browser.new_page(
            color_scheme="light", viewport={"width": 1280, "height": 870}
        )
        errors = []
        page.on("pageerror", lambda error: errors.append(error.name))
        page.set_default_timeout(12000)
        try:
            page.goto(ep["url"] + "/#token=" + ep["token"])
        except PlaywrightError:
            raise AssertionError("Could not open the disposable dashboard") from None
        if not reopen:
            expect(page.locator("#e-title")).to_have_text("Who should answer?")
            expect(page.locator("html")).to_have_attribute("data-theme", "dark")
            page.locator("#easy-input").fill("Keep this unsent draft.")
            page.locator(".kind-switch [data-easy=report]").click()
            expect(page.locator("#u-chats")).to_have_text("0")
            expect(page.locator("#u-avg")).to_have_text("—")
            expect(page.locator(".u-no-data")).to_be_visible()
            page.locator("[data-u-metric=plan]").click()
            expect(page.locator(".u-plan-empty")).to_contain_text("Connect the Claude meter")
            expect(page.locator(".u-timeline")).to_have_count(0)
            page.locator("[data-u-metric=tokens]").click()
            page.locator("[data-kind=code]").click()
            expect(page.locator("#easy-input")).to_have_value("Keep this unsent draft.")
            page.locator("[data-interface=advanced]").click()
            page.locator("[data-theme-shortcut=light]").click()
            print("PASS Easy, dark by default, switching prompt mode and Advanced")
        expect(page.locator(".side-bottom small")).to_have_text("L-Bridge " + version)
        expect(page.locator(".brand small")).to_have_count(1 if "-rc." in version else 0)
        html = page.locator("html")
        settings = page.locator(".nav [data-page=settings]")
        status = page.locator("#display-status")
        workspace = root / "Search 資料"
        if reopen:
            expect(page.locator("#compose")).to_be_visible()
            expect(html).to_have_attribute("data-theme", "dark")
            expect(html).to_have_attribute("data-text-size", "large")
            page.locator(".nav [data-page=usage]").click()
            expect(page.locator("#u-projects")).to_have_text("1")
            expect(page.locator(".u-table [data-goal]")).to_have_count(1)
            page.locator(".u-table [data-goal]").click()
            expect(page.locator("#compose")).to_be_visible()
            print("PASS Easy and Advanced Usage, saved project and drill-down")
            assert info["settings"]["claude_model"]=="sonnet"
            assert info["settings"]["codex_model"]=="gpt-6.3-astra"
            (goal,) = info["goals"]
            assert goal["mode"] == "read" and Path(goal["root"]).samefile(workspace)
            assert goal["prompt"] == "Check keyboard input.\nResume at 資料."
            settings.click()
            page.locator("[name=theme][value=system]").check()
            expect(status).to_have_text("Saved in this profile")
            expect(html).to_have_attribute("data-theme", "light")
            page.emulate_media(color_scheme="dark")
            expect(html).to_have_attribute("data-theme", "dark")
            print(
                "PASS restored goal, permissions, display preferences and live System theme"
            )
        else:
            assert not info["goals"]
            expect(page.locator("#title")).to_be_visible()
            expect(html).to_have_attribute("data-theme", "light")
            # Check the embedded worker, model and WASM under the app's CSP.
            # A synthetic silent buffer uses no microphone or external API.
            result=page.evaluate("""()=>new Promise(resolve=>{
                  const worker=new Worker('/voice/recognizer.js');
                  const done=value=>{worker.terminate();resolve(value)};
                  worker.onerror=()=>done('worker-error');
                  setTimeout(()=>done('timeout'),45000);
                  worker.onmessage=({data})=>{
                    if(data.type==='ready')worker.postMessage({type:'start',rate:16000});
                    if(data.type==='listening'){
                      worker.postMessage({type:'audio',audio:new Float32Array(16000)});
                      worker.postMessage({type:'finish'});
                    }
                    if(['error','done'].includes(data.type))done(data.type);
                  }
            })""")
            assert result=="done",result
            page.locator(".nav [data-page=models]").click()
            page.locator("#claude-model").select_option("sonnet")
            page.locator("#codex-model").select_option("gpt-6.3-astra")
            page.locator("#save-models").click()
            expect(page.locator("#models-feedback")).to_contain_text("Models saved")
            print("PASS built-in English speech resources and separate model choices")
            settings.click()
            page.locator("[name=theme][value=dark]").check()
            expect(html).to_have_attribute("data-theme", "dark")
            page.select_option("#text-size", "large")
            expect(status).to_have_text("Saved in this profile")
            assert state()["appearance"]["text_size"] == "large"
            page.locator(".nav [data-page=bridge]").click()
            page.fill("#title", "Keyboard search")
            page.select_option("#mode", "read")
            workspace.mkdir()
            file = workspace / "Test notes 計画.md"
            text = "Check keyboard input.\r\nResume at 資料."
            file.write_bytes(text.encode())
            prompt = page.locator("#prompt")
            with page.expect_file_chooser() as chooser:
                page.locator("#open-text").click()
            chooser.value.set_files(file)
            expect(prompt).to_have_value(text.replace("\r\n", "\n"))
            opened = prompt.input_value()

            def drop(selector, value, name=None):
                page.locator(selector).evaluate(
                    """(el, [value, name]) => {
                      const dataTransfer = new DataTransfer();
                      if (name) dataTransfer.items.add(new File([value], name));
                      else dataTransfer.setData("text/plain", value);
                      for (const event of ["dragover", "drop"])
                        el.dispatchEvent(new DragEvent(event, {bubbles:true, cancelable:true, dataTransfer}));
                    }""",
                    [value, name],
                )

            feedback = page.locator("#input-feedback")
            drop(".input-drop", text, file.name)
            expect(feedback).to_contain_text("already")
            prompt.fill("")
            drop("#prompt", text, file.name)
            expect(prompt).to_have_value(opened)
            drop(".input-drop", "\0", "invalid.txt")
            expect(feedback).to_contain_text("UTF-8")
            page.locator("#goal-file").dispatch_event("cancel")
            expect(feedback).to_contain_text("cancelled")
            expect(prompt).to_have_value(opened)
            drop("#root", str(workspace))
            expect(page.locator("#root")).to_have_value(str(workspace))
            before = state()
            assert not before["goals"] and not before["busy"]
            page.locator("#new-form .btn.dark").click()
            expect(page.locator("#compose")).to_be_visible()
            settings.click()
            print(
                "PASS packaged dashboard, file chooser and drop parity, invalid input, duplicate, cancel, Unicode path"
            )
        assert "#" not in page.url and not errors
        page.once("dialog", lambda dialog: dialog.accept())
        page.locator("[data-action=shutdown]").click()
        assert process.wait(timeout=20) == 0 and not endpoint.exists()
        page.close()
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=10)


def windows_sections(binary):
    # Short diagnostics for cross-host comparisons. Never print binary contents.
    raw = binary.read_bytes()
    pe = struct.unpack_from("<I", raw, 60)[0]
    assert raw[:2] == b"MZ" and raw[pe : pe + 4] == b"PE\0\0"
    machine, count = struct.unpack_from("<HH", raw, pe + 4)
    assert machine == 0x8664 and struct.unpack_from("<H", raw, pe + 24 + 68)[0] == 2
    start = pe + 24 + struct.unpack_from("<H", raw, pe + 20)[0]
    assert b".rsrc" in raw[start:start+40*count] and b"\x89PNG\r\n\x1a\n" in raw, "Missing Explorer icon"
    for i in range(count):
        offset = start + 40 * i
        name = raw[offset : offset + 8].rstrip(b"\0").decode("ascii")
        size, pos = struct.unpack_from("<II", raw, offset + 16)
        assert pos + size <= len(raw)
        print(
            "PE section", name, size, hashlib.sha256(raw[pos : pos + size]).hexdigest()
        )


def main():
    if not __debug__:
        raise SystemExit("Run with Python assertions enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", type=Path)
    args = parser.parse_args()
    binary = args.executable.resolve(strict=True)
    project = Path(__file__).resolve().parents[1]
    commit = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=project, text=True
    ).strip()
    with binary.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    print("Testing", sys.platform, commit, "SHA256", digest, flush=True)
    with (
        tempfile.TemporaryDirectory(prefix="L-Bridge check ") as folder,
        sync_playwright() as pw,
    ):
        root = Path(folder).resolve()
        profile = root / "Test profile 例"
        copy = binary
        if sys.platform == "win32":
            windows_sections(binary)
            copy = root / "Standalone 資料" / "L-Bridge.exe"
            copy.parent.mkdir()
            kit = binary.with_name("L-Bridge-Windows.zip")
            if kit.is_file():
                with zipfile.ZipFile(kit) as archive, archive.open("L-Bridge.exe") as src, copy.open("xb") as dst:
                    shutil.copyfileobj(src, dst)
            else:
                shutil.copyfile(binary, copy)
            assert list(copy.parent.iterdir()) == [copy]
            with copy.open("rb") as stream:
                assert hashlib.file_digest(stream, "sha256").hexdigest() == digest
        browser = pw.chromium.launch(channel="chrome", headless=True)
        print("Chrome", browser.version, flush=True)
        open_service(copy, profile, root, browser, commit, False)
        open_service(binary, profile, root, browser, commit, True)
        browser.close()
        print("PASS standalone startup, restart and clean shutdown", digest)


if __name__ == "__main__":
    main()
