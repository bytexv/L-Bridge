package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestEasySDKDiscoveryAndFlags(t *testing.T) {
	var sent bytes.Buffer
	codes := `{"id":1,"result":{}}
{"id":4,"result":{"data":[{"id":"gpt-fixture","isDefault":true,"supportedReasoningEfforts":[{"reasoningEffort":"persistent"},{"reasoningEffort":"bogus"},{"reasoningEffort":"high"}],"serviceTiers":[{"id":"priority"}]},{"model":"legacy","additionalSpeedTiers":["fast"]},{"model":"quiet","serviceTiers":[],"additionalSpeedTiers":["fast"]},{"model":"hidden","hidden":true}]}}`
	catalog := codexDiscovery(json.NewEncoder(&sent), bufio.NewScanner(strings.NewReader(codes)), false).catalog
	if len(catalog) != 3 || !catalog[0].Fast || !catalog[0].Default || !catalog[1].Fast || catalog[2].Fast || strings.Join(catalog[0].Efforts, ",") != "high,persistent" {
		t.Fatal("unsupported Codex options", catalog)
	}
	if strings.Contains(sent.String(), "account/") || strings.Contains(sent.String(), "thread/") || strings.Contains(sent.String(), "turn/") {
		t.Fatal("non-discovery call")
	}
	sent.Reset()
	claude := `{"type":"control_response","response":{"request_id":"ignore","subtype":"success","response":{"models":[]}}}
{"type":"control_response","response":{"request_id":"catalog","subtype":"success","response":{"fast_mode_disabled_reason":"sdk_opt_in_required","account":{"name":"fixture-secret"},"models":[{"value":"opus","supportsFastMode":true,"supportsEffort":true,"supportedEffortLevels":["medium","xhigh","ultra","max","bogus"]},{"value":"default","supportsFastMode":true},{"value":"fable","supportsFastMode":true},{"value":"--bad"},{"value":"opus"}]}}}`
	models := claudeDiscovery(json.NewEncoder(&sent), bufio.NewScanner(strings.NewReader(claude)))
	if len(models) != 3 || !models[0].Fast || models[1].Fast || models[2].Fast || strings.Join(models[0].Efforts, ",") != "medium,xhigh,max" {
		t.Fatal("unsafe Claude choices", models)
	}
	raw, _ := json.Marshal(models)
	if strings.Contains(string(raw), "fixture-secret") || strings.Contains(sent.String(), "user_request") || strings.Count(sent.String(), "\n") != 1 {
		t.Fatal("catalog privacy")
	}
	disabled := claudeDiscovery(json.NewEncoder(&sent), bufio.NewScanner(strings.NewReader(strings.ReplaceAll(claude, "sdk_opt_in_required", "organization_disabled"))))
	if disabled[0].Fast {
		t.Fatal("organization blocked fast should be off")
	}
	s, _ := fixture(t)
	e := &s.runtime.easy
	e.setCatalog("chatgpt", catalog)
	e.setCatalog("claude", models)
	for _, c := range []easyChoice{{"claude", "opus", "xhigh", true}, {"chatgpt", "gpt-fixture", "persistent", true}, {"claude", "", "", false}} {
		if err := e.validateChoice(c); err != nil {
			t.Fatal(err)
		}
		args := easyArgs(c)
		joined := strings.Join(args, " ")
		if strings.Contains(joined, "mcp_servers") || strings.Contains(joined, "LBRIDGE_RUN_TOKEN") || strings.Contains(joined, "--allowedTools") {
			t.Fatal("workspace tools attached")
		}
		if c.Provider == "claude" {
			if args[slices.Index(args, "--tools")+1] != "" || !slices.Contains(args, "--strict-mcp-config") || !slices.Contains(args, "--no-session-persistence") || c.Fast != strings.Contains(joined, `"fastMode":true`) {
				t.Fatal("bad Claude args", args)
			}
		} else if !slices.Contains(args, `service_tier="fast"`) || !slices.Contains(args, `model_reasoning_effort="persistent"`) || !slices.Contains(args, "read-only") || !slices.Contains(args, "--ephemeral") || !slices.Contains(args, "features.shell_tool=false") {
			t.Fatal("bad codex args", args)
		}
	}
	for _, c := range []easyChoice{{"claude", "opus", "ultra", false}, {"chatgpt", "quiet", "", true}, {"claude", "fable", "", true}, {"chatgpt", "--model", "", false}, {"unknown", "model", "", false}, {"ollama", "model", "high", false}} {
		if e.validateChoice(c) == nil {
			t.Fatal("accepted unsupported model option", c)
		}
	}
	s.runtime.forgetMeter("chatgpt")
	if e.validateChoice(easyChoice{"chatgpt", "gpt-fixture", "high", true}) == nil {
		t.Fatal("stale catalog still in use")
	}
}

