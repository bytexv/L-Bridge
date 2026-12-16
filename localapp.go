package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// A key belongs to one service lifetime and one user-approved runner. Only the
// mode label crosses the browser boundary. No secret belongs to State or Settings.
type authorization struct{ key, runner, mode string }
type providerSessions struct {
	gate   sync.Mutex // excludes key changes during launch and settings changes
	mu     sync.RWMutex
	active map[string]authorization
	prompt func(context.Context, string) (string, error)
	vault  func(string, string, string) (string, error)
	launch func(context.Context, string) error
}

func newProviderSessions() *providerSessions {
	return &providerSessions{active: make(map[string]authorization), prompt: masked, vault: vault, launch: desktop}
}

func desktopCommand(ctx context.Context, platform, agent string) (*exec.Cmd, error) {
	bundle := map[string]string{"claude": "com.anthropic.claudefordesktop", "chatgpt": "com.openai.codex"}[agent]
	if bundle == "" {
		return nil, errors.New("unknown desktop app")
	}
	switch platform {
	case "darwin":
		return exec.CommandContext(ctx, "/usr/bin/open", "-b", bundle), nil
	case "windows":
		// Resolve a Start registration. Never invoke a CLI from PATH, interpolate
		// a supplied path or pass the goal, credentials or user text to the host.
		names := "'Claude'"
		if agent == "chatgpt" {
			names = "'Codex','ChatGPT'"
		}
		return powershell(ctx, `$ErrorActionPreference='Stop'
$apps=Get-StartApps
foreach($name in @(`+names+`)){
  $matchesForName=@($apps | Where-Object { $_.Name -eq $name })
  if($matchesForName.Count -gt 1){exit 1}
  if($matchesForName.Count -eq 1){
    Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList ('"shell:AppsFolder\'+$matchesForName[0].AppID+'"')
    exit 0
  }
}
exit 1`), nil
	}
	return nil, errors.New("unsupported desktop")
}
func desktop(ctx context.Context, agent string) error {
	cmd, err := desktopCommand(ctx, runtime.GOOS, agent)
	if err != nil {
		return err
	}
	cmd.Env = withoutProviderKeys(os.Environ())
	return cmd.Run()
}

// Ask only for these two apps, on demand. No host is opened, controlled
// or queried about its account, windows or documents during discovery.
func discoverDesktop(parent context.Context) M {
	ctx, cancel := context.WithTimeout(parent, 6*time.Second)
	defer cancel()
	result := M{"chatgpt": "unknown", "claude": "unknown"}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.CommandContext(ctx, "/usr/bin/osascript", "-l", "JavaScript", "-e", `
ObjC.import("AppKit");
function check(id) {
 if ($.NSRunningApplication.runningApplicationsWithBundleIdentifier(id).count > 0) return "open";
 return $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(id).isNil() ? "missing" : "found";
}
JSON.stringify({claude:check("com.anthropic.claudefordesktop"),chatgpt:check("com.openai.codex")})`)
	case "windows":
		cmd = powershell(ctx, `$ErrorActionPreference='Stop'
$apps=Get-StartApps
function Get-BridgeApp($names) {
 foreach ($name in $names) {
  $entries=@($apps | Where-Object { $_.Name -eq $name })
  if ($entries.Count -gt 1) {return 'unknown'}
  if ($entries.Count -eq 1) {
   if (Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowHandle -ne 0}) {return 'open'}
   return 'found'
  }
 }
 return 'missing'
}
@{claude=Get-BridgeApp @('Claude');chatgpt=Get-BridgeApp @('Codex','ChatGPT')} | ConvertTo-Json -Compress`)
	default:
		return result
	}
	cmd.Env = withoutProviderKeys(os.Environ())
	out, err := cmd.Output()
	var reply map[string]string
	if err == nil && json.Unmarshal(out, &reply) == nil {
		for agent := range result {
			switch reply[agent] {
			case "open", "found", "missing":
				result[agent] = reply[agent]
			}
		}
	}
	return result
}

func powershell(ctx context.Context, script string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, os.Getenv("SystemRoot")+`\System32\WindowsPowerShell\v1.0\powershell.exe`, "-NoProfile", "-NonInteractive", "-STA", "-Command", script)
	backgroundProcess(cmd)
	return cmd
}

