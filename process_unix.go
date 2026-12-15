//go:build !windows

package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"syscall"
)

func lockServiceFile(path string) (func(), error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, errServiceLocked
		}
		return nil, err
	}
	return func() { syscall.Flock(int(f.Fd()), syscall.LOCK_UN); f.Close() }, nil
}

func prepareProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		if cmd.Process == nil {
			return nil
		}
		return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
}
func killDescendants(cmd *exec.Cmd) {
	if cmd.Process != nil {
		syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
}
func backgroundProcess(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }

func showStartupError(message string) {
	fmt.Fprintln(os.Stderr, "L-Bridge:", message)
	if runtime.GOOS != "darwin" || !strings.Contains(executablePath(), ".app/Contents/MacOS/") {
		return
	}
	for _, arg := range os.Args[1:] {
		if arg == "--no-open" || arg == "--serve" || arg == "--stop" || arg == "--mcp" {
			return
		}
	}
	// Finder launches have no terminal to display a startup error.
	cmd := exec.Command("/usr/bin/osascript", "-e", `on run argv
     display alert "L-Bridge couldn’t start" message (item 1 of argv) as warning giving up after 45
   end run`, message)
	cmd.Env = withoutProviderKeys(os.Environ())
	_ = cmd.Run()
}

func offerRestart(running string) bool {
	if runtime.GOOS == "darwin" && strings.Contains(executablePath(), ".app/Contents/MacOS/") {
		cmd := exec.Command("/usr/bin/osascript", "-e", `on run argv
 display alert "Switch to the new L-Bridge window?" message (item 1 of argv) buttons {"Keep running","Restart bridge"} default button 1 cancel button 1 giving up after 90
 return button returned of result
end run`, "Version "+running+" is still running. Restarting with "+version+" stops active work and keeps saved goals. Choose Keep running to finish your work in the previous version.")
		cmd.Env = withoutProviderKeys(os.Environ())
		out, err := cmd.Output()
		return err == nil && strings.TrimSpace(string(out)) == "Restart bridge"
	}
	fmt.Fprintln(os.Stderr, "L-Bridge", running, "is still running. Reopening it. Use --restart to stop it and launch", version)
	return false
}

func openSetupWindow(encoded string) error { return errors.New("guided setup requires Windows") }
