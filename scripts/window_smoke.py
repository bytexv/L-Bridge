"""Launch the real packaged desktop entry. No browser or automation driver.

Use a test profile, an isolated host configuration and no account. On macOS
pass an .app for a Launch Services test, or an executable during development.
On Windows assert that the launcher owns a visible top-level Win32 window.
"""

import ctypes
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request


def wait_for(check, description, timeout=40):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        if check():
            return
        time.sleep(0.1)
    raise AssertionError("Timeout waiting for " + description)


def windows_handle(pid):
    from ctypes import wintypes
    user = ctypes.windll.user32
    user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user.IsWindowVisible.argtypes = [wintypes.HWND]
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def visit(hwnd, unused):
        owner = wintypes.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and user.IsWindowVisible(hwnd):
            name = ctypes.create_unicode_buffer(120)
            user.GetClassNameW(hwnd, name, len(name))
            if name.value == "LBridgeWorkspace":
                found.append(hwnd)
        return True

    user.EnumWindows(visit, 0)
    assert found, "No visible native L-Bridge window owned by the EXE"
    return found[0]


def run(entry, root):
    mac = sys.platform == "darwin"
    assert mac or sys.platform == "win32", "Desktop window requires macOS or Windows"
    bundle = mac and entry.suffix == ".app"
    if bundle:
        binary = entry / "Contents/MacOS/L-Bridge"
    elif not mac:
        binary = root / "Portable App 資料" / "L-Bridge.exe"
        binary.parent.mkdir()
        shutil.copy2(entry, binary)
    else:
        binary = entry
    profile = root / "Window Profile Ω"
    endpoint = profile / "endpoint.json"
    fake = root / "open"
    if mac:
        fake.write_text('#!/bin/sh\ntouch "$LBRIDGE_HOME/external-browser"\n')
        fake.chmod(0o700)
    custom = dict(
        HOME=str(root), CODEX_HOME=str(root / "Codex"),
        APPDATA=str(root / "AppData"), LBRIDGE_HOME=str(profile),
        PATH=str(root) + os.pathsep + os.environ["PATH"]
    )
    env = dict(os.environ, **custom)
    for key in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "LBRIDGE_RUN_TOKEN"):
        env.pop(key, None)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def api(route, body=None):
        request = urllib.request.Request(
            ep["url"] + "/api/" + route, data=json.dumps(body).encode() if body is not None else None,
            headers={"Authorization": "Bearer " + ep["token"], "Content-Type": "application/json"}
        )
        with opener.open(request, timeout=4) as response:
            return json.load(response)

    def launch():
        cmd = [binary]
        if bundle:
            cmd = ["/usr/bin/open", "-n", "-W", "-g"]
            for key, value in custom.items():
                cmd.extend(["--env", key + "=" + value])
            cmd.extend([entry, "--args"])
        cmd.extend(["--port", "0", "--data-dir", profile])
        return subprocess.Popen(cmd, env=env, cwd=root, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def stop():
        subprocess.run([binary, "--data-dir", profile, "--stop"], env=env,
                       capture_output=True, check=True, timeout=20)

    def release_portable_copy():
        # Cue clients are children of the service. They independently notice
        # endpoint removal and can exit just after the main window does.
        # Windows refuses to unlink their mapped EXE. Check only the private
        # portable copy, and fail if any client keeps it in use.
        try:
            binary.unlink()
            return True
        except PermissionError:
            return False

    def alive_while(p, condition):
        assert p.poll() is None, f"Desktop window closed early ({p.returncode})"
        return condition()

    print("Desktop binary SHA-256", hashlib.sha256(binary.read_bytes()).hexdigest(), flush=True)
    clients = []
    try:
        for i in range(2):
            ui = launch()
            clients.append(ui)
            wait_for(lambda: alive_while(ui, endpoint.is_file), "private service endpoint")
            ep = json.loads(endpoint.read_text(encoding="utf-8"))
            assert ep["pid"] != ui.pid
            if i == 0:
                first = ep
            else:
                assert ep == first, "Reopening spawned another service"
            assert Path(api("state")["data_dir"]).samefile(profile)
            assert Path(api("state")["executable"]).samefile(binary)
            wait_for(lambda: alive_while(ui, lambda: api("desktop-window")["loads"] >= i + 1),
                     "authenticated embedded desktop render")
            assert not (profile / "external-browser").exists(), "External browser opened"
            if not mac:
                from ctypes import wintypes
                handle = windows_handle(ui.pid)
                user = ctypes.windll.user32
                user.MoveWindow.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_int,
                                            ctypes.c_int, ctypes.c_int, wintypes.BOOL]
                assert user.MoveWindow(handle, 20, 20, 790, 550, True)
                if not i:
                    user.PostMessageW.argtypes = [wintypes.HWND, ctypes.c_uint, wintypes.WPARAM, wintypes.LPARAM]
                    assert user.PostMessageW(handle, 0x10, 0, 0)
                    assert ui.wait(timeout=15) == 0
                    assert api("health")["ready"]
            print("PASS", ("WebKit" if mac else "Win32 + WebView2"), "render", i + 1,
                  api("health")["version"], api("health")["commit"], flush=True)
        assert not (root / "Codex/config.toml").exists()
        assert not (root / "AppData/Claude/claude_desktop_config.json").exists()
        assert not (root / "Library/Application Support/Claude/claude_desktop_config.json").exists()
        assert not api("state")["goals"]
        goal = api("create",dict(title="Preview the header",prompt="Choose one heading.",mode="read"))["id"]
        assert api("spc/open",dict(goal_id=goal))["opened"]
        wait_for(lambda: api("desktop-window")["loads"] == 3, "Speak to Change did not render")
        assert not api("state")["busy"]
        saved=api("state")["goals"][0]
        assert saved["actions"]==0 and len(saved["messages"])==1 and not saved["agents"]
        assert not (profile/"external-browser").exists()
        seed=api("easy/focus",dict(native=True,chat_id="",draft="A local draft",kind="chat",style="together",choices=[{"provider":"claude","model":""}]))
        assert seed["id"].startswith("ask-")
        wait_for(lambda: api("desktop-window")["loads"] == 4, "Easy Cue window did not render")
        assert not api("state")["busy"] and not api("easy/sync",{})["history"]
        print("PASS Cue in Easy and Advanced, no automatic submission")
        print("PASS Speak to Change opened from this app, no team or microphone started by test",flush=True)
        stop()
        for ui in clients:
            assert ui.wait(timeout=20) == 0
        assert not endpoint.exists()
        if not mac:
            wait_for(release_portable_copy, "every Cue client to release the portable EXE", timeout=20)
            assert not binary.exists()
            print("PASS all desktop clients released the portable Windows EXE", flush=True)
        print("PASS native open, reuse, no automatic setup or actions, owned shutdown", flush=True)
    finally:
        if endpoint.exists():
            stop()
        for ui in clients:
            if ui.poll() is None:
                ui.terminate()
                ui.wait(timeout=10)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="lbridge-window-") as directory:
        run(Path(sys.argv[1]).resolve(), Path(directory))
