package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOfflinePinnedDirectory(t *testing.T) {
	root := t.TempDir()
	content := []byte("fixture")
	hash := sha256.Sum256(content)
	pins := map[string]pinnedFile{"fixture": {SHA256: hex.EncodeToString(hash[:])}}
	name := filepath.Join(root, "fixture")
	write := func(name string, b []byte) {
		t.Helper()
		if err := os.WriteFile(name, b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want bool) {
		t.Helper()
		if (verifyPack(context.Background(), root, pins) == nil) != want {
			t.Fatal("unexpected verification result")
		}
	}
	check(false)
	write(name, content)
	check(true)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := verifyPack(ctx, root, pins); err != context.Canceled {
		t.Fatal("hashing ignored cancellation")
	}
	write(name, []byte("changed"))
	check(false)
	write(name, content)
	extra := filepath.Join(root, "extra")
	write(extra, content)
	check(false)
	if err := os.Remove(extra); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(t.TempDir(), "other")
	write(target, content)
	if err := os.Remove(name); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, name); err == nil {
		check(false)
	}
}

func TestOfflineReviewGuards(t *testing.T) {
	s, g := fixture(t)
	app := &App{s: s, endpoint: Endpoint{Token: id()}}
	client := s.runtime.local
	request := func(prompt, model string) error {
		_, err := app.localModel(httptest.NewRequest("POST", "/api/local-model", nil), M{"provider": "builtin", "op": "review", "prompt": prompt, "model": model, "goal_id": g.ID})
		return err
	}
	if client.offline != "" {
		t.Fatal("test build incorrectly advertises a model")
	}
	if err := request("review", offlineID); err != badModelPack {
		t.Fatal("absent model accepted", err)
	}
	client.offline = t.TempDir()
	if err := request("review", "different"); err == nil {
		t.Fatal("alternate model accepted")
	}
	if err := request(strings.Repeat("月", 2200), offlineID); err == nil || !strings.Contains(err.Error(), "6,500") {
		t.Fatal("expected a size guard", err)
	}
	if err := request("review", offlineID); err != badModelPack {
		t.Fatal("empty pack accepted", err)
	}
	if client.busy.Load() {
		t.Fatal("review lock was not released")
	}
}
