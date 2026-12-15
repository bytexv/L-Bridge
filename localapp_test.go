package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestDesktopBoundary(t *testing.T) {
	s, _ := fixture(t)
	app := &App{s: s, endpoint: Endpoint{URL: "http://127.0.0.1:48471", Token: id()}}
	launched := []string{}
	s.runtime.providers.launch = func(_ context.Context, agent string) error { launched = append(launched, agent); return nil }
	s.runtime.tokens["scoped"] = RunnerScope{"goal", "claude"}
	run := func(data, token string) int {
		r := httptest.NewRequest("POST", app.endpoint.URL+"/api/local-app", strings.NewReader(data))
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		return w.Code
	}
	for _, entry := range []struct{ agent, bundle string }{{"chatgpt", "com.openai.codex"}, {"claude", "com.anthropic.claudefordesktop"}} {
		cmd, err := desktopCommand(context.Background(), "darwin", entry.agent)
		if err != nil || strings.Join(cmd.Args, " ") != "/usr/bin/open -b "+entry.bundle {
			t.Fatal("macOS launch target")
		}
		cmd, err = desktopCommand(context.Background(), "windows", entry.agent)
		if err != nil || !strings.Contains(cmd.Args[len(cmd.Args)-1], "Get-StartApps") {
			t.Fatal("Windows launch target")
		}
		data := `{"op":"open","agent":"` + entry.agent + `"}`
		if run(data, "scoped") != 401 || run(data, app.endpoint.Token) != 200 {
			t.Fatal("desktop access")
		}
	}
	for _, input := range []string{`{"op":"open","agent":"other"}`, `{"op":"save","key":"not accepted","agent":"claude"}`, `{"agent":"claude","op":"open","path":"another app"}`} {
		if run(input, app.endpoint.Token) != 400 {
			t.Fatal("invalid request accepted")
		}
	}
	if strings.Join(launched, ",") != "chatgpt,claude" || s.runtime.busy() {
		t.Fatal("launch must be separate from a managed run")
	}
}
func TestCredentialIsolation(t *testing.T) {
	s, g := fixture(t)
	app := &App{s: s, endpoint: Endpoint{URL: "http://127.0.0.1:48471", Token: id()}}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	s.state.Settings.Claude = exe
	s.state.Settings.Codex = exe
	ps := s.runtime.providers
	key := id() + id()
	previous := key
	count := 0
	ps.prompt = func(_ context.Context, name string) (string, error) { count++; return key, nil }
	entries := map[string]string{}
	ps.vault = func(op, account, value string) (string, error) {
		switch op {
		case "save":
			entries[account] = value
		case "read":
			return entries[account], nil
		case "remove":
			delete(entries, account)
		}
		return "", nil
	}
	post := httptest.NewRequest("POST", "/api/local-app", nil)
	apply := func(agent, op string) string {
		t.Helper()
		a := M{"agent": agent, "op": op}
		out, err := app.localApp(post, a)
		if err != nil {
			t.Fatal(err)
		}
		if approval := str(out.(M), "approval"); approval != "" {
			a["approved"] = approval
			out, err = app.localApp(post, a)
			if err != nil {
				t.Fatal(err)
			}
		}
		b, _ := json.Marshal(out)
		if strings.Contains(string(b), key) || strings.Contains(string(b), previous) {
			t.Fatal("key returned to browser")
		}
		return str(out.(M), "status")
	}
	if apply("claude", "save") != "Vault enabled" || len(entries) != 1 || count != 1 {
		t.Fatal("vault save")
	}
	if apply("claude", "disable") != "CLI sign-in" || ps.get("claude").key != "" {
		t.Fatal("key still active")
	}
	if apply("claude", "unlock") != "Vault enabled" || count != 1 || ps.get("claude").key != key {
		t.Fatal("vault unlock")
	}
	key = id() + id()
	if apply("chatgpt", "session") != "Session only" || len(entries) != 1 {
		t.Fatal("session-only wrote to vault")
	}
	for _, test := range []struct{ agent, variable, value string }{{"claude", "ANTHROPIC_API_KEY", previous}, {"chatgpt", "CODEX_API_KEY", key}} {
		cmd := exec.Command(exe)
		value, err := ps.authorizeRunner(cmd, test.agent, nil)
		if err != nil || value != test.value {
			t.Fatal("runner key unavailable")
		}
		if !strings.Contains(strings.Join(cmd.Env, "\n"), test.variable+"="+test.value) || strings.Contains(strings.Join(cmd.Args, " "), test.value) {
			t.Fatal("incorrect credential transport")
		}
		if strings.Contains(strings.Join(withoutProviderKeys(cmd.Env), "\n"), test.value) {
			t.Fatal("child inherited key")
		}
		stream := &runnerStream{agent: test.agent, key: value, onEvent: func(text string) { t.Fatal("protected event emitted") }}
		event := `{"type":"result","subtype":"success","result":"` + value + `"}`
		if test.agent == "chatgpt" {
			event = `{"type":"item.completed","item":{"type":"agent_message","text":"` + value + `"}}`
		}
		for _, b := range []byte(event + "\n") {
			stream.Write([]byte{b})
		}
		if stream.final != "" || stream.failure == "" || strings.Contains(stream.failure, value) {
			t.Fatal("raw output exposed")
		}
	}
	if _, err := ps.authorizeRunner(exec.Command(exe+"-changed"), "claude", nil); err == nil {
		t.Fatal("different executable inherited key")
	}
	if !ps.containsKey(M{"a": []any{M{"nested": "prefix" + key}}}) {
		t.Fatal("nested credential was missed")
	}
	r := httptest.NewRequest("POST", app.endpoint.URL+"/api/message", strings.NewReader(`{"goal_id":"`+g.ID+`","body":"`+key+`"}`))
	r.Header.Set("Authorization", "Bearer "+app.endpoint.Token)
	w := httptest.NewRecorder()
	app.ServeHTTP(w, r)
	if w.Code != 400 || strings.Contains(w.Body.String(), key) {
		t.Fatal("accepted or reflected active key")
	}
	if err := s.save(); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"state.json", "state.json.bak"} {
		b, err := os.ReadFile(filepath.Join(s.dir, path))
		if err != nil || strings.Contains(string(b), key) || strings.Contains(string(b), previous) {
			t.Fatal("saved credential")
		}
	}
	for _, path := range []string{"/api/state", "/api/export?goal=" + g.ID} {
		out, err := app.ui(httptest.NewRequest("GET", path, nil), nil)
		b, _ := json.Marshal(out)
		if err != nil || strings.Contains(string(b), key) || strings.Contains(string(b), previous) {
			t.Fatal("credential in UI response")
		}
	}
	reloaded, err := newStore(s.dir)
	if err != nil || reloaded.runtime.providers.get("claude").key != "" || reloaded.runtime.providers.get("chatgpt").key != "" {
		t.Fatal("unexpected automatic unlock")
	}
	if apply("claude", "remove") != "CLI sign-in" || len(entries) > 0 {
		t.Fatal("vault delete")
	}
	ps.vault = func(string, string, string) (string, error) { return "", errors.New("vault unavailable") }
	if apply("claude", "save") != "Session only (vault unavailable)" {
		t.Fatal("expected memory-only fallback")
	}
	ps.prompt = func(context.Context, string) (string, error) { return "", errors.New("cancel") }
	identity := ps.get("claude").runner
	if _, err := app.localApp(post, M{"agent": "claude", "op": "save", "approved": identity}); err == nil || ps.get("claude").key != key {
		t.Fatal("cancel changed active key")
	}
	s.runtime.runs[g.ID] = func() {}
	if _, err := app.localApp(post, M{"agent": "claude", "op": "remove"}); err == nil {
		t.Fatal("credentials changed during a run")
	}
}
func TestRunnerCredentialDiagnostics(t *testing.T) {
	if os.PathSeparator == '\\' {
		t.Skip("POSIX runner fixture")
	}
	s, g := fixture(t)
	path := filepath.Join(t.TempDir(), "Test runner with spaces")
	if err := os.WriteFile(path, []byte("#!/bin/sh\nprintf '%s' \"$ANTHROPIC_API_KEY\" >&2\nprintf '{\"type\":\"result\",\"subtype\":\"error\",\"result\":\"%s\"}\\n' \"$ANTHROPIC_API_KEY\"\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	cfg := s.state.Settings
	cfg.Claude = path
	runner, err := runnerIdentity(path, nil)
	if err != nil {
		t.Fatal(err)
	}
	key := id() + id()
	s.runtime.providers.set("claude", authorization{key, runner, "Session only"})
	g.Team = &TeamRun{ID: id(), Agents: map[string]*RunnerState{"claude": {}}}
	err = s.runtime.runAgent(context.Background(), g.ID, g.Team.ID, "claude", 1, cfg)
	if err == nil || strings.Contains(err.Error(), key) || !strings.Contains(err.Error(), "protected credentials") {
		t.Fatal("runner failed to suppress private diagnostics")
	}
	b, _ := json.Marshal(s.state)
	if strings.Contains(string(b), key) {
		t.Fatal("persisted secret in runner data")
	}
}

// Opt-in platform check. Use a fresh, random test-only service ID. Never query
// an existing L-Bridge profile or prompt for a provider credential.
func TestDisposableNativeVault(t *testing.T) {
	if os.Getenv("LBRIDGE_TEST_VAULT") != "1" {
		t.Skip("set LBRIDGE_TEST_VAULT=1 in a test profile")
	}
	account := "L-Bridge/fixture/" + id()
	for i := 0; i < 2; i++ {
		mock := id() + id()
		if _, err := vault("save", account, mock); err != nil {
			t.Fatal("native vault write", err)
		}
		if i == 0 {
			t.Cleanup(func() {
				if _, err := vault("remove", account, ""); err != nil {
					t.Error("fixture cleanup failed", err)
				}
			})
		}
		if got, err := vault("read", account, ""); err != nil || got != mock {
			t.Fatal("vault round trip failed")
		}
	}
	if _, err := vault("remove", account, ""); err != nil {
		t.Fatal("vault removal failed", err)
	}
	if got, err := vault("read", account, ""); err == nil || got != "" {
		t.Fatal("removed fixture still present")
	}
}

func TestRunnerConsentCoversFileContents(t *testing.T) {
	file := filepath.Join(t.TempDir(), "tool")
	if err := os.WriteFile(file, []byte("version A"), 0700); err != nil {
		t.Fatal(err)
	}
	stamp, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	initial, err := runnerIdentity(file, nil)
	if err != nil {
		t.Fatal(err)
	}
	ps := newProviderSessions()
	ps.set("claude", authorization{id(), initial, "Session only"})
	if err = os.WriteFile(file, []byte("version B"), 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.Chtimes(file, stamp.ModTime(), stamp.ModTime()); err != nil {
		t.Fatal(err)
	}
	if _, err = ps.authorizeRunner(&exec.Cmd{Path: file}, "claude", nil); err == nil {
		t.Fatal("a same-length runner replacement inherited consent")
	}
}

func TestUnsetInheritedCredentials(t *testing.T) {
	input := []string{"PATH=fixture", "CODEX_ACCESS_TOKEN=one", "ClAuDe_CoDe_OAUTH_TOKEN=two", "ANTHROPIC_AUTH_TOKEN=three", "OPENAI_API_KEY=four", "LBRIDGE_RUN_TOKEN=five", "CODEX_API_KEY=six", "ANTHROPIC_API_KEY=seven"}
	if got := withoutProviderKeys(input); len(got) != 1 || got[0] != "PATH=fixture" {
		t.Fatal("credential inherited by unrelated child")
	}
}
