package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestWorkspaceInput(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Mason’s 工作 folder")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "note.txt")
	if err := os.WriteFile(file, []byte("Hello"), 0600); err != nil {
		t.Fatal(err)
	}
	post := httptest.NewRequest("POST", "/api/workspace-input", nil)
	for _, path := range []string{dir, dir} {
		result, err := workspaceInput(post, M{"path": path})
		if err != nil || result.(M)["path"] != dir {
			t.Fatalf("folder selection: %v %v", result, err)
		}
	}
	for _, path := range []string{"", ".", "../", "file:///tmp", file, dir + "\n", dir + "\x00", file + "missing"} {
		if _, err := workspaceInput(post, M{"path": path}); err == nil {
			t.Errorf("invalid selection accepted: %q", path)
		}
		if path == "" {
			continue
		}
		if _, err := new(App).ui(httptest.NewRequest("POST", "/api/create", nil), M{"root": path}); err == nil {
			t.Errorf("invalid goal path: %q", path)
		}
	}
	if _, err := workspaceInput(httptest.NewRequest("GET", "/api/workspace-input", nil), M{"browse": true}); err == nil {
		t.Error("GET opened picker")
	}
}
