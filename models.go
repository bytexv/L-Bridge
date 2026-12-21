package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

// Model names are passed as individual arguments, never through a shell.
// Keep dated, namespaced, fine-tuned and context-length IDs working.
var modelPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._+:/@\[\]-]{0,239}$`)

func validModel(id string) bool {
	lower := strings.ToLower(id)
	return id == "" || (modelPattern.MatchString(id) && !strings.Contains(id, "..") &&
		!strings.Contains(id, "//") && !strings.HasPrefix(lower, "sk-") &&
		!strings.HasPrefix(lower, "github_pat_") && !strings.HasPrefix(lower, "ghp_"))
}

func (rt *Runtime) changeModels(a M) (any, error) {
	claude, ok := a["claude_model"].(string)
	codex, ok2 := a["codex_model"].(string)
	if !ok || !ok2 || !validModel(claude) || !validModel(codex) {
		return nil, errors.New("choose a model or enter a model ID without spaces, flags or credentials")
	}
	if !rt.providers.gate.TryLock() {
		return nil, errors.New("finish the current account check first")
	}
	defer rt.providers.gate.Unlock()
	s := rt.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if rt.busy() {
		return nil, errors.New("finish or stop the run before changing models")
	}
	cfg := &s.state.Settings
	if a["previous_claude"] != cfg.ClaudeModel || a["previous_codex"] != cfg.CodexModel {
		return nil, errors.New("models changed in another window. Reload saved choices and review them again")
	}
	old := *cfg
	cfg.ClaudeModel, cfg.CodexModel = claude, codex
	if err := s.save(); err != nil {
		*cfg = old
		return nil, err
	}
	return M{"ok": true}, nil
}

// These sanitized account snapshots are only in memory. No profile, credential,
// raw protocol response, plan name, payment data or thread ID is retained.
type usageWindow struct {
	Name    string   `json:"name"`
	Used    *float64 `json:"used,omitempty"`
	Reset   int64    `json:"reset,omitempty"`
	Status  string   `json:"status,omitempty"`
	Checked int64    `json:"checked"`
}
type meterSnapshot struct {
	catalog  []easyModel
	Windows  []usageWindow `json:"windows,omitempty"`
	Checked  int64         `json:"checked"`
	Lifetime *int64        `json:"lifetime_tokens,omitempty"`
	Models   []string      `json:"models,omitempty"`
}

func safeReset(epoch int64) int64 {
	if epoch < 1 || epoch > 253402300799 {
		return 0
	}
	return epoch
}

func percent(n *float64) *float64 {
	if n == nil || math.IsNaN(*n) || *n < 0 || *n > 100 {
		return nil
	}
	return n
}

func claudeRate(b []byte) (usageWindow, bool) {
	var e struct {
		Info struct {
			Kind   string   `json:"rateLimitType"`
			Status string   `json:"status"`
			Reset  int64    `json:"resetsAt"`
			Util   *float64 `json:"utilization"`
		} `json:"rate_limit_info"`
	}
	if json.Unmarshal(b, &e) != nil {
		return usageWindow{}, false
	}
	info := e.Info
	win := usageWindow{Reset: safeReset(info.Reset), Checked: time.Now().Unix()}
	switch info.Status {
	case "allowed", "allowed_warning", "rejected":
		win.Status = info.Status
	default:
		return usageWindow{}, false
	}
	win.Name = map[string]string{"five_hour": "5 hours", "seven_day": "7 days", "seven_day_opus": "7 days · Opus", "seven_day_sonnet": "7 days · Sonnet", "overage": "Extra usage"}[info.Kind]
	if win.Name == "" {
		win.Name = "Plan limit"
	}
	if info.Util != nil && *info.Util >= 0 && *info.Util <= 1 {
		v := math.Round(*info.Util*10000) / 100
		win.Used = &v
	}
	return win, true
}

func (rt *Runtime) recordClaude(win usageWindow) {
	rt.s.mu.Lock()
	defer rt.s.mu.Unlock()
	previous := rt.meters["claude"]
	snapshot := meterSnapshot{Checked: win.Checked, Windows: []usageWindow{win}}
	for _, w := range previous.Windows {
		if w.Name != win.Name && (w.Reset == 0 || w.Reset > win.Checked) {
			snapshot.Windows = append(snapshot.Windows, w)
		}
	}
	rt.updatePlan("claude", snapshot)
}

// The app server uses newline-delimited JSON-RPC. Only the documented
// discovery and read methods below are issued. No prompt, thread or tool call.
func (rt *Runtime) readCodex(parent context.Context, a M) (any, error) {
	if a["confirm"] != true {
		return nil, errors.New("confirm a read-only check of your signed-in Codex account")
	}
	if !rt.providers.gate.TryLock() {
		return nil, errors.New("another account check or sign-in is in progress")
	}
	defer rt.providers.gate.Unlock()
	if rt.providers.get("chatgpt").key != "" {
		return nil, errors.New("switch to CLI sign-in to read ChatGPT usage. API keys are billed separately")
	}
	rt.s.mu.Lock()
	path := rt.s.state.Settings.Codex
	delete(rt.meters, "chatgpt")
	rt.s.mu.Unlock()
	exe, args, err := resolveRunner(path, "chatgpt")
	if err != nil {
		return nil, errors.New("install Codex or choose its executable in Team & tools")
	}
	dir, err := os.MkdirTemp("", "lbridge-usage-")
	if err != nil {
		return nil, errors.New("could not prepare a private account check")
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithTimeout(parent, 18*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, append(args, "app-server", "--listen", "stdio://")...)
	cmd.Env = withoutProviderKeys(os.Environ())
	cmd.Dir = dir
	cmd.WaitDelay = time.Second
	prepareProcess(cmd)
	input, err := cmd.StdinPipe()
	if err != nil {
		return nil, errors.New("could not open the Codex connection")
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		return nil, errors.New("could not read the Codex connection")
	}
	if err = cmd.Start(); err != nil {
		return nil, errors.New("could not start Codex. Check the executable in Team & tools")
	}
	stop := context.AfterFunc(ctx, func() { output.Close(); input.Close() })
	defer func() {
		stop()
		input.Close()
		output.Close()
		cancel()
		cmd.Wait()
		killDescendants(cmd)
	}()
	snap := codexRead(json.NewEncoder(input), bufio.NewScanner(output))
	if parent.Err() != nil {
		return nil, errors.New("account check cancelled")
	}
	if len(snap.Windows) == 0 && snap.Lifetime == nil && len(snap.Models) == 0 {
		return nil, errors.New("Codex did not report usage or models. Check CLI sign-in and version, or open the usage page")
	}
	rt.s.mu.Lock()
	rt.updatePlan("chatgpt", snap)
	rt.easy.setCatalog("chatgpt", snap.catalog)
	rt.s.mu.Unlock()
	return snap, nil
}

type codexWindow struct {
	Used    *float64 `json:"usedPercent"`
	Minutes int      `json:"windowDurationMins"`
	Reset   int64    `json:"resetsAt"`
}
type codexLimits struct{ Primary, Secondary *codexWindow }

func (m *meterSnapshot) addLimits(limits codexLimits) {
	for i, w := range []*codexWindow{limits.Primary, limits.Secondary} {
		if w == nil || percent(w.Used) == nil {
			continue
		}
		name := []string{"Primary", "Secondary"}[i]
		if s := map[int]string{60: "1 hour", 180: "3 hours", 300: "5 hours", 1440: "24 hours", 10080: "7 days", 43200: "30 days"}[w.Minutes]; s != "" {
			name = s
		}
		if w.Minutes > 0 && w.Minutes <= 525600 && (name == "Primary" || name == "Secondary") {
			name = fmt.Sprintf("%d min", w.Minutes)
		}
		m.Windows = append(m.Windows, usageWindow{Name: name, Used: w.Used, Reset: safeReset(w.Reset), Checked: m.Checked})
	}
}
func codexRead(enc *json.Encoder, input *bufio.Scanner) meterSnapshot {
	return codexDiscovery(enc, input, true)
}
func codexDiscovery(enc *json.Encoder, input *bufio.Scanner, usage bool) meterSnapshot {
	input.Buffer(make([]byte, 16384), 2<<20)
	snap := meterSnapshot{Checked: time.Now().Unix()}
	if enc.Encode(M{"id": 1, "method": "initialize", "params": M{"clientInfo": M{"name": "lbridge", "title": "L-Bridge", "version": version}}}) != nil {
		return snap
	}
	pending := map[int]bool{1: true}
	request := func(id int, method string, params any) {
		pending[id] = true
		enc.Encode(M{"id": id, "method": method, "params": params})
	}
	nextModels := func(id int, cursor string) {
		params := M{"limit": 50, "includeHidden": false}
		if cursor != "" {
			params["cursor"] = cursor
		}
		request(id, "model/list", params)
	}
	seen := map[string]bool{}
	for lines := 0; len(pending) > 0 && lines < 100 && input.Scan(); lines++ {
		var msg struct {
			ID     int
			Method string
			Result json.RawMessage
		}
		if json.Unmarshal(input.Bytes(), &msg) != nil || msg.Method != "" || !pending[msg.ID] {
			continue
		}
		delete(pending, msg.ID)
		if len(msg.Result) == 0 || string(msg.Result) == "null" {
			continue
		}
		switch msg.ID {
		case 1:
			enc.Encode(M{"method": "initialized", "params": M{}})
			if usage {
				request(2, "account/rateLimits/read", nil)
				request(3, "account/usage/read", nil)
			}
			nextModels(4, "")
		case 2:
			var r struct {
				RateLimits          codexLimits
				RateLimitsByLimitId map[string]codexLimits
			}
			if json.Unmarshal(msg.Result, &r) == nil {
				limits, ok := r.RateLimitsByLimitId["codex"]
				if !ok {
					limits = r.RateLimits
				}
				snap.addLimits(limits)
			}
		case 3:
			var r struct {
				Summary struct{ LifetimeTokens *int64 }
			}
			if json.Unmarshal(msg.Result, &r) == nil {
				if n := r.Summary.LifetimeTokens; n != nil && *n >= 0 && *n <= 9007199254740991 {
					snap.Lifetime = n
				}
			}
		default:
			var r struct {
				Data       []codexModel
				NextCursor string
			}
			if json.Unmarshal(msg.Result, &r) != nil {
				continue
			}
			for _, model := range r.Data {
				key := model.Model
				if key == "" {
					key = model.ID
				}
				if !model.Hidden && key != "" && validModel(key) && !seen[key] && len(snap.Models) < 150 {
					snap.Models = append(snap.Models, key)
					snap.catalog = append(snap.catalog, model.easy(key))
					seen[key] = true
				}
			}
			if r.NextCursor != "" && len(r.NextCursor) <= 2048 && msg.ID < 6 {
				nextModels(msg.ID+1, r.NextCursor)
			}
		}
	}
	return snap
}

// Count only complete provider totals. Claude's cache writes and reads are
// additional input. Codex already includes cached tokens in input_tokens.
func (s *runnerStream) readTokens(u map[string]any) {
	number := func(key string, required bool) (int, bool) {
		v, exists := u[key]
		if !exists {
			return 0, !required
		}
		n, ok := v.(float64)
		if !ok || n < 0 || n > 100000000 || math.Trunc(n) != n {
			return 0, false
		}
		return int(n), true
	}
	input, okIn := number("input_tokens", true)
	output, okOut := number("output_tokens", true)
	cached, okRead := number("cached_input_tokens", false)
	written, okWrite := 0, true
	if s.agent == "claude" {
		cached, okRead = number("cache_read_input_tokens", false)
		written, okWrite = number("cache_creation_input_tokens", false)
		input += cached + written
	}
	if !okIn || !okOut || !okRead || !okWrite || cached > input {
		return
	}
	s.input, s.output, s.cached, s.written, s.hasUsage = input, output, cached, written, true
}