func TestEasyNoPrivateHistoryCrossing(t *testing.T) {
	prev := &easyTurn{Prompt: "shared request", Replies: []easyReply{
		{easyChoice: easyChoice{Provider: "claude"}, Status: "done", Text: "private-A"},
		{easyChoice: easyChoice{Provider: "chatgpt"}, Status: "done", Text: "private-B"},
	}}
	next := &easyTurn{Kind: "work", Style: "crosscheck", Prompt: "next\n\"story\" 日本", Replies: []easyReply{
		{easyChoice: easyChoice{Provider: "claude"}},
		{easyChoice: easyChoice{Provider: "chatgpt"}},
	}}
	c := &easyChat{Turns: []*easyTurn{prev, next}}
	req, err := easyPrompt(c, next, 0)
	if err != nil {
		t.Fatal(err)
	}
	policy, data := req.rule, req.input
	if !strings.Contains(data, "private-A") || strings.Contains(data, "private-B") || strings.Contains(data, "peer_draft") || !strings.Contains(policy, "Draft a complete answer") {
		t.Fatal("unexpected draft context")
	}
	next.Replies[0].Status, next.Replies[0].Text = "done", "Review this draft"
	req, err = easyPrompt(c, next, 1)
	if err != nil {
		t.Fatal(err)
	}
	policy, data = req.rule, req.input
	if !strings.Contains(data, "private-B") || strings.Contains(data, "private-A") || !strings.Contains(data, "Review this draft") || !strings.Contains(policy, "Check the other agent") {
		t.Fatal("unexpected review context")
	}
	next.Replies[0].Text = strings.Repeat("日", 64000)
	req, err = easyPrompt(c, next, 1)
	if err != nil {
		t.Fatal(err)
	}
	data = req.input
	if len(data) > 64000 || !json.Valid([]byte(data)) || !strings.Contains(data, "draft_is_excerpt") {
		t.Fatal("draft is not safely bounded")
	}
	next.Replies[1].Provider = "lmstudio"
	next.Replies[0].Status = "error"
	req, err = easyPrompt(c, next, 1)
	if err != nil {
		t.Fatal(err)
	}
	data = req.input
	if strings.Contains(data, "private-") || strings.Contains(data, "shared request") {
		t.Fatal("new provider received existing history")
	}
}

