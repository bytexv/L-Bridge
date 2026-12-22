"""Exercise the packaged UI in disposable profiles with fake audio and projects."""

import argparse, base64, contextlib, json, os, subprocess, tempfile, time
from pathlib import Path
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright, expect


@contextlib.contextmanager
def bridge(exe, root):
    profile = root / "Sample profile"
    workspace = root / "Studio café 日本"
    workspace.mkdir()
    endpoint = profile / "endpoint.json"
    p = subprocess.Popen(
        [exe, "--serve", "--data-dir", profile, "--port", "0"],
        env={"HOME": str(root), "PATH": "/usr/bin:/bin", "LBRIDGE_HOME": str(profile)},
        stdout=subprocess.DEVNULL,
    )
    try:
        for _ in range(200):
            if endpoint.exists():
                break
            if p.poll() is not None:
                raise AssertionError("App did not start")
            time.sleep(0.05)
        ep = json.loads(endpoint.read_text())

        def api(route, body=None):
            req = Request(
                ep["url"] + ("/rpc" if route == "rpc" else "/api/" + route),
                data=json.dumps(body).encode() if body is not None else None,
                headers={"Authorization": "Bearer " + ep["token"], "Content-Type": "application/json"},
            )
            with urlopen(req, timeout=10) as result:
                return json.load(result)

        yield api, ep, workspace
    finally:
        if p.poll() is None:
            p.terminate()
        p.wait(timeout=10)


def audio_fixture(page, sample):
    # In-memory track. Neither the browser nor the app opens a device.
    page.evaluate(
        """data=>{
      const pcm=new Float32Array(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer);
      window.playClip=()=>{
          const source=window.testContext.createBufferSource();
          const wave=testContext.createBuffer(1,pcm.length,16000);
          wave.copyToChannel(pcm,0);
          source.buffer=wave;
          source.connect(window.testSink);
          source.start();
          return wave.duration;
      };
      Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async ()=>{
         if(window.rejectMic) throw new DOMException('no','NotAllowedError');
         if(window.testContext)await window.testContext.close();
         window.testContext=new AudioContext();
         await testContext.resume();
         window.testSink=testContext.createMediaStreamDestination();
         return testSink.stream;
      }}});
    }""",
        base64.b64encode(sample.read_bytes() if sample else bytes(2048)).decode(),
    )


def check_voice(page, api, options, capture):
    audio_fixture(page, options.audio)
    box = page.locator("[data-voice=prompt]")
    text = page.locator("#prompt")
    text.fill("Please leave the layout alone.")
    text.evaluate("(t)=>t.setSelectionRange(7,7)")
    mic = box.locator("[data-mic]")
    page.evaluate("window.rejectMic=true")
    mic.click()
    expect(box).to_contain_text("denied")
    page.evaluate("window.rejectMic=false")
    mic.click()
    expect(mic).to_have_text("Finish", timeout=10000)
    page.keyboard.press("Escape")
    expect(box).to_contain_text("discarded")
    expect(text).to_have_value("Please leave the layout alone.")
    assert page.evaluate("testSink.stream.getTracks()[0].readyState") == "ended"
    if options.audio:
        mic.click()
        expect(mic).to_have_text("Finish", timeout=10000)
        expect(box).to_contain_text("s left", timeout=35000)
        duration = page.evaluate("window.playClip()")
        page.wait_for_timeout(int(duration * 1000) + 500)
        capture(page, "dictation")
        mic.click()
        expect(box).to_contain_text("Added to draft", timeout=20000)
        result = text.input_value().lower()
        assert "button" in result and "page" in result and result.endswith("leave the layout alone."), (
            result
        )
        assert page.evaluate("testSink.stream.getTracks()[0].readyState") == "ended"
        print("PASS offline speech into selection, synthetic English input, stopped track", flush=True)
    assert not api("state")["goals"]
    print("PASS denied microphone, Escape, no submission", flush=True)