func masked(ctx context.Context, name string) (string, error) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.CommandContext(ctx, "/usr/bin/osascript", "-e", `set d to display dialog "Enter your `+name+` API key for managed runs." default answer "" with hidden answer with title "L-Bridge" giving up after 110
if gave up of d then return ""
return text returned of d`)
	case "windows":
		cmd = powershell(ctx, `$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$f=New-Object Windows.Forms.Form
$f.Text='L-Bridge • `+name+` API key'
$f.Width=440;$f.Height=145;$f.TopMost=$true
$t=New-Object Windows.Forms.TextBox
$t.UseSystemPasswordChar=$true;$t.SetBounds(16,16,390,26)
$b=New-Object Windows.Forms.Button
$b.Text='Use key';$b.SetBounds(300,55,105,30);$b.DialogResult='OK'
$f.Controls.AddRange(@($t,$b));$f.AcceptButton=$b
if($f.ShowDialog() -eq 'OK'){[Console]::Write($t.Text)}`)
	case "linux":
		cmd = exec.CommandContext(ctx, "zenity", "--password", "--title=L-Bridge · "+name+" API key for managed runs")
	default:
		return "", errors.New("use CLI sign-in on this platform")
	}
	cmd.Env = withoutProviderKeys(os.Environ())
	out, err := cmd.Output()
	if err != nil {
		return "", errors.New("key entry cancelled or unavailable")
	}
	key := strings.TrimSpace(string(out))
	if key == "" {
		return "", errors.New("cancelled")
	}
	if len(key) < 12 || len(key) > 2000 || strings.ContainsAny(key, " \r\n\t\x00") {
		return "", errors.New("check the key length and whitespace")
	}
	return key, nil
}

func (ps *providerSessions) get(agent string) authorization {
	ps.mu.RLock()
	defer ps.mu.RUnlock()
	return ps.active[agent]
}
func (ps *providerSessions) status(agent string) string {
	if mode := ps.get(agent).mode; mode != "" {
		return mode
	}
	return "CLI sign-in"
}
func (ps *providerSessions) set(agent string, auth authorization) {
	ps.mu.Lock()
	defer ps.mu.Unlock()
	if auth.key == "" {
		delete(ps.active, agent)
	} else {
		ps.active[agent] = auth
	}
}

// Check decoded strings, including escaped JSON and nested tool arguments,
// before they can become messages, command parameters, files or receipts.
func containsValue(value any, secret string) bool {
	if secret == "" {
		return false
	}
	switch v := value.(type) {
	case string:
		return strings.Contains(v, secret)
	case M:
		for k, item := range v {
			if strings.Contains(k, secret) || containsValue(item, secret) {
				return true
			}
		}
	case []string:
		for _, item := range v {
			if strings.Contains(item, secret) {
				return true
			}
		}
	case []any:
		for _, item := range v {
			if containsValue(item, secret) {
				return true
			}
		}
	}
	return false
}
func (ps *providerSessions) containsKey(value any) bool {
	return containsValue(value, ps.get("claude").key) || containsValue(value, ps.get("chatgpt").key)
}

