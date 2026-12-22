"""Exercise Easy, Cue, roles and request accounting with disposable runners.

Use a POSIX host, a local build and Playwright. The fake CLIs and synthetic
microphone don't use real accounts, system audio, provider keys or user files.
"""

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from studio_smoke import audio_fixture, bridge

RUNNER = r"""
import json,sys,time
from pathlib import Path
here=Path(__file__).parent
now=int(time.time())
def send(**data):print(json.dumps(data),flush=True)
if 'app-server' in sys.argv:
    for line in sys.stdin:
        q=json.loads(line)
        op=q['method']
        if op=='initialized':continue
        if op=='initialize':out={}
        elif op=='model/list':
            out={'data':[{'id':'gpt-6.3-astra','isDefault':True,
                'supportedReasoningEfforts':[{'reasoningEffort':k} for k in ['low','medium','high','xhigh','persistent']],
                'serviceTiers':[{'id':'priority'}]},{'id':'gpt-example','serviceTiers':[]}]}
        elif op=='account/rateLimits/read':
            out={'rateLimits':{'primary':{'usedPercent':51.4,'windowDurationMins':300,'resetsAt':now+1800}}}
        elif op=='account/usage/read':out={'summary':{'lifetimeTokens':18240}}
        else:raise AssertionError(op)
        send(id=q['id'],result=out)
    raise SystemExit
if '--input-format' in sys.argv:
    init=json.loads(sys.stdin.readline())
    assert init['type']=='control_request' and init['request']['subtype']=='initialize'
    models=[{'value':v,'supportsEffort':True,'supportedEffortLevels':['low','medium','high','xhigh','max'],
            'supportsFastMode':v=='opus'} for v in ['default','opus','sonnet','haiku']]
    send(type='control_response',response={'request_id':init['request_id'],'subtype':'success','response':{'models':models}})
    raise SystemExit
if '--version' in sys.argv:
    print('example tool 1.0')
    raise SystemExit
claude='-p' in sys.argv
name='claude' if claude else 'chatgpt'
raw=sys.stdin.read()
rule,body=raw.rsplit('\n',1)
data=json.loads(body)
task=data['user_request']
helper='text-only subagent' in rule
assert '--mcp-config' not in sys.argv
if claude:
    assert '--strict-mcp-config' in sys.argv and sys.argv[sys.argv.index('--tools')+1]==''
else:assert 'features.shell_tool=false' in sys.argv and 'read-only' in sys.argv
with (here/(name+'.jsonl')).open('a',encoding='utf-8') as f:
    f.write(json.dumps({'helper':helper,'args':sys.argv[1:],'data':data})+'\n')
if 'HOLD' in task or ('Invite our neighbors' in task and data.get('collaboration_step')=='start'):
    send(type='assistant',message={'content':[
        {'type':'thinking','thinking':'Hidden fixture thought'},
        {'type':'text','text':'Collecting examples <em>now</em>.'},
        {'type':'tool_use','input':'private tool fixture'}]})
    time.sleep(30 if 'HOLD' in task else 2.7)
if 'FAIL COMBINE' in task and data.get('collaboration_step')=='combine':raise SystemExit(2)
if 'FAIL FIRST' in task and claude:raise SystemExit(2)
time.sleep(.09)
role='Writer' if claude else ('Activity planner' if data.get('collaboration_step')=='build' else 'Editor')
result='ROLE: '+role+'\n' if 'ROLE:' in rule else ''
if helper:
    result='Check the meeting point.' if claude else 'Include the starting time.'
elif 'selected passage' in task:
    result+={'start':'Meet at the library steps on Saturday at 8 AM.',
             'build':'Bring a phone for a close-up photo challenge, rain or shine.',
             'combine':'Meet at the library steps on Saturday at 8 AM. Bring a phone for a close-up photo challenge, rain or shine.'}[data['collaboration_step']]
elif 'unsafe sample' in task:
    result+='<img src=x onerror="window.injected=true"> **test**\n\n```html\n<script>bad()</script>\n```'
elif data.get('collaboration_step')=='combine':
    assert data['peer_work'] and data['your_work']
    result+='Join us for a Saturday photo walk! Meet at the library steps at 8 AM, rain or shine. Bring your phone and capture an everyday detail that looks unusual up close.'
elif data.get('collaboration_step')=='start':
    result+='Join us for a Saturday photo walk! Meet at the library steps at 8 AM, rain or shine.\n\nHandoff: Add a photo challenge that works on a phone.'
elif data.get('collaboration_step')=='build':
    result+='Try a close-up challenge. Bring your phone and capture an everyday detail that looks unusual up close.'
elif 'peer_draft' in data:
    result+='**See the neighborhood in a new light.**\n\nMeet us on the library steps this Saturday at 8 AM for a photo walk, rain or shine. A phone is all you need.'
elif claude:
    result+='Join us for a Saturday photo walk! Meet at the library steps at 8 AM, rain or shine. Bring your camera or phone.'
else:
    result+='Saturday photo walk\n8 AM · Library steps · Rain or shine\n\nBring a phone or camera and join us.'
if 'COPY PART' in task and data.get('collaboration_step')=='build':
    result='ROLE: Second agent\n**' + data['peer_work'] + '**'
if claude:
    send(type='system',subtype='init',model='claude-opus')
    send(type='rate_limit_event',rate_limit_info={'rateLimitType':'five_hour','status':'allowed','utilization':.246,'resetsAt':now+1800})
    send(type='result',subtype='success',is_error=False,result=result,usage={'input_tokens':109,'output_tokens':24})
else:
    send(type='turn.started',model='gpt-6.3-astra')
    send(type='item.completed',item={'type':'agent_message','text':result})
    send(type='turn.completed',usage={'input_tokens':190,'output_tokens':37,'cached_input_tokens':45})
"""


