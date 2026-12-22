package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// A chat is not a goal. It is never enumerated by MCP, copied into a team
// prompt, or exported with a workspace. Only the user can promote text to a goal.
type easyChoice struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
	Effort   string `json:"effort,omitempty"`
	Fast     bool   `json:"fast,omitempty"`
}

func (c easyChoice) local() bool { return c.Provider == "builtin" || modelAddress(c.Provider) != "" }
func (c easyChoice) name() string {
	return map[string]string{"claude": "Claude", "chatgpt": "ChatGPT", "builtin": "Qwen3", "ollama": "Ollama", "lmstudio": "LM Studio", "llamacpp": "llama.cpp"}[c.Provider]
}

type easyReply struct {
	Role    string `json:"role,omitempty"`
	Began   string `json:"began,omitempty"`
	Ended   string `json:"ended,omitempty"`
	Excerpt bool   `json:"excerpt,omitempty"`
	easyChoice
	Status      string `json:"status"`
	Text        string `json:"text,omitempty"`
	Error       string `json:"error,omitempty"`
	Reported    string `json:"reported,omitempty"`
	Input       int    `json:"input_tokens"`
	Output      int    `json:"output_tokens"`
	Cached      int    `json:"cached_tokens,omitempty"`
	Usage       bool   `json:"usage_reported"`
	Truncated   bool   `json:"truncated,omitempty"`
	MatchesPart bool   `json:"matches_part,omitempty"`
}
type easyTurn struct {
	RoleMode   string            `json:"role_mode,omitempty"`
	Assigned   map[string]string `json:"assigned_roles,omitempty"`
	Helpers    []easyHelper      `json:"subagents,omitempty"`
	ID         string            `json:"id"`
	Prompt     string            `json:"prompt"`
	Kind       string            `json:"kind"`
	Style      string            `json:"style"`
	Individual bool              `json:"individual,omitempty"`
	Created    string            `json:"created"`
	Replies    []easyReply       `json:"replies"`
	// Only Work together has a third request. Keep the two selected
	// participants in Replies so reopening a chat never adds a model.
	Result       *easyReply `json:"result,omitempty"`
	FromCue      bool       `json:"from_cue,omitempty"`
	LegacyReview bool       `json:"legacy_review,omitempty"`
}
type easyChat struct {
	ID    string      `json:"id"`
	Title string      `json:"title"`
	Turns []*easyTurn `json:"turns"`
}
type easySettings struct {
	Compare     bool   `json:"compare"`
	HideTokens  bool   `json:"hide_tokens"`
	Newline     bool   `json:"newline"`
	DefaultKind string `json:"default_kind"`
}
type easyStore struct {
	Version  int          `json:"version"`
	Chats    []*easyChat  `json:"chats"`
	Settings easySettings `json:"settings"`
	catalog  map[string][]easyModel
	revision uint64
	active   string
	// Last visible runner message per step, never persisted or passed to a peer.
	progress        [3]string
	locked, unsaved bool
}

const easyLimit = 16 << 20
const easyRun = ":easy"

