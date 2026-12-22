"""Check multi-day usage, retention and accessibility with an isolated, synthetic profile."""

import argparse
from datetime import date, datetime, time as hour, timedelta
import json
from pathlib import Path
import tempfile
import time

from playwright.sync_api import expect, sync_playwright
from easy_smoke import check_layout, launcher
from studio_smoke import bridge


def seed(root):
    profile = root / "Sample profile"
    profile.mkdir()
    today = date.today()

    def stamp(days):
        # Local noon stays in the intended day over daylight saving transitions.
        return (
            datetime.combine(
                today - timedelta(days=days),
                hour(0, 0, 0) if days == 0 else hour(12, 30),
            )
            .astimezone()
            .isoformat()
        )

    def counts(n):
        return {
            "input_tokens": n - n // 5,
            "output_tokens": n // 5,
            "usage_reported": True,
            "status": "done",
        }

    def reply(provider, n):
        return {**counts(n), "provider": provider, "text": "Test answer only"}

    chats = []
    titles = [
        "Outline the design review",
        "Sketch the launch plan",
        "Compare the two proposals",
        "Summarize the interviews",
        "Review our onboarding copy",
        "Plan a Saturday photo walk",
        "Explore a faster query",
        "Refine the empty states",
        "Write a short introduction",
        "Check the revised proposal",
        "Name the new collection",
        "Organize the test cases",
    ]
    selected = 0
    per_agent = {"claude": 2 * 133, "chatgpt": 227, "local": 0}
    today_tokens = per_agent.copy()
    # Six days of retained Easy history plus an older, searchable archive.
    for i in range(25):
        days = 1 + i % 6 if i < 12 else (9 if i == 12 else (40 if i == 13 else 172 + i))
        title = (
            titles[i]
            if i < len(titles)
            else ("Café 日本 <img src=x>" if i == 24 else "Research notes " + str(i))
        )
        turns = []
        for j in range(1 + (i + 2) % 4):
            replies = [
                reply("claude", 230 + ((7 * i + 3 * j) * 31) % 814),
                reply("chatgpt", 362 + ((12 * i + 4 * j) * 57) % 1052),
            ]
            if i % 3 == 1:
                replies[-1] = reply("llamacpp", 425 + i * 11)
            helpers = (
                [dict(reply("claude", 200 + i), task="Review", started=True)]
                if i in (1, 3, 6)
                else []
            )
            if days <= 6:
                for r in replies + helpers:
                    provider = r["provider"]
                    k = provider if provider in per_agent else "local"
                    per_agent[k] += r["input_tokens"] + r["output_tokens"]
            turns.append(
                {
                    "id": f"turn-{i}-{j}",
                    "kind": "chat",
                    # Pre-upgrade "together" turns only contain a draft and review.
                    "style": "together" if i == 0 else "compare",
                    "created": stamp(days),
                    "prompt": title,
                    "replies": replies,
                    "subagents": helpers,
                }
            )
        if days <= 6:
            selected += len(turns)
        chats.append({"id": f"chat-{i}", "title": title, "turns": turns})
    (profile / "easy.json").write_text(
        json.dumps({"version": 1, "settings": {"default_kind": "chat"}, "chats": chats})
    )
    projects = []
    for i, (title, days) in enumerate(
        [
            ("Product launch brief", 0),
            ("Search performance", 3),
            ("Accessibility review", 5),
        ]
    ):

        def item(j):
            agents = {
                "claude": counts(1852 + i * 260 + j * 85),
                "chatgpt": counts(1630 + i * 190 + j * 72),
            }
            for p, r in agents.items():
                value = r["input_tokens"] + r["output_tokens"]
                per_agent[p] += value
                if days + j == 0:
                    today_tokens[p] += value
            return {
                "id": f"run-{i}-{j}",
                "started": stamp(days + j),
                "status": "completed",
                "agents": agents,
                "events": [],
            }

        attempt = item(0)
        # Include a duplicated history record to exercise attempt identity.
        history = [item(1), attempt] if i == 1 else []
        projects.append(
            {
                "id": f"{i + 200:012x}",
                "title": title,
                "mode": "read",
                "created": stamp(days + 1),
                "status": "active",
                "limit": 120,
                "team": attempt,
                "run_history": history,
                "agents": {},
                "messages": [],
                "tasks": [],
                "artifacts": [],
            }
        )
    (profile / "state.json").write_text(json.dumps({"version": 1, "goals": projects}))
    return per_agent, selected + 1, today_tokens