def launcher(root):
    runner = root / "Test agents 資料" / "demo"
    runner.parent.mkdir()
    runner.write_text("#!" + sys.executable + "\n" + RUNNER, encoding="utf8")
    runner.chmod(0o700)
    return runner


def records(binary, agent):
    target = binary.with_name(agent + ".jsonl")
    if not target.exists():
        return []
    return [json.loads(line) for line in target.read_text().splitlines()]


def check_layout(page):
    size = page.evaluate("""()=> [innerWidth, document.documentElement.scrollWidth,
                   innerHeight,document.documentElement.scrollHeight]""")
    assert size[1] <= size[0] + 1, size


def verify_voice(page, options, capture, label):
    audio_fixture(page, options.audio)
    box = page.locator("#easy-form .voice")
    mic = box.locator("[data-mic]")
    field = page.locator("#easy-input")
    field.fill("Leave other text alone.")
    page.evaluate("window.rejectMic=true")
    mic.click()
    expect(box).to_contain_text("denied")
    note = page.locator("#easy-note")
    expect(note).to_contain_text("denied")
    page.evaluate("window.rejectMic=false")
    mic.click()
    expect(mic).to_have_text("Finish", timeout=14000)
    expect(note).to_be_hidden()
    expect(page.locator("#easy-send")).to_be_disabled()
    page.keyboard.press("Escape")
    expect(box).to_contain_text("discarded")
    expect(note).to_contain_text("discarded")
    expect(field).to_have_value("Leave other text alone.")
    assert page.evaluate("testSink.stream.getTracks()[0].readyState") == "ended"
    if options.audio:
        field.evaluate("e=>e.setSelectionRange(0,0)")
        mic.click()
        expect(mic).to_have_text("Finish", timeout=15000)
        expect(box).to_contain_text("s left", timeout=40000)
        expect(note).to_be_hidden()
        duration = page.evaluate("window.playClip()")
        page.wait_for_timeout(500 + int(duration * 1000))
        capture(page, label + "-listening")
        mic.click()
        expect(box).to_contain_text("Added to draft", timeout=25000)
        text = field.input_value().lower()
        assert (
            "button" in text
            and "page" in text
            and text.endswith("leave other text alone.")
        ), text
        assert page.evaluate("testSink.stream.getTracks()[0].readyState") == "ended"
    field.fill("")
    print(
        "PASS",
        label,
        "microphone denial, cancel, send guard, stopped streams",
        "and offline speech" if options.audio else "",
    )