func (e *easyStore) load(dir string) {
	*e = easyStore{Version: 1, Settings: easySettings{DefaultKind: "chat"}, revision: 1}
	path := filepath.Join(dir, "easy.json")
	info, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return
	}
	e.locked = true
	if err != nil || !info.Mode().IsRegular() || info.Size() > easyLimit {
		return
	}
	raw, err := os.ReadFile(path)
	var saved easyStore
	if err != nil || json.Unmarshal(raw, &saved) != nil || saved.Version != 1 || !validKind(saved.Settings.DefaultKind) {
		return
	}
	seen := map[string]bool{}
	for _, c := range saved.Chats {
		if c == nil || !validID(c.ID) || seen[c.ID] || len(c.Turns) == 0 {
			return
		}
		seen[c.ID] = true
		for _, t := range c.Turns {
			if t == nil || !validID(t.ID) || !validKind(t.Kind) || len(t.Replies) < 1 || len(t.Replies) > 2 {
				return
			}
			// In 0.5.0 "together" meant one draft and one review.
			// Preserve what actually happened in those transcripts.
			if t.Style == "together" && t.Result == nil {
				t.Style, t.LegacyReview = "crosscheck", true
			}
			if t.Result != nil && (t.Style != "together" || len(t.Replies) != 2 || t.Result.easyChoice != t.Replies[0].easyChoice) {
				return
			}
			if len(t.Helpers) > 4 {
				return
			}
			for i := range t.Helpers {
				h := &t.Helpers[i]
				if h.Provider != "claude" && h.Provider != "chatgpt" {
					return
				}
				if h.Status == "waiting" || h.Status == "running" {
					h.Status = "stopped"
					h.Error = "Interrupted by restart."
				}
			}
			for _, r := range t.steps() {
				if r.name() == "" {
					return
				}
				if r.Status == "waiting" || r.Status == "running" {
					r.Status = "stopped"
					r.Error = "L-Bridge restarted. Review the saved work before asking again."
				}
			}
		}
	}
	saved.revision = 1
	*e = saved
}
func (e *easyStore) save(dir string) error {
	if e.locked {
		return errors.New("preserve the unreadable easy.json file before restoring your chat history")
	}
	b, err := json.Marshal(e)
	if len(b) > easyLimit {
		return errors.New("chat storage is full. Delete an old chat before continuing")
	}
	if err != nil || atomicWrite(filepath.Join(dir, "easy.json"), b) != nil {
		return errors.New("could not save chat history. Check free space and profile permissions")
	}
	e.revision++
	e.unsaved = false
	return nil
}
func (e *easyStore) find(key string) *easyChat {
	for _, c := range e.Chats {
		if c.ID == key {
			return c
		}
	}
	return nil
}
func lastTurn(c *easyChat) *easyTurn { return c.Turns[len(c.Turns)-1] }
func (app *App) protected(s string) bool {
	return app.s.runtime.providers.containsKey(s) || containsValue(s, app.endpoint.Token)
}
func validKind(k string) bool { return k == "chat" || k == "work" || k == "code" }

// Marshal under the lock so a just-completed step cannot race the HTTP encoder.
// Return just the selected thread plus the titles of other recent conversations.
func (app *App) easySnapshot(key string) (any, error) {
	e := &app.s.runtime.easy
	items := make([]M, 0, len(e.Chats))
	for _, c := range e.Chats {
		last := lastTurn(c)
		item := M{"id": c.ID, "title": c.Title, "kind": last.Kind, "created": last.Created, "last": last.ID}
		// A Cue window can start a new chat while its opener still has a
		// draft. Return a locator, never the draft or another chat's text.
		for i := len(c.Turns) - 1; i >= 0; i-- {
			t := c.Turns[i]
			if t.FromCue {
				steps := t.steps()
				item["cue_turn"], item["cue_time"] = t.ID, t.Created
				status := steps[len(steps)-1].Status
				for _, r := range steps {
					if r.Status != "done" {
						status = r.Status
						break
					}
				}
				item["cue_status"] = status
				break
			}
		}
		items = append(items, item)
	}
	cfg := app.s.state.Settings
	_, _, cc := resolveRunner(cfg.Claude, "claude")
	_, _, oc := resolveRunner(cfg.Codex, "chatgpt")
	payload := M{"revision": e.revision, "settings": e.Settings, "active": e.active, "history": items, "chat": e.find(key), "catalog": e.catalog,
		"installed": M{"claude": cc == nil, "chatgpt": oc == nil}, "locked": e.locked, "unsaved": e.unsaved}
	if key != "" && e.active == key && e.progress != [3]string{} {
		payload["progress"] = e.progress
	}
	b, err := json.Marshal(payload)
	if app.protected(string(b)) {
		return nil, errors.New("protected credential detected. Chat withheld")
	}
	return json.RawMessage(b), err
}
func (app *App) easyAPI(ctx context.Context, op string, a M) (any, error) {
	s := app.s
	rt := s.runtime
	switch op {
	case "focus":
		return app.openEasyFocus(a)
	case "take-focus":
		if seed, ok := app.focusDrafts.LoadAndDelete(str(a, "id")); ok {
			return seed, nil
		}
		return nil, errors.New("this view expired. Open Cue again in L-Bridge")
	case "catalog":
		return app.checkEasyCatalog(ctx, a)
	case "send":
		return app.sendEasy(a)
	case "info":
		file := map[string]string{"terms": "TERMS.md", "privacy": "PRIVACY.md", "notices": "web/notices.txt"}[str(a, "page")]
		if file == "" {
			return nil, errors.New("unknown information page")
		}
		raw, err := web.ReadFile(file)
		return M{"text": string(raw)}, err
	}
	key := str(a, "chat_id")
	s.mu.Lock()
	defer s.mu.Unlock()
	e := &rt.easy
	switch op {
	case "report":
		return app.usageReport()
	case "sync":
		return app.easySnapshot(key)
	case "settings":
		if str(a, "default_kind") == "" || !validKind(str(a, "default_kind")) {
			return nil, errors.New("choose Chat, Work or Code")
		}
		old := e.Settings
		for _, key := range []string{"compare", "hide_tokens", "newline"} {
			if _, ok := a[key].(bool); !ok {
				return nil, errors.New("invalid chat setting")
			}
		}
		e.Settings = easySettings{a["compare"] == true, a["hide_tokens"] == true, a["newline"] == true, str(a, "default_kind")}
		if err := e.save(s.dir); err != nil {
			e.Settings = old
			return nil, err
		}
		return app.easySnapshot(key)
	case "stop":
		c := e.find(key)
		if key == "" || key != e.active || c == nil || lastTurn(c).ID != str(a, "last") {
			return nil, errors.New("that turn is no longer running")
		}
		rt.stop(easyRun)
		return M{"ok": true}, nil
	case "delete":
		c := e.find(key)
		if c == nil || a["confirm"] != true || key == e.active || lastTurn(c).ID != str(a, "last") {
			return nil, errors.New("finish any active reply and confirm the current chat")
		}
		old := e.Chats
		e.Chats = slices.DeleteFunc(slices.Clone(old), func(chat *easyChat) bool { return chat == c })
		if err := e.save(s.dir); err != nil {
			e.Chats = old
			return nil, err
		}
		return app.easySnapshot("")
	}
	return nil, errors.New("unknown chat action")
}

