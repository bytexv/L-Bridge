package main

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// Only the authenticated dashboard can display a picker. Never hold Store.mu
// while waiting for a person's choice or a slow filesystem.
var pickerBusy = make(chan struct{}, 1)

func workspaceInput(r *http.Request, a M) (any, error) {
	if r.Method != http.MethodPost {
		return nil, errors.New("POST required")
	}
	path := str(a, "path")
	if a["browse"] == true {
		select {
		case pickerBusy <- struct{}{}:
			defer func() { <-pickerBusy }()
		default:
			return nil, errors.New("a folder picker is already open")
		}
		ctx, cancel := context.WithTimeout(r.Context(), 120*time.Second)
		defer cancel()
		picked, err := pickFolder(ctx)
		if err != nil {
			return nil, err
		}
		if picked == "" {
			return M{"cancelled": true}, nil
		}
		path = picked
	}
	if err := validateWorkspace(path); err != nil {
		return nil, err
	}
	return M{"path": filepath.Clean(path)}, nil
}

func validateWorkspace(path string) error {
	if !filepath.IsAbs(path) || strings.ContainsAny(path, "\r\n\x00") ||
		(runtime.GOOS == "windows" && (len(filepath.VolumeName(path)) != 2 || strings.Contains(path[2:], ":"))) {
		return errors.New("choose a folder or enter a full local folder path")
	}
	info, err := os.Stat(path)
	if err != nil || !info.IsDir() {
		return errors.New("choose an existing, accessible folder on this computer")
	}
	return nil
}

func pickFolder(ctx context.Context) (string, error) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.CommandContext(ctx, "/usr/bin/osascript", "-e", `try
 return POSIX path of (choose folder with prompt "Choose a workspace for L-Bridge")
on error number -128
 return ""
end try`)
	case "windows":
		shell := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		cmd = exec.CommandContext(ctx, shell, "-NoProfile", "-NonInteractive", "-STA", "-Command", `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$f = New-Object System.Windows.Forms.FolderBrowserDialog
$f.Description = 'Choose a workspace for L-Bridge'
$f.ShowNewFolderButton = $false
try { if ($f.ShowDialog() -eq 'OK') { [Console]::Write($f.SelectedPath) } } finally { $f.Dispose() }`)
		backgroundProcess(cmd)
	default:
		cmd = exec.CommandContext(ctx, "zenity", "--file-selection", "--directory", "--title=Choose an L-Bridge workspace")
	}
	cmd.Env = withoutProviderKeys(os.Environ())
	out, err := cmd.Output()
	if ctx.Err() != nil {
		return "", errors.New("folder selection timed out. Try again or paste the full path")
	}
	if err != nil {
		if e, ok := err.(*exec.ExitError); ok && runtime.GOOS != "windows" && runtime.GOOS != "darwin" && e.ExitCode() == 1 && len(e.Stderr) == 0 {
			return "", nil
		}
		return "", errors.New("folder picker unavailable. Paste the full folder path instead")
	}
	return strings.TrimSuffix(string(out), "\n"), nil
}