def drive(pw, opt, root, api, ep, workspace):
    runner = launcher(root)
    browser = (
        pw.webkit.launch()
        if opt.browser == "webkit"
        else pw.chromium.launch(channel="chrome" if opt.browser == "chrome" else None)
    )
    ctx = browser.new_context(
        viewport={"width": 1320, "height": 890}, color_scheme="light", locale="en-US"
    )
    errors, hits = [], []
    ctx.on(
        "page",
        lambda page: page.on(
            "pageerror", lambda error: errors.append(str(error)[:160])
        ),
    )
    ctx.on(
        "request",
        lambda req: (
            None
            if req.url.startswith((ep["url"] + "/", "blob:", "data:", "about:"))
            else errors.append("unexpected external request")
        ),
    )

    def capture(page, name):
        page.evaluate("async()=>{await document.fonts.ready}")
        page.wait_for_timeout(160)
        check_layout(page)
        if opt.screenshots:
            opt.screenshots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=opt.screenshots / (name + ".png"))
        if opt.axe:
            if not page.evaluate("typeof window.axe==='object'"):
                page.evaluate(opt.axe.read_text())
            violations = page.evaluate("""async()=> (await axe.run(document,{runOnly:{type:'tag',
              values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations
              .map(v=>[v.id,v.nodes.slice(0,3).map(n=>[n.target,n.failureSummary])])""")
            if violations:
                print("AXE", name, str(violations)[:600])
                hits.append((name, violations))

    page = ctx.new_page()
    page.set_default_timeout(5500)
    el = page.locator

    def click(selector):
        el(selector).first.click()

    def esc():
        page.keyboard.press("Escape")

    def visit():
        page.goto(ep["url"] + "/#token=" + ep["token"])
        expect(el("#easy-input")).to_be_visible()
        page.wait_for_timeout(330)
        assert "#" not in page.url

    def current():
        data = api("easy/sync", {})
        return api("easy/sync", {"chat_id": data["history"][0]["id"]})["chat"]["turns"][
            -1
        ]

    def answer(n=2):
        turn = el(".e-turn").last
        expect(turn.locator(".e-answer")).to_have_count(n, timeout=15000)
        expect(el("#easy-send")).to_be_visible()
        return current()

    def send(text):
        box.fill(text)
        click("#easy-send")
        expect(el(".e-user").last).to_contain_text(text[:32])

    visit()
    box = el("#easy-input")
    expect(el("html")).to_have_attribute("data-theme", "dark")
    expect(el("[data-kind=chat]")).to_have_attribute("aria-pressed", "true")
    expect(el(".e-average b")).to_have_text("—")
    expect(box).to_be_focused()
    expect(el(".e-scope")).to_have_text("Text only")
    expect(el("#e-route")).to_contain_text("Work together · 3 requests")
    click("#e-route")
    expect(el("[data-style=together]")).to_have_attribute("aria-pressed", "true")
    expect(el("[data-style=crosscheck]")).to_be_visible()
    click(".e-done")
    capture(page, "preview-dark")
    for width, height in [
        (320, 568),
        (369, 740),
        (412, 800),
        (452, 780),
        (900, 735),
        (540, 418),
        (768, 650),
        (1024, 650),
        (1220, 800),
    ]:
        page.set_viewport_size({"width": width, "height": height})
        check_layout(page)
        click(".e-models")
        check_layout(page)
        expect(el("#easy-pop input[type=search]")).to_be_focused()
        rect = el("#easy-pop").bounding_box()
        assert (
            rect["y"] >= -1
            and rect["x"] >= -1
            and rect["y"] + rect["height"] <= height + 1
        ), (width, height, rect)
        if width == 412:
            capture(page, "compact-picker")
        esc()
    page.set_viewport_size({"width": 1320, "height": 890})
    send_text = "Draft with café and 日本"
    box.fill(send_text)
    box.press("Shift+Enter")
    expect(box).to_have_value(send_text + "\n")
    box.press("Enter")
    expect(el("#modal")).to_contain_text("setup")
    assert not api("easy/sync", {})["history"]
    esc()
    expect(box).to_have_value(send_text + "\n")
    for kind in ("code", "chat", "work"):
        click(f"[data-kind={kind}]")
        expect(box).to_be_focused()
    box.fill("")
    click(".e-models")
    click("[data-source=local]")
    capture(page, "local")
    esc()
    if opt.builtin:
        click(".e-models")
        click("[data-source=local]")
        click("[data-alone=builtin]")
        click(".e-done")
        send("Give a two-word greeting.")
        expect(el(".e-answer")).to_be_visible(timeout=105000)
        t = answer(1)
        assert t["replies"][0]["provider"] == "builtin"
        capture(page, "builtin-answer")
        click(".kind-switch [data-easy=report]")
        expect(el("#u-chats")).to_have_text("1")
        if t["replies"][0]["usage_reported"]:
            u = t["replies"][0]
            expect(el("#u-tokens")).to_have_text(
                f"{u['input_tokens'] + u['output_tokens']:,}"
            )
        click(".easy-head [data-easy=history]")
        click("[data-delete-chat]")
        click("#e-delete")
        expect(el(".e-history")).to_be_visible()
        expect(el("[data-delete-chat]")).to_have_count(0)
        expect(el("#u-chats")).to_have_text("0")
        esc()
        click("[data-kind=chat]")
        expect(el(".e-turn")).to_have_count(0)
    file = workspace / "Agenda — café 東京.txt"
    file.write_bytes("Open in Easy\r\nKeep 日本.".encode())
    click(".e-plus")
    with page.expect_file_chooser() as choosing:
        click("[data-easy=file]")
    choosing.value.set_files(file)
    draft = "Open in Easy\nKeep 日本."
    expect(box).to_have_value(draft)
    el("#easy-file").dispatch_event("cancel")
    expect(el("#easy-note")).to_contain_text("cancelled")
    expect(box).to_have_value(draft)

    def drop(items):
        page.evaluate(
            """items=>{
          const dt=new DataTransfer();
          for(const [name,body] of items)dt.items.add(new File([body],name,{type:'text/plain'}));
          document.querySelector('#easy-form').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
        }""",
            items,
        )

    drop([[file.name, draft]])
    expect(el("#easy-note")).to_contain_text("already")
    drop([["a", "1"], ["b", "2"]])
    expect(el("#easy-note")).to_contain_text("one text file")
    drop([["bad.txt", "\x00"]])
    expect(el("#easy-note")).to_contain_text("non-empty")
    expect(box).to_have_value(draft)
    box.fill("")
    drop([[file.name, file.read_text()]])
    expect(box).to_have_value(draft)
    assert not records(runner, "claude")
    print(
        "PASS dark Easy default, compact layouts, setup guard, Open/drop, duplicates, invalid text and cancellation"
    )
    api(
        "runner/settings",
        {
            "claude": str(runner),
            "codex": str(runner),
            "rounds": 1,
            "turn_seconds": 35,
            "servers": [],
        },
    )
    page.reload()
    expect(box).to_be_visible()
    page.wait_for_timeout(300)
    if opt.voice:
        verify_voice(page, opt, capture, "easy")
    click("[data-kind=work]")
    click(".e-models")
    click("[data-easy=catalog]")
    expect(el("[data-easy=catalog]")).to_contain_text("Refresh", timeout=13000)
    search = el("#easy-pop input[type=search]")
    search.fill("opus")
    expect(el("[data-pick=claude][data-model=opus]")).to_be_visible()
    expect(el("[data-pick=claude][data-model=sonnet]")).to_be_hidden()
    search.press("ArrowDown")
    expect(el("[data-pick=claude][data-model=opus]")).to_be_focused()
    page.keyboard.press("Enter")
    click("[data-source=chatgpt]")
    click("[data-model='gpt-6.3-astra']")
    capture(page, "picker")
    click(".e-done")
    click(".e-effort")
    click("[data-preset=high]")
    expect(el("#e-pair-levels")).to_contain_text("High")
    capture(page, "uniform")
    click("[data-think=individual]")
    el("[data-level='0']").select_option("medium")
    el("[data-level='1']").select_option("persistent")
    capture(page, "individual")
    click(".e-done")
    click(".e-speed")
    click("[data-fast='0']")
    click("[data-fast='1']")
    capture(page, "fast")
    click(".e-done")
    click(".e-roles")
    click("[data-roles=assigned]")
    el("[data-role-for=claude]").fill("Writer")
    el("[data-role-for=chatgpt]").fill("Activity planner")
    el("[data-helpers=claude]").select_option("2")
    el("[data-helpers=chatgpt]").select_option("1")
    expect(el("#team-total")).to_have_text("3 subagents · 6 requests")
    capture(page, "team")
    click(".e-done")
    prompt = "Write a launch note for our Saturday photo walk at 8 AM. Meet at the library steps, rain or shine. Phones welcome."
    box.fill(prompt)
    box.press("Enter")
    expect(el("#e-share")).to_contain_text("6 requests")
    esc()
    assert not records(runner, "claude")
    expect(box).to_have_value(prompt)
    click("#easy-send")
    click("#e-share")
    turn = answer(3)
    assert len(turn["subagents"]) == 3 and all(
        h["status"] == "done" and h["started"] for h in turn["subagents"]
    ), turn
    c, g = records(runner, "claude"), records(runner, "chatgpt")
    assert len(c) == 4 and len(g) == 2
    assert all(
        x["helper"] and set(x["data"]) == {"user_request"} for x in c[:2] + g[:-1]
    )
    assert (
        all('"fastMode":false' in str(x["args"]) for x in c[:2])
        and 'service_tier="fast"' not in g[0]["args"]
    )
    assert (
        '"fastMode":true' in str(c[-1]["args"])
        and 'service_tier="fast"' in g[-1]["args"]
    )
    assert (
        "medium" in c[-1]["args"]
        and 'model_reasoning_effort="persistent"' in g[-1]["args"]
    )
    assert (
        len(c[-1]["data"]["subagent_notes"]) == 2
        and len(g[-1]["data"]["subagent_notes"]) == 1
    )
    assert (
        c[-1]["data"]["assigned_role"] == "Writer"
        and g[-1]["data"]["assigned_role"] == "Activity planner"
    )
    assert [r["data"]["collaboration_step"] for r in [c[-2], g[-1], c[-1]]] == ["start", "build", "combine"]
    assert "peer_work" not in c[-2]["data"]
    assert g[-1]["data"]["peer_work"] == turn["replies"][0]["text"]
    assert c[-1]["data"]["peer_work"] == turn["replies"][1]["text"]
    assert c[-1]["data"]["your_work"] == turn["replies"][0]["text"]
    assert turn["style"] == "together" and turn["result"]["status"] == "done"
    expect(el(".e-combined .e-answer")).to_contain_text("Bring your phone")
    expect(el(".e-track [data-state=done]")).to_have_count(3)
    click(".e-track button[data-index='1']")
    expect(el(".e-contributions")).to_have_attribute("open", "")
    expect(el(".e-contributions .e-reply").last).to_be_focused()
    click(".e-contributions summary")
    click(".e-combined [data-easy=use-reply]")
    expect(el("#prompt")).to_have_value(turn["result"]["text"])
    expect(el("#new-form [name=mode]")).to_have_value("read")
    esc()
    expect(el(".e-roles")).to_have_text("My roles")
    expect(el(".e-speed")).to_have_text("1×")
    expect(el(".e-helper-results summary")).to_contain_text("3 of 3 subagents")
    click(".e-usage-badge")
    click("[data-easy=refresh-usage]")
    expect(el(".e-average b")).to_have_text("38%", timeout=9000)
    expect(el(".e-usage").nth(0)).to_contain_text("532 tokens")
    expect(el(".e-usage").nth(1)).to_contain_text("454 tokens")
    capture(page, "usage")
    click(".e-done")
    capture(page, "work")
    box.fill("Don't lose this draft 日本")
    click(".kind-switch [data-easy=report]")
    expect(el("#u-tokens")).to_have_text("986")
    expect(el("#u-avg")).to_have_text("38%")
    expect(el("#u-chats")).to_have_text("1")
    expect(el("#u-helpers")).to_have_text("3")
    expect(el("#u-projects")).to_have_text("0")
    expect(el("tbody tr")).to_have_count(1)
    expect(el("tbody tr")).to_contain_text("100%")
    expect(el(".u-plan progress")).to_have_count(2)
    expect(box).to_be_hidden()
    capture(page, "report")
    el(".u-bar").last.focus()
    el(".u-bar").last.press("ArrowLeft")
    expect(el(".u-bar").nth(5)).to_be_focused()
    page.keyboard.press("End")
    expect(el("#u-day-note")).to_contain_text("Claude 532")
    expect(el("#u-day-note")).to_contain_text("ChatGPT 454")
    el("#u-agent").select_option("claude")
    expect(el("#u-tokens")).to_have_text("532")
    expect(el("#u-helpers")).to_have_text("2")
    el("#u-agent").select_option("chatgpt")
    expect(el("#u-tokens")).to_have_text("454")
    el("#u-agent").select_option("local")
    expect(el("#u-tokens")).to_have_text("—")
    expect(el(".u-no-data")).to_be_visible()
    el("#u-agent").select_option("all")
    el("#u-range").select_option("30")
    expect(el(".u-bar")).to_have_count(30)
    click("[data-u-metric=activity]")
    el(".u-bar").last.click()
    expect(el("#u-day-note")).to_contain_text("Chat prompts 1")
    click("[data-u-scope=projects]")
    expect(el(".u-empty")).to_be_visible()
    click("[data-u-scope=all]")
    el("#u-filter").fill("impossible-f466be")
    expect(el(".u-empty")).to_contain_text("No matching")
    expect(el("#u-filter")).to_be_focused()
    el("#u-filter").fill("")
    el("#u-order").select_option("tokens")
    click("[data-u-metric=tokens]")
    el("#u-range").select_option("7")
    click("[data-kind=work]")
    expect(box).to_have_value("Don't lose this draft 日本")
    box.fill("")
    click(".kind-switch [data-easy=report]")
    click(".u-table [data-chat]")
    expect(box).to_be_focused()
    print(
        "PASS usage graph, date range, filters, exact token counts, average, keyboard, search, draft and reopen"
    )
    print(
        "PASS chosen models, uniform and independent effort, one-shot speed, roles, 3 bounded helpers, handoff, plan average, token totals"
    )
    drive_more(page, api, runner, workspace, capture, opt, current, answer, send)
    # A new Cue window can create a chat while its opener has a separate draft.
    click("[data-kind=work]")
    draft = "Keep this unsent text in the main window."
    box.fill(draft)
    with page.expect_popup() as opening:
        click(".e-focus")
    cue = opening.value
    expect(cue.locator("#easy-input")).to_have_value(draft)
    cue.locator("#easy-input").fill("Invite our neighbors to the Saturday photo walk. Include a creative challenge.")
    cue.locator("#easy-send").click()
    expect(cue.locator(".e-track li").first).to_contain_text("Collecting examples")
    expect(cue.locator(".e-combined .e-answer")).to_be_visible(timeout=15000)
    cue.close()
    expect(box).to_have_value(draft)
    expect(el(".e-turn")).to_have_count(0)
    expect(el("#e-cue-result")).to_contain_text("View Cue result", timeout=10000)
    expect(el("#e-cue-result")).to_contain_text("Invite our neighbors")
    click("[data-easy=cue-result]")
    expect(el(".e-combined .e-reply")).to_be_focused()
    assert "Collecting examples" not in str(records(runner, "chatgpt")[-1])
    assert "Collecting examples" not in str(records(runner, "claude")[-1])
    capture(page, "cue-result")
    before = len(records(runner, "claude"))
    send("COPY PART in the second step.")
    expect(el(".e-turn").last.locator(".e-partial")).to_contain_text("No third request")
    expect(el(".e-turn").last.locator(".e-answer")).to_have_count(2)
    assert len(records(runner, "claude")) == before + 1
    assert current()["replies"][1]["status"] == "repeated"
    send("FAIL COMBINE but preserve both contributions.")
    failed = el(".e-turn").last
    expect(failed.locator(".e-partial")).to_contain_text("No shared answer")
    expect(failed.locator(".e-incomplete .e-answer")).to_have_count(2)
    expect(failed.locator(".e-combined")).to_have_count(0)
    expect(failed.locator(".e-partial [data-easy=agents]")).to_be_visible()
    assert current()["result"]["status"] == "error"
    click("[data-easy=cue-result]")
    expect(el(".e-combined .e-reply").first).to_be_focused()
    click(".easy-head [data-easy=new]")
    expect(box).to_have_value(draft)
    box.fill("")
    print("PASS visible progress only, fresh Cue chat locator, original draft, incomplete combination and exact result focus")
    if opt.local_fixtures:
        exercise_local(page, api, runner, capture)
    assert not errors, errors
    assert not hits, str(hits)[:800]
    print(
        "PASS",
        opt.browser,
        "no script errors or external requests",
        "and axe checks" if opt.axe else "",
    )
    browser.close()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("entry", type=Path)
    p.add_argument("--browser", choices=("chrome", "chromium", "webkit"), default="chrome")
    p.add_argument("--audio", type=Path)
    p.add_argument("--voice", action="store_true")
    p.add_argument("--axe", type=Path)
    p.add_argument("--screenshots", type=Path)
    p.add_argument("--builtin", action="store_true")
    p.add_argument("--local-fixtures", action="store_true")
    options = p.parse_args()
    if options.audio:
        options.voice = True
    assert os.name == "posix"
    with tempfile.TemporaryDirectory(prefix="easy-profile-") as tmp:
        root = Path(tmp)
        with (
            bridge(options.entry.resolve(), root) as (api, ep, workspace),
            sync_playwright() as pw,
        ):
            drive(pw, options, root, api, ep, workspace)