// Include the actual resolved executable and the npm entry point. A new path,
// link target or build needs a new user decision before receiving a key.
func runnerIdentity(command string, prefix []string) (string, error) {
	var details strings.Builder
	for _, file := range append([]string{command}, prefix...) {
		path, err := filepath.EvalSymlinks(file)
		if err != nil {
			return "", errors.New("cannot resolve the selected runner")
		}
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() {
			return "", errors.New("choose a regular runner executable")
		}
		handle, err := os.Open(path)
		if err != nil {
			return "", errors.New("cannot verify runner contents")
		}
		digest := sha256.New()
		_, readErr := io.Copy(digest, handle)
		handle.Close()
		if readErr != nil {
			return "", errors.New("cannot verify runner contents")
		}
		fmt.Fprintf(&details, "%q %q %d %d %x\n", file, path, info.Size(), info.ModTime().UnixNano(), digest.Sum(nil))
	}
	return hash([]byte(details.String())), nil
}
func (app *App) localApp(r *http.Request, a M) (any, error) {
	agent, op := str(a, "agent"), str(a, "op")
	name := map[string]string{"chatgpt": "OpenAI", "claude": "Anthropic"}[agent]
	if name == "" {
		return nil, errors.New("unknown provider")
	}
	for k := range a {
		if k != "agent" && k != "op" && k != "approved" {
			return nil, errors.New("use the system dialog for key entry")
		}
	}
	rt := app.s.runtime
	ps := rt.providers
	ctx, cancel := context.WithTimeout(r.Context(), 120*time.Second)
	defer cancel()
	if op == "open" {
		if ps.launch(ctx, agent) != nil {
			return nil, errors.New("could not open this desktop app. Check its installation or use Team & tools for CLI access.")
		}
		return M{"status": "Launch requested"}, nil
	}
	if !ps.gate.TryLock() {
		return nil, errors.New("finish the open dialog first")
	}
	defer ps.gate.Unlock()
	if rt.busy() {
		return nil, errors.New("stop the team before changing its credentials")
	}
	id := fmt.Sprintf("L-Bridge/%x/%s", sha256.Sum256([]byte(app.s.dir)), name)
	switch op {
	case "disable", "remove":
		rt.s.mu.Lock()
		rt.forgetMeter(agent)
		rt.s.mu.Unlock()
		ps.set(agent, authorization{})
		if op == "remove" {
			if _, err := ps.vault("remove", id, ""); err != nil {
				return nil, errors.New("session disabled. Could not confirm removal in the OS vault.")
			}
		}
	case "save", "session", "unlock":
		app.s.mu.Lock()
		cfg := app.s.state.Settings
		app.s.mu.Unlock()
		command, prefix, err := resolveRunner(map[string]string{"claude": cfg.Claude, "chatgpt": cfg.Codex}[agent], agent)
		if err != nil {
			return nil, err
		}
		runner, err := runnerIdentity(command, prefix)
		if err != nil {
			return nil, err
		}
		if str(a, "approved") != runner {
			return M{"approval": runner, "paths": append([]string{command}, prefix...)}, nil
		}
		var key string
		mode := "Vault enabled"
		if op == "unlock" {
			key, err = ps.vault("read", id, "")
			if err != nil || key == "" {
				return nil, errors.New("no saved key available. Enter a key or use CLI sign-in.")
			}
		} else {
			key, err = ps.prompt(ctx, name)
			if err != nil || ctx.Err() != nil || key == "" {
				return nil, errors.New("key entry cancelled or unavailable. No changes made.")
			}
			if op == "session" {
				mode = "Session only"
			} else if _, err = ps.vault("save", id, key); err != nil {
				mode = "Session only (vault unavailable)"
			}
		}
		if ctx.Err() != nil {
			return nil, errors.New("key not activated. Check vault access and try again.")
		}
		rt.s.mu.Lock()
		rt.forgetMeter(agent)
		rt.s.mu.Unlock()
		ps.set(agent, authorization{key, runner, mode})
	default:
		return nil, errors.New("unknown action")
	}
	return M{"status": ps.status(agent)}, nil
}

func (ps *providerSessions) authorizeRunner(cmd *exec.Cmd, agent string, prefix []string) (string, error) {
	v := ps.get(agent)
	cmd.Env = withoutProviderKeys(os.Environ())
	if v.key == "" {
		return "", nil
	}
	current, err := runnerIdentity(cmd.Path, prefix)
	if err != nil || v.runner != current {
		return "", errors.New("runner changed. Reauthorize the provider key or switch to CLI sign-in.")
	}
	variable := map[string]string{"chatgpt": "CODEX_API_KEY", "claude": "ANTHROPIC_API_KEY"}[agent]
	cmd.Env = append(cmd.Env, variable+"="+v.key)
	return v.key, nil
}

// Do not forward provider credentials from the launch environment to workspace
// commands, third-party tools, or unrelated providers.
func withoutProviderKeys(env []string) []string {
	out := make([]string, 0, len(env))
	for _, entry := range env {
		name, _, _ := strings.Cut(entry, "=")
		switch strings.ToUpper(name) {
		case "OPENAI_API_KEY", "CODEX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CODEX_ACCESS_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "LBRIDGE_RUN_TOKEN":
			continue
		}
		out = append(out, entry)
	}
	return out
}
