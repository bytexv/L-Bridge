package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"runtime"
	"strings"
	"time"
)

// A Claude Code status line can receive rate_limits after a real response.
// Decode only the two subscription windows. Other fields, including paths,
// prompt and session metadata, must never reach the service or the terminal.
type planWindow struct {
	Used  *float64 `json:"used_percentage,omitempty"`
	Reset int64    `json:"resets_at,omitempty"`
}
type claudePlan struct {
	Five planWindow `json:"five_hour"`
	Week planWindow `json:"seven_day"`
}

func (p claudePlan) snapshot() meterSnapshot {
	m := meterSnapshot{Checked: time.Now().Unix()}
	for i, w := range []planWindow{p.Five, p.Week} {
		if percent(w.Used) == nil {
			continue
		}
		m.Windows = append(m.Windows, usageWindow{Name: []string{"5 hours", "7 days"}[i], Used: w.Used, Reset: safeReset(w.Reset), Checked: m.Checked})
	}
	return m
}
func readPlan(in io.Reader) (claudePlan, bool) {
	var v struct {
		Limits claudePlan `json:"rate_limits"`
	}
	if json.NewDecoder(io.LimitReader(in, 1<<20)).Decode(&v) != nil {
		return claudePlan{}, false
	}
	return v.Limits, len(v.Limits.snapshot().Windows) > 0
}

func meterStatus(dir, session string, in io.Reader) string {
	plan, ok := readPlan(in)
	if !ok {
		return "Claude Code · Waiting for plan data"
	}
	e, err := loadEndpoint(dir)
	if err != nil {
		return "Claude Code · L-Bridge offline"
	}
	b, _ := json.Marshal(M{"op": "report", "session": session, "rate_limits": plan})
	req, err := http.NewRequest(http.MethodPost, e.URL+"/api/runner/claude-meter", bytes.NewReader(b))
	if err != nil {
		return "Claude Code · L-Bridge offline"
	}
	req.Header.Set("Authorization", "Bearer "+e.Token)
	req.Header.Set("Content-Type", "application/json")
	r, err := localClient(1200 * time.Millisecond).Do(req)
	if err != nil {
		return "Claude Code · L-Bridge offline"
	}
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return "Claude Code · Meter disconnected"
	}
	labels := []string{"Claude"}
	for _, w := range plan.snapshot().Windows {
		labels = append(labels, fmt.Sprintf("%s %.1f%% used", w.Name, *w.Used))
	}
	return strings.Join(labels, " · ")
}

type meterLink struct{ session, path, digest, command string }

func (rt *Runtime) forgetMeter(agent string) {
	delete(rt.meters, agent)
	delete(rt.planHistory, agent)
	delete(rt.easy.catalog, agent)
	rt.easy.revision++
	if agent != "claude" {
		return
	}
	m := rt.claudeLink
	rt.claudeLink = meterLink{}
	if m.path == "" {
		return
	}
	if info, err := os.Lstat(m.path); err == nil && info.Mode().IsRegular() && info.Size() < 65536 {
		if raw, err := os.ReadFile(m.path); err == nil && hash(raw) == m.digest {
			_ = os.Remove(m.path)
		}
	}
}

func shellMeterArg(path string, windows bool) (string, error) {
	if path == "" || strings.ContainsAny(path, "\x00\n\r") {
		return "", errors.New("this path cannot be used in a status line")
	}
	if windows {
		// Claude Code on Windows can use Git Bash. Avoid syntax interpreted by
		// either Git Bash or cmd and pass ordinary drive-letter paths with spaces.
		if strings.ContainsAny(path, "\"%!$`") {
			return "", errors.New("choose a simpler profile or application path for the meter")
		}
		return "\"" + strings.ReplaceAll(path, "\\", "/") + "\"", nil
	}
	return "'" + strings.ReplaceAll(path, "'", "'\"'\"'") + "'", nil
}

// The command starts one interactive session, with no prompt. The only
// override is a status line in a private file created exclusively by this app.
func (rt *Runtime) prepareMeter() (meterLink, error) {
	exe, prefix, err := resolveRunner(rt.s.state.Settings.Claude, "claude")
	if err != nil {
		return meterLink{}, err
	}
	win := runtime.GOOS == "windows"
	bridge, err := shellMeterArg(executablePath(), win)
	if err != nil {
		return meterLink{}, err
	}
	profile, err := shellMeterArg(rt.s.dir, win)
	if err != nil {
		return meterLink{}, err
	}
	session := id()
	helper := bridge + " --data-dir " + profile + " --claude-meter " + session
	data, _ := json.Marshal(M{"statusLine": M{"type": "command", "command": helper}})
	file, err := os.CreateTemp(rt.s.dir, ".claude-usage-*.json")
	if err != nil {
		return meterLink{}, errors.New("could not prepare the session in this profile")
	}
	path := file.Name()
	ok := false
	defer func() {
		if !ok {
			os.Remove(path)
		}
	}()
	_, err = file.Write(data)
	if closeErr := file.Close(); err != nil || closeErr != nil {
		return meterLink{}, errors.New("could not save temporary meter settings")
	}
	parts := []string{}
	if win {
		parts = append(parts, "&")
	}
	args := append([]string{exe}, prefix...)
	for _, part := range append(args, "--settings", path) {
		quoted, err := shellMeterArg(part, false)
		if err != nil {
			return meterLink{}, err
		}
		if win {
			quoted = psLiteral(part)
		}
		parts = append(parts, quoted)
	}
	ok = true
	return meterLink{session: session, path: path, digest: hash(data), command: strings.Join(parts, " ")}, nil
}

func (rt *Runtime) claudeMeter(a M) (any, error) {
	if !rt.providers.gate.TryLock() {
		return nil, errors.New("finish the current account check first")
	}
	defer rt.providers.gate.Unlock()
	rt.s.mu.Lock()
	defer rt.s.mu.Unlock()
	if rt.providers.get("claude").key != "" {
		return nil, errors.New("switch to CLI sign-in to check Claude plan usage")
	}
	switch str(a, "op") {
	case "connect":
		if a["confirm"] != true {
			return nil, errors.New("confirm before preparing a temporary status line")
		}
		if rt.claudeLink.session == "" {
			link, err := rt.prepareMeter()
			if err != nil {
				return nil, err
			}
			rt.claudeLink = link
		}
		return M{"command": rt.claudeLink.command}, nil
	case "report":
		if rt.claudeLink.session == "" || str(a, "session") != rt.claudeLink.session {
			return nil, errors.New("the meter is disconnected")
		}
		data, err := json.Marshal(a)
		if err != nil {
			return nil, errors.New("invalid meter reading")
		}
		plan, ok := readPlan(bytes.NewReader(data))
		if !ok {
			return nil, errors.New("no valid plan readings")
		}
		rt.updatePlan("claude", plan.snapshot())
		return M{"ok": true}, nil
	case "disconnect":
		rt.forgetMeter("claude")
		return M{"ok": true}, nil
	}
	return nil, errors.New("unknown usage action")
}