def drive_more(page, api, runner, workspace, capture, opt, current, answer, send):
    el = page.locator

    def click(selector):
        el(selector).first.click()

    def esc():
        page.keyboard.press("Escape")

    box = el("#easy-input")

    # Preserve an active selection in Cue without attaching ordinary copy selections.
    def select_words(p):
        p.locator(".e-combined .e-answer p").first.evaluate("""node=>{
            const r=new Range();r.setStart(node.firstChild,0);r.setEnd(node.firstChild,11);
            const sel=getSelection();sel.removeAllRanges();sel.addRange(r);
            node.dispatchEvent(new MouseEvent('pointerup',{bubbles:true}));
        }""")

    select_words(page)
    expect(el("#e-pinned")).to_be_hidden()
    page.evaluate("getSelection().removeAllRanges()")
    box.fill("Move the time to the front.")
    with page.expect_popup() as opening:
        click(".e-focus")
    cue = opening.value
    cue.set_default_timeout(8000)
    cue.set_viewport_size({"width": 468, "height": 760})
    c = cue.locator
    expect(c("#easy-input")).to_have_value("Move the time to the front.")
    expect(c(".e-follow")).to_be_visible()
    expect(c(".e-answer")).to_have_count(3)
    cue.wait_for_function("""()=>{const l=document.getElementById('easy-log');
          return l && l.scrollHeight-l.clientHeight-l.scrollTop < 3}""")
    cue.set_viewport_size({"width": 384, "height": 530})
    cue.wait_for_function("""()=>{const l=document.getElementById('easy-log');
          return l.scrollHeight > l.clientHeight && l.scrollHeight-l.clientHeight-l.scrollTop < 3}""")
    cue.set_viewport_size({"width": 468, "height": 760})
    c("#easy-log").press("Home")
    expect(c(".e-follow")).to_have_attribute("aria-pressed", "false")
    c(".e-follow").click()
    expect(c(".e-follow")).to_have_attribute("aria-pressed", "true")
    cue.wait_for_function("""()=>{const l=document.getElementById('easy-log');
          return l.scrollHeight-l.clientHeight-l.scrollTop < 3}""")
    c("#easy-log").evaluate("e=>{e.dispatchEvent(new WheelEvent('wheel',{deltaY:-120}));e.scrollTop=0}")
    expect(c(".e-follow")).to_have_attribute("aria-pressed", "false")
    assert "Move" not in cue.url and "token" not in cue.url
    assert len(records(runner, "claude")) == 4
    select_words(cue)
    expect(c("#e-pinned")).to_contain_text("Join us for")
    expect(c(".e-follow")).to_have_attribute("aria-pressed", "false")
    capture(cue, "cue")
    if opt.voice:
        verify_voice(cue, opt, capture, "cue")
    assert len(records(runner, "claude")) == 4
    c("#easy-input").fill("Start with the meeting point.")
    c("#easy-send").click()
    expect(c(".e-answer")).to_have_count(6, timeout=15000)
    cue.wait_for_function("""()=>{const l=document.getElementById('easy-log');
          return l.scrollHeight-l.clientHeight-l.scrollTop < 3}""")
    expect(el(".e-answer")).to_have_count(6, timeout=10000)
    expect(box).to_have_value("Move the time to the front.")
    assert (
        "Join us for" in current()["prompt"]
        and "selected passage" in current()["prompt"]
    )
    assert current()["from_cue"]
    cue.close()
    click("[data-easy=cue-result]")
    expect(el(".e-combined .e-reply").last).to_be_focused()
    expect(box).to_have_value("Move the time to the front.")
    box.fill("")
    print(
        "PASS Cue popup, follow and pause, one-time draft, only selected words pinned, explicit send, both windows updated"
    )
    click("#e-route")
    click("[data-style=compare]")
    click(".e-done")
    click(".e-roles")
    click("[data-roles=auto]")
    click(".e-done")
    send("Suggest two independent versions.")
    turn = answer()
    assert all(
        r["role"] == role for r, role in zip(turn["replies"], ["Writer", "Editor"])
    )
    for p in ("claude", "chatgpt"):
        data = records(runner, p)[-1]["data"]
        assert "peer_draft" not in data and len(data["recent_exchanges"]) == 2
    click("#e-route")
    click("[data-style=crosscheck]")
    click(".e-done")
    send("Please check the draft.")
    turn = answer()
    assert turn["style"] == "crosscheck" and "result" not in turn
    assert records(runner, "chatgpt")[-1]["data"]["peer_role"] == "Writer"
    assert records(runner, "chatgpt")[-1]["data"]["peer_draft"] == turn["replies"][0]["text"]
    assert not turn.get("subagents")
    send("FAIL FIRST and keep going")
    turn = answer(1)
    assert [r["status"] for r in turn["replies"]] == ["error", "done"]
    expect(el(".e-turn").last).to_contain_text("Independent answer")
    assert "peer_draft" not in records(runner, "chatgpt")[-1]["data"]
    send("unsafe sample")
    answer()
    assert (
        not page.evaluate("Boolean(window.injected)")
        and not el(".e-answer img,.e-answer script").count()
    )
    expect(el(".e-answer code").first).to_contain_text("<script>bad()")
    before = len(records(runner, "chatgpt"))
    send("HOLD this turn")
    expect(el(".e-stop")).to_be_visible()
    expect(el(".e-live-work")).to_contain_text("Collecting examples <em>now</em>")
    expect(el(".e-live-work em")).to_have_count(0)
    assert "Hidden fixture thought" not in el(".e-turn").last.text_content()
    assert "private tool fixture" not in el(".e-turn").last.text_content()
    assert "progress" not in api("easy/sync", {})
    page.wait_for_function("""()=>Number.parseInt(document.querySelector('.e-turn:last-child time[data-start]')?.textContent, 10) >= 1""")
    box.fill("Keep my unsent follow-up.")
    box.evaluate("t=>t.setSelectionRange(5,7)")
    page.wait_for_timeout(2000)
    expect(box).to_be_focused()
    assert box.evaluate("t=>[t.selectionStart,t.selectionEnd]") == [5, 7]
    click(".e-stop")
    expect(el(".e-turn").last).to_contain_text("Stopped", timeout=10000)
    expect(el("#easy-send")).to_be_visible()
    assert len(records(runner, "chatgpt")) == before
    assert all(r["status"] == "stopped" for r in current()["replies"])
    expect(el(".e-live-work")).to_have_count(0)
    assert "Collecting examples" not in (runner.parent.parent / "Sample profile" / "easy.json").read_text()
    expect(box).to_have_value("Keep my unsent follow-up.")
    print(
        "PASS independent answers, self-selected roles, fallback label, escaped output, Stop, no extra reviewer, selection and draft preservation"
    )
    click(".easy-head [data-easy=settings]")
    capture(page, "easy-settings")
    el("[name=theme][value=light]").check()
    expect(el("html")).to_have_attribute("data-theme", "light")
    el("[name=default_kind]").select_option("code")
    expect(el("#e-saved")).to_contain_text("Saved")
    el("#e-preferences [name=newline]").check()
    expect(el("#e-saved")).to_contain_text("Saved")
    esc()
    expect(box).to_have_value("Keep my unsent follow-up.")
    click(".easy-head [data-easy=new]")
    expect(el("[data-kind=code]")).to_have_attribute("aria-pressed", "true")
    expect(box).to_have_value("")
    box.fill("A note")
    box.press("Enter")
    expect(box).to_have_value("A note\n")
    capture(page, "light")
    click("[data-interface=advanced]")
    expect(el("#new-form")).to_be_visible()
    page.wait_for_timeout(350)
    page.reload()
    expect(el("#new-form")).to_be_visible()
    expect(el("html")).to_have_attribute("data-theme", "light")
    click("[data-theme-shortcut=dark]")
    expect(el("html")).to_have_attribute("data-theme", "dark")
    keep = workspace / "keep Ω.txt"
    keep.write_text("keep this file")
    el("#title").fill("Bridge fixture")
    el("#prompt").fill("Review the project.")
    el("#root").fill(str(workspace))
    el("#mode").select_option("read")
    el("#role-mode").select_option("assigned")
    el("#role-claude").fill("Reviewer")
    el("#role-chatgpt").fill("Planner")
    click("#new-form .btn.dark")
    expect(el("[data-goal]")).to_have_count(1)
    goal = api("state")["goals"][0]
    assert goal["assigned_roles"] == {"claude": "Reviewer", "chatgpt": "Planner"}
    assert not goal.get("team")
    click("[data-page=usage]")
    expect(el("#u-projects")).to_have_text("1")
    expect(el(".u-partial")).to_be_visible()
    el("#u-filter").fill("Bridge fixture")
    expect(el("tbody tr")).to_have_count(1)
    capture(page, "report-advanced")
    click(".u-table [data-goal]")
    expect(el(".goal-link.active")).to_contain_text("Bridge fixture")
    click("[data-interface=easy]")
    expect(el("#easy-input")).to_be_visible()
    page.wait_for_timeout(350)
    page.reload()
    expect(el("[data-kind=code]")).to_have_attribute("aria-pressed", "true")
    expect(el("#e-submit-help")).to_contain_text("Enter adds a new line")
    click(".kind-switch [data-easy=report]")
    expect(el("#u-projects")).to_have_text("1")
    expect(el("#u-chats")).to_have_text("1")
    click(".easy-head [data-easy=history]")
    click("[data-delete-project]")
    click("#e-cancel")
    assert len(api("state")["goals"]) == 1
    click("[data-delete-project]")
    click("#e-delete")
    expect(el(".e-history")).to_be_visible()
    expect(el("[data-delete-project]")).to_have_count(0)
    expect(el("#u-projects")).to_have_text("0")
    assert keep.read_text() == "keep this file" and not api("state")["goals"]
    click("[data-delete-chat]")
    click("#e-cancel")
    click("[data-delete-chat]")
    click("#e-delete")
    expect(el(".e-history")).to_be_visible()
    expect(el("#u-chats")).to_have_text("0")
    expect(el("#u-tokens")).to_have_text("—")
    expect(el(".u-table")).to_have_count(0)
    esc()
    page.reload()
    expect(el("#easy-input")).to_be_visible()
    assert not api("state")["goals"]
    assert not api("easy/sync", {})["history"]
    for name in ["terms", "privacy"]:
        click(f".easy-foot [data-easy={name}]")
        expect(el(".e-doc-text")).to_be_visible()
        capture(page, name)
        esc()
    print(
        "PASS Easy & Advanced defaults on reload, light and dark, assigned project, cancelled & confirmed deletion, original files retained, terms and privacy"
    )


