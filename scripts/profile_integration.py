"""Check an explicit preview profile, the default stable profile and a stopped copy.

Use real RC3 and stable desktop binaries. All saved settings, registrations, data,
workspace paths and requests belong to disposable fixtures. Does not open a host.
"""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import tomllib
from urllib.request import build_opener, ProxyHandler, Request

from playwright.sync_api import sync_playwright, expect
from desktop_integration import Adapter


TITLE = "RC handoff · Orchard 17"
STABLE_TITLE = "Separate stable goal"
MESSAGE = "Keep the orchard map after restart."
PREFS = {"theme": "dark", "text_size": "large", "reduce_motion": True}


def executable(entry):
    if entry.suffix == ".app":
        entry = entry / "Contents/MacOS/L-Bridge"
    return entry.resolve(strict=True)


def exercise(home, browser, args):
    preview, stable = executable(args.preview), executable(args.stable)
    settings = home / ".codex/config.toml"
    config = home / ("AppData" if sys.platform == "win32" else "Library/Application Support")
    rc, default, copy = config / "L-Bridge RC", config / "L-Bridge", home / "Handoff copy Ω"
    workspace = home / "Orchard 雪"
    workspace.mkdir()
    settings.parent.mkdir()
    initial = b"# unrelated fixture setting\n[features]\n"
    settings.write_bytes(initial)
    env = dict(os.environ, HOME=str(home), USERPROFILE=str(home), APPDATA=str(config),
               LOCALAPPDATA=str(home / "Local"), CODEX_HOME=str(settings.parent))
    for key in list(env):
        if (key.startswith(("LBRIDGE_", "OPENAI_", "ANTHROPIC_", "CLAUDE_", "CHATGPT_"))
                or key.startswith("CODEX_") and key != "CODEX_HOME"):
            env.pop(key)
    opener = build_opener(ProxyHandler({}))

    def api(ep, route, body=None):
        request = Request(ep["url"] + "/api/" + route,
                          data=json.dumps(body).encode() if body is not None else None,
                          headers={"Authorization": "Bearer " + ep["token"], "Content-Type": "application/json"})
        with opener.open(request, timeout=5) as response:
            return json.load(response)

    @contextmanager
    def launch(program, directory, *, explicit=True, native=True):
        command = [program, "--port", "0"]
        if explicit:
            command += ["--data-dir", directory]
        if not native:
            command.append("--no-open")
        client = subprocess.Popen(command, env=env, cwd=home, stdin=subprocess.DEVNULL,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        path = directory / "endpoint.json"
        try:
            until = time.monotonic() + 35
            while time.monotonic() < until:
                assert client.poll() is None, "Launcher stopped unexpectedly"
                if path.exists():
                    ep = json.loads(path.read_text(encoding="utf-8"))
                    if not native or api(ep, "desktop-window")["loads"]:
                        break
                time.sleep(0.1)
            else:
                raise AssertionError("Timed out waiting for the requested profile")
            state = api(ep, "state")
            assert Path(state["data_dir"]).samefile(directory)
            assert Path(state["executable"]).samefile(program)
            assert state["version"] == ("0.5.0-rc.3" if program == preview else "0.5.0")
            yield ep
        finally:
            if path.exists():
                subprocess.run([program, "--stop", "--no-open", "--data-dir", directory],
                               cwd=home, env=env, timeout=18, check=True, capture_output=True)
            try:
                client.wait(timeout=12)
            finally:
                if client.poll() is None:
                    client.terminate()
                    client.wait(timeout=5)
            assert not path.exists(), "Service failed to stop"

    def setup(ep, action):
        review = api(ep, "desktop-setup", {"agent": "chatgpt", "op": "review"})
        if action == "conflict":
            assert review["status"] == "conflict" and not review.get("approval")
            return
        assert review["action"] == action
        api(ep, "desktop-setup", {"agent": "chatgpt", "op": action, "approved": review["approval"]})

    def registration(program, directory):
        entry = tomllib.loads(settings.read_text(encoding="utf-8"))["mcp_servers"]["l-bridge"]
        assert Path(entry["command"]).samefile(program)
        assert entry["args"] == ["--mcp", "--agent", "chatgpt", "--data-dir", str(directory)]
        assert entry["default_tools_approval_mode"] == "prompt"
        if args.codex:
            result = subprocess.run([args.codex.resolve(), "mcp", "list", "--json"],
                                    env=env, cwd=home, timeout=30, capture_output=True, check=True)
            hosts = [h for h in json.loads(result.stdout) if h["name"] == "l-bridge" and h["enabled"]]
            assert len(hosts) == 1 and hosts[0]["transport"]["args"] == entry["args"]
            assert Path(hosts[0]["transport"]["command"]).samefile(program)
        return entry

    def seed(ep, title):
        return api(ep, "create", {"title": title, "mode": "read", "prompt": "Review the plan.",
                                   "root": str(workspace), "limit": 137})["id"]

    def verify_goal(ep, directory):
        state = api(ep, "state")
        goal, = state["goals"]
        assert goal["id"] == gid and goal["title"] == TITLE and goal["mode"] == "read"
        assert goal["messages"][-1]["body"] == MESSAGE and goal["limit"] == 137
        assert Path(goal["root"]).samefile(workspace) and all(state["appearance"][k] == v for k,v in PREFS.items())
        assert not state["busy"]
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        try:
            page.add_init_script("sessionStorage.setItem('lbridge-token'," + json.dumps(ep["token"]) + ")")
            page.goto(ep["url"])
            if page.locator("#easy-input").count():
                page.locator("[data-interface=advanced]").click()
            expect(page.locator(".goal-link .title")).to_have_text(TITLE)
            expect(page.locator(".feed")).to_contain_text(MESSAGE)
            expect(page.locator(".side-bottom small")).to_have_text("L-Bridge 0.5.0")
            expect(page.locator("html")).to_have_attribute("data-theme", "dark")
            assert page.locator(".brand small").count() == 0
        finally:
            page.close()
        adapter = Adapter(registration(stable, directory), env, "chatgpt")
        try:
            goals = json.dumps(adapter.tool("bridge_goals"), ensure_ascii=False)
            assert TITLE in goals and gid in goals and STABLE_TITLE not in goals
            assert api(ep, "state")["desktop_recent"]["chatgpt"]
        finally:
            adapter.close()

    with launch(preview, rc, explicit=False, native=False) as old:
        gid = seed(old, TITLE)
        api(old, "message", {"goal_id": gid, "body": MESSAGE})
        api(old, "appearance", PREFS)
        setup(old, "connect")
        registration(preview, rc)
        previous = settings.read_bytes()
        setup(old, "remove")
        assert settings.read_bytes() == initial and not default.exists()
    print("PASS RC3 default profile, goal, message, appearance and original Codex registration")

    with launch(stable, rc) as first:
        # Replay the old host entry separately to exercise a stale command.
        settings.write_bytes(previous)
        setup(first, "conflict")
        assert settings.read_bytes() == previous
        settings.write_bytes(initial)
        setup(first, "connect")
        linked = settings.read_bytes()
        verify_goal(first, rc)
        assert not default.exists()
    print("PASS explicit stable desktop + MCP share the RC3 goal, stale registration left intact")

    with launch(stable, rc) as second:
        assert second["token"] != first["token"] and settings.read_bytes() == linked
        verify_goal(second, rc)
        with launch(stable, default, explicit=False) as normal:
            assert second["pid"] != normal["pid"] and second["url"] != normal["url"]
            assert not api(normal, "state")["goals"]
            seed(normal, STABLE_TITLE)
            setup(normal, "conflict")
            assert settings.read_bytes() == linked
            verify_goal(second, rc)
        setup(second, "remove")
        assert settings.read_bytes() == initial
    print("PASS after restart, matching dashboard and MCP goal, independent default L-Bridge profile")

    saved = (rc / "state.json").read_bytes()
    shutil.copytree(rc, copy, ignore=shutil.ignore_patterns("endpoint.json", "service.lock", "startup.lock"))
    with launch(stable, copy) as copied:
        setup(copied, "connect")
        verify_goal(copied, copy)
        api(copied, "message", {"goal_id": gid, "body": "Copy only"})
        setup(copied, "remove")
        assert settings.read_bytes() == initial
    assert (rc / "state.json").read_bytes() == saved and (copy / "state.json").read_bytes() != saved
    assert STABLE_TITLE in (default / "state.json").read_text(encoding="utf-8")
    print("PASS stopped copy + fresh registration, original state unchanged, absolute workspace retained")
    if args.codex:
        print("PASS official Codex parser confirmed binary, MCP agent and profile for every registration")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("preview", type=Path)
    parser.add_argument("stable", type=Path)
    parser.add_argument("--codex", type=Path)
    args = parser.parse_args()
    if sys.platform not in ("darwin", "win32") or not __debug__:
        raise SystemExit("Requires Mac or Windows desktop and active Python assertions.")
    with tempfile.TemporaryDirectory(prefix="L-Bridge migration ") as temp, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        try:
            exercise(Path(temp).resolve(), browser, args)
        finally:
            browser.close()