// Delete only L-Bridge's record. Do not walk, rename or unlink the user's
// folder. Bind confirmation to the project and the visible activity cursor.
func (app *App) deleteProject(a M) (any, error) {
	s := app.s
	s.mu.Lock()
	defer s.mu.Unlock()
	g, err := s.get(str(a, "goal_id"))
	if err != nil || a["confirm"] != true || g.Created != str(a, "created") || len(g.Messages) != num(a, "cursor", -1) {
		return nil, errors.New("project changed. Check its latest activity and confirm again")
	}
	rt := s.runtime
	if (g.Team != nil && g.Team.Status == "running") || rt.busy() || rt.hub.busy() || activeCommands() {
		return nil, errors.New("stop active work and wait for tools to finish before deleting a project")
	}
	previous := s.state.Goals
	s.state.Goals = slices.DeleteFunc(slices.Clone(previous), func(item *Goal) bool { return item == g })
	if err = s.save(); err != nil {
		s.state.Goals = previous
		return nil, errors.New("could not save the change. Your project is still here")
	}
	delete(rt.localReviews, g.ID)
	rt.hub.releaseGoal(g.ID, "")
	for key, crop := range s.crops {
		if crop.goal == g.ID {
			delete(s.crops, key)
		}
	}
	return M{"ok": true}, nil
}

func (e *easyStore) validateChoice(c easyChoice) error {
	if c.name() == "" {
		return errors.New("choose a supported agent")
	}
	if c.local() {
		if c.Model == "" || len(c.Model) > 256 || strings.ContainsAny(c.Model, "\x00\r\n") || c.Fast || c.Effort != "" {
			return errors.New("choose an available local model with its own settings")
		}
		return nil
	}
	if !validModel(c.Model) {
		return errors.New("choose a model ID without flags, spaces or credentials")
	}
	if !c.Fast && c.Effort == "" {
		return nil
	}
	for _, m := range e.catalog[c.Provider] {
		if (m.ID == c.Model || (c.Model == "" && m.Default)) && (!c.Fast || (m.Fast && c.Model != "")) && (c.Effort == "" || slices.Contains(m.Efforts, c.Effort)) {
			return nil
		}
	}
	return fmt.Errorf("%s didn’t report that speed or thinking level. Check models again or choose Auto and Standard", c.name())
}