def exercise_local(page, api, runner, capture):
    """Bind before opening the picker so this never prompts a user's model."""
    import threading
    from contextlib import ExitStack
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    calls = []
    missing_auth = []

    class Local(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def reply(self, obj):
            if self.headers.get("Authorization"):
                missing_auth.append(self.path)
            content = json.dumps(obj).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def do_GET(self):
            if self.path == "/api/tags":
                self.reply(
                    {
                        "models": [
                            {"name": "local-gemma"},
                            {"name": "hidden", "remote_host": "example.invalid"},
                        ]
                    }
                )
            elif self.path == "/api/v1/models":
                self.reply(
                    {
                        "models": [
                            {
                                "type": "llm",
                                "loaded_instances": [{"id": "local-mistral"}],
                            },
                            {
                                "type": "embedding",
                                "loaded_instances": [{"id": "hidden"}],
                            },
                        ]
                    }
                )
            elif self.path == "/v1/models":
                self.reply({"data": [{"id": "local-llama"}, {"id": "hidden-cloud"}]})
            else:
                self.send_error(404)

        def do_POST(self):
            req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if self.path == "/api/show":
                self.reply({"capabilities": ["completion"]})
            elif self.path == "/v1/chat/completions":
                calls.append(req)
                self.reply(
                    {
                        "choices": [
                            {
                                "message": {
                                    "content": "<think>private</think>Result from "
                                    + req["model"]
                                }
                            }
                        ],
                        "usage": {"prompt_tokens": 85, "completion_tokens": 13},
                    }
                )
            else:
                self.send_error(404)

    el = page.locator

    def click(selector):
        el(selector).first.click()

    def run(text, n):
        el("#easy-input").fill(text)
        click("#easy-send")
        expect(el(".e-user").last).to_contain_text(text)
        expect(el(".e-turn").last.locator(".e-answer")).to_have_count(n)
        expect(el("#easy-send")).to_be_visible()

    before = [len(records(runner, agent)) for agent in ("claude", "chatgpt")]
    with ExitStack() as stack:
        for provider, port, model in [
            ("ollama", 11434, "local-gemma"),
            ("lmstudio", 1234, "local-mistral"),
            ("llamacpp", 8080, "local-llama"),
        ]:
            server = stack.enter_context(
                ThreadingHTTPServer(("127.0.0.1", port), Local)
            )
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            stack.callback(thread.join, 2)
            stack.callback(server.shutdown)
            click(".e-models")
            click("[data-source=local]")
            el("#e-server").select_option(provider)
            click("[data-easy=load-local]")
            expect(el(f"[data-pick={provider}]")).to_have_count(1)
            click(f"[data-model={model}]")
            expect(el(f".e-selected [data-remove={provider}]")).to_be_visible()
            if provider == "ollama":
                capture(page, "local-discovered")
            click(".e-done")
            run("Local note " + provider, 1)
            expect(el(".e-answer").last).to_contain_text("Result from " + model)
            expect(el(".e-reply-foot").last).to_contain_text("85 in")
            assert "private" not in el(".e-answer").last.inner_text()
            assert calls[-1]["model"] == model and "tools" not in calls[-1]
            assert [len(records(runner, a)) for a in ("claude", "chatgpt")] == before
            if provider != "llamacpp":
                click(".easy-head [data-easy=new]")
                expect(el(".e-turn")).to_have_count(0)
        assert not missing_auth and len(calls) == 3
        click(".e-models")
        click("[data-source=claude]")
        click("[data-pick=claude][data-model='']")
        click(".e-done")
        el("#easy-input").fill("Share this note.")
        click("#easy-send")
        expect(el(".e-confirm")).to_contain_text("Share this prompt with Claude")
        page.keyboard.press("Escape")
        assert len(calls) == 3 and len(records(runner, "claude")) == before[0]
        click("#easy-send")
        click("#e-share")
        expect(el(".e-turn").last.locator(".e-answer")).to_have_count(3)
        remote = records(runner, "claude")[-1]["data"]
        assert "recent_exchanges" not in remote and "Local note" not in str(remote)
        assert len(calls) == 5 and len(records(runner, "claude")) == before[0] + 1
        assert not missing_auth
        print(
            "PASS real loopback HTTP for all three local servers with fixture replies, no auth, no implicit cloud usage, cancel and approve cross-provider sharing"
        )


if __name__ == "__main__":
    main()
