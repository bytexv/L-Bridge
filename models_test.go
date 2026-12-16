package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestModelChoicesAreIndependent(t *testing.T) {
	s, g := fixture(t)
	app := &App{s: s}
	rt := s.runtime
	for _, bad := range []string{"--output", "bad id", "a;echo", "x\ny", "sk-rejected", "ghp_test", "github_pat_fixture", "../x", "a//b", strings.Repeat("a", 241)} {
		if validModel(bad) {
			t.Errorf("accepted %q", bad)
		}
	}
	for _, good := range []string{"", "sonnet", "opus[1m]", "gpt-6.3-astra", "provider/model:rev1", "region.id@20261215"} {
		if !validModel(good) {
			t.Errorf("refused %q", good)
		}
	}
	change := M{"claude_model": "opus", "codex_model": "gpt-6.3-astra", "previous_claude": "", "previous_codex": ""}
	if _, err := rt.changeModels(change); err != nil {
		t.Fatal(err)
	}
	if _, err := rt.changeModels(change); err == nil {
		t.Fatal("stale save won")
	}
	req := httptest.NewRequest("POST", "/api/runner/settings", nil)
	if _, err := app.runtimeUI(req, M{"rounds": 2, "codex": "fixture"}); err != nil {
		t.Fatal(err)
	}
	c := s.state.Settings
	if c.ClaudeModel != "opus" || c.CodexModel != "gpt-6.3-astra" || c.Rounds != 2 {
		t.Fatal("tool settings reset models")
	}
	change = M{"claude_model": "", "codex_model": "gpt-6.3-astra", "previous_claude": "opus", "previous_codex": "gpt-6.3-astra"}
	rt.runs[g.ID] = func() {}
	if _, err := rt.changeModels(change); err == nil {
		t.Fatal("models changed mid-run")
	}
	delete(rt.runs, g.ID)
	if !rt.providers.gate.TryLock() {
		t.Fatal("check lock leaked")
	}
	if _, err := rt.changeModels(change); err == nil {
		t.Fatal("settings changed during sign-in")
	}
	rt.providers.gate.Unlock()
	previous := s.dir
	s.dir = filepath.Join(previous, "missing", "profile")
	if _, err := rt.changeModels(change); err == nil || !reflect.DeepEqual(s.state.Settings, c) {
		t.Fatal("failed save mutated settings")
	}
	s.dir = previous
	if _, err := rt.changeModels(change); err != nil {
		t.Fatal(err)
	}
	reopened, err := newStore(previous)
	if err != nil || reopened.state.Settings.CodexModel != c.CodexModel || reopened.state.Settings.ClaudeModel != "" {
		t.Fatal("independent reset failed to persist")
	}
	if _, err := rt.readCodex(context.Background(), M{}); err == nil {
		t.Fatal("unconfirmed account check")
	}
	rt.providers.set("chatgpt", authorization{key: "protected-test-value"})
	if _, err := rt.readCodex(context.Background(), M{"confirm": true}); err == nil || !strings.Contains(err.Error(), "billed separately") {
		t.Fatal("used API key to check subscription")
	}
}

