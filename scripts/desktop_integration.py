"""Test desktop setup, discovery and removal without editing any real host.

Pass --codex /path/to/codex on a machine with the official CLI installed
to verify discovery with its own parser using a temporary CODEX_HOME.
"""

import argparse
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import urllib.request

from playwright.sync_api import sync_playwright, expect


class Adapter:
    def __init__(self, config, env, agent):
        self.p = subprocess.Popen(
            [config["command"], *config["args"]], env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            encoding="utf-8", cwd=env["HOME"],
        )
        self.lines = queue.Queue()

        def reader():
            for line in self.p.stdout:
                self.lines.put(line)
        threading.Thread(target=reader, daemon=True).start()
        self.seq = 0
        init = self.rpc("initialize", dict(protocolVersion="2025-06-18", capabilities={},
                                         clientInfo=dict(name="isolated-test-client", version="1")))
        assert init["serverInfo"]["name"] == "l-bridge-" + agent
        self.rpc("notifications/initialized", {}, notify=True)
        names = [tool["name"] for tool in self.rpc("tools/list", {})["tools"]]
        assert "bridge_goals" in names and "bridge_join" in names

    def rpc(self, method, params, notify=False):
        self.seq += 1
        message = dict(jsonrpc="2.0", method=method, params=params)
        if not notify:
            message["id"] = self.seq
        self.p.stdin.write(json.dumps(message) + "\n")
        self.p.stdin.flush()
        if not notify:
            while True:
                reply = json.loads(self.lines.get(timeout=25))
                if reply.get("id") == self.seq:
                    assert "result" in reply, "MCP request failed"
                    return reply["result"]

    def tool(self, name, **arguments):
        reply = self.rpc("tools/call", dict(name=name, arguments=arguments))
        assert not reply.get("isError"), "MCP tool failed"
        return json.loads(reply["content"][0]["text"])

    def close(self):
        self.p.stdin.close()
        assert self.p.wait(timeout=8) == 0