func (app *App) sendEasy(a M) (any, error) {
	s := app.s
	rt := s.runtime
	if !rt.providers.gate.TryLock() {
		return nil, errors.New("finish checking models or signing in first")
	}
	defer rt.providers.gate.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	e := &rt.easy
	prompt := strings.TrimSpace(str(a, "prompt"))
	kind, style, key := str(a, "kind"), str(a, "style"), str(a, "chat_id")
	if len(prompt) == 0 || len(prompt) > 32000 || strings.ContainsRune(prompt, 0) {
		return nil, errors.New("use 1 to 32,000 bytes of text in your prompt")
	}
	if !validKind(kind) {
		return nil, errors.New("choose Chat, Work or Code")
	}
	if app.protected(prompt) {
		return nil, errors.New("remove protected credentials before sending")
	}
	if rt.busy() {
		return nil, errors.New("finish the current run or stop it before sending another prompt")
	}
	var selected []easyChoice
	data, err := json.Marshal(a["choices"])
	if err != nil || json.Unmarshal(data, &selected) != nil || app.protected(string(data)) {
		return nil, errors.New("invalid model selection")
	}
	if style == "" && len(selected) == 2 {
		style = "together"
	}
	if !((len(selected) == 1 && style == "solo") || (len(selected) == 2 && pairedStyle(style) && selected[0].Provider != selected[1].Provider)) {
		return nil, errors.New("pick one agent, or two different agents")
	}
	var members []string
	hasLocal, hasCloud := false, false
	for _, c := range selected {
		if err = e.validateChoice(c); err != nil {
			return nil, err
		}
		members = append(members, c.Provider)
		if c.local() {
			hasLocal = true
			if c.Provider == "builtin" && (rt.local.offline == "" || c.Model != offlineID || len(prompt) > 6200) {
				return nil, errors.New("use the offline edition and a prompt of up to 6,200 bytes for built-in Qwen3")
			}
		} else {
			hasCloud = true
		}
	}
	assigned, err := assignedRoles(a, members)
	if err != nil {
		return nil, err
	}
	for _, role := range assigned {
		if app.protected(role) {
			return nil, errors.New("remove credentials from agent roles")
		}
	}
	helpers, err := selectedHelpers(a, selected)
	if err != nil {
		return nil, err
	}
	if hasLocal && hasCloud && a["share_with_cloud"] != true {
		return nil, errors.New("confirm sharing this prompt with the selected cloud agent")
	}
	cfg := cloneSettings(s.state.Settings)
	if err = cfg.validate(); err != nil {
		return nil, err
	}
	if e.locked {
		return nil, errors.New("protect your existing easy.json file. Restore a readable copy to chat")
	}
	old := e.Chats
	c := e.find(key)
	if key != "" && (c == nil || lastTurn(c).ID != str(a, "last")) {
		return nil, errors.New("this chat changed. Reopen it and review your draft")
	}
	if c == nil {
		if len(old) >= 200 {
			return nil, errors.New("delete an old chat before starting a new one")
		}
		c = &easyChat{ID: id(), Title: clip(strings.Join(strings.Fields(prompt), " "), 82)}
	}
	if len(c.Turns) >= 100 {
		return nil, errors.New("this chat has 100 prompts. Start a new chat to continue")
	}
	turn := &easyTurn{RoleMode: str(a, "role_mode"), Assigned: assigned, Helpers: helpers, ID: id(), Created: now(), Prompt: prompt, Kind: kind, Style: style, Individual: a["individual"] == true}
	turn.FromCue = a["from_cue"] == true
	for _, choice := range selected {
		turn.Replies = append(turn.Replies, easyReply{easyChoice: choice, Status: "waiting"})
	}
	if style == "together" {
		turn.Result = &easyReply{easyChoice: selected[0], Status: "waiting"}
	}
	c.Turns = append(c.Turns, turn)
	e.Chats = append([]*easyChat{c}, slices.DeleteFunc(slices.Clone(old), func(item *easyChat) bool { return item == c })...)
	if err = e.save(s.dir); err != nil {
		c.Turns = c.Turns[:len(c.Turns)-1]
		e.Chats = old
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	rt.mu.Lock()
	rt.runs[easyRun] = cancel
	rt.mu.Unlock()
	e.active = c.ID
	out, err := app.easySnapshot(c.ID)
	go app.coordinateEasy(ctx, c, turn, cfg)
	return out, err
}

func easyArgs(c easyChoice) []string {
	var args []string
	if c.Provider == "claude" {
		settings, _ := json.Marshal(M{"disableAllHooks": true, "fastMode": c.Fast})
		args = []string{"-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--max-turns", "1", "--tools", "", "--permission-mode", "dontAsk", "--strict-mcp-config", "--setting-sources", "", "--settings", string(settings)}
		if c.Effort != "" {
			args = append(args, "--effort", c.Effort)
		}
	} else {
		// Use an isolated, ephemeral conversation. Supply no MCP server,
		// project root, bridge token, web search or shell capabilities.
		args = []string{"exec", "--json", "--ephemeral", "--ignore-user-config", "--skip-git-repo-check", "--sandbox", "read-only",
			"-c", `approval_policy="never"`, "-c", "features.shell_tool=false", "-c", "features.view_image=false", "-c", "features.goals=false", "-c", "features.image_generation=false", "-c", "features.multi_agent=false", "-c", `web_search="disabled"`}
		if c.Effort != "" {
			args = append(args, "-c", fmt.Sprintf("model_reasoning_effort=%q", c.Effort))
		}
		if c.Fast {
			args = append(args, "-c", `service_tier="fast"`)
		}
	}
	if c.Model != "" {
		args = append(args, "--model", c.Model)
	}
	if c.Provider == "chatgpt" {
		args = append(args, "-")
	}
	return args
}

func (app *App) runEasyText(parent context.Context, choice easyChoice, cfg Settings, instruction, input string, progress func(string)) easyReply {
	r := easyReply{easyChoice: choice, Status: "error"}
	fail := func(note string) easyReply { r.Error = note; return r }
	ctx, cancel := context.WithTimeout(parent, time.Duration(cfg.TurnSeconds)*time.Second)
	defer cancel()
	cancelled := func() easyReply {
		if parent.Err() != nil {
			r.Status = "stopped"
			return fail("Stopped. No further requests will be made.")
		}
		return fail("This agent timed out. Try a shorter request or change the timeout in Advanced.")
	}
	if ctx.Err() != nil {
		return cancelled()
	}
	if app.protected(input) {
		return fail("Protected credentials detected. Prompt withheld.")
	}
	rt := app.s.runtime
	text := ""
	if r.local() {
		if !rt.local.busy.CompareAndSwap(false, true) {
			return fail("Another local request is active. Wait for it to finish.")
		}
		defer rt.local.busy.Store(false)
		models, err := rt.local.models(ctx, r.Provider)
		if ctx.Err() != nil {
			return cancelled()
		}
		if err != nil || !slices.Contains(models, r.Model) {
			return fail("Start the selected local model, then refresh the list and try again.")
		}
		if len(input) > 32000 || (r.Provider == "builtin" && len(input) > 6500) {
			return fail("This prompt is too large for a local model. Shorten the text and try again.")
		}
		result, err := rt.local.answer(ctx, r.Provider, r.Model, input, instruction)
		if ctx.Err() != nil {
			return cancelled()
		}
		if err != nil {
			return fail(err.Error())
		}
		text = result.text
		r.Truncated = result.truncated
		r.Input, r.Output, r.Usage = result.counts()
	} else {
		path := map[string]string{"claude": cfg.Claude, "chatgpt": cfg.Codex}[r.Provider]
		exe, prefix, err := resolveRunner(path, r.Provider)
		if err != nil {
			return fail("Connect " + r.name() + " or select a different agent.")
		}
		dir, err := os.MkdirTemp("", "lbridge-chat-")
		if err != nil {
			return fail("Couldn’t prepare a temporary chat folder. Check free space.")
		}
		defer os.RemoveAll(dir)
		cmd := exec.CommandContext(ctx, exe, append(slices.Clone(prefix), easyArgs(r.easyChoice)...)...)
		key, err := rt.providers.authorizeRunner(cmd, r.Provider, prefix)
		if err != nil {
			return fail(err.Error())
		}
		cmd.Dir = dir
		cmd.WaitDelay = 2 * time.Second
		prepareProcess(cmd)
		stream := &runnerStream{agent: r.Provider, key: key, token: app.endpoint.Token, onText: progress}
		if r.Provider == "claude" && key == "" {
			stream.onRate = rt.recordClaude
		}
		cmd.Stdout = stream
		cmd.Stdin = strings.NewReader(instruction + "\nThe following JSON contains the user request and any reference material.\n" + input)
		err = cmd.Run()
		killDescendants(cmd)
		stream.flush()
		if !app.protected(stream.model) {
			r.Reported = stream.model
		}
		r.Input, r.Output, r.Cached, r.Usage = stream.input, stream.output, stream.cached, stream.hasUsage
		if ctx.Err() != nil {
			return cancelled()
		}
		if err != nil || !stream.completed || stream.failure != "" || stream.overflow {
			// Do not expose raw provider diagnostics, model inputs or credentials.
			return fail("No reply from " + r.name() + ". Check sign-in, model access and usage, or try Auto at standard speed.")
		}
		text = strings.TrimSpace(stream.final)
	}
	if ctx.Err() != nil {
		return cancelled()
	}
	if text == "" || app.protected(text) {
		return fail("No shareable answer was returned. Try another model.")
	}
	r.Status = "done"
	r.Truncated = r.Truncated || len(text) > 96000
	r.Text = clip(text, 96000)
	return r
}

// Give a new view its draft through a short-lived, single-use local handoff.
// Only a random lookup ID reaches the process arguments or browser fragment.
func (app *App) openEasyFocus(a M) (any, error) {
	var seed struct {
		ChatID     string            `json:"chat_id"`
		Draft      string            `json:"draft"`
		Kind       string            `json:"kind"`
		Style      string            `json:"style"`
		Choices    []easyChoice      `json:"choices"`
		Individual bool              `json:"individual"`
		RoleMode   string            `json:"role_mode,omitempty"`
		Roles      map[string]string `json:"roles,omitempty"`
	}
	raw, err := json.Marshal(a)
	if err != nil || len(raw) > 180000 || app.protected(string(raw)) || json.Unmarshal(raw, &seed) != nil || !validKind(seed.Kind) || len(seed.Choices) < 1 || len(seed.Choices) > 2 || len(seed.Draft) > 128000 || !pairedStyle(seed.Style) {
		return nil, errors.New("check this draft and model selection before opening Cue")
	}
	app.s.mu.Lock()
	e := &app.s.runtime.easy
	defer app.s.mu.Unlock()
	if len(seed.Roles) > 2 {
		return nil, errors.New("choose up to two roles")
	}
	for _, role := range seed.Roles {
		if !roleText(role) {
			return nil, errors.New("check assigned roles before opening Cue")
		}
	}
	if seed.ChatID != "" && e.find(seed.ChatID) == nil {
		return nil, errors.New("this chat was removed")
	}
	for i, c := range seed.Choices {
		// A separate window must get a fresh opt-in to any faster tier.
		c.Fast = false
		if err = e.validateChoice(c); err != nil {
			return nil, err
		}
		seed.Choices[i] = c
	}
	total := 0
	app.focusDrafts.Range(func(_, _ any) bool { total++; return true })
	if total >= 8 {
		return nil, errors.New("wait for the previous Cue window to open")
	}
	token := "ask-" + id()
	app.focusDrafts.Store(token, seed)
	time.AfterFunc(60*time.Second, func() { app.focusDrafts.Delete(token) })
	if a["native"] == true {
		if _, err = app.startSteeringWindow(token); err != nil {
			app.focusDrafts.Delete(token)
			return nil, err
		}
	}
	return M{"id": token}, nil
}
