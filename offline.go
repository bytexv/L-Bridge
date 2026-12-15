package main

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// Only the optional, sealed Apple silicon bundle contains these exact assets.
// No project path, environment setting, model ID or network URL selects code.
const offlineID = "qwen3-0.6b"
const offlineWeights = "Qwen3-0.6B-Q8_0.gguf"

//go:embed scripts/offline.json
var offlineManifest []byte

func bundledModel() string {
	if runtime.GOOS != "darwin" || runtime.GOARCH != "arm64" {
		return ""
	}
	executable := executablePath()
	if !strings.HasSuffix(executable, ".app/Contents/MacOS/L-Bridge") {
		return ""
	}
	folder := filepath.Join(filepath.Dir(executable), "..", "Resources", "OfflineReview")
	info, err := os.Lstat(folder)
	if err != nil || !info.IsDir() {
		return ""
	}
	return folder
}

var badModelPack = errors.New("the offline model is missing or changed. Reopen a verified copy of the offline Mac app")

type pinnedFile struct{ SHA256 string }

func verifyPack(ctx context.Context, root string, files map[string]pinnedFile) error {
	info, err := os.Lstat(root)
	if err != nil || !info.IsDir() {
		return badModelPack
	}
	list, err := os.ReadDir(root)
	if err != nil || len(list) != len(files) || len(files) == 0 {
		return badModelPack
	}
	buf := make([]byte, 256<<10)
	for _, entry := range list {
		name := entry.Name()
		file, ok := files[name]
		if !ok || !entry.Type().IsRegular() {
			return badModelPack
		}
		f, err := os.Open(filepath.Join(root, name))
		if err != nil {
			return badModelPack
		}
		h := sha256.New()
		for {
			if ctx.Err() != nil {
				f.Close()
				return ctx.Err()
			}
			n, readErr := f.Read(buf)
			h.Write(buf[:n])
			if readErr == io.EOF {
				break
			}
			if readErr != nil {
				f.Close()
				return badModelPack
			}
		}
		f.Close()
		if hex.EncodeToString(h.Sum(nil)) != file.SHA256 {
			return badModelPack
		}
	}
	return nil
}

// One child per approved question. A mode-0700 directory and Unix socket keep
// the temporary engine off TCP. No question or key is put into process arguments.
func (client *modelClient) offlineReview(ctx context.Context, body M, out any) error {
	var spec struct{ Inputs, Runtime map[string]pinnedFile }
	if client.offline == "" || json.Unmarshal(offlineManifest, &spec) != nil || len(spec.Runtime) == 0 {
		return badModelPack
	}
	for name, file := range spec.Inputs {
		if !strings.HasSuffix(name, ".tar.gz") {
			spec.Runtime[name] = file
		}
	}
	if err := verifyPack(ctx, client.offline, spec.Runtime); err != nil {
		return err
	}
	root, err := os.MkdirTemp("/tmp", "lbridge-review-")
	if err != nil {
		return errors.New("could not prepare a private local review")
	}
	defer os.RemoveAll(root)
	socket := filepath.Join(root, "review.sock")
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := exec.CommandContext(ctx, filepath.Join(client.offline, "llama-server"),
		"--host", socket, "--model", filepath.Join(client.offline, offlineWeights), "--alias", offlineID,
		"--ctx-size", "8192", "--threads", "3", "--parallel", "1", "--no-ui", "--no-warmup",
		"--reasoning", "off", "--offline", "--no-slots", "--no-ui-mcp-proxy", "--no-cache-prompt",
		"--no-context-shift", "--log-disable", "--no-mmproj-auto")
	cmd.Dir = root
	cmd.Env = []string{"PATH=/usr/bin:/bin", "HOME=" + root, "TMPDIR=" + root}
	prepareProcess(cmd)
	if err := cmd.Start(); err != nil {
		return errors.New("could not start the offline model. Check the app signature and available memory")
	}
	done := make(chan struct{})
	go func() { cmd.Wait(); close(done) }()
	defer func() { cancel(); <-done }()
	private := newModelClient()
	private.http.Transport = &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", socket)
		},
	}
	timeout := time.NewTimer(25 * time.Second)
	defer timeout.Stop()
	tick := time.NewTicker(70 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return errors.New("offline review cancelled or timed out")
		case <-done:
			return errors.New("the offline model stopped while loading. Check available memory and try again")
		case <-timeout.C:
			return errors.New("the offline model took too long to start")
		case <-tick.C:
			var health struct{ Status string }
			probe, stop := context.WithTimeout(ctx, 500*time.Millisecond)
			err := private.request(probe, "http://localhost/health", nil, &health)
			stop()
			if err == nil && health.Status == "ok" {
				return private.request(ctx, "http://localhost/v1/chat/completions", body, out)
			}
		}
	}
}