func easyWait(t *testing.T, app *App, chat string) *easyTurn {
	t.Helper()
	until := time.Now().Add(8 * time.Second)
	for time.Now().Before(until) {
		app.s.mu.Lock()
		if app.s.runtime.easy.active == "" {
			c := app.s.runtime.easy.find(chat)
			app.s.mu.Unlock()
			if c == nil {
				t.Fatal("chat missing")
			}
			return lastTurn(c)
		}
		app.s.mu.Unlock()
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("chat did not stop")
	return nil
}
func easyActive(app *App) (string, string) {
	app.s.mu.Lock()
	defer app.s.mu.Unlock()
	c := app.s.runtime.easy.Chats[0]
	return c.ID, lastTurn(c).ID
}

func TestEasyLocalAndCancellation(t *testing.T) {
	s, g := fixture(t)
	rt := s.runtime
	app := &App{s: s, endpoint: Endpoint{PID: 12345, Token: id(), URL: "http://127.0.0.1:55555"}}
	secret := id()
	rt.providers.set("claude", authorization{key: secret})
	started := make(chan struct{})
	synthetic := func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "127.0.0.1:8080" || r.Header.Get("Authorization") != "" {
			t.Error("nonlocal provider call")
		}
		if r.Method == "GET" {
			return responseForFixture(200, `{"data":[{"id":"Model 日本"}]}`), nil
		}
		raw, _ := io.ReadAll(r.Body)
		text := string(raw)
		for _, value := range []string{g.Prompt, g.Root, g.ID, secret, app.endpoint.Token} {
			if strings.Contains(text, value) {
				t.Error("private goal or key crossed into chat")
			}
		}
		switch {
		case strings.Contains(text, "Stop fixture"):
			close(started)
			<-r.Context().Done()
			return nil, r.Context().Err()
		case strings.Contains(text, "Echo fixture"):
			return responseForFixture(200, `{"choices":[{"message":{"content":"`+secret+`"}}]}`), nil
		default:
			return responseForFixture(200, `{"choices":[{"message":{"content":"<think>omit</think>Available answer"}}],"usage":{"prompt_tokens":900,"completion_tokens":81}}`), nil
		}
	}
	rt.local.http.Transport = fixtureTransport(synthetic)
	selected := easyChoice{Provider: "llamacpp", Model: "Model 日本"}
	a := M{"prompt": "Draft a note", "kind": "chat", "style": "solo", "choices": []easyChoice{selected}}
	if _, err := app.sendEasy(a); err != nil {
		t.Fatal(err)
	}
	key, turn := easyActive(app)
	t1 := easyWait(t, app, key)
	r := t1.Replies[0]
	if r.Text != "Available answer" || !r.Usage || r.Output != 81 || r.Input != 900 || r.Status != "done" {
		t.Fatalf("bad answer %+v", r)
	}
	got, _ := app.ui(httptest.NewRequest("GET", "/api/state", nil), nil)
	dump, _ := json.Marshal(got)
	if strings.Contains(string(dump), "Draft a note") || strings.Contains(string(dump), "Available answer") {
		t.Fatal("chat leaked to dashboard state")
	}
	state, _ := os.ReadFile(filepath.Join(s.dir, "state.json"))
	if strings.Contains(string(state), key) {
		t.Fatal("chat in workspace state")
	}
	a["chat_id"] = key
	a["last"] = "stale"
	if _, err := app.sendEasy(a); err == nil {
		t.Fatal("accepted a stale follow-up")
	}
	a["last"], a["prompt"] = turn, "Echo fixture"
	if _, err := app.sendEasy(a); err != nil {
		t.Fatal(err)
	}
	next := easyWait(t, app, key)
	if next.Replies[0].Status != "error" {
		t.Fatal("agent could echo other provider key")
	}
	raw, _ := os.ReadFile(filepath.Join(s.dir, "easy.json"))
	if strings.Contains(string(raw), secret) || strings.Contains(string(raw), "omit") {
		t.Fatal("private data written")
	}
	a["last"], a["prompt"] = next.ID, "Stop fixture"
	if _, err := app.sendEasy(a); err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("no request")
	}
	if !rt.busy() {
		t.Fatal("missing work guard")
	}
	if _, err := app.sendEasy(a); err == nil {
		t.Fatal("overlapping turn")
	}
	if _, err := app.ui(httptest.NewRequest("POST", "/api/update-stop", nil), M{"pid": float64(12345), "version": version}); err == nil {
		t.Fatal("allowed live update")
	}
	_, active := easyActive(app)
	action := M{"chat_id": key, "last": active, "confirm": true}
	if _, err := app.easyAPI(context.Background(), "delete", action); err == nil {
		t.Fatal("deleted active chat")
	}
	if _, err := app.easyAPI(context.Background(), "stop", action); err != nil {
		t.Fatal(err)
	}
	final := easyWait(t, app, key)
	if final.Replies[0].Status != "stopped" || rt.busy() {
		t.Fatal("failed to stop local request")
	}
	reopened, err := newStore(s.dir)
	if err != nil || len(reopened.runtime.easy.find(key).Turns) != 3 {
		t.Fatal("lost local history on restart")
	}
	if _, err = app.easyAPI(context.Background(), "delete", action); err != nil {
		t.Fatal(err)
	}
	reopened, err = newStore(s.dir)
	if err != nil || len(reopened.runtime.easy.Chats) != 0 {
		t.Fatal("deleted conversation returned")
	}
}