func TestCodexAccountProtocolIsReadOnly(t *testing.T) {
	raw := `{"id":1,"result":{"userAgent":"fixture","other":"private"}}
{"method":"notice","params":{"private":"omit-me"}}
{"id":4,"result":{"data":[{"id":"fallback"},{"model":"demo/one","id":"one"},{"model":"bad id"},{"model":"--not-a-model"},{"model":"sk-private"},{"model":"hidden-model","hidden":true}],"nextCursor":"second"}}
{"id":5,"result":{"data":[{"model":"demo/one"},{"model":"gpt-6.3-astra"}]}}
{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":95}},"rateLimitsByLimitId":{"codex":{"primary":{"usedPercent":0,"windowDurationMins":300,"resetsAt":2000000000},"secondary":{"usedPercent":75,"windowDurationMins":10080,"resetsAt":2500000000}},"other":{"primary":{"usedPercent":32}}}}}
{"id":3,"result":{"summary":{"lifetimeTokens":1234567,"accountEmail":"omit-me"}}}
`
	var out bytes.Buffer
	m := codexRead(json.NewEncoder(&out), bufio.NewScanner(strings.NewReader(raw)))
	if len(m.Windows) != 2 || m.Windows[0].Name != "5 hours" || *m.Windows[0].Used != 0 || m.Windows[1].Name != "7 days" || *m.Windows[1].Used != 75 || *m.Lifetime != 1234567 {
		t.Fatalf("bad provider snapshot: %+v", m)
	}
	if !reflect.DeepEqual(m.Models, []string{"fallback", "demo/one", "gpt-6.3-astra"}) {
		t.Fatal("bad choices", m.Models)
	}
	data, _ := json.Marshal(m)
	for _, secret := range []string{"omit-me", "private", "accountEmail", "nextCursor", "hidden-model"} {
		if bytes.Contains(data, []byte(secret)) {
			t.Fatal("raw model reply leaked")
		}
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	methods := []string{"initialize", "initialized", "account/rateLimits/read", "account/usage/read", "model/list", "model/list"}
	if len(lines) != len(methods) {
		t.Fatal("unexpected requests")
	}
	for i, line := range lines {
		var v M
		if json.Unmarshal([]byte(line), &v) != nil || str(v, "method") != methods[i] {
			t.Fatal("unexpected account method")
		}
	}
	raw = `{"id":1,"result":{}}
{"id":2,"result":{"rateLimits":{"primary":{"usedPercent":-1},"secondary":{"usedPercent":150}}}}
{"id":3,"result":{"summary":{"lifetimeTokens":-12}}}
{"id":4,"error":{"message":"private sign-in error"}}
`
	m = codexRead(json.NewEncoder(&out), bufio.NewScanner(strings.NewReader(raw)))
	if len(m.Windows) != 0 || len(m.Models) != 0 || m.Lifetime != nil {
		t.Fatal("invalid or missing response became real usage")
	}
}

func TestMeterIsolationAndTokenRules(t *testing.T) {
	s, _ := fixture(t)
	rt := s.runtime
	st := runnerStream{agent: "claude", onRate: rt.recordClaude}
	st.Write([]byte(`{"type":"system","subtype":"init","model":"claude-selected"}
{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","rateLimitType":"seven_day","resetsAt":2500000000,"utilization":0.4215,"account":"private"}}
{"type":"rate_limit_event","rate_limit_info":{"status":"allowed_warning","rateLimitType":"five_hour","resetsAt":2300000000,"utilization":0.93}}
{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":55,"output_tokens":10,"cache_read_input_tokens":5,"cache_creation_input_tokens":20}}
`))
	if st.model != "claude-selected" || !st.hasUsage || st.input != 80 || st.output != 10 || st.cached != 5 || st.written != 20 {
		t.Fatal("Claude cache arithmetic")
	}
	w := rt.meters["claude"].Windows
	if len(w) != 2 || *w[0].Used != 93 || *w[1].Used != 42.15 || w[1].Name != "7 days" {
		t.Fatal("bad Claude plan windows", w)
	}
	if bad, ok := claudeRate([]byte(`{"rate_limit_info":{"status":"allowed","utilization":18}}`)); !ok || bad.Used != nil {
		t.Fatal("fraction out of range accepted")
	}
	if _, ok := claudeRate([]byte(`{"rate_limit_info":{"status":"unknown"}}`)); ok {
		t.Fatal("unknown status accepted")
	}
	rt.recordClaude(usageWindow{Name: "5 hours", Status: "allowed", Checked: time.Now().Unix()})
	if len(rt.meters["claude"].Windows) != 2 || rt.meters["claude"].Windows[0].Used != nil {
		t.Fatal("stale percent survived missing update")
	}
	if _, ok := rt.meters["chatgpt"]; ok {
		t.Fatal("Claude changed ChatGPT usage")
	}
	if err := s.save(); err != nil {
		t.Fatal(err)
	}
	disk, _ := os.ReadFile(filepath.Join(s.dir, "state.json"))
	if bytes.Contains(disk, []byte("account_usage")) || bytes.Contains(disk, []byte("42.15")) {
		t.Fatal("account snapshot saved to profile")
	}
	codex := runnerStream{agent: "chatgpt"}
	codex.Write([]byte(`{"type":"turn.started","model":"codex-selected"}
{"type":"turn.completed","usage":{"input_tokens":5,"cached_input_tokens":4,"output_tokens":8}}
`))
	if !codex.hasUsage || codex.input != 5 || codex.cached != 4 || codex.output != 8 || codex.model != "codex-selected" {
		t.Fatal("Codex cached input double-counted")
	}
	missing := runnerStream{agent: "chatgpt"}
	for _, u := range []M{{}, {"input_tokens": 1.0}, {"input_tokens": -1.0, "output_tokens": 4.0}, {"input_tokens": 1.0, "output_tokens": 0.1}, {"input_tokens": 1.0, "output_tokens": 2.0, "cached_input_tokens": 3.0}} {
		missing.readTokens(u)
		if missing.hasUsage {
			t.Fatal("invalid token usage accepted")
		}
	}
	missing.readTokens(M{"input_tokens": 0.0, "output_tokens": 0.0})
	if !missing.hasUsage {
		t.Fatal("real zero usage lost")
	}
}

func TestScopedClaudeMeter(t *testing.T) {
	s, _ := fixture(t)
	rt := s.runtime
	s.state.Settings.Claude = executablePath()
	if _, err := rt.claudeMeter(M{"op": "connect"}); err == nil {
		t.Fatal("prepared without confirmation")
	}
	out, err := rt.claudeMeter(M{"op": "connect", "confirm": true})
	if err != nil {
		t.Fatal(err)
	}
	link := rt.claudeLink
	raw, err := os.ReadFile(link.path)
	if err != nil || !bytes.Contains(raw, []byte("--claude-meter")) || !strings.Contains(str(out.(M), "command"), "--settings") {
		t.Fatal("missing single-session override")
	}
	app := &App{s: s}
	http := httptest.NewUnstartedServer(app)
	app.endpoint = Endpoint{URL: "http://" + http.Listener.Addr().String(), Token: id()}
	http.Start()
	defer http.Close()
	if err := writeEndpoint(s.dir, app.endpoint); err != nil {
		t.Fatal(err)
	}
	payload := `{"transcript_path":"private-file","session_id":"private-session","workspace":{"current_dir":"private-directory"},"rate_limits":{"five_hour":{"used_percentage":17.5,"resets_at":2200000000},"seven_day":{"used_percentage":24.75,"resets_at":2200100000},"spend_limit":{"used_usd":934.353}}}`
	line := meterStatus(s.dir, link.session, strings.NewReader(payload))
	s.mu.Lock()
	snap := rt.meters["claude"]
	s.mu.Unlock()
	if !strings.Contains(line, "17.5%") || len(snap.Windows) != 2 || *snap.Windows[1].Used != 24.75 {
		t.Fatal("bad status line", line)
	}
	data, _ := json.Marshal(snap)
	profile, _ := os.ReadFile(filepath.Join(s.dir, "state.json"))
	for _, piece := range []string{"private-", "934.353", link.session, app.endpoint.Token} {
		if strings.Contains(string(data)+line+string(profile), piece) {
			t.Fatal("raw status-line data retained")
		}
	}
	if _, err := rt.claudeMeter(M{"op": "disconnect"}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(link.path); !os.IsNotExist(err) {
		t.Fatal("temporary file remained")
	}
	if !strings.Contains(meterStatus(s.dir, link.session, strings.NewReader(payload)), "disconnected") {
		t.Fatal("old session remained connected")
	}
	for _, v := range []string{`{}`, `{"rate_limits":{"five_hour":{"used_percentage":-4}}}`, "broken"} {
		if _, ok := readPlan(strings.NewReader(v)); ok {
			t.Fatal("invalid data became a reading")
		}
	}
	for _, bad := range []string{"a\nb", "%USERPROFILE%", "$secret", "hello\"", "a!x"} {
		if _, err := shellMeterArg(bad, true); err == nil {
			t.Fatal("unsafe Windows path", bad)
		}
	}
	if q, _ := shellMeterArg("a'b $(name)", false); q != `'a'"'"'b $(name)'` {
		t.Fatalf("bad shell quoting %q", q)
	}
}
