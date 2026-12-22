"""Use a private browser and a disposable profile. No live agents or saved credentials.

python3 scripts/gui_smoke.py '/path/to/L-Bridge.app' --screenshots /tmp/screens
Python 3.11+, Playwright and Chrome. Optionally pass --axe /path/to/axe.min.js.
"""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import tomllib
import urllib.request

from playwright.sync_api import sync_playwright, expect


def wait_for(predicate, timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.05)
    raise AssertionError("Timed out waiting for the fixture service")


def exercise(options, root, browser):
    app = options.entry.resolve()
    is_bundle = app.suffix == ".app"
    binary = app / "Contents/MacOS/L-Bridge" if is_bundle else app
    profile = root / "Test profile"
    workspace = root / "Studio 工作"
    workspace.mkdir()
    endpoint = profile / "endpoint.json"
    launch = profile / "launch"
    runner = root / "CLI fixture"
    # Hold a turn open for the stop control. Neither process has network work.
    runner.write_text(
        "#!/bin/sh\n"
        'if [ "$2" = login ] && [ -f "$LBRIDGE_HOME/hold-login" ]; then\n'
        '   echo $$ > "$LBRIDGE_HOME/login.pid"; exec /bin/sleep 30\nfi\n'
        'case "$1" in --version|auth|login) echo fixture; exit 0;; esac\nexec /bin/sleep 50\n'
    )
    runner.chmod(0o700)
    held = profile / "hold-login"
    login_pid = profile / "login.pid"

    def child_exited(child):
        try:
            os.kill(child, 0)
        except ProcessLookupError:
            return True
        return False

    opener = root / ("open" if sys.platform == "darwin" else "xdg-open")
    opener.write_text('#!/bin/sh\numask 077\nprintf "%s" "$1" > "$LBRIDGE_HOME/launch"\n')
    opener.chmod(0o700)
    path = str(root) + ":/usr/bin:/bin"
    process = None

    def active_review():
        child = subprocess.run(
            ["/usr/bin/pgrep", "-P", str(ep["pid"]), "-x", "llama-server"],
            capture_output=True,
            text=True,
        ).stdout.strip()
        return int(child) if child else None

    def start_builtin_check(view):
        view.fill(
            "#local-question", "Make a numbered list of 100 checks for the keyboard search test."
        )
        view.locator("#local-send").click()
        expect(view.locator("#local-cancel")).to_have_text("Cancel request")
        wait_for(active_review, 30)
        pid = active_review()
        assert pid and api("state")["busy"]
        check = subprocess.run(
            ["/usr/sbin/lsof", "-n", "-P", "-a", "-p", str(pid), "-iTCP"], capture_output=True
        )
        assert check.returncode == 1 and not check.stdout
        return pid

    def start():
        nonlocal process
        args = ["--browser", "--port", "0", "--data-dir", str(profile)]
        if is_bundle:
            subprocess.run(
                [
                    "/usr/bin/open",
                    "-n",
                    "-g",
                    "--env",
                    "HOME=" + str(root),
                    "--env",
                    "CODEX_HOME=" + str(root / ".codex"),
                    "--env",
                    "LBRIDGE_HOME=" + str(profile),
                    "--env",
                    "PATH=" + path,
                    app,
                    "--args",
                    *args,
                ],
                check=True,
                timeout=16,
            )
        else:
            process = subprocess.Popen(
                [binary, *args],
                env={"PATH": path, "LBRIDGE_HOME": str(profile), "HOME": str(root)},
                stderr=subprocess.DEVNULL,
            )
        wait_for(lambda: launch.exists() and launch.stat().st_size > 0 and endpoint.exists())
        ep = json.loads(endpoint.read_text())
        assert launch.read_text() == ep["url"] + "/#token=" + ep["token"], (
            "wrong launch destination"
        )
        launch.unlink()
        return ep

    def api(route, body=None):
        request = urllib.request.Request(
            ep["url"] + "/api/" + route,
            data=None if body is None else json.dumps(body).encode(),
            headers={"Authorization": "Bearer " + ep["token"], "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=6) as response:
            return json.load(response)

    def go(view):
        page.locator('.nav [data-page="' + view + '"]').click()
        expect(page.locator(".nav [aria-current=page]")).to_have_attribute("data-page", view)

    def screenshot(name):
        if options.screenshots:
            page.evaluate(
                "async()=>{await document.fonts.ready;await Promise.all(Array.from(document.images,i=>i.decode().catch(()=>{}))) }"
            )
            options.screenshots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=options.screenshots / (name + ".png"), animations="disabled")
        if options.axe:
            if not page.evaluate("typeof window.axe === 'object'"):
                page.evaluate(options.axe.read_text())
            hits = page.evaluate("""async () => (await axe.run(document, {runOnly: {
                type:'tag', values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations
                .map(v=>[v.id,v.nodes.slice(0,6).map(node=>[node.target,node.failureSummary])])""")
            if hits:
                issues[name] = hits

    def drop(target, files=None, path=None, folder=False):
        page.locator(target).evaluate(
            """(el,data)=>{
          const dt=new DataTransfer();
          for(const [name,text] of data.files)dt.items.add(new File([text],name));
          if(data.path)dt.setData('text/plain',data.path);
          if(data.folder)Object.defineProperty(dt.items[0],'webkitGetAsEntry',{value:()=>({isDirectory:true})});
          for(const type of ['dragover','drop'])el.dispatchEvent(new DragEvent(type,{
            bubbles:true,cancelable:true,dataTransfer:dt}));
        }""",
            {"files": files or [], "path": path, "folder": folder},
        )

    errors, issues, requests, launches = [], {}, [], []
    try:
        ep = start()
        initial = api("state")
        assert not initial["goals"] and not initial["busy"]
        assert initial["version"] == api("health")["version"]
        if is_bundle:
            assert start() == ep, "reopening app replaced the service"
        page = browser.new_page(
            viewport={"width": 1360, "height": 900},
            locale="en-US",
            reduced_motion="no-preference",
            color_scheme=options.color_scheme,
        )
        page.set_default_timeout(7000)
        page.on("pageerror", lambda error: errors.append(error.name))
        page.on("request", lambda request: requests.append(request.url.split("#")[0]))
        page.goto(ep["url"] + "/#token=" + ep["token"])
        expect(page.locator("#e-title")).to_have_text("Who should answer?")
        expect(page.locator("html")).to_have_attribute("data-theme","dark")
        page.locator("[data-interface=advanced]").click()
        page.locator("[data-theme-shortcut=system]").click()
        expect(
            page.locator(".desktop-launch" if sys.platform == "darwin" else ".first-run")
        ).to_be_visible()
        assert "#" not in page.url
        assert all(ep["token"] not in x for x in requests)
        assert all(x.startswith(ep["url"] + "/") for x in requests)
        html = page.locator("html")
        system = options.color_scheme
        opposite = "light" if system == "dark" else "dark"
        expect(html).to_have_attribute("data-theme", system)
        defaults = {"theme": "dark", "text_size": "standard", "reduce_motion": False}
        assert initial["appearance"] == defaults
        defaults["mode"]="advanced"
        screenshot("01-workspace")
        if options.inline:
            page.fill("#title", "Inline test")
            page.fill("#prompt", "Check the first screen.")
            page.locator("#new-form .btn.dark").click()
            expect(page.locator("#compose")).to_be_visible()
            created = api("state")["goals"][-1]
            assert created["mode"] == "files" and not created.get("team")
            assert not created["web_access"] and not created["auto_switch"]
            print("PASS inline goal, conservative defaults, no execution", flush=True)
            return
        page.fill("#title", "Unsubmitted draft")
        page.fill("#prompt", "Draft stays here")
        page.select_option("#mode", "read")
        page.focus("#prompt")
        page.evaluate("document.querySelector('#prompt').setSelectionRange(1,5)")
        page.emulate_media(color_scheme=opposite)
        expect(html).to_have_attribute("data-theme", opposite)
        expect(page.locator("#prompt")).to_be_focused()
        assert page.locator("#prompt").evaluate("e=>[e.selectionStart,e.selectionEnd]") == [1, 5]
        go("settings")
        status = page.locator("#display-status")
        radios = page.get_by_role("group", name="Theme").get_by_role("radio")
        expect(radios).to_have_count(3)
        expect(radios.nth(0)).to_be_checked()
        radios.nth(0).focus()
        page.keyboard.press("ArrowRight")
        expect(radios.nth(1)).to_be_checked()
        page.keyboard.press("ArrowRight")
        expect(radios.nth(2)).to_be_checked()
        expect(radios.nth(2)).to_be_focused()
        page.emulate_media(color_scheme="light")
        expect(html).to_have_attribute("data-theme", "dark")
        expect(status).to_have_text("Saved in this profile")
        assert api("state")["appearance"]["theme"] == "dark"
        radios.nth(1).check()
        page.emulate_media(color_scheme="dark")
        expect(html).to_have_attribute("data-theme", "light")
        page.locator("#text-size").select_option("large")
        expect(html).to_have_attribute("data-text-size", "large")
        page.locator("#text-size").select_option("larger")
        page.locator("#reduce-motion").check()
        expect(status).to_have_text("Saved in this profile")
        custom = {"mode": "advanced", "theme": "light", "text_size": "larger", "reduce_motion": True}
        assert api("state")["appearance"] == custom
        assert (
            page.locator(".btn").first.evaluate("e=>getComputedStyle(e).transitionDuration") == "0s"
        )
        assert page.evaluate("getComputedStyle(document.documentElement).fontSize") == "20px"
        # A fresh tab reads the profile before loading any workspace data.
        other = browser.new_page(color_scheme="dark", reduced_motion="no-preference")
        other.goto(ep["url"] + "/#token=" + ep["token"])
        expect(other.locator("#title")).to_be_visible()
        expect(other.locator("html")).to_have_attribute("data-theme", "light")
        expect(other.locator("html")).to_have_attribute("data-text-size", "larger")
        other.locator(".nav [data-page=settings]").click()
        other.locator("#reset-appearance").click()
        expect(other.locator("#display-status")).to_have_text("Saved in this profile")
        other.close()
        expect(radios.nth(2)).to_be_checked(timeout=7000)
        radios.nth(0).check()
        expect(html).to_have_attribute("data-theme", "dark")
        page.emulate_media(color_scheme=system, reduced_motion="reduce")
        expect(html).to_have_attribute("data-theme", system)
        expect(page.locator("#reduce-motion")).to_be_disabled()
        expect(page.locator("#reduce-motion")).to_be_checked()
        page.emulate_media(reduced_motion="no-preference")
        expect(page.locator("#reduce-motion")).not_to_be_checked()
        expect(html).to_have_attribute("data-reduce-motion", "false")
        # Unwritable profile. Restore the previous choice and keep the draft.
        page.route(
            "**/api/appearance",
            lambda route: route.fulfill(status=400, json={"error": "fixture save failed"}),
        )
        radios.nth(2).click()
        expect(status).to_contain_text("Previous settings restored")
        expect(radios.nth(0)).to_be_checked()
        page.unroute("**/api/appearance")
        page.locator("#reset-appearance").click()
        expect(status).to_have_text("Saved in this profile")
        assert api("state")["appearance"] == defaults
        radios.nth(0).check()
        expect(status).to_have_text("Saved in this profile")
        go("bridge")
        print(
            "PASS system changes, both overrides, keyboard, rapid updates, larger text, reset, reduced motion, cross-tab sync, save failure and editor selection",
            flush=True,
        )
        expect(page.locator("#title")).to_have_value("Unsubmitted draft")
        expect(page.locator("#prompt")).to_have_value("Draft stays here")
        expect(page.locator("#mode")).to_have_value("read")
        page.locator(".first-run #new-form").evaluate("form=>form.reset()")
        print("PASS launch, authenticated navigation, local resources", flush=True)

        def mock_app(route):
            data = route.request.post_data_json
            assert set(data) <= {"op", "agent", "approved"}
            if data["op"] == "open":
                launches.append(data["agent"])
                if data["agent"] == "chatgpt":
                    route.fulfill(status=400, json={"error": "fixture unavailable"})
                    return
                route.fulfill(json={"status": "Launch requested"})
            else:
                route.fulfill(json={"approval": "fixture", "paths": [str(runner)]})

        page.route("**/api/local-app", mock_app)
        if sys.platform == "darwin":
            page.locator("[data-launch=both]").click()
            expect(page.locator(".launch-result")).to_contain_text("Could not open Codex")
            assert launches == ["claude", "chatgpt"]
        assert not api("state")["goals"]
        go("connections")
        configs = page.locator(".host-guides pre").all_text_contents()
        for agent, cfg in [
            ("claude", json.loads(configs[0])["mcpServers"]["l-bridge"]),
            ("chatgpt", tomllib.loads(configs[1])["mcp_servers"]["l-bridge"]),
        ]:
            assert cfg["args"] == ["--mcp", "--agent", agent, "--data-dir", str(profile)]
            assert Path(cfg["command"]).resolve() == binary
        screenshot("02-connections")
        go("runners")
        expect(page.locator(".error-banner")).to_have_count(0)
        screenshot("06-runners")
        assert not page.locator("input[type=password]").count()
        page.once("dialog", lambda dialog: dialog.dismiss())
        page.locator("[data-provider=claude][data-auth=session]").click()
        expect(page.locator(".key-result")).to_contain_text("Cancelled")
        page.locator("#runner-settings details").first.locator("summary").click()
        for selector in ["#claude-path", "#codex-path"]:
            page.fill(selector, str(runner))
        page.fill("#rounds", "3")
        page.locator("#runner-settings button.btn.dark").click()
        expect(page.locator("#toast")).to_contain_text("Connections saved")
        page.locator("[data-action=runner-check]").first.click()
        expect(page.locator(".connect-card .badge").first).to_have_text("Signed in")
        assert api("state")["settings"]["rounds"] == 3
        if sys.platform == "darwin":
            for agent in ["claude", "chatgpt"]:
                page.locator('[data-setup-agent="' + agent + '"][data-setup-action=login]').click()
                expect(page.locator("#toast")).to_contain_text("Sign-in window finished")
                expect(page.locator("dialog")).not_to_be_visible()
            held.touch()
            page.locator("[data-setup-agent=claude][data-setup-action=login]").click()
            wait_for(lambda: login_pid.exists() and login_pid.stat().st_size)
            child = int(login_pid.read_text())
            page.locator("dialog button").click()
            wait_for(lambda: child_exited(child))
            login_pid.unlink()
            held.unlink()
            print("PASS cancelled sign-in reaped its CLI process", flush=True)
        print(
            "PASS launch mocks, manual JSON/TOML, cancelled key approval, CLI probes and sign-in fixtures",
            flush=True,
        )
        go("bridge")
        page.locator("[data-action=demo]").click()
        expect(page.locator(".demo-banner")).to_be_visible()
        expect(page.locator("#toast")).not_to_have_class("show", timeout=6000)
        screenshot("03-conversation")
        page.focus("#tab-conversation")
        for key, tab in [
            ("ArrowRight", "tasks"),
            ("End", "artifacts"),
            ("Home", "conversation"),
            ("ArrowLeft", "artifacts"),
        ]:
            page.keyboard.press(key)
            expect(page.locator("#tab-" + tab)).to_be_focused()
            expect(page.locator("#goal-view")).to_have_attribute("aria-labelledby", "tab-" + tab)
        page.locator("#tab-tasks").click()
        expect(page.locator(".task")).to_have_count(3)
        screenshot("04-task-board")
        assert api("state")["goals"][0]["demo"]
        page.locator("header [data-action=new]").click()
        expect(page.locator("#title")).to_be_focused()
        page.fill("#title", "Review search behavior")
        page.fill("#prompt", "Improve keyboard navigation.")
        page.select_option("#mode", "read")
        page.fill("#limit", "75")
        page.check("#new-form [name=web_access]")
        page.check("#new-form [name=auto_switch]")
        page.locator("#new-form [data-help=access]").click()
        page.keyboard.press("Escape")
        expect(page.locator("#new-form [name=web_access]")).to_be_checked()
        expect(page.locator("#new-form [name=auto_switch]")).to_be_checked()
        expect(page.locator("#mode")).to_have_value("read")
        text = "Keep focus in the search field when results update. Test 資料 and spaces."
        file = workspace / "Acceptance 資料.txt"
        file.write_text(text)
        with page.expect_file_chooser() as fc:
            page.locator("#open-text").click()
        fc.value.set_files(file)
        prompt = page.locator("#prompt")
        full = "Improve keyboard navigation.\n\n" + text
        expect(prompt).to_have_value(full)
        feedback = page.locator("#input-feedback")
        drop(".input-drop", [[file.name, text]])
        expect(feedback).to_contain_text("already")
        page.fill("#prompt", "Improve keyboard navigation.")
        drop("#prompt", [[file.name, text]])
        expect(prompt).to_have_value(full)
        page.locator("#goal-file").set_input_files(file)
        expect(feedback).to_contain_text("already")
        page.locator("#goal-file").dispatch_event("cancel")
        expect(feedback).to_contain_text("cancelled")
        for files, warning in [
            ([["bad", "\0"]], "UTF-8"),
            ([["a", "one"], ["b", "two"]], "one text file"),
            ([[".env", "ignore"]], "non-hidden"),
            ([["extra", "Z" * 32001]], "32,000"),
        ]:
            drop(".input-drop", files)
            expect(feedback).to_contain_text(warning)
            expect(prompt).to_have_value(full)
        drop("#root", [["folder", ""]], folder=True)
        expect(feedback).to_contain_text("Browse")
        drop("#root", path=str(file))
        expect(feedback).to_contain_text("accessible folder")
        drop("#root", path=str(workspace))
        expect(page.locator("#root")).to_have_value(str(workspace))
        drop("#root", path=str(workspace))
        expect(feedback).to_contain_text("already selected")

        waiting_for_picker = []

        def cancel(route):
            if route.request.post_data_json.get("browse"):
                waiting_for_picker.append(route)
            else:
                route.continue_()

        page.route("**/api/workspace-input", cancel)
        page.locator("#browse-folder").click()
        expect(page.locator("#browse-folder")).to_be_disabled()
        expect(page.locator("#open-text")).to_be_disabled()
        expect(feedback).to_contain_text("system dialog")
        assert len(waiting_for_picker) == 1
        waiting_for_picker.pop().fulfill(json={"cancelled": True})
        expect(page.locator("#browse-folder")).to_be_enabled()
        expect(feedback).to_contain_text("cancelled")
        expect(page.locator("#root")).to_have_value(str(workspace))
        page.unroute("**/api/workspace-input", cancel)
        page.route(
            "**/api/workspace-input", lambda route: route.fulfill(json={"path": str(workspace)})
        )
        page.fill("#root", "")
        page.locator("#browse-folder").click()
        expect(page.locator("#root")).to_have_value(str(workspace))
        expect(page.locator("#limit")).to_have_value("75")
        expect(prompt).to_have_value(full)
        assert len(api("state")["goals"]) == 1
        screenshot("05-review")
        page.locator("#new-form .btn.dark").click()
        expect(page.locator("#compose")).to_be_visible()
        goal = api("state")["goals"][-1]
        assert goal["prompt"] == full and goal["mode"] == "read" and goal["limit"] == 75
        assert goal["auto_switch"] and goal["web_access"] and not goal.get("team")
        assert Path(goal["root"]) == workspace.resolve()
        print(
            "PASS keyboard tabs, help restoration, open/drop parity, invalid and duplicate inputs, Browse mocks, permissions",
            flush=True,
        )
        gid = goal["id"]
        compose = page.locator("#compose")
        if options.local_model:
            before = api("state")["goals"][-1]["messages"]
            page.locator("[data-action=local-model]").click()
            if options.local_server == "builtin":
                assert initial["offline_review"]
                expect(page.locator("#model-service")).to_have_value("builtin")
                expect(page.locator("#list-models")).to_be_hidden()
                expect(page.locator("#model-name")).to_have_value(options.local_model)
                expect(page.locator("#local-send")).to_be_enabled()
                page.fill("#local-question", "字" * 2200)
                expect(page.locator("#local-send")).to_be_disabled()
                expect(page.locator("#local-status")).to_contain_text("6,500")
                model_pid = start_builtin_check(page)
                page.locator("#local-cancel").click()
                wait_for(lambda: child_exited(model_pid))
                wait_for(lambda: not api("state")["busy"])
                assert api("state")["goals"][-1]["messages"] == before
                page.locator("[data-action=local-model]").click()
                print(
                    "PASS offline size limit, private child, cancellation, no message sent",
                    flush=True,
                )
            else:
                page.select_option("#model-service", options.local_server)
                page.locator("#list-models").click()
                expect(page.locator("#model-name")).to_be_enabled()
            if options.local_server == "lmstudio":
                names = page.locator("#model-name option").all_text_contents()
                assert not any(x.startswith("text-embedding-") for x in names)
            if options.local_server != "builtin":
                page.select_option("#model-name", options.local_model)
            expect(page.locator("#model-name")).to_have_value(options.local_model)
            page.fill(
                "#local-question",
                "Write one short acceptance test. Escape in search must restore the original cursor position in the editor. Start with Press Escape.",
            )
            page.locator("#local-send").click()
            expect(page.locator("#local-answer")).to_be_visible(timeout=115000)
            assert page.locator(".model-reply").inner_text().strip()
            assert api("state")["goals"][-1]["messages"] == before
            if options.local_server == "builtin":
                assert not active_review()
            screenshot("07-local-review")
            page.locator("#local-insert").click()
            expect(compose).to_have_value(__import__("re").compile("Local review"))
            assert api("state")["goals"][-1]["messages"] == before
            print(
                "PASS real local model discovery, generation, private preview, unsent handoff",
                flush=True,
            )
        compose.fill("Keep this draft.")
        page.evaluate("document.querySelector('#compose').setSelectionRange(3,7)")
        page.emulate_media(color_scheme=opposite)
        expect(html).to_have_attribute("data-theme", opposite)
        api("message", {"goal_id": gid, "body": "Polling fixture"})
        expect(page.locator(".feed")).to_contain_text("Polling fixture", timeout=7500)
        expect(compose).to_be_focused()
        assert compose.evaluate("e=>[e.selectionStart,e.selectionEnd]") == [3, 7]
        page.emulate_media(color_scheme=system)
        page.reload()
        expect(compose).to_have_value("Keep this draft.")
        compose.focus()
        page.keyboard.press("Control+Enter")
        expect(page.locator(".feed")).to_contain_text("Keep this draft.")
        expect(compose).to_be_focused()
        go("settings")
        screenshot("08-settings")
        page.fill("#settings-form [name=limit]", "95")
        page.locator("#text-size").select_option("large")
        expect(status).to_have_text("Saved in this profile")
        page.locator("#reset-appearance").click()
        expect(status).to_have_text("Saved in this profile")
        page.locator("#help-toggle").click()
        expect(page.locator("#settings-form [name=limit]")).to_have_value("95")
        page.locator("#settings-form .btn.dark").click()
        expect(page.locator("#toast")).to_contain_text("Workspace settings saved")
        assert api("state")["goals"][-1]["limit"] == 95
        go("bridge")
        expect(page.locator("#team-mode")).to_have_value("together")
        expect(page.locator("#mode-description")).to_contain_text("parallel")
        page.locator("[data-action=team-start]").click()
        expect(page.locator("[data-action=team-stop]")).to_be_visible()
        wait_for(
            lambda: all(
                a["status"] == "running"
                for a in api("state")["goals"][-1]["team"]["agents"].values()
            )
        )
        expect(
            page.locator(".agent-status").filter(has_text="Running from L-Bridge")
        ).to_have_count(2, timeout=8000)
        screenshot("09-running")
        run = api("state")["goals"][-1]["team"]
        api("appearance", {"theme": opposite})
        expect(html).to_have_attribute("data-theme", opposite, timeout=7000)
        again = api("state")["goals"][-1]["team"]
        assert run["id"] == again["id"] and again["status"] == "running"
        api("appearance", {"theme": "system"})
        expect(html).to_have_attribute("data-theme", system, timeout=7000)
        page.locator("[data-action=team-stop]").click()
        wait_for(lambda: not api("state")["busy"])
        expect(page.locator("[data-action=team-continue]")).to_be_visible()
        assert api("state")["goals"][-1]["team"]["status"] == "stopped"
        screenshot("10-stopped")
        page.locator("#team-mode").select_option("chatgpt")
        expect(page.locator("#mode-description")).to_contain_text("Codex goes first")
        assert not api("state")["busy"]
        page.locator("[data-action=team-continue]").click()
        expect(page.locator(".agent-status").filter(has_text="Waiting for the first agent")).to_have_count(1)
        expect(page.locator(".agent-status").filter(has_text="Running from L-Bridge")).to_have_count(1)
        ordered = api("state")["goals"][-1]["team"]
        assert ordered["style"] == "crosscheck" and ordered["starter"] == "chatgpt"
        expect(page.locator(".run-mode")).to_contain_text("Cross-check · Codex first")
        page.locator(".run-history summary").click()
        expect(page.locator(".run-history section").first).to_contain_text("Work together · Stopped")
        screenshot("10-ordered")
        page.locator("[data-action=team-stop]").click()
        wait_for(lambda: not api("state")["busy"])
        expect(page.locator("#team-mode")).to_have_value("chatgpt")
        page.locator("#team-mode").select_option("together")
        expect(page.locator(".run-mode")).to_contain_text("Cross-check · Codex first")
        assert not api("state")["busy"]
        print("PASS Work together, Cross-check order, Continue, queue cancellation and mode history")
        with page.expect_download() as download:
            page.locator("[data-action=export]").click()
        exported = json.loads(download.value.path().read_text())
        assert exported["id"] == gid and ep["token"] not in json.dumps(exported)
        assert "appearance" not in exported
        assert exported["team"]["style"] == "crosscheck"
        assert exported["run_history"][-1]["style"] == "together"
        go("settings")
        page.locator("#text-size").select_option("larger")
        expect(status).to_have_text("Saved in this profile")
        for width in [1024, 800, 700, 390, 320]:
            page.set_viewport_size({"width": width, "height": 810})
            for view in ["runners", "connections", "settings", "bridge"]:
                go(view)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (
                    width,
                    view,
                )
        go("settings")
        page.locator("#reset-appearance").click()
        expect(status).to_have_text("Saved in this profile")
        assert not errors, errors
        if issues:
            print(json.dumps(issues, indent=2))
            raise AssertionError("Accessibility violations")
        go("settings")
        if sys.platform == "darwin":
            # Start pending work from a second dashboard and shut down from this one.
            held.touch()
            second = browser.new_page()
            second.goto(ep["url"] + "/#token=" + ep["token"])
            expect(second.locator("#compose")).to_be_visible()
            if options.local_model and options.local_server == "builtin":
                second.locator("[data-action=local-model]").click()
                child = start_builtin_check(second)
            else:
                second.locator(".nav [data-page=runners]").click()
                second.locator("[data-setup-agent=claude][data-setup-action=login]").click()
                wait_for(lambda: login_pid.exists() and login_pid.stat().st_size)
                child = int(login_pid.read_text())
        page.once("dialog", lambda dialog: dialog.accept())
        page.locator("[data-action=shutdown]").click()
        wait_for(lambda: not endpoint.exists())
        if sys.platform == "darwin":
            wait_for(lambda: child_exited(child))
            second.close()
            kind = (
                "offline model"
                if options.local_model and options.local_server == "builtin"
                else "sign-in"
            )
            print("PASS shutdown reaped pending", kind, "from another tab", flush=True)
        saved = json.loads((profile / "state.json").read_text())
        assert saved["goals"][-1]["limit"] == 95 and saved["settings"]["rounds"] == 3
        print(
            "PASS poll focus/selection, reload, send, settings, Start/Stop fixtures, export, resize, clean shutdown",
            flush=True,
        )
        print("PASS", initial["version"], initial["commit"], flush=True)
    finally:
        if endpoint.exists():
            subprocess.run(
                [binary, "--stop", "--data-dir", profile], capture_output=True, timeout=14
            )
        if process is not None:
            process.wait(timeout=6)


if __name__ == "__main__":
    if os.name == "nt":
        raise SystemExit(
            "Run this POSIX fixture harness on macOS. Windows requires its own runtime verification."
        )
    parser = argparse.ArgumentParser()
    parser.add_argument("entry", type=Path)
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument(
        "--inline", action="store_true", help="Test the first goal in a separate clean profile"
    )
    parser.add_argument("--axe", type=Path)
    parser.add_argument("--color-scheme", choices=["light", "dark"], default="light")
    parser.add_argument("--browser", choices=["chrome", "chromium", "webkit", "firefox"], default="chrome")
    parser.add_argument(
        "--local-server", choices=["llamacpp", "lmstudio", "ollama", "builtin"], default="llamacpp"
    )
    parser.add_argument(
        "--local-model", help="Optional test model already loaded on the selected local server"
    )
    options = parser.parse_args()
    with (
        tempfile.TemporaryDirectory(prefix="L-Bridge review ", dir="/tmp") as temp,
        sync_playwright() as pw,
    ):
        if options.browser == "chrome":
            browser = pw.chromium.launch(channel="chrome", headless=True)
        else:
            browser = getattr(pw, options.browser).launch(headless=True)
        print(
            "GUI",
            options.browser,
            browser.version,
            options.local_server if options.local_model else "",
            flush=True,
        )
        try:
            exercise(options, Path(temp), browser)
        finally:
            browser.close()