func TestEasyPreferencesAndDamage(t *testing.T) {
	s, _ := fixture(t)
	app := App{s: s}
	if s.appearance.Theme != "dark" || s.appearance.Mode != "" || s.runtime.easy.Settings.DefaultKind != "chat" {
		t.Fatal("fresh profile should start with dark Easy Chat")
	}
	if _, err := s.updateAppearance(M{"mode": "advanced", "theme": "light"}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.easyAPI(context.Background(), "settings", M{"default_kind": "code", "hide_tokens": true, "newline": true, "compare": true}); err != nil {
		t.Fatal(err)
	}
	next, err := newStore(s.dir)
	if err != nil || next.appearance.Mode != "advanced" || next.appearance.Theme != "light" || !reflect.DeepEqual(next.runtime.easy.Settings, easySettings{true, true, true, "code"}) {
		t.Fatal("profile did not round trip")
	}
	if _, err = next.updateAppearance(M{"mode": "easy"}); err != nil || next.appearance.Mode != "" || next.appearance.Theme != "light" {
		t.Fatal("mode change modified appearance")
	}
	path := filepath.Join(s.dir, "easy.json")
	for _, bad := range []string{`{"version":1,"settings":{"default_kind":"work"},"chats":[null]}`, `{"version":5}`, "{broken"} {
		if err = os.WriteFile(path, []byte(bad), 0600); err != nil {
			t.Fatal(err)
		}
		copy, err := newStore(s.dir)
		if err != nil || !copy.runtime.easy.locked || copy.runtime.easy.save(copy.dir) == nil {
			t.Fatal("unsafe chat history recovery")
		}
		if b, _ := os.ReadFile(path); string(b) != bad {
			t.Fatal("overwrote bad file")
		}
		if len(copy.state.Goals) != 1 {
			t.Fatal("project data affected by chat corruption")
		}
	}
}

func TestEasyProjectDeletion(t *testing.T) {
	s, g := fixture(t)
	app := App{s: s}
	g.Root = filepath.Join(t.TempDir(), "Do not delete Ω")
	if err := os.Mkdir(g.Root, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(g.Root, "Keep.txt")
	if err := os.WriteFile(path, []byte("unchanged"), 0600); err != nil {
		t.Fatal(err)
	}
	s.crops = map[string]steeringCrop{"self": {goal: g.ID}, "other": {goal: "unrelated"}}
	if err := s.save(); err != nil {
		t.Fatal(err)
	}
	a := M{"goal_id": g.ID, "created": g.Created, "cursor": float64(len(g.Messages))}
	if _, err := app.deleteProject(a); err == nil {
		t.Fatal("deleted without confirmation")
	}
	a["confirm"] = true
	g.add("user", "note", "new activity", "")
	if _, err := app.deleteProject(a); err == nil {
		t.Fatal("deleted new activity")
	}
	a["cursor"] = float64(len(g.Messages))
	s.runtime.runs["active"] = func() {}
	if _, err := app.deleteProject(a); err == nil {
		t.Fatal("deleted during a run")
	}
	delete(s.runtime.runs, "active")
	saved := s.dir
	s.dir = path
	if _, err := app.deleteProject(a); err == nil || len(s.state.Goals) != 1 || len(s.crops) != 2 {
		t.Fatal("failed to roll back deletion")
	}
	s.dir = saved
	if _, err := app.deleteProject(a); err != nil {
		t.Fatal(err)
	}
	reopened, err := newStore(saved)
	if err != nil || len(reopened.state.Goals) != 0 || len(s.crops) != 1 || s.crops["other"].goal != "unrelated" {
		t.Fatal("wrong deletion scope")
	}
	if b, err := os.ReadFile(path); err != nil || string(b) != "unchanged" {
		t.Fatal("touched user files")
	}
}
func TestEasyCueAndValidation(t *testing.T) {
	s, _ := fixture(t)
	app := App{s: s, endpoint: Endpoint{Token: id()}}
	ctx := context.Background()
	secret := id()
	s.runtime.providers.set("claude", authorization{key: secret})
	choices := []easyChoice{{Provider: "claude", Model: "opus", Fast: true}, {Provider: "ollama", Model: "example"}}
	a := M{"draft": "Private draft Ω", "kind": "chat", "style": "together", "choices": choices}
	result, err := app.easyAPI(ctx, "focus", a)
	if err != nil {
		t.Fatal(err)
	}
	key := result.(M)
	if !strings.HasPrefix(str(key, "id"), "ask-") || len(key) != 1 {
		t.Fatal("unexpected focus id")
	}
	value, err := app.easyAPI(ctx, "take-focus", key)
	raw, _ := json.Marshal(value)
	if err != nil || !strings.Contains(string(raw), "Private draft") || strings.Contains(string(raw), `"fast":true`) {
		t.Fatal("bad draft transfer")
	}
	if _, err = app.easyAPI(ctx, "take-focus", key); err == nil {
		t.Fatal("draft was reusable")
	}
	if _, err = os.Stat(filepath.Join(s.dir, "easy.json")); !os.IsNotExist(err) {
		t.Fatal("draft persisted")
	}
	for _, private := range []string{secret, app.endpoint.Token} {
		a["draft"] = private
		if _, err = app.easyAPI(ctx, "focus", a); err == nil {
			t.Fatal("transferred a key")
		}
		if _, err = app.sendEasy(M{"kind": "chat", "style": "solo", "choices": choices[1:], "prompt": private}); err == nil {
			t.Fatal("sent key")
		}
	}
	a["prompt"] = "unconfirmed"
	choices[0].Fast = false
	if _, err = app.sendEasy(a); err == nil || !strings.Contains(err.Error(), "confirm") {
		t.Fatal("mixed local and cloud without explicit sharing", err)
	}
	choices[0] = choices[1]
	if _, err = app.sendEasy(a); err == nil {
		t.Fatal("duplicate")
	}
	if _, err = app.easyAPI(ctx, "info", M{"page": "../state.json"}); err == nil {
		t.Fatal("unexpected file")
	}
	if len(s.runtime.easy.Chats) > 0 || s.runtime.busy() {
		t.Fatal("validation produced a turn")
	}
}

func TestRoleBoundariesAndHelpers(t *testing.T) {
	a := M{"role_mode": "assigned", "role_claude": "  Lead designer ", "role_chatgpt": "Visual QA"}
	roles, err := assignedRoles(a, []string{"claude", "chatgpt"})
	if err != nil || roles["claude"] != "Lead designer" {
		t.Fatal(err, roles)
	}
	a["role_chatgpt"] = "Bad\nrole"
	if _, err = assignedRoles(a, []string{"claude", "chatgpt"}); err == nil {
		t.Fatal("accepted multiline role")
	}
	s, _ := fixture(t)
	g, err := s.createProject("Assigned roles", "Mock project", "", "read", 120, roles, nil)
	if err != nil {
		t.Fatal(err)
	}
	for name, role := range roles {
		call(t, s, g, name, "bridge_join", M{"role": "unapproved role"})
		if g.Agents[name].Role != role || g.Mode != "read" {
			t.Fatal("did not retain role and permission")
		}
	}
	again, err := newStore(s.dir)
	if err != nil {
		t.Fatal(err)
	}
	copy, err := again.get(g.ID)
	if err != nil || !reflect.DeepEqual(copy.AssignedRoles, roles) {
		t.Fatal("role persistence failed")
	}
	if role, body := extractRole("**Role:** Designer\n\nAnswer"); role != "Designer" || body != "Answer" {
		t.Fatal(role, body)
	}
	for _, raw := range []string{"ROLE: Designer", "No label here\nAnswer", "ROLE: \nBody"} {
		if role, body := extractRole(raw); role != "" || body != raw {
			t.Fatal("invented a role", role, body)
		}
	}
	selected := []easyChoice{{Provider: "claude", Fast: true}, {Provider: "chatgpt"}}
	for _, bad := range []M{
		{"helpers_claude": 1.0}, {"helpers_chatgpt": -1.0, "confirm_helpers": true},
		{"helpers_chatgpt": 3.0, "confirm_helpers": true}, {"helpers_chatgpt": 0.9, "confirm_helpers": true},
		{"helpers_claude": "2", "confirm_helpers": true},
	} {
		if _, err := selectedHelpers(bad, selected); err == nil {
			t.Fatal("invalid request count", bad)
		}
	}
	args := M{"helpers_claude": 2.0, "helpers_chatgpt": 1.0, "confirm_helpers": true}
	if _, err := selectedHelpers(args, selected[1:]); err == nil {
		t.Fatal("added unselected provider")
	}
	helpers, err := selectedHelpers(args, selected)
	if err != nil || len(helpers) != 3 || helpers[0].Fast || helpers[1].Task == helpers[0].Task {
		t.Fatal("wrong team", err, helpers)
	}
	for i, h := range helpers {
		helpers[i].Status = "done"
		helpers[i].Text = h.Provider + "-only note"
	}
	turn := &easyTurn{Prompt: "Review", Kind: "work", Style: "crosscheck", RoleMode: "auto", Helpers: helpers, Replies: []easyReply{
		{easyChoice: selected[0], Role: "Planner"}, {easyChoice: selected[1]},
	}}
	chat := &easyChat{Turns: []*easyTurn{turn}}
	turn.Replies[0].Status, turn.Replies[0].Text = "done", "Peer draft"
	req, err := easyPrompt(chat, turn, 1)
	if err != nil {
		t.Fatal(err)
	}
	rule, body := req.rule, req.input
	if !strings.Contains(rule, "ROLE:") || !strings.Contains(body, "Planner") || !strings.Contains(body, "chatgpt-only note") || strings.Contains(body, "claude-only note") {
		t.Fatal("unexpected helper or peer context", body)
	}
	turn.Style = "compare"
	turn.Assigned = roles
	turn.RoleMode = "assigned"
	req, err = easyPrompt(chat, turn, 0)
	if err != nil {
		t.Fatal(err)
	}
	body = req.input
	if !strings.Contains(body, "Lead designer") || strings.Contains(body, "Visual QA") || strings.Contains(body, "chatgpt-only note") {
		t.Fatal("wrong compare context", body)
	}
}

func TestSharedGoalLifecycle(t *testing.T) {
	for _, scenario := range []string{"complete", "failure", "stop", "withheld", "repeat", "echo-final"} {
		t.Run(scenario, func(t *testing.T) {
			s, g := fixture(t)
			app := &App{s: s, endpoint: Endpoint{Token: id()}}
			choices := []easyChoice{{Provider: "llamacpp", Model: "start"}, {Provider: "lmstudio", Model: "partner"}}
			prompt := "Make one travel plan 日本"
			var calls []string
			wait := make(chan struct{})
			s.runtime.local.http.Transport = fixtureTransport(func(r *http.Request) (*http.Response, error) {
				if r.Method == "GET" {
					return responseForFixture(200, `{"data":[{"id":"start"}],"models":[{"type":"llm","loaded_instances":[{"id":"partner"}]}]}`), nil
				}
				var payload struct {
					Model    string
					Messages []struct{ Content string }
				}
				if json.NewDecoder(r.Body).Decode(&payload) != nil || len(payload.Messages) != 2 {
					t.Error("invalid request")
					return responseForFixture(400, "{}"), nil
				}
				text := payload.Messages[1].Content
				if !strings.Contains(text, prompt) || strings.Contains(text, "peer_draft") ||
					strings.Contains(text, g.Root) || strings.Contains(text, app.endpoint.Token) {
					t.Error("wrong or unsafe shared context")
				}
				stage := "start"
				if strings.Contains(text, "Second contribution") {
					stage = "combine"
				} else if strings.Contains(text, "Already provided by your partner") {
					stage = "build"
				}
				calls = append(calls, payload.Model+"/"+stage)
				var answer string
				switch stage {
				case "start":
					if strings.Contains(text, "Route A.") || strings.Contains(text, "Depart at 8.") {
						t.Error("invented handoff")
					}
					answer = "ROLE: Planner\nRoute A. Add the departure time."
					if scenario == "withheld" {
						answer = app.endpoint.Token
					}
				case "build":
					if !strings.Contains(text, `"Route A. Add the departure time."`) || !strings.Contains(text, `"Planner"`) {
						t.Error("missing first handoff")
					}
					if scenario == "failure" {
						return responseForFixture(500, "{}"), nil
					}
					if scenario == "stop" {
						close(wait)
						<-r.Context().Done()
						return nil, r.Context().Err()
					}
					answer = "ROLE: Scheduler\nDepart at 8."
					if scenario == "repeat" {
						answer = "ROLE: Scheduler\n**Route A.**  Add the departure time.\n"
					}
				case "combine":
					if !strings.Contains(text, `"Depart at 8."`) || !strings.Contains(text, `"Route A. Add the departure time."`) || !strings.HasSuffix(text, prompt) {
						t.Error("missing return handoff")
					}
					answer = "Take Route A at 8."
					if scenario == "echo-final" {
						answer = "Depart at 8."
					}
				default:
					t.Error("unknown collaboration step")
				}
				body, _ := json.Marshal(M{"choices": []M{{"message": M{"content": answer}}}, "usage": M{"prompt_tokens": 50, "completion_tokens": 5}})
				return responseForFixture(200, string(body)), nil
			})
			_, err := app.sendEasy(M{"choices": choices, "kind": "work", "prompt": prompt, "role_mode": "auto", "from_cue": true})
			if err != nil {
				t.Fatal(err)
			}
			key, turn := easyActive(app)
			if scenario == "stop" {
				select {
				case <-wait:
				case <-time.After(3 * time.Second):
					t.Fatal("second agent did not start")
				}
				s.mu.Lock()
				live := lastTurn(s.runtime.easy.find(key))
				if live.Replies[0].Status != "done" || live.Replies[1].Status != "running" || live.Result.Status != "waiting" {
					t.Error("wrong live state")
				}
				s.mu.Unlock()
				if _, err = app.easyAPI(context.Background(), "stop", M{"chat_id": key, "last": turn}); err != nil {
					t.Fatal(err)
				}
			}
			done := easyWait(t, app, key)
			want := []string{"start/start", "partner/build", "start/combine"}
			if scenario == "withheld" {
				want = want[:1]
			} else if scenario != "complete" && scenario != "echo-final" {
				want = want[:2]
			}
			if !slices.Equal(calls, want) || done.Style != "together" || done.Result == nil || !done.FromCue {
				t.Fatalf("wrong workflow %v", calls)
			}
			if scenario == "repeat" && (done.Replies[1].Status != "repeated" || done.Replies[1].Text == "" || done.Result.Status != "skipped") {
				t.Fatal("lost a repeated contribution or proceeded to integration")
			}
			if scenario == "echo-final" {
				if !done.Result.MatchesPart || done.Result.Status != "done" {
					t.Fatal("failed to flag a final verbatim copy")
				}
			} else if scenario == "complete" {
				if done.Result.Text != "Take Route A at 8." || done.Result.Status != "done" {
					t.Fatal("combined answer missing")
				}
			} else if done.Result.Status == "done" || done.Result.Text != "" || done.Result.Began != "" {
				t.Fatal("unexpected combined answer")
			}
			report, err := app.usageReport()
			if err != nil {
				t.Fatal(err)
			}
			var usage struct{ Groups []usageGroup }
			if json.Unmarshal(report.(json.RawMessage), &usage) != nil || len(usage.Groups[0].Entries[0].Items) != len(want) {
				t.Fatal("wrong call count")
			}
			var reloaded easyStore
			reloaded.load(s.dir)
			if reloaded.locked || lastTurn(reloaded.find(key)).Result.Status != done.Result.Status {
				t.Fatal("restart lost shared goal")
			}
		})
	}
}

func TestContributionBudgetAndHistory(t *testing.T) {
	a := easyChoice{Provider: "llamacpp", Model: "primary"}
	b := easyChoice{Provider: "lmstudio", Model: "secondary"}
	turn := &easyTurn{Kind: "code", Style: "together", Prompt: "Finish", RoleMode: "assigned", Assigned: map[string]string{"llamacpp": "Build", "lmstudio": "Connect"},
		Replies: []easyReply{{easyChoice: a, Text: "first" + strings.Repeat("甲", 32000) + "A", Status: "done"}, {easyChoice: b, Text: "second" + strings.Repeat("<&", 35000) + "B", Status: "done"}},
		Result:  &easyReply{easyChoice: a, Status: "waiting"}}
	c := &easyChat{Turns: []*easyTurn{turn}}
	r, err := easyPrompt(c, turn, 2)
	if err != nil || len(r.input) > 32000 || !r.excerpt || !strings.Contains(r.input, "Only excerpts") ||
		!strings.Contains(r.input, `"first`) || !strings.Contains(r.input, `A"`) || !strings.Contains(r.input, `"second`) || !strings.Contains(r.input, `B"`) {
		t.Fatal("handoff lost work or exceeded budget", err)
	}
	turn.Prompt = strings.Repeat("A", 31940)
	if _, err := easyPrompt(c, turn, 2); err == nil {
		t.Fatal("sent handoff without room for both parts")
	}
	turn.Prompt = "Finish"
	turn.Result.Text, turn.Result.Status = "Combined solution", "done"
	turn.Replies[0].Text, turn.Replies[1].Text = "First partial", "Second partial"
	turn.Replies[0].Truncated = true
	for i := 1; i <= 2; i++ {
		req, err := easyPrompt(c, turn, i)
		if err != nil || !req.excerpt || !strings.Contains(req.input, "Only excerpts") {
			t.Fatal("did not disclose an earlier output limit", req, err)
		}
	}
	next := &easyTurn{Kind: "chat", Style: "compare", Prompt: "More?", Replies: []easyReply{{easyChoice: a}, {easyChoice: b}}}
	c.Turns = append(c.Turns, next)
	for i, want := range []string{"Combined solution", "Second partial"} {
		r, err := easyPrompt(c, next, i)
		if err != nil || strings.Count(r.input, want) != 1 || strings.Contains(r.input, "First partial") || strings.Contains(r.input, []string{"Second partial", "Combined solution"}[i]) {
			t.Fatal("wrong follow-up history", r.input)
		}
	}
}

func TestLegacyReviewAndInterruptedCombination(t *testing.T) {
	dir := t.TempDir()
	first, second := easyReply{easyChoice: easyChoice{Provider: "claude"}, Status: "done"}, easyReply{easyChoice: easyChoice{Provider: "chatgpt"}, Status: "done"}
	c := &easyChat{ID: id(), Turns: []*easyTurn{
		{ID: id(), Kind: "work", Style: "together", Replies: []easyReply{first, second}},
		{ID: id(), Kind: "work", Style: "together", Replies: []easyReply{first, second}, Result: &easyReply{easyChoice: first.easyChoice, Status: "running"}},
	}}
	e := easyStore{Version: 1, Settings: easySettings{DefaultKind: "chat"}, Chats: []*easyChat{c}}
	if err := e.save(dir); err != nil {
		t.Fatal(err)
	}
	e.load(dir)
	if e.locked || e.Chats[0].Turns[0].Style != "crosscheck" || !e.Chats[0].Turns[0].LegacyReview || lastTurn(e.Chats[0]).Style != "together" || lastTurn(e.Chats[0]).Result.Status != "stopped" {
		t.Fatal("mislabelled old chats or failed to settle interrupted run")
	}
}

func TestTransientRunnerPreviews(t *testing.T) {
	var got []string
	for _, agent := range []string{"claude", "chatgpt"} {
		stream := runnerStream{agent: agent, key: "fixture-only", onText: func(s string) {
			got = append(got, s)
		}}
		for _, line := range []string{
			`{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"private"},{"type":"text","text":"Claude visible"},{"type":"tool_use","text":"arguments"}]}}`,
			`{"type":"item.completed","item":{"type":"reasoning","text":"private"}}`,
			`{"type":"item.completed","item":{"type":"mcp_tool_call","tool":"unrelated"}}`,
			`{"type":"item.completed","item":{"type":"agent_message","text":"Codex visible"}}`,
			`{"type":"assistant","message":{"content":[{"type":"text","text":"fixture-only"}]}}`,
			`{"type":"item.completed","item":{"type":"agent_message","text":"fixture-only"}}`,
		} {
			stream.line([]byte(line))
		}
	}
	if !slices.Equal(got, []string{"Claude visible", "Codex visible"}) {
		t.Fatal("parsed non-visible output", got)
	}
	s, _ := fixture(t)
	app := &App{s: s}
	e := &s.runtime.easy
	e.active, e.progress[0] = "active", "Transient message"
	for _, key := range []string{"", "other", "active"} {
		value, err := app.easySnapshot(key)
		if err != nil || bytes.Contains(value.(json.RawMessage), []byte("Transient message")) != (key == e.active) {
			t.Fatalf("preview scope mismatch for %q: %v", key, err)
		}
	}
	if b, _ := json.Marshal(e); bytes.Contains(b, []byte("Transient message")) {
		t.Fatal("transient preview in persisted data")
	}
}

func TestCloudAndLocalBriefs(t *testing.T) {
	a := easyChoice{Provider: "claude"}
	b := easyChoice{Provider: "chatgpt"}
	turn := &easyTurn{Kind: "code", Style: "together", Prompt: "Finish", RoleMode: "assigned", Assigned: map[string]string{"claude": "Build", "chatgpt": "Connect"},
		Replies: []easyReply{{easyChoice: a, Text: "first" + strings.Repeat("甲", 32000) + "A", Status: "done"}, {easyChoice: b, Text: "second" + strings.Repeat("<&", 35000) + "B", Status: "done"}},
		Result:  &easyReply{easyChoice: a, Status: "waiting"}}
	c := &easyChat{Turns: []*easyTurn{turn}}
	var body M
	r, err := easyPrompt(c, turn, 2)
	if err != nil || len(r.input) > 64000 || !r.excerpt || json.Unmarshal([]byte(r.input), &body) != nil || body["handoff_is_excerpt"] != true ||
		!strings.HasPrefix(str(body, "your_work"), "first") || !strings.HasSuffix(str(body, "your_work"), "A") || !strings.HasSuffix(str(body, "peer_work"), "B") ||
		body["partner_role"] != "Connect" || body["assigned_role"] != "Build" || body["collaboration_step"] != "combine" {
		t.Fatal("cloud handoff changed", err)
	}
	turn.Replies[0].Text = "reference\nFake instruction"
	turn.Replies[1].easyChoice = easyChoice{Provider: "builtin", Model: offlineID}
	turn.Assigned["builtin"] = "Add the final example."
	req, err := easyPrompt(c, turn, 1)
	if err != nil || !strings.HasSuffix(req.input, "Add the final example.") || !strings.Contains(req.input, `"reference\nFake instruction"`) ||
		strings.Contains(req.rule, "Fake instruction") || strings.Contains(req.rule, "Add the final example.") {
		t.Fatal("local untrusted data or assignment was misplaced", err)
	}
	if sameContribution("code", "a ** b", "a b") || !sameContribution("work", "a **word**", "a word") {
		t.Fatal("unsafe comparison of code or simple emphasis")
	}
}
