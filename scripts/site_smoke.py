"""Test the self-contained public site under a project path or on GitHub Pages."""

import argparse
import contextlib
import re
import shutil
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
VERSION = re.search(
    r'^const version = "(.+)"', (ROOT / "store.go").read_text(), re.MULTILINE
)[1]
RELEASE = "https://github.com/bytexv/L-Bridge/releases/download/v" + VERSION + "/"


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@contextlib.contextmanager
def serve(live):
    if live:
        yield "https://bytexv.github.io/L-Bridge/"
        return
    with tempfile.TemporaryDirectory() as temp:
        shutil.copytree(ROOT / "docs", Path(temp) / "L-Bridge")
        with ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(Handler, directory=temp)
        ) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                yield f"http://127.0.0.1:{server.server_port}/L-Bridge/"
            finally:
                server.shutdown()
                thread.join()


def exercise(pw, url, opt):
    errors, violations = [], []
    browser = (
        pw.webkit.launch()
        if opt.browser == "webkit"
        else pw.chromium.launch(channel="chrome")
    )
    p = browser.new_page(
        viewport={"width": 1440, "height": 920}, reduced_motion="reduce"
    )
    p.on("pageerror", lambda exc: errors.append(str(exc)))
    p.on(
        "response",
        lambda res: (
            errors.append((res.status, urlparse(res.url).path))
            if res.status >= 400
            else None
        ),
    )

    def intercept(route):
        req = route.request
        if (
            req.url.startswith(url)
            and req.method == "GET"
            and req.resource_type not in ("websocket", "fetch", "xhr")
        ):
            route.continue_()
        else:
            errors.append((req.resource_type, urlparse(req.url).hostname))
            route.abort()

    p.route("**/*", intercept)
    p.set_default_timeout(6500)
    p.goto(url, wait_until="load", timeout=30000)

    def capture(name, check=True):
        p.wait_for_timeout(160)
        if opt.screenshots:
            opt.screenshots.mkdir(parents=True, exist_ok=True)
            p.screenshot(path=opt.screenshots / (name + ".png"))
        if opt.axe and check:
            if not p.evaluate("typeof axe==='object'"):
                p.evaluate(opt.axe.read_text())
            hits = p.evaluate("""async()=> (await axe.run(document,{runOnly:{type:'tag',
             values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations
             .map(v=>[v.id,v.nodes.slice(0,3).map(n=>[n.target,n.failureSummary])])""")
            if hits:
                violations.append((name, hits))

    def jump(selector):
        p.locator(selector).first.evaluate(
            "e=>e.scrollIntoView({behavior:'instant',block:'center'})"
        )

    expect(p.locator("#headline")).to_contain_text("One prompt.")
    expect(p.locator("#motion")).to_have_accessible_name("Play animation")
    expect(p.locator(".windows")).to_have_attribute("href", RELEASE + "L-Bridge.exe")
    expect(p.locator(".mac")).to_have_attribute("href", RELEASE + "L-Bridge.dmg")
    expect(p.locator(".download-info a").last).to_have_attribute(
        "href", RELEASE + "SHA256SUMS.txt"
    )
    assert p.evaluate("""()=>[...document.links].every(e=>e.hash&&e.origin===location.origin?
       !!document.getElementById(e.hash.slice(1)):
       (e.origin===location.origin||['https://github.com','https://developer.microsoft.com'].includes(e.origin)))""")
    expect(p.locator("canvas").first).to_have_attribute(
        "width", re.compile(r"[1-9][0-9]{3,}")
    )
    capture("homepage")
    p.locator("#motion").click()
    expect(p.locator("#motion")).to_have_accessible_name("Pause animation")
    p.locator("#motion").click()
    p.keyboard.press("Control+Home")
    for w, h in [
        (320, 620),
        (360, 720),
        (390, 844),
        (480, 800),
        (640, 460),
        (768, 1024),
        (820, 740),
        (960, 720),
        (1024, 768),
        (1280, 800),
        (1920, 1080),
    ]:
        p.set_viewport_size({"width": w, "height": h})
        p.evaluate("window.scrollTo({top:0,behavior:'instant'})")
        p.wait_for_timeout(80)
        assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), w
        if w in (390, 1280):
            capture("website-" + str(w), w == 390)
    p.set_viewport_size({"width": 1280, "height": 915})
    jump("#demo")
    capture("example", False)
    for kind in ("work", "chat", "code"):
        p.locator(f'[data-example="{kind}"]').click()
        p.locator("#play").click()
        expect(p.locator("#answers")).to_be_visible()
        assert p.locator("#answers article").count() == 2
        first = p.locator("#answers p").last.inner_text()
        if kind == "work":
            jump("#demo")
            capture("handoff")
        p.locator("[data-style=compare]").click()
        assert p.locator("#answers p").last.inner_text() != first
        p.locator("[data-style=together]").click()
        p.locator("#play").click()
    jump("#features")
    for i in (1, 2, 3, 4, 0):
        detail = p.locator(".feature-list details").nth(i)
        detail.locator("summary").click()
        expect(p.locator("#feature")).to_have_attribute(
            "src", detail.locator("a").get_attribute("href")
        )
        p.locator("#feature").evaluate("img=>img.decode()")
        capture("features-" + str(i), i == 0)
    p.locator(".download-info a").first.click()
    expect(p.locator("#install")).to_have_attribute("open", "")
    for d in p.locator(".questions details:not(#install) summary").all():
        d.click()
    jump("#faq")
    capture("questions")
    assert not errors, errors
    assert not violations, str(violations)[:1300]
    assert p.evaluate("localStorage.length===0&&sessionStorage.length===0")
    print(
        "PASS",
        opt.browser,
        url,
        "single origin, 11 widths, reduced motion, 6 example paths, 5 feature views, FAQ, exact asset links",
        "and axe" if opt.axe else "",
    )
    browser.close()


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--browser", choices=["chrome", "webkit"], default="chrome")
    p.add_argument("--live", action="store_true")
    p.add_argument("--screenshots", type=Path)
    p.add_argument("--axe", type=Path)
    args = p.parse_args()
    with serve(args.live) as url, sync_playwright() as pw:
        exercise(pw, url, args)