def exercise(pw, options, root):
    browser = pw.webkit.launch() if options.browser == "webkit" else pw.chromium.launch(channel="chrome" if options.browser == "chrome" else None)
    errors = []
    violations = []
    with bridge(options.entry.resolve(), root) as (api, ep, workspace):
        ctx = browser.new_context(viewport={"width": 1320, "height": 1010}, color_scheme="light")

        def watch(p):
            p.on("pageerror", lambda e: errors.append(str(e)[:180]))
            p.on(
                "console",
                lambda e: print("browser:", e.text[:140], flush=True) if e.type == "error" else None,
            )

        ctx.on("page", watch)
        ctx.on(
            "request",
            lambda req: (
                errors.append("unexpected external request")
                if not req.url.startswith((ep["url"] + "/", "data:", "blob:"))
                else None
            ),
        )

        def capture(p, name):
            p.evaluate("async()=>{await document.fonts.ready}")
            if options.screenshots:
                options.screenshots.mkdir(parents=True, exist_ok=True)
                p.screenshot(path=options.screenshots / (name + ".png"))
            if options.axe:
                if not p.evaluate("typeof window.axe==='object'"):
                    p.evaluate(options.axe.read_text())
                hits = p.evaluate("""async()=> (await axe.run(document,{runOnly:{type:'tag',
                  values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations
                  .map(v=>[v.id,v.nodes.slice(0,3).map(n=>[n.target,n.failureSummary])])""")
                if hits:
                    violations.append((name, hits))

        page = ctx.new_page()
        page.set_default_timeout(7000)
        page.goto(ep["url"] + "/#token=" + ep["token"])
        page.locator("[data-interface=advanced]").click()
        expect(page.locator("#prompt")).to_be_visible()
        page.wait_for_function("document.querySelector('#service-status')?.innerText.includes('running')")
        assert "#" not in page.url
        check_voice(page, api, options, capture)
        check_studio(page, api, workspace, capture, options)
        check_workspace(page, api, workspace, capture)
        assert not violations, str(violations)[:1200]
        assert not errors, str(errors)[:640]
        browser.close()
        print("PASS", options.browser, "offline UI, no script errors or third-party requests", flush=True)