def drive(opts, api, ep, runner, expected, prompts, today_tokens):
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
    chat = api(
        "easy/send",
        {
            "kind": "work",
            "prompt": "Draft an invitation for our neighborhood photo walk",
            "style": "together",
            "choices": [{"provider": "claude"}, {"provider": "chatgpt"}],
        },
    )
    deadline = time.monotonic() + 12
    while chat.get("active") and time.monotonic() < deadline:
        time.sleep(0.05)
        chat = api("easy/sync", {"chat_id": chat["chat"]["id"]})
    turn = chat["chat"]["turns"][0]
    assert all(r["status"] == "done" for r in turn["replies"] + [turn["result"]])
    api("runner/usage", {"confirm": True})
    with sync_playwright() as p:
        browser = (
            p.webkit.launch()
            if opts.browser == "webkit"
            else p.chromium.launch(
                channel="chrome" if opts.browser == "chrome" else None,
                args=["--no-first-run", "--disable-background-networking"],
            )
        )
        page = browser.new_page(viewport={"width": 1320, "height": 930}, locale="en-US")
        page.set_default_timeout(6500)
        errors = []
        page.on("pageerror", lambda e: errors.append(e.message[:140]))
        page.on(
            "request",
            lambda req: (
                errors.append("unexpected request")
                if not req.url.startswith((ep["url"] + "/", "data:", "blob:"))
                else None
            ),
        )
        el = page.locator

        def capture(name):
            page.wait_for_timeout(190)
            check_layout(page)
            if opts.screenshots:
                opts.screenshots.mkdir(exist_ok=True, parents=True)
                page.screenshot(path=opts.screenshots / (name + ".png"))
            if opts.axe:
                if not page.evaluate("typeof window.axe==='object'"):
                    page.evaluate(opts.axe.read_text())
                findings = page.evaluate(
                    """async()=> (await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(x=>[x.id,x.nodes.slice(0,4).map(n=>[n.target,n.failureSummary])])"""
                )
                assert not findings, str(findings)[:850]

        # Several points in the same current limit window, and an unrelated
        # reset plus a different window which must never join the graph.
        def sample_series(route):
            result = route.fetch()
            data = result.json()
            series = data["series"]
            base = min(series[key][-1]["checked"] for key in ("claude", "chatgpt"))
            for key, values in [("claude", [0, 3.5, 6, 14.8, 18.1]), ("chatgpt", [7, 18.4, 27, 28.7, 46.1])]:
                current = series[key][-1]
                for elapsed, used in zip([86, 70, 58, 32, 19], values):
                    series[key].append(dict(current, used=used, checked=base-elapsed*60))
                series[key].append(dict(current, used=98, checked=base-4500, reset=current["reset"]-20))
                series[key].append(dict(current, used=87, checked=base-630, name="7 days"))
            route.fulfill(response=result, json=data)

        page.goto(ep["url"] + "/#token=" + ep["token"])
        expect(el(".e-average b")).to_have_text("38%")
        el(".kind-switch [data-easy=report]").click()
        expect(el("#u-tokens")).to_have_text(f"{sum(expected.values()):,}")
        expect(el("#u-chats")).to_have_text("13")
        expect(el("#u-projects")).to_have_text("3")
        expect(el("#u-chats + dd")).to_have_text(f"{prompts} prompts")
        expect(el("#u-projects + dd")).to_have_text("4 runs")
        expect(el(".u-bar svg:not(:empty)")).to_have_count(7)
        expect(el("#u-avg")).to_have_text("38%")
        el("[data-u-metric=plan]").click()
        el("#u-agent").select_option("claude")
        expect(el(".u-timeline")).to_have_attribute("role", "img")
        expect(el(".u-timeline circle")).to_have_count(1)
        expect(el(".u-plan-hint")).to_contain_text("One check")
        el("#u-agent").select_option("all")
        el("[data-u-metric=tokens]").click()
        el("[data-kind=chat]").click()
        page.route("**/api/easy/report", sample_series)
        el(".kind-switch [data-easy=report]").click()
        expect(el(".u-trail")).to_have_count(2)
        page.mouse.move(2, 3)
        capture("usage")
        el("[data-u-metric=share]").click()
        for i in range(7):
            bar = el(".u-bar").nth(i)
            height = bar.evaluate(
                "b=>[...b.querySelectorAll('rect')].reduce((n,r)=>n+Number(r.getAttribute('height')),0)"
            )
            assert abs(height - 100) < 0.001
        el(".u-bar").last.click()
        expect(el("#u-day-note")).to_contain_text("%")
        capture("share")
        el("#u-agent").select_option("claude")
        def claude_share(tokens):
            return str(int(100 * tokens["claude"] / sum(tokens.values()) + 0.5)) + "%"

        expect(el(".u-summary-line")).to_contain_text(claude_share(expected))
        el(".u-bar").last.click()
        expect(el("#u-day-note")).to_contain_text(claude_share(today_tokens))
        el("#u-agent").select_option("all")
        el(".u-bar").last.click()
        el("[data-u-metric=activity]").click()
        expect(el("#u-day-note")).to_contain_text("Project runs 1")
        expect(el("#u-day-note")).to_contain_text("Chat prompts 1")
        capture("activity")
        el("[data-u-metric=plan]").click()
        plot = el(".u-timeline")
        expect(plot).to_have_attribute("role", "slider")
        expect(plot.locator(".u-point-claude")).to_have_count(6)
        expect(plot.locator(".u-point-chatgpt")).to_have_count(6)
        expect(plot.locator(".u-path-chatgpt")).to_have_count(5)
        plot.focus()
        plot.press("Home")
        expect(plot).to_have_attribute("aria-valuenow", "1")
        expect(el("#u-day-note")).to_contain_text("Claude 0% used")
        expect(el("#u-day-note")).to_contain_text("ChatGPT 7% used")
        plot.press("ArrowRight")
        expect(el("#u-day-note")).to_contain_text("Claude 3.5% used")
        plot.press("End")
        el("[data-u-metric=plan]").focus()
        capture("plan")
        for w in (320, 375, 419, 510, 770, 880, 1000, 1160, 1440):
            page.set_viewport_size({"width": w, "height": 780})
            check_layout(page)
            assert plot.evaluate("e=>e.getBoundingClientRect().width>115")
        page.set_viewport_size({"width": 1320, "height": 930})
        plot.click(position={"x":1,"y":40})
        expect(el("#u-day-note")).to_contain_text("ChatGPT 7% used")
        el("#u-agent").select_option("local")
        expect(el(".u-plan-empty")).to_contain_text("Local models")
        el("#u-agent").select_option("claude")
        expect(plot.locator(".u-point-chatgpt")).to_have_count(0)
        expect(el("#u-day-note")).to_contain_text("24.6% used")
        el("#u-agent").select_option("all")
        el("[data-u-metric=tokens]").click()
        for provider, amount in expected.items():
            el("#u-agent").select_option(provider)
            expect(el("#u-tokens")).to_have_text(f"{amount:,}")
        el("#u-agent").select_option("all")
        for days, n in [(30, 14), (90, 15), (0, 26)]:
            el("#u-range").select_option(str(days))
            expect(el("#u-chats")).to_have_text(str(n))
        expect(el("tbody tr")).to_have_count(20)
        el("[data-u-more]").click()
        expect(el("tbody tr")).to_have_count(29)
        el("#u-filter").fill("café 日")
        expect(el("tbody tr")).to_have_count(1)
        expect(el("tbody tr")).to_contain_text("<img src=x>")
        expect(el("tbody img")).to_have_count(0)
        # A background refresh should preserve the user's search and focus.
        el("#u-filter").evaluate("e=>e.setSelectionRange(1,3)")
        api(
            "create",
            {
                "title": "One more project",
                "mode": "read",
                "prompt": "No work required.",
            },
        )
        expect(el("#u-projects")).to_have_text("4")
        expect(el("#u-filter")).to_be_focused()
        assert el("#u-filter").evaluate("e=>[e.selectionStart,e.selectionEnd]") == [
            1,
            3,
        ]
        el("#u-filter").fill("")
        el("#u-range").select_option("7")
        el("[data-u-scope=projects]").click()
        expect(el("tbody tr")).to_have_count(4)
        for w, h in (
            (320, 660),
            (370, 710),
            (414, 900),
            (650, 810),
            (905, 788),
            (1050, 800),
            (1170, 800),
            (1297, 800),
        ):
            page.set_viewport_size({"width": w, "height": h})
            check_layout(page)
            if w == 370:
                capture("usage-compact")
        page.set_viewport_size({"width": 1280, "height": 900})
        el("[data-interface=advanced]").click()
        el("[data-theme-shortcut=light]").click()
        el("[data-page=usage]").click()
        el("[data-u-scope=chats]").click()
        expect(el("tbody tr")).to_have_count(13)
        capture("usage-light")
        el("[data-u-metric=plan]").click()
        expect(el(".u-timeline .u-point-chatgpt")).to_have_count(6)
        capture("plan-light")
        el("tbody [data-chat]").first.click()
        expect(el(".e-user").last).to_contain_text("neighborhood photo walk")
        el(".kind-switch [data-easy=report]").click()
        el('tbody [data-chat="chat-0"]').click()
        expect(el(".e-row-meta").last).to_contain_text("Cross-check")
        expect(el("#e-route")).to_contain_text("Work together · 3 requests")
        assert not errors, errors
        browser.close()
        print(
            f"PASS {opts.browser} retained totals {expected}, 7/30/90/all, chats, runs, helpers, shares, plan timeline and reset boundaries, project filtering, pagination, focus during sync, escaping, resizing and light theme"
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("bin", type=Path)
    parser.add_argument("--browser", choices=["chrome", "chromium", "webkit"], default="chrome")
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument("--axe", type=Path)
    options = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="usage-") as tmp:
        root = Path(tmp)
        amounts, prompts, today_tokens = seed(root)
        runner = launcher(root)
        with bridge(options.bin.resolve(), root) as (api, ep, _):
            drive(options, api, ep, runner, amounts, prompts, today_tokens)