def exercise(args, root, browser):
    executable = args.entry.resolve()
    if executable.suffix == ".app":
        executable = executable / "Contents/MacOS/L-Bridge"
    home = root / "Home 資料"
    home.mkdir()
    codex = home / ".codex/config.toml"
    claude = home / ("AppData" if sys.platform == "win32" else "Library/Application Support")
    claude = claude / "Claude/claude_desktop_config.json"
    profile = home / "Profile Ω"
    origin = home / "Apps"
    origin.mkdir()
    # Keep macOS bundle resources in place for signed application testing.
    if args.entry.suffix != ".app":
        executable = Path(shutil.copy2(executable, origin / executable.name))
    sample = {
        codex: b'# fixture\n[mcp_servers.sample]\ncommand = "sample"\n[mcp_servers.sample.env]\nTEST = "fixture-only-never-expose"\n',
        claude: b'{"preferences":{"other":123456789012345678901234},"mcpServers":{"sample":{"command":"sample","env":{"TEST":"fixture-only-never-expose"}}}}',
    }
    for path, data in sample.items():
        path.parent.mkdir(parents=True)
        path.write_bytes(data)
    env = dict(os.environ, HOME=str(home), USERPROFILE=str(home), CODEX_HOME=str(codex.parent),
               APPDATA=str(home / "AppData"), LBRIDGE_HOME=str(profile))
    for key in list(env):
        if key.startswith(("OPENAI_", "ANTHROPIC_", "CLAUDE_", "LBRIDGE_RUN_", "CHATGPT_")) or (
            key.startswith("CODEX_") and key != "CODEX_HOME"
        ):
            env.pop(key)
    endpoint = profile / "endpoint.json"
    process = subprocess.Popen(
        [executable, "--no-open", "--data-dir", profile, "--port", "0"], env=env,
        cwd=home, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    adapters = []
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def api(path):
        ep = json.loads(endpoint.read_text(encoding="utf-8"))
        req = urllib.request.Request(ep["url"] + "/api/" + path, headers={"Authorization": "Bearer " + ep["token"]})
        with opener.open(req, timeout=6) as response:
            return json.load(response)

    def stop():
        subprocess.run([executable, "--no-open", "--stop", "--data-dir", profile],
                       env=env, timeout=18, check=True, capture_output=True)

    try:
        until = time.monotonic() + 20
        while not endpoint.exists():
            assert process.poll() is None and time.monotonic() < until
            time.sleep(0.05)
        ep = json.loads(endpoint.read_text(encoding="utf-8"))
        assert process.pid == ep["pid"]
        page = browser.new_page(viewport={"width": 1280, "height": 875})
        page.set_default_timeout(10000)
        errors = []
        page.on("pageerror", lambda error: errors.append(error.name))
        # Exercise launch requests without opening or closing any real host.
        detected = {"claude":"found","chatgpt":"missing"}
        launched = []

        def fake_app(route):
            data = route.request.post_data_json
            assert set(data) == {"agent","op"} and data["op"]=="open"
            launched.append(data["agent"])
            if data["agent"]=="chatgpt":
                route.fulfill(status=400,json={"error":"fixture launch failure"})
            else:
                route.fulfill(json={"status":"Launch requested"})

        page.route("**/api/desktop-apps",lambda route:route.fulfill(json=detected))
        page.route("**/api/local-app",fake_app)
        page.add_init_script("sessionStorage.setItem('lbridge-token'," + json.dumps(ep["token"]) + ")")
        page.goto(ep["url"])
        page.locator("[data-interface=advanced]").click()
        page.locator("[data-theme-shortcut=system]").click()
        page.locator("#title").fill("My unsaved goal")
        quick = page.locator("[data-connect-apps]:visible")
        for width in [320, 680, 940, 1280]:
            page.set_viewport_size({"width":width,"height":780})
            expect(quick).to_be_in_viewport()
        page.set_viewport_size({"width":1280,"height":875})
        quick.click()
        expect(page.locator('.quick-picker input[value="claude"]')).to_be_checked()
        expect(page.locator('.quick-picker input[value="chatgpt"]')).not_to_be_checked()
        # A theme change must never leave light labels on a light button
        # while its background is still transitioning to the dark palette.
        for theme in ("dark", "light"):
            page.emulate_media(color_scheme=theme)
            expect(page.locator("html")).to_have_attribute("data-theme", theme)
            assert page.locator("#modal .btn").evaluate_all("""buttons => buttons.every(b =>
                !getComputedStyle(b).transitionProperty.split(/,\\s*/).some(p =>
                    ['all', 'background', 'background-color', 'color'].includes(p)))""")
            expect(page.locator('.quick-picker input[value="claude"]')).to_be_focused()
        expect(page.locator('.quick-picker a')).to_have_attribute("href","https://developers.openai.com/codex/app/")
        detected.update(chatgpt="open")
        page.locator("#scan-again").click()
        expect(page.locator('.quick-picker input[value="chatgpt"]')).to_be_checked()
        expect(page.locator(".quick-picker")).to_contain_text("Quit and reopen")
        page.keyboard.press("Escape")
        expect(page.locator("#title")).to_have_value("My unsaved goal")
        assert not launched and all(p.read_bytes()==v for p,v in sample.items())
        # Set up exactly one host from the first screen. Preserve the draft,
        # leave the other profile byte-identical, and do not open a running app.
        quick.click()
        page.locator('.quick-picker input[value="claude"]').uncheck()
        expect(page.locator("#confirm-setup")).to_have_text("Connect")
        page.locator("#confirm-setup").click()
        expect(page.locator("[data-await=chatgpt] small")).to_contain_text("quit this app")
        assert not launched and sample[claude] == claude.read_bytes()
        assert "l-bridge" in tomllib.loads(codex.read_text(encoding="utf-8"))["mcp_servers"]
        page.locator("#finish-setup").click()
        expect(page.locator("#title")).to_have_value("My unsaved goal")
        page.locator(".nav [data-page=connections]").click()
        expect(page.locator("[data-host=chatgpt]")).to_have_attribute("data-status", "configured")
        page.locator("[data-setup=chatgpt]").click()
        page.locator("#confirm-setup").click()
        expect(page.locator("[data-host=chatgpt]")).to_have_attribute("data-status", "available")
        assert sample[codex] == codex.read_bytes()
        print("PASS first screen, compact windows, single host, rescan, running app and draft preserved", flush=True)
        detected.update(chatgpt="found")
        both = page.locator('[data-setup="both"]')
        expect(both).to_be_visible()
        if args.screenshots:
            args.screenshots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=args.screenshots / "desktop-connections.png")
        both.click()
        expect(page.locator(".changes summary")).to_be_visible()
        page.locator(".changes summary").click()
        for path in sample:
            assert str(path) in page.locator(".setup-review").inner_text()
        page.keyboard.press("Escape")
        expect(page.locator("#modal")).not_to_be_visible()
        assert all(p.read_bytes() == data for p, data in sample.items())
        both.focus()
        page.keyboard.press("Enter")
        expect(page.locator("#confirm-setup")).to_be_visible()
        expect(page.locator("#confirm-setup")).to_have_text("Connect & open")
        if args.screenshots:
            page.screenshot(path=args.screenshots / "connect-my-apps.png")
        page.locator("#confirm-setup").click()
        expect(page.locator('[data-status="configured"]')).to_have_count(2)
        expect(page.locator("[data-await=chatgpt] small")).to_contain_text("Open this app")
        assert launched == ["claude","chatgpt"]
        assert "fixture-only-never-expose" not in page.content()
        assert "fixture-only-never-expose" not in json.dumps(api("state"))
        for path, data in sample.items():
            files = list(path.parent.glob("." + path.name + ".lbridge-*.bak"))
            assert len(files) == (3 if path == codex else 1)
            assert any(backup.read_bytes() == data for backup in files)
        assert not api("state")["goals"]
        configs = {
            "chatgpt": tomllib.loads(codex.read_text(encoding="utf-8"))["mcp_servers"]["l-bridge"],
            "claude": json.loads(claude.read_text(encoding="utf-8"))["mcpServers"]["l-bridge"],
        }
        assert configs["chatgpt"]["default_tools_approval_mode"] == "prompt"
        print("PASS UI consent, keyboard cancel, private backups, no auto-run, protected settings", flush=True)
        if args.codex:
            result = subprocess.run([args.codex.resolve(), "mcp", "list", "--json"],
                                    env=env, cwd=home, capture_output=True, timeout=35)
            assert result.returncode == 0, "Codex could not read the isolated setup"
            listed = [server for server in json.loads(result.stdout) if server["name"] == "l-bridge"]
            assert len(listed) == 1 and listed[0]["enabled"]
            assert listed[0]["transport"]["args"] == configs["chatgpt"]["args"]
            assert Path(listed[0]["transport"]["command"]).samefile(executable)
            print("PASS official Codex configuration discovery, temporary CODEX_HOME", flush=True)
        for agent, config in configs.items():
            assert Path(config["command"]).samefile(executable)
            assert config["args"] == ["--mcp", "--agent", agent, "--data-dir", str(profile)]
            adapters.append(Adapter(config, env, agent))
        expect(page.locator(".has-reply")).to_have_count(2, timeout=16000)
        expect(page.locator("#modal h2")).to_have_text("You’re connected")
        if args.screenshots:
            page.screenshot(path=args.screenshots / "connected.png")
        page.locator("#finish-setup").click()
        expect(page.locator(".adapter-state.recent")).to_have_count(2, timeout=16000)
        if args.screenshots:
            page.screenshot(path=args.screenshots / "desktop-active.png")
        assert api("desktop-window")["loads"] == 0
        assert not api("state")["goals"]
        print("PASS both stdio handshakes, tool lists and recent activity without opening a window", flush=True)
        for agent in configs:
            page.locator("[data-setup=" + agent + "]").click()
            page.locator("#confirm-setup").click()
            expect(page.locator("[data-host=" + agent + "]")).to_have_attribute("data-status", "available")
        assert all(p.read_bytes() == data for p, data in sample.items())
        assert not errors
        print("PASS remove restores both fixture settings byte for byte", flush=True)
        page.close()
        stop()
        assert process.wait(timeout=14) == 0 and not endpoint.exists()
        first = adapters[0].tool("bridge_goals")
        assert endpoint.exists()
        goal = adapters[0].tool("bridge_create", title="Desktop test", prompt="Review setup.")["goal_id"]
        assert goal in json.dumps(adapters[1].tool("bridge_goals"))
        assert api("desktop-window")["loads"] == 0
        assert goal not in json.dumps(first)
        print("PASS cold start on first MCP call, shared goal in the same profile, no window", flush=True)

        # A single app is enough. Drop both previous presence records by
        # restarting the disposable service, then let only Codex reconnect.
        adapters.pop().close()
        stop()
        assert goal in json.dumps(adapters[0].tool("bridge_goals"))
        ep = json.loads(endpoint.read_text(encoding="utf-8"))
        single = browser.new_page()
        single.add_init_script("sessionStorage.setItem('lbridge-token'," + json.dumps(ep["token"]) + ")")
        single.add_init_script("""Object.defineProperty(navigator, 'clipboard', {value:{
            writeText: async text => {window.testCopy = text;}
        }})""")
        single.goto(ep["url"])
        copy_button = single.locator('.bridge-metrics [data-action="prompt"]')
        expect(copy_button).to_be_visible(timeout=22000)
        before = api("state")
        assert before["desktop_recent"] == {"chatgpt": True, "claude": False}
        copy_button.click()
        expect(single.locator("#toast")).to_contain_text("Paste into each connected chat")
        copied = single.evaluate("window.testCopy")
        assert goal in copied and ep["token"] not in copied and str(profile) not in copied
        assert before["goals"] == api("state")["goals"]
        single.close()
        print("PASS single app can copy the goal without sending or changing it", flush=True)
    finally:
        for adapter in adapters:
            adapter.close()
        if endpoint.exists():
            stop()
        if process.poll() is None:
            process.wait(timeout=12)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("entry", type=Path)
    parser.add_argument("--codex", type=Path)
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument("--browser", choices=["webkit", "chrome"], default="chrome")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="lbridge-mcp-") as work, sync_playwright() as pw:
        browser = pw.webkit.launch() if args.browser == "webkit" else pw.chromium.launch(channel="chrome")
        try:
            exercise(args, Path(work), browser)
        finally:
            browser.close()