def check_workspace(page, api, workspace, capture):
    # Use only this disposable profile and its own files. No installed CLIs,
    # account login, OS file opening or screen capture.
    locator = page.locator
    project = workspace / "Fixture"
    project.mkdir()
    gid = api("create", {"title": "Trail notes", "mode": "files", "root": str(project),
                         "prompt": "Create a route and add departure times."})["id"]

    def call(agent, operation, **args):
        return api("rpc", {"name": "bridge_" + operation, "agent": agent, "arguments": {"goal_id": gid, **args}})

    for agent, role in [("claude","Route planner"), ("chatgpt","Scheduler")]:
        call(agent, "join", role=role)
    file = "Trip 日本/guide.md"
    notes = "".join(f"Route note {i}\n" for i in range(18))
    content = "# Route\nAt the park\nTake water.\n" + notes
    first = call("claude", "files", op="write", path=file, content=content, expected_hash="")
    call("claude", "send", kind="handoff", body="Add departure times to the route.",
         summary="Route saved. Add departure times.", nonce="route")
    call("chatgpt", "sync")
    task = call("chatgpt","task",op="create",title="Schedule departure")
    call("chatgpt", "task", op="claim",task_id=task["id"])
    locator(".nav [data-page=bridge]").click()
    locator("[data-goal='" + gid + "']").first.click(timeout=14000)
    expect(locator(".handoff-list")).to_contain_text("Included in peer sync")
    expect(locator(".work-claim")).to_contain_text("Schedule departure")
    expect(locator(".bridge-metrics")).to_contain_text("File-capable · Read + write files")
    expect(locator("#team-mode")).to_have_value("together")
    locator("#team-mode").select_option("claude")
    expect(locator("#mode-description")).to_contain_text("Claude goes first")
    assert not api("state")["busy"]
    locator("#team-mode").select_option("together")
    locator(".handoff-list > summary").click()
    capture(page,"handoff")
    with page.context.expect_page() as child:
        locator("[data-open-spc]").click()
    cue = child.value
    cue.set_viewport_size({"width": 412,"height":710})
    cue.locator("#spc-result").click()
    expect(cue.locator("#spc-opened")).to_contain_text(file)
    expect(cue.locator("#spc-preview")).to_have_value(content)
    expect(cue.locator("#spc-preview")).to_be_focused()
    assert cue.locator("#spc-preview").evaluate("""e => e.scrollHeight > e.clientHeight
      && !e.scrollTop && !e.selectionStart && !e.selectionEnd""")
    cue.locator("#spc-prompt").fill("Keep my pending direction")
    text = "# Route\nMeet at 08:00\nTake water.\n<img src=x onerror=alert(1)>\n" + notes
    receipt = call("chatgpt", "files", op="write", path=file, content=text, expected_hash=first["hash"])
    expect(cue.locator("#spc-opened")).to_contain_text("Newer save available", timeout=10000)
    expect(cue.locator("#spc-preview")).to_have_value(content)
    cue.locator("#spc-follow").click()
    expect(cue.locator("#spc-preview")).to_have_value(text, timeout=10000)
    expect(cue.locator("#spc-opened")).to_have_text("Open · " + file)
    expect(cue.locator("#spc-prompt")).to_have_value("Keep my pending direction")
    capture(cue, "cue-result")
    cue.close()
    page.bring_to_front()
    call("chatgpt", "files", op="write", path=file, content=text, expected_hash=receipt["hash"])
    locator(".saved-link").click()
    expect(locator(".saved-file")).to_have_count(1)
    expect(locator(".saved-delta")).to_contain_text("+2 / −1 lines",timeout=10000)
    locator(".saved-file summary").click()
    expect(locator(".saved-file details")).to_contain_text("Created")
    expect(locator(".saved-file details")).to_contain_text("Replaced former line 2")
    capture(page,"saved-files")
    locator(".saved-file [data-preview-path]").click()
    expect(locator(".change-check")).to_contain_text("Matches")
    expect(locator(".file-line.edited")).to_have_count(2)
    expect(locator(".file-line.edited").first).to_contain_text("08:00")
    expect(locator("[data-change-region] option")).to_have_count(2)
    locator("[data-change-region]").select_option("1")
    expect(locator(".file-line[data-anchor]")).to_contain_text("<img src=x")
    locator("[data-change-region]").select_option("0")
    expect(locator(".file-lines img")).to_have_count(0)
    capture(page,"change-preview")
    for width in [320, 420, 800]:
        page.set_viewport_size({"width":width,"height":730})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert locator("#modal").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.set_viewport_size({"width":1320,"height":950})
    page.keyboard.press("Escape")
    (project / file).write_text("A manual edit")
    locator(".saved-file [data-preview-path]").click()
    expect(locator(".change-check")).to_contain_text("Changed on disk")
    expect(locator(".file-line.edited")).to_have_count(0)
    expect(locator(".file-lines")).to_contain_text("A manual edit")
    page.keyboard.press("Escape")
    (project / file).unlink()
    locator(".saved-file [data-preview-path]").click()
    expect(locator(".change-check")).to_contain_text("Preview unavailable")
    expect(locator(".file-lines")).to_have_count(0)
    page.keyboard.press("Escape")
    # Two edits past the first 1,200 lines include a pure deletion. The
    # preview must show its exact position without keeping deleted text.
    lines = [f"Trail section {i}\n" for i in range(1, 1621)]
    prior = call("claude", "files", op="write", path=file, content="".join(lines), expected_hash="")
    lines[1219] = "New route\n"
    del lines[1559]
    updated = call("chatgpt", "files", op="write", path=file, content="".join(lines), expected_hash=prior["hash"])
    expect(locator(".saved-delta")).to_contain_text("+1 / −2 lines", timeout=10000)
    locator(".saved-file [data-preview-path]").click()
    expect(locator(".file-line[data-anchor]")).to_contain_text("New route")
    expect(locator(".file-line")).to_have_count(1200)
    expect(locator("[data-later]")).to_be_disabled()
    locator("[data-earlier]").click()
    expect(locator(".file-line").first).to_contain_text("Trail section 1")
    expect(locator("[data-earlier]")).to_be_disabled()
    expect(locator(".change-pages")).to_contain_text("1–1200 of 1619")
    locator("[data-later]").click()
    expect(locator(".file-line").last).to_contain_text("Trail section 1620")
    expect(locator(".file-lines")).to_be_focused()
    locator("[data-recenter]").click()
    expect(locator(".file-line[data-anchor]")).to_contain_text("New route")
    expect(locator("[data-recenter]")).to_be_hidden()
    locator("[data-change-region]").select_option("1")
    expect(locator(".file-line.removed-before")).to_contain_text("Trail section 1561")
    assert locator(".file-lines").evaluate("e=>e.scrollTop>0")
    assert "Trail section 1560" not in locator(".file-lines").text_content()
    scroll = locator(".file-lines").evaluate("e=>e.scrollTop")
    call("claude", "files", op="write", path=file, content="A newer route.\n", expected_hash=updated["hash"])
    expect(locator(".change-check")).to_contain_text("newer bridge save", timeout=10000)
    expect(locator("[data-change-region]")).to_have_value("1")
    assert locator(".file-lines").evaluate("e=>e.scrollTop") == scroll
    locator("#modal [data-preview-path]").click()
    expect(locator(".file-lines")).to_contain_text("A newer route.")
    expect(locator(".change-check")).to_contain_text("Matches")
    expect(locator("[data-change-region]")).to_have_count(0)
    page.keyboard.press("Escape")
    assert page.evaluate("""()=>workspaceUI.newestFirst(
      {time:'2026-01-10T03:00:00.123456001Z'},
      {time:'2026-01-10T03:00:00.123456999Z'})>0""")
    locator(".nav [data-page=settings]").click()
    locator("#settings-form [name=mode]").select_option("commands")
    expect(locator("[data-access-guide]")).to_contain_text("outside this folder")
    locator("#settings-form [name=mode]").select_option("read")
    expect(locator("[data-access-guide]")).to_contain_text("saves and commands are off")
    # Do not submit settings. Verify advice never changed access by itself.
    assert next(g for g in api("state")["goals"] if g["id"]==gid)["mode"]=="files"
    missing = str(project / "missing-runner")
    api("runner/settings",{"claude":missing,"codex":missing,"rounds":1,"turn_seconds":30,"servers":[]})
    locator(".nav [data-page=bridge]").click()
    locator("[data-action=team-start]").click()
    expect(locator("#modal")).to_contain_text("Team couldn’t start")
    locator("#modal [data-page=runners]").click()
    expect(locator(".setup-path")).to_contain_text("Read + write files")
    locator("[data-action=runner-check]").click()
    expect(locator(".connect-card .badge").first).to_have_text("Setup needed", timeout=12000)
    capture(page, "runner-setup")
    locator(".setup-next [data-goal]").click()
    expect(locator("h1")).to_have_text("Trail notes")
    locator("[data-action=new]").first.click()
    locator("#role-mode").select_option("assigned")
    locator("#role-claude").fill("Designer")
    locator("#role-chatgpt").fill("Builder")
    locator("#mode").select_option("read")
    locator("#new-form [data-help=access]").click()
    page.keyboard.press("Escape")
    expect(locator("#role-claude")).to_be_enabled()
    expect(locator("#role-chatgpt")).to_have_value("Builder")
    expect(locator("[data-access-guide]")).to_contain_text("saves and commands are off")
    page.keyboard.press("Escape")
    print("PASS handoffs, file previews, no-op history, stale/missing files, Cue jump, access and missing runner guidance",flush=True)


