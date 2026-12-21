package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"slices"
	"strings"
	"time"
)

// Retain only supported choices. The SDK initialization responses can also
// contain account information and system paths, so never return the envelopes.
type easyModel struct {
	ID      string   `json:"id"`
	Default bool     `json:"default,omitempty"`
	Efforts []string `json:"efforts,omitempty"`
	Fast    bool     `json:"fast,omitempty"`
}
type codexModel struct {
	Model, ID                 string
	Hidden, IsDefault         bool
	SupportedReasoningEfforts []struct{ ReasoningEffort string }
	ServiceTiers              []struct{ ID string }
	AdditionalSpeedTiers      []string
}

func allowedEfforts(list []string, claude bool) []string {
	var out []string
	for _, level := range []string{"minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"} {
		if claude && (level == "minimal" || level == "ultra" || level == "persistent") {
			continue
		}
		if slices.Contains(list, level) {
			out = append(out, level)
		}
	}
	return out
}
func (m codexModel) easy(id string) easyModel {
	c := easyModel{ID: id, Default: m.IsDefault}
	var levels []string
	for _, v := range m.SupportedReasoningEfforts {
		levels = append(levels, v.ReasoningEffort)
	}
	c.Efforts = allowedEfforts(levels, false)
	if m.ServiceTiers == nil {
		c.Fast = slices.Contains(m.AdditionalSpeedTiers, "fast") || slices.Contains(m.AdditionalSpeedTiers, "priority")
	}
	for _, tier := range m.ServiceTiers {
		if tier.ID == "priority" || tier.ID == "fast" {
			c.Fast = true
		}
	}
	return c
}

// Claude Agent SDK initialization only. Never send a user message or persist
// a provider session when reading available model, effort and speed choices.
func claudeDiscovery(enc *json.Encoder, input *bufio.Scanner) []easyModel {
	input.Buffer(make([]byte, 16384), 2<<20)
	if enc.Encode(M{"type": "control_request", "request_id": "catalog", "request": M{"subtype": "initialize"}}) != nil {
		return nil
	}
	for n := 0; n < 50 && input.Scan(); n++ {
		var event struct {
			Type     string
			Response struct {
				RequestID string `json:"request_id"`
				Subtype   string
				Response  struct {
					Disabled string `json:"fast_mode_disabled_reason"`
					Models   []struct {
						Value                            string
						SupportsEffort, SupportsFastMode bool
						SupportedEffortLevels            []string
					}
				}
			}
		}
		if json.Unmarshal(input.Bytes(), &event) != nil || event.Type != "control_response" || event.Response.RequestID != "catalog" || event.Response.Subtype != "success" {
			continue
		}
		data := event.Response.Response
		var list []easyModel
		seen := map[string]bool{}
		for _, model := range data.Models {
			name := model.Value
			if name == "" || !validModel(name) || seen[name] || len(list) >= 150 {
				continue
			}
			seen[name] = true
			info := easyModel{ID: name, Default: name == "default"}
			if model.SupportsEffort {
				info.Efforts = allowedEfforts(model.SupportedEffortLevels, true)
			}
			// Fast on Fable requires separate interactive opt-in. An ambiguous
			// default must never be escalated to an expensive model.
			lower := strings.ToLower(name)
			opus := lower == "opus" || lower == "claude-opus-5" || strings.HasPrefix(lower, "claude-opus-5-5")
			info.Fast = model.SupportsFastMode && opus && (data.Disabled == "" || data.Disabled == "sdk_opt_in_required")
			list = append(list, info)
		}
		return list
	}
	return nil
}

func (e *easyStore) setCatalog(provider string, list []easyModel) {
	if e.catalog == nil {
		e.catalog = make(map[string][]easyModel)
	}
	e.catalog[provider] = list
	e.revision++
}

func (app *App) checkEasyCatalog(parent context.Context, a M) (any, error) {
	rt := app.s.runtime
	if a["confirm"] != true {
		return nil, errors.New("choose Check models first")
	}
	if !rt.providers.gate.TryLock() {
		return nil, errors.New("finish the current account check first")
	}
	defer rt.providers.gate.Unlock()
	app.s.mu.Lock()
	cfg := cloneSettings(app.s.state.Settings)
	app.s.mu.Unlock()
	ctx, cancel := context.WithTimeout(parent, 14*time.Second)
	defer cancel()
	type result struct {
		provider string
		list     []easyModel
		err      error
	}
	results := make(chan result, 2)
	for agent, path := range map[string]string{"claude": cfg.Claude, "chatgpt": cfg.Codex} {
		go func() { list, err := app.discover(ctx, agent, path); results <- result{agent, list, err} }()
	}
	issues := M{}
	fresh := map[string][]easyModel{}
	for range 2 {
		r := <-results
		if r.err != nil {
			issues[r.provider] = r.err.Error()
		}
		fresh[r.provider] = r.list
	}
	app.s.mu.Lock()
	defer app.s.mu.Unlock()
	for provider, list := range fresh {
		rt.easy.setCatalog(provider, list)
	}
	return M{"catalog": fresh, "issues": issues}, nil
}

func (app *App) discover(ctx context.Context, provider, path string) ([]easyModel, error) {
	exe, prefix, err := resolveRunner(path, provider)
	if err != nil {
		return nil, errors.New("Not installed. Connect this agent or choose another model.")
	}
	failure := errors.New("No catalog returned. Check sign-in or update the command-line tool.")
	dir, err := os.MkdirTemp("", "lbridge-catalog-")
	if err != nil {
		return nil, failure
	}
	defer os.RemoveAll(dir)
	args := []string{"app-server", "--listen", "stdio://"}
	if provider == "claude" {
		args = append(easyArgs(easyChoice{Provider: "claude"}), "--input-format", "stream-json")
	}
	cmd := exec.CommandContext(ctx, exe, append(slices.Clone(prefix), args...)...)
	cmd.Dir = dir
	if _, err = app.s.runtime.providers.authorizeRunner(cmd, provider, prefix); err != nil {
		return nil, err
	}
	cmd.WaitDelay = time.Second
	prepareProcess(cmd)
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, failure
	}
	defer in.Close()
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, failure
	}
	defer out.Close()
	if cmd.Start() != nil {
		return nil, failure
	}
	stop := context.AfterFunc(ctx, func() { out.Close(); in.Close() })
	defer func() {
		stop()
		in.Close()
		out.Close()
		cmd.Cancel()
		cmd.Wait()
		killDescendants(cmd)
	}()
	enc, input := json.NewEncoder(in), bufio.NewScanner(out)
	var list []easyModel
	if provider == "claude" {
		list = claudeDiscovery(enc, input)
	} else {
		list = codexDiscovery(enc, input, false).catalog
	}
	if len(list) == 0 || ctx.Err() != nil {
		return nil, failure
	}
	for _, m := range list {
		if app.protected(m.ID) {
			return nil, failure
		}
	}
	return list, nil
}
