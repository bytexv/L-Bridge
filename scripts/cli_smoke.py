"""Optional POSIX compatibility smoke with genuine CLI binaries and synthetic loopback responses.
Run on macOS with Python 3.14+ in a disposable account/profile. No account sign-in or model calls are needed.
Usage: python3 scripts/cli_smoke.py L-BRIDGE CLAUDE CODEX
"""

import http.server, json, secrets, subprocess, sys, tempfile, threading, time, urllib.request
from pathlib import Path


def main(entry, claude, codex):
    received = {}
    easy_requests = {}
    easy_handoffs = []
    attempts = {"Claude": 0, "Codex": 0}
    faults = []
    key_c = secrets.token_hex(32)
    key_o = secrets.token_hex(32)

    def reject(error):
        faults.append(error)

    class Endpoint(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def response(self, body, ctype="application/json", code=200):
            if not isinstance(body, bytes):
                body = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_CONNECT(self):
            self.response({}, code=403)

        def do_GET(self):
            self.response({"data": [], "models": []})

        def do_POST(self):
            data = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            if self.headers.get("Content-Encoding") == "zstd":
                from compression.zstd import decompress

                data = decompress(data)
            if self.headers.get("Content-Encoding") == "gzip":
                import gzip

                data = gzip.decompress(data)
            path = self.path.split("?")[0]
            if path not in ["/v1/messages", "/v1/responses"]:
                self.response({"input_tokens": 12})
                return
            a = "Claude" if path.endswith("messages") else "Codex"
            if key_c.encode() in data or key_o.encode() in data:
                reject("key in model text")
            if a == "Claude" and self.headers.get("X-Api-Key") != key_c:
                reject("unexpected Claude key")
            if a == "Codex" and self.headers.get("Authorization") != "Bearer " + key_o:
                reject("unexpected Codex key")
            req = json.loads(data)
            tools = [tool.get("name", "") for tool in req.get("tools", [])]
            if any(
                t in tools
                for t in [
                    "view_image",
                    "web_search",
                    "multi_agent_v1",
                    "shell",
                    "goals",
                    "Bash",
                    "WebSearch",
                    "WebFetch",
                    "Read",
                    "Write",
                ]
            ):
                reject("unexpected native tools")
            if b"Easy fixture" in data:
                if b"bridge_join" in data or b"LBRIDGE_RUN_TOKEN" in data:
                    reject("project tools available to Easy Mode")
                easy_handoffs.append((a, b"Offline fixture for Claude completed." in data, b"Offline fixture for Codex completed." in data))
                easy_requests[a] = {
                    "model": req.get("model"),
                    "effort": (req.get("reasoning") or req.get("output_config") or {}).get("effort"),
                    "speed": req.get("service_tier") or req.get("speed"),
                    "tools": tools,
                }
            # Ask each real CLI for a single bridge_join, then inspect the receipt.
            if b"Run the offline fixture" in data:
                attempts[a] += 1
            wants_join = attempts[a] == 1 and b"Run the offline fixture" in data
            join = {"goal_id": gid if wants_join else "", "role": "Reviewer" if a == "Claude" else "Builder"}
            print(
                "Fixture request",
                a,
                "advertised bridge_join",
                b"bridge_join" in data,
                "join requested",
                wants_join,
                flush=True,
            )
            if b"Run the offline fixture" in data:
                received[a] = {"bridge": b"bridge_join" in data, "advertised": tools, "model": req["model"]}
            reply = "Offline fixture for " + a + " completed."
            if a == "Claude":
                msg = {
                    "id": "msg_fixture",
                    "type": "message",
                    "role": "assistant",
                    "model": req["model"],
                    "content": [],
                    "stop_reason": None,
                    "stop_sequence": None,
                    "usage": {"input_tokens": 42, "output_tokens": 1},
                }
                if not req.get("stream"):
                    msg.update(content=[{"type": "text", "text": reply}], stop_reason="end_turn")
                    self.response(msg)
                    return
                events = [
                    {"type": "message_start", "message": msg},
                    {
                        "type": "content_block_start",
                        "index": 0,
                        "content_block": {"type": "text", "text": ""},
                    },
                    {
                        "type": "content_block_delta",
                        "index": 0,
                        "delta": {"type": "text_delta", "text": reply},
                    },
                    {"type": "content_block_stop", "index": 0},
                    {
                        "type": "message_delta",
                        "delta": {"stop_reason": "end_turn", "stop_sequence": None},
                        "usage": {"output_tokens": 7},
                    },
                    {"type": "message_stop"},
                ]
                if wants_join:
                    events[1]["content_block"] = {
                        "type": "tool_use",
                        "id": "toolu_join",
                        "name": "mcp__lbridge__bridge_join",
                        "input": {},
                    }
                    events[2]["delta"] = {"type": "input_json_delta", "partial_json": json.dumps(join)}
                    events[4]["delta"]["stop_reason"] = "tool_use"
            else:
                msg = {
                    "type": "message",
                    "id": "msg_fixture",
                    "role": "assistant",
                    "content": [{"type": "output_text", "text": reply, "annotations": []}],
                    "status": "completed",
                }
                resp = {
                    "id": "resp_fixture",
                    "object": "response",
                    "created_at": int(time.time()),
                    "model": req["model"],
                    "status": "in_progress",
                    "output": [],
                }
                done = {
                    **resp,
                    "output": [msg],
                    "status": "completed",
                    "usage": {"input_tokens": 42, "output_tokens": 7, "total_tokens": 49},
                }
                if not req.get("stream"):
                    self.response(done)
                    return
                events = [
                    {"type": "response.created", "response": resp},
                    {
                        "type": "response.output_item.added",
                        "output_index": 0,
                        "item": {**msg, "content": [], "status": "in_progress"},
                    },
                    {
                        "type": "response.output_text.delta",
                        "output_index": 0,
                        "content_index": 0,
                        "item_id": msg["id"],
                        "delta": reply,
                    },
                    {"type": "response.output_item.done", "output_index": 0, "item": msg},
                    {"type": "response.completed", "response": done},
                ]
                if wants_join:
                    fc = {
                        "id": "fc_join",
                        "type": "function_call",
                        "namespace": "mcp__lbridge",
                        "name": "bridge_join",
                        "arguments": json.dumps(join),
                        "call_id": "call_join",
                        "status": "completed",
                    }
                    done["output"] = [fc]
                    events = [
                        events[0],
                        {
                            "type": "response.output_item.added",
                            "output_index": 0,
                            "item": {**fc, "arguments": "", "status": "in_progress"},
                        },
                        {
                            "type": "response.function_call_arguments.delta",
                            "output_index": 0,
                            "item_id": fc["id"],
                            "delta": fc["arguments"],
                        },
                        {"type": "response.output_item.done", "output_index": 0, "item": fc},
                        events[-1],
                    ]
            stream = "".join(
                "event: " + ev["type"] + "\ndata: " + json.dumps(ev) + "\n\n" for ev in events
            )
            self.response(stream.encode(), "text/event-stream")

    with (
        tempfile.TemporaryDirectory(prefix="Offline bridge ") as tmp,
        http.server.ThreadingHTTPServer(("127.0.0.1", 0), Endpoint) as site,
    ):
        root = Path(tmp)
        address = "http://127.0.0.1:" + str(site.server_port)
        threading.Thread(target=site.serve_forever, daemon=True).start()
        env = {
            "HOME": tmp,
            "USER": "fixture",
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
            "TMPDIR": tmp,
            "LANG": "en_US.UTF-8",
            "CLAUDE_CONFIG_DIR": str(root / "claude"),
            "CODEX_HOME": str(root / "codex"),
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
            "DISABLE_AUTOUPDATER": "1",
            "NO_COLOR": "1",
            "NO_PROXY": "localhost,127.0.0.1",
            "no_proxy": "localhost,127.0.0.1",
            "HTTP_PROXY": address,
            "HTTPS_PROXY": address,
            "ALL_PROXY": address,
            "http_proxy": address,
            "https_proxy": address,
            "FIXTURE_C": key_c,
            "FIXTURE_O": key_o,
            "FIXTURE_CLAUDE": str(claude),
            "FIXTURE_CODEX": str(codex),
            "FIXTURE_ADDR": address,
        }
        for name in ["claude", "codex"]:
            (root / name).mkdir(mode=0o700)
        wrappers = {}
        for name, command in {
            "claude": 'export ANTHROPIC_BASE_URL="$FIXTURE_ADDR" ANTHROPIC_API_KEY="$FIXTURE_C"\nunset FIXTURE_O FIXTURE_C\nexec "$FIXTURE_CLAUDE" "$@"',
            "codex": 'export OPENAI_BASE_URL="$FIXTURE_ADDR/v1" CODEX_API_KEY="$FIXTURE_O"\nunset FIXTURE_O FIXTURE_C\nexec "$FIXTURE_CODEX" -c "openai_base_url=\\"$OPENAI_BASE_URL\\"" "$@"',
        }.items():
            w = root / (name + " offline fixture")
            w.write_text("#!/bin/sh\n" + command + "\n")
            w.chmod(0o700)
            wrappers[name] = str(w)
        p = subprocess.Popen(
            [entry, "--serve", "--no-open", "--data-dir", root / "data", "--port", "0"],
            cwd=tmp,
            env=env,
            stderr=subprocess.DEVNULL,
        )
        endpoint = root / "data/endpoint.json"
        try:
            stop = time.monotonic() + 10
            while time.monotonic() < stop and not endpoint.exists():
                time.sleep(0.05)
            ep = json.loads(endpoint.read_text())

            def api(path, body=None):
                req = urllib.request.Request(
                    ep["url"] + "/api/" + path,
                    data=None if body is None else json.dumps(body).encode(),
                    headers={
                        "Authorization": "Bearer " + ep["token"],
                        "Content-Type": "application/json",
                    },
                )
                with urllib.request.urlopen(req, timeout=25) as r:
                    return json.load(r)

            api(
                "runner/settings",
                {
                    **wrappers,
                    "rounds": 1,
                    "turn_seconds": 45,
                    "servers": [],
                },
            )
            api("runner/models",{
                    "previous_claude": "", "previous_codex": "",
                    "claude_model": "claude-sonnet-4-5",
                    "codex_model": "gpt-5.4",
                },
            )
            # Query the genuine app-server transport with a disposable CLI home.
            # The fixture does not grant a subscription, so account limits stay absent.
            try:
                snap=api("runner/usage",{"confirm":True})
                assert not snap.get("windows") and snap.get("lifetime_tokens") is None
                assert snap.get("models")
                print("PASS real app-server model catalog with no fabricated plan usage",len(snap["models"]),flush=True)
            except urllib.error.HTTPError as exc:
                assert exc.code==400 and "did not report" in str(exc.read())
                print("No catalog returned by this offline CLI. No account data was fabricated.",flush=True)
            # Inspect actual model requests, not only the terminal flags.
            listing = api("easy/catalog", {"confirm": True})
            sets = listing["catalog"]
            print("SDK model counts", {k: len(v or []) for k, v in sets.items()}, listing.get("issues"))
            assert sets["chatgpt"] and sets["claude"]
            opus = next(m for m in sets["claude"] if m["id"] == "opus")
            gpt = next(m for m in sets["chatgpt"] if m.get("fast") and "high" in m.get("efforts", []))
            chat = api("easy/send", {
                "prompt": "Easy fixture · write a short answer", "style": "together", "kind": "chat",
                "choices": [{"provider": "claude", "model": "opus", "effort": "medium", "fast": bool(opus.get("fast"))},
                            {"provider": "chatgpt", "model": gpt["id"], "effort": "high", "fast": True}],
                "individual": True,
            })
            deadline = time.monotonic() + 50
            while chat["active"] and time.monotonic() < deadline:
                time.sleep(.15)
                chat = api("easy/sync", {"chat_id": chat["chat"]["id"]})
            turn = chat["chat"]["turns"][0]
            answers = turn["replies"] + [turn["result"]]
            print("Easy", [(r["status"], r["input_tokens"], r["output_tokens"]) for r in answers], easy_requests)
            assert [r["status"] for r in answers] == ["done", "done", "done"]
            assert all(r["usage_reported"] for r in answers)
            assert easy_handoffs == [("Claude", False, False), ("Codex", True, False), ("Claude", True, True)]
            assert all(not v["tools"] for v in easy_requests.values())
            if opus.get("fast"):
                assert easy_requests["Claude"]["speed"] == "fast"
            assert easy_requests["Codex"]["speed"] == "priority"
            assert easy_requests["Codex"]["effort"] == "high"
            assert easy_requests["Claude"]["effort"] == "medium"
            assert "Easy fixture" not in json.dumps(api("state"))
            print("PASS Easy handoff, requested efforts, Codex priority and usage through genuine CLIs")
            gid = api(
                "create",
                {
                    "title": "CLI smoke",
                    "prompt": "Run the offline fixture and return one line.",
                    "mode": "read",
                    "limit": 120,
                },
            )["id"]
            api("team/start", {"goal_id": gid})
            stop = time.monotonic() + 54
            while time.monotonic() < stop:
                state = api("state")
                if not state["busy"]:
                    break
                time.sleep(0.15)
            goal = state["goals"][0]
            for result in (state, api("export?goal=" + gid)):
                dump = json.dumps(result)
                assert not any(value in dump for value in (key_c, key_o, ep["token"])), (
                    "key in dashboard or export"
                )
            team = goal["team"]
            print(
                "Team",
                team["status"],
                [
                    (k, x["status"], x["input_tokens"], x["output_tokens"])
                    for k, x in team["agents"].items()
                ],
            )
            if team["status"] != "limited":
                print("The offline run did not finish a full round. No runner diagnostics are printed.")
            assert not faults, faults
            assert team["status"] == "limited"
            for name in ["Claude", "Codex"]:
                assert name in received, name + " did not reach local fixture"
                assert any(
                    m["body"] == "Offline fixture for " + name + " completed." for m in goal["messages"]
                )
            print("Agent roles", [x["role"] for x in goal["agents"].values()])
            assert {a: v["role"] for a, v in goal["agents"].items()} == {
                "chatgpt": "Builder",
                "claude": "Reviewer",
            }
            assert all(entry["bridge"] for entry in received.values())
            for label, agent, model in (("Claude","claude","claude-sonnet-4-5"), ("Codex","chatgpt","gpt-5.4")):
                assert received[label]["model"].startswith(model), (label,received[label]["model"])
                usage=team["agents"][agent]
                assert usage["requested_model"]==model and usage["usage_reported"]
                assert usage["input_tokens"]>0 and usage["output_tokens"]>0
            print("PASS independent model flags reached both providers and both reported run usage")
            print(
                "PASS real CLI flags, scoped MCP calls, local responses, event parsing and redaction. No live model.",
                flush=True,
            )
        finally:
            if endpoint.exists():
                subprocess.run(
                    [entry, "--stop", "--data-dir", root / "data"],
                    env=env,
                    capture_output=True,
                    timeout=14,
                )
            if p.poll() is None:
                p.terminate()
            p.wait(timeout=8)
            site.shutdown()


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.platform != "darwin" or sys.version_info < (3, 14):
        raise SystemExit(__doc__)
    main(*(Path(x).resolve() for x in sys.argv[1:4]))