def check_studio(page, api, workspace, capture, options):
    page.locator("#prompt").fill("Unsaved draft")
    page.locator("[data-theme-shortcut=dark]").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    expect(page.locator("#prompt")).to_have_value("Unsaved draft")
    page.locator(".quick-guide").click()
    topic = page.locator("#guide-topic")
    expect(topic).to_be_focused()
    topic.select_option(label="Usage graphs")
    expect(page.locator(".guide-body")).to_contain_text("token share")
    topic.select_option(label="Models & limits")
    expect(page.locator(".guide-takeaway")).to_contain_text("Refresh from Codex")
    page.locator("#guide-next").click()
    expect(page.locator(".guide-body")).to_contain_text("Dictate")
    page.locator("#guide-next").press("Enter")
    expect(page.locator("#modal h2")).to_have_text("Point to an exact change")
    capture(page, "topic-dark")
    topic.select_option(label="Dark mode & appearance")
    expect(page.locator(".guide-body")).to_contain_text("Settings → Appearance")
    page.locator("#guide-prev").click()
    expect(page.locator(".guide-takeaway")).to_contain_text("15 minutes")
    page.keyboard.press("Escape")
    expect(page.locator("#modal")).not_to_be_visible()
    expect(page.locator("#prompt")).to_have_value("Unsaved draft")
    print("PASS topic picker, keyboard navigation, dark guide and draft on return", flush=True)
    page.locator(".nav [data-page=models]").click()
    expect(page.locator("#claude-model")).to_be_visible()
    page.locator("#claude-model").select_option("sonnet")
    page.locator("#codex-model").select_option("gpt-6.3-astra")
    page.locator("#save-models").click()
    expect(page.locator("#models-feedback")).to_contain_text("Models saved")
    state = api("state")["settings"]
    assert (state["claude_model"], state["codex_model"]) == ("sonnet", "gpt-6.3-astra")
    capture(page, "choices-dark")
    page.locator("[data-theme-shortcut=light]").click()
    page.locator("#claude-model").select_option("*")
    custom = page.locator("#claude-model-custom")
    expect(custom).to_be_focused()
    custom.fill("claude-version-review")
    page.locator("#save-models").click()
    expect(page.locator("#models-feedback")).to_contain_text("Models saved")
    page.reload()
    expect(page.locator("html")).to_have_attribute("data-theme", "light")
    page.locator(".nav [data-page=models]").click()
    expect(custom).to_have_value("claude-version-review")
    expect(page.locator("#codex-model")).to_have_value("gpt-6.3-astra")
    print(
        "PASS sidebar appearance, draft preservation, independent presets and custom model after reload",
        flush=True,
    )

    for w in (1024, 720, 390, 320):
        page.set_viewport_size({"width": w, "height": 800})
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), w
    page.set_viewport_size({"width": 1320, "height": 1010})
    # Local permission boundary with a disposable folder, no agent processes.
    filename = "header café 🎛.css"
    (workspace / "Design").mkdir()
    target = workspace / "Design" / filename
    original = "/* Preview 🌍 */\nheader {\n  color: #20242a;\n  padding: 8px 12px;\n  border-bottom: 1px solid #eee;\n}\n"
    target.write_bytes(original.replace("\n", "\r\n").encode())
    (workspace / ".hidden").write_text("invisible")
    goal = api(
        "create",
        {
            "title": "Refine the checkout header",
            "prompt": "Make the checkout easier to scan on a phone. Preserve the desktop layout.",
            "root": str(workspace),
            "mode": "read",
        },
    )["id"]

    def call(agent, name, **args):
        return api(
            "rpc", {"name": "bridge_" + name, "agent": agent, "arguments": {"goal_id": goal, **args}}
        )

    for a in ["claude", "chatgpt"]:
        call(a, "join", role="Review the checkout")
    call(
        "claude",
        "send",
        body="I checked the small-screen header. The title and bag count wrap on narrow screens.",
        summary="Checking text wrap on small screens.",
        nonce="1",
    )
    page.locator(".nav [data-page=bridge]").click()
    page.locator("[data-goal='" + goal + "']").click(timeout=12000)
    expect(page.locator("[data-open-spc]")).to_be_visible()
    # Exercise a picker cancellation and frame handoff without inspecting a
    # real display. The native app launch has its own hardware-free smoke.
    page.context.add_init_script("""(()=>{
      window.testPicker=[];
      Object.defineProperty(window,'webkit',{configurable:true,value:{messageHandlers:{spcPreview:{
        postMessage(op){window.testPicker.push(op)}
      }}}});
    })()""")
    with page.context.expect_page() as child:
        page.locator("[data-open-spc]").click()
    spc = child.value
    spc.set_default_timeout(7000)
    spc.set_viewport_size({"width": 468, "height": 728})
    preview = spc.locator("#spc-preview")
    expect(preview).to_have_value(
        "I checked the small-screen header. The title and bag count wrap on narrow screens."
    )
    assert "#" not in spc.url
    spc.locator("#spc-files").click()
    expect(spc.locator("#spc-folder")).not_to_contain_text(".hidden")
    spc.locator("#spc-folder button").filter(has_text="Design/").click()
    spc.locator("#spc-folder button").filter(has_text=filename).click()
    expect(preview).to_have_value(original)

    def pin():
        preview.evaluate("""x=>{x.focus();let i=x.value.indexOf("padding");
          x.setSelectionRange(i,x.value.indexOf(";",i)+1)}""")
        expect(spc.locator("#spc-chosen")).to_contain_text("Line 4")

    pin()
    draft = spc.locator("#spc-prompt")
    draft.fill("Increase the vertical padding to twelve pixels. Keep the horizontal spacing.")
    call(
        "chatgpt",
        "send",
        body="The layout now fits on a narrow display.",
        summary="Reviewing spacing on the header.",
        nonce="2",
    )
    expect(spc.locator("#spc-activity")).to_contain_text("Reviewing spacing")
    expect(draft).to_be_focused()
    expect(preview).to_have_value(original)
    capture(spc, "spc-text")
    target.write_text(original.replace("#20242a", "#112233"))
    count = len(api("state")["goals"][0]["messages"])
    send = spc.locator("#spc-send")
    send.click()
    expect(spc.locator("#spc-status")).to_contain_text("changed")
    expect(draft).to_have_value(
        "Increase the vertical padding to twelve pixels. Keep the horizontal spacing."
    )
    assert len(api("state")["goals"][0]["messages"]) == count
    spc.locator("#spc-refresh").click()
    expect(preview).to_have_value(target.read_text())
    pin()
    send.click()
    expect(draft).to_have_value("")
    expect(spc.locator("#spc-chosen")).to_be_hidden()
    saved = api("state")["goals"][0]
    last = saved["messages"][-1]
    assert last["agent"] == "you" and last["kind"] == "direction"
    assert (
        "padding: 8px 12px;" in last["body"]
        and "line 4" in last["body"]
        and "#112233" not in last["body"]
    )
    assert "team" not in saved and saved["mode"] == "read"
    print(
        "PASS SPC follow, file browser, Unicode / CRLF selection, concurrent updates, stale text rejected, scoped delivery",
        flush=True,
    )

    spc.locator("[data-spc-view=visual]").click()
    png = spc.evaluate("""()=>{
        const c=document.createElement('canvas');c.width=920;c.height=484;
        const p=c.getContext('2d');
        p.fillStyle='#f7f3e9';p.fillRect(0,0,920,484);
        p.fillStyle='#164c46';p.fillRect(0,0,920,90);
        p.fillStyle='#fff';p.font='bold 30px system-ui';p.fillText('LAKESIDE   /   MARKET',42,57);
        p.font='22px system-ui';p.fillText('Bag   (2)',780,54);
        p.fillStyle='#193829';p.font='bold 46px Georgia';p.fillText('Your order',50,178);
        p.font='26px system-ui';p.fillText('Delivery',50,260);
        p.fillText('22 Maple Lane',50,310);
        p.fillStyle='#f8bd62';p.beginPath();p.roundRect(594,334,272,90,14);p.fill();
        p.fillStyle='#302519';p.font='bold 27px system-ui';p.fillText('Pay now    →',640,389);
        return c.toDataURL().split(',')[1]
    }""")
    live = spc.locator("#spc-live")
    live.click()
    assert spc.evaluate("testPicker.at(-1)") == "start"
    spc.evaluate("steering.frame(null)")
    expect(spc.locator("#spc-screen-note")).to_contain_text("ended")
    live.click()
    spc.evaluate("data=>steering.frame(data)", png)
    expect(live).to_have_text("Stop preview")
    spc.keyboard.press("Escape")
    expect(spc.locator("#spc-frame")).to_be_hidden()
    assert spc.evaluate("testPicker.join(',')") == "start,stop,start,stop"
    live.click()
    spc.evaluate("data=>steering.frame(data)", png)
    expect(live).to_have_text("Stop preview")
    spc.locator("#spc-frame").click()
    expect(spc.locator("#spc-crop")).to_be_visible()
    assert spc.evaluate("testPicker.at(-1)") == "stop"
    spc.locator("#spc-clear-screen").click()
    expect(spc.locator("#spc-crop")).to_be_hidden()
    print("PASS simulated native picker cancel, stop, live frame, freeze and clear", flush=True)
    spc.locator("#spc-image-file").set_input_files(
        {"name": "Review.png", "mimeType": "image/png", "buffer": base64.b64decode(png)}
    )
    frame = spc.locator("#spc-frame")
    expect(frame).to_be_visible()
    frame.focus()
    spc.keyboard.press("ArrowRight")
    spc.keyboard.press("Shift+ArrowDown")
    spc.keyboard.press("Enter")
    crop = spc.locator("#spc-crop")
    expect(crop).to_be_visible()
    spc.locator("#spc-uncrop").click()
    rect = frame.bounding_box()
    spc.mouse.move(rect["x"] + 0.62 * rect["width"], rect["y"] + 0.63 * rect["height"])
    spc.mouse.down()
    spc.mouse.move(rect["x"] + 0.96 * rect["width"], rect["y"] + 0.94 * rect["height"], steps=5)
    spc.mouse.up()
    expect(crop).to_be_visible()
    assert crop.locator("canvas").evaluate("canvas=>canvas.width<=330&&canvas.height<=160")
    draft.fill("Use the same green as the header for this button. Keep the arrow.")
    count = len(api("state")["goals"][0]["messages"])
    send.click()
    expect(spc.locator("#spc-status")).to_contain_text("Confirm")
    assert count == len(api("state")["goals"][0]["messages"])
    spc.locator("#spc-share-crop").check()
    spc.set_viewport_size({"width": 468, "height": 845})
    spc.evaluate("scrollTo(0,0)")
    expect(spc.locator("#spc-chosen")).to_be_hidden()
    capture(spc, "spc-screen")
    send.click()
    expect(draft).to_have_value("")
    result = api("state")
    msg = result["goals"][0]["messages"][-1]["body"]
    assert "Selected reference" not in msg and "padding" not in msg
    key = msg.split("op=selection path=")[1].split()[0]
    assert len(key) == 32 and png[:100] not in json.dumps(result)
    shared = call("claude", "files", op="selection", path=key)["mcp_result"]["content"][0]
    assert shared["type"] == "image" and shared["mimeType"] == "image/jpeg"
    assert shared["data"][:64] not in json.dumps(api("state"))
    # Use the packaged adapter over stdio, just as desktop hosts do.
    proc = subprocess.Popen(
        [
            options.entry.resolve(),
            "--mcp",
            "--agent",
            "chatgpt",
            "--data-dir",
            workspace.parent / "Sample profile",
        ],
        env={"HOME": str(workspace.parent), "PATH": "/usr/bin:/bin"},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    try:

        def rpc(seq, method, params):
            proc.stdin.write(
                json.dumps(
                    dict(jsonrpc="2.0", method=method, params=params, **({"id": seq} if seq else {}))
                )
                + "\n"
            )
            proc.stdin.flush()
            if seq:
                return json.loads(proc.stdout.readline())["result"]

        rpc(
            1,
            "initialize",
            dict(
                protocolVersion="2025-06-18", clientInfo=dict(name="test", version="1"), capabilities={}
            ),
        )
        rpc(None, "notifications/initialized", {})
        reply = rpc(
            2,
            "tools/call",
            {"name": "bridge_files", "arguments": {"goal_id": goal, "op": "selection", "path": key}},
        )
        assert reply["content"] == [shared]
    finally:
        proc.stdin.close()
        proc.wait(timeout=5)
    spc.locator("#spc-history button").click()
    expect(spc.locator("#spc-history button")).to_have_count(0)
    from urllib.error import HTTPError

    try:
        call("claude", "files", op="selection", path=key)
        raise AssertionError("Revoked crop still available")
    except HTTPError as e:
        assert e.code == 400
    for w in (425, 360, 320):
        spc.set_viewport_size({"width": w, "height": 635})
        assert spc.evaluate("document.documentElement.scrollWidth<=innerWidth"), w
    print(
        "PASS image keyboard and pointer selection, explicit approval, native MCP image structure, revoke, no persisted pixels, narrow widths",
        flush=True,
    )
    assert target.read_text() == original.replace("#20242a", "#112233")
    spc.locator("#spc-close").click()
    page.bring_to_front()

    # Synthetic agent streams test attribution through the same settings,
    # process launch, polling and rendering used by Start Team.
    import shlex, sys

    runner = workspace.parent / "Fixture runner"
    runner.write_text(
        "#!"
        + sys.executable
        + "\n"
        + r"""
import json,sys,time
from pathlib import Path
now=int(time.time())
def send(**kwargs): print(json.dumps(kwargs),flush=True)
if "app-server" in sys.argv:
    for line in sys.stdin:
        msg=json.loads(line)
        method=msg["method"]
        if method=="initialized":continue
        if method=="initialize":
            if Path(__file__).with_name("delay").exists():time.sleep(30)
            result={}
        elif method=="account/rateLimits/read":
            result={"rateLimits":{"primary":{"usedPercent":36,"windowDurationMins":300,"resetsAt":now+9000},
              "secondary":{"usedPercent":61,"windowDurationMins":10080,"resetsAt":now+212000}}}
        elif method=="account/usage/read":
            result={"summary":{"lifetimeTokens":843592,"unused":"never-forward-this"}}
        elif method=="model/list":
            result={"data":[{"id":"gpt-6.3-astra"},{"model":"gpt-6.2-sol"},{"id":"hidden-id","hidden":True}]}
        else:raise AssertionError("unexpected command")
        send(id=msg["id"],result=result)
    raise SystemExit
sys.stdin.read()
model=sys.argv[sys.argv.index("--model")+1]
if "--mcp-config" in sys.argv:
    assert model=="sonnet"
    send(type="system",subtype="init",model="claude-sonnet")
    send(type="rate_limit_event",rate_limit_info={"rateLimitType":"five_hour","status":"allowed","utilization":.28,"resetsAt":now+9800})
    send(type="result",subtype="success",is_error=False,result="Verified the heading.",usage={"input_tokens":3200,"output_tokens":196,"cache_creation_input_tokens":100,"cache_read_input_tokens":900})
else:
    assert model=="gpt-6.3-astra"
    send(type="turn.started",model=model)
    send(type="item.completed",item={"type":"agent_message","text":"Checked keyboard focus."})
    send(type="turn.completed",usage={"input_tokens":6820,"output_tokens":381,"cached_input_tokens":4600})
"""
    )
    runner.chmod(0o700)
    page.locator(".nav [data-page=models]").click()
    page.locator("#claude-model").select_option("sonnet")
    page.locator("#save-models").click()
    expect(page.locator("#models-feedback")).to_contain_text("Models saved")
    api(
        "runner/settings",
        {"claude": str(runner), "codex": str(runner), "rounds": 1, "turn_seconds": 30, "servers": []},
    )
    page.locator(".nav [data-page=bridge]").click()
    page.locator("[data-action=team-start]").click()
    expect(page.locator("[data-agent-usage=claude]")).to_contain_text("28% used", timeout=12500)
    expect(page.locator("[data-agent-usage=claude]")).to_contain_text("4,396 run tokens")
    expect(page.locator("[data-agent-usage=chatgpt]")).to_contain_text("7,201 run tokens")
    page.locator("[data-model-focus=chatgpt]").click()
    expect(page.locator("#codex-model")).to_be_focused()
    refresh = page.locator("[data-refresh-meter]")
    delay = runner.with_name("delay")
    delay.touch()
    refresh.click()
    expect(refresh).to_have_text("Cancel check")
    refresh.click()
    expect(page.locator("#usage-feedback")).to_contain_text("cancelled", timeout=12000)
    delay.unlink()
    refresh.click()
    expect(page.locator("#usage-feedback")).to_contain_text("2 models")
    expect(page.locator("#codex-model option")).to_have_count(4)
    assert "never-forward-this" not in json.dumps(api("state"))
    expect(page.locator("[data-usage-agent=chatgpt]")).to_contain_text("61% used")
    expect(page.locator("[data-usage-agent=chatgpt]")).to_contain_text("843,592")
    expect(page.locator("[data-token-agent=chatgpt]")).to_contain_text("4,600")
    expect(page.locator("[data-token-agent=claude]")).to_contain_text("4,200")
    page.locator("[data-claude-meter]").click()
    page.locator("#meter-prepare").click()
    command = page.locator("#meter-command")
    expect(command).to_be_visible()
    line = shlex.split(command.input_value())
    assert line[:2] == [str(runner), "--settings"]
    config = Path(line[2])
    helper = shlex.split(json.loads(config.read_text())["statusLine"]["command"])
    assert Path(helper[0]).samefile(options.entry) and helper[3] == "--claude-meter"
    incoming = {
        "session_id": "never-in-summary",
        "rate_limits": {
            "five_hour": {"used_percentage": 31, "resets_at": int(time.time()) + 7200},
            "seven_day": {"used_percentage": 45, "resets_at": int(time.time()) + 168000},
        },
    }
    text = subprocess.check_output(
        helper,
        input=json.dumps(incoming).encode(),
        timeout=6,
        env={"HOME": str(workspace.parent), "PATH": "/usr/bin:/bin"},
    )
    assert b"31.0%" in text and b"never-in-summary" not in text
    page.locator("#modal [data-action=close]").click()
    expect(page.locator("[data-usage-agent=claude]")).to_contain_text("45% used")
    expect(page.locator("[data-usage-agent=claude]")).not_to_contain_text("61% used")
    page.set_viewport_size({"width": 1376, "height": 1236})
    page.evaluate("scrollTo(0,0)")
    capture(page, "models-usage")
    page.locator("[data-theme-shortcut=dark]").click()
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")
    capture(page, "models-usage-dark")
    page.locator("[data-claude-meter]").click()
    page.locator("#meter-off").click()
    expect(page.locator("[data-claude-meter]")).to_contain_text("Connect")
    assert not config.exists() and not api("state")["claude_meter"]
    assert "claude" not in api("state")["account_usage"]
    assert "account_usage" not in api("export?goal=" + goal)
    print(
        "PASS different plan meters and token counts, app-server cancel/retry, status-line connection and removal",
        flush=True,
    )


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("entry", type=Path)
    ap.add_argument("--screenshots", type=Path)
    ap.add_argument("--axe", type=Path)
    ap.add_argument("--browser", choices=["chrome", "chromium", "webkit"], default="chrome")
    ap.add_argument(
        "--audio",
        type=Path,
        help="Optional synthetic 16 kHz mono float32 LE clip with 'button' and 'page'",
    )
    args = ap.parse_args()
    if os.name == "nt":
        raise SystemExit("Run this isolated UI harness on macOS")
    with tempfile.TemporaryDirectory(prefix="LB Studio ", dir="/tmp") as tmp, sync_playwright() as pw:
        exercise(pw, args, Path(tmp))
