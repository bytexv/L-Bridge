package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/pelletier/go-toml/v2"
)

func fixtureEntry(agent string) desktopEntry {
	return desktopEntry{`C:\Program Files\L-Bridge 試験\L-Bridge.exe`, []string{"--mcp", "--agent", agent, "--data-dir", `C:\Users\Test\My profile & 資料`}}
}
func TestSetupRoundTrip(t *testing.T) {
	samples := []struct{ agent, doc string }{
		{"chatgpt", ""},
		{"chatgpt", "# keep this\nmodel = 'test'\n[mcp_servers.docs]\ncommand = '/test/other'\n[mcp_servers.docs.env]\nDUMMY = 'dummy-secret'"},
		{"chatgpt", "\ufeff# keep this\r\n[mcp_servers]\r\n"},
		{"claude", `{"preferences":{"other":"dummy-secret"},"mcpServers": { "docs": {"id": 1234567890123456789012, "args": ["}"]} }}`},
		{"claude", "\ufeff{\n \"mcpServers\": {} \n}\r\n"},
	}
	for _, tt := range samples {
		t.Run(tt.agent, func(t *testing.T) {
			original := []byte(tt.doc)
			p := filepath.Join(t.TempDir(), "settings")
			if err := os.WriteFile(p, original, 0600); err != nil {
				t.Fatal(err)
			}
			e := fixtureEntry(tt.agent)
			review, err := updateRegistration(p, tt.agent, e, "fixture", "review", "")
			if err != nil || review.Action != "connect" || review.Approval == "" {
				t.Fatalf("review %v %v", review, err)
			}
			raw, _ := json.Marshal(review)
			if bytes.Contains(raw, []byte("dummy-secret")) {
				t.Fatal("leaked another host's credential")
			}
			for _, approval := range []string{"", "abc", review.Approval + "00"} {
				if _, err := updateRegistration(p, tt.agent, e, "fixture", "connect", approval); !errors.Is(err, errHostChanged) {
					t.Fatal("invalid approval accepted")
				}
			}
			saved, err := updateRegistration(p, tt.agent, e, "fixture", "connect", review.Approval)
			if err != nil || saved.Status != "configured" {
				t.Fatalf("connect %v %v", saved, err)
			}
			backup, err := os.ReadFile(saved.Backup)
			if err != nil || filepath.Dir(saved.Backup) != filepath.Dir(p) || !bytes.Equal(backup, original) {
				t.Fatal("backup missing or modified")
			}
			for _, file := range []string{saved.Backup, p} {
				info, _ := os.Stat(file)
				if runtime.GOOS != "windows" && info.Mode().Perm() != 0600 {
					t.Fatal("permissions")
				}
			}
			if _, err := updateRegistration(p, tt.agent, e, "fixture", "connect", review.Approval); !errors.Is(err, errHostChanged) {
				t.Fatal("approval replay")
			}
			inspect, err := updateRegistration(p, tt.agent, e, "fixture", "review", "")
			if err != nil || inspect.Action != "remove" {
				t.Fatal(inspect, err)
			}
			if _, err := updateRegistration(p, tt.agent, e, "fixture", "remove", inspect.Approval); err != nil {
				t.Fatal(err)
			}
			after, _ := os.ReadFile(p)
			if !bytes.Equal(after, original) {
				t.Fatalf("other settings changed on round trip: %q", after)
			}
		})
	}
}

func TestSetupAbsentAndConflicts(t *testing.T) {
	for _, agent := range []string{"claude", "chatgpt"} {
		entry := fixtureEntry(agent)
		p := filepath.Join(t.TempDir(), "Host 名", "config")
		review, err := updateRegistration(p, agent, entry, "key", "review", "")
		if err != nil || review.Status != "available" {
			t.Fatal(review, err)
		}
		if _, err := os.Stat(filepath.Dir(p)); !os.IsNotExist(err) {
			t.Fatal("review wrote files")
		}
		altered := entry
		altered.Command = "different"
		if _, err := updateRegistration(p, agent, altered, "key", "connect", review.Approval); !errors.Is(err, errHostChanged) {
			t.Fatal("executable changed")
		}
		setup, err := updateRegistration(p, agent, entry, "key", "connect", review.Approval)
		if err != nil || setup.Backup != "" {
			t.Fatal(setup, err)
		}
		data, _ := os.ReadFile(p)
		if agent == "claude" {
			var object struct {
				Servers map[string]desktopEntry `json:"mcpServers"`
			}
			if json.Unmarshal(data, &object) != nil || len(object.Servers) != 1 || object.Servers["l-bridge"].Command != entry.Command {
				t.Fatal("wrong Claude command")
			}
		} else {
			var object struct {
				Servers map[string]struct {
					Mode string `toml:"default_tools_approval_mode"`
				} `toml:"mcp_servers"`
			}
			if toml.Unmarshal(data, &object) != nil || len(object.Servers) != 1 || object.Servers["l-bridge"].Mode != "prompt" {
				t.Fatal("tool consent missing")
			}
		}
		conflict, err := updateRegistration(p, agent, altered, "key", "review", "")
		if err != nil || conflict.Status != "conflict" || conflict.Approval != "" {
			t.Fatal(conflict, err)
		}
		remove, _ := updateRegistration(p, agent, entry, "key", "review", "")
		modified := append([]byte("\n"), data...)
		os.WriteFile(p, modified, 0600)
		if _, err := updateRegistration(p, agent, entry, "key", "remove", remove.Approval); !errors.Is(err, errHostChanged) {
			t.Fatal("stale approval")
		}
		final, _ := os.ReadFile(p)
		if !bytes.Equal(final, modified) {
			t.Fatal("changed other edits")
		}
	}
}
func TestSetupRejectsUnsafeFiles(t *testing.T) {
	for _, bad := range []struct{ agent, body string }{
		{"claude", `{"mcpServers":{},"mcpServers":{}}`}, {"claude", `{"mcpServers":{"a":1,"a":2}}`}, {"claude", `{"mcpServers":null}`},
		{"claude", `{} true`}, {"claude", `[{}]`}, {"claude", `{"dummy-secret":`}, {"chatgpt", "[broken!\ndummy-secret"}, {"chatgpt", "mcp_servers={}\n"}, {"chatgpt", "mcp_servers=2"},
	} {
		if _, _, err := editHost(bad.agent, []byte(bad.body), fixtureEntry(bad.agent)); err == nil || strings.Contains(err.Error(), "dummy-secret") {
			t.Fatalf("bad document was accepted or disclosed (%s)", bad.agent)
		}
	}
	d := t.TempDir()
	p := filepath.Join(d, "unrelated")
	os.WriteFile(p, []byte("{}"), 0600)
	link := filepath.Join(d, "config")
	if os.Symlink(p, link) == nil {
		if _, _, err := readHost(link); err == nil {
			t.Fatal("followed symlink")
		}
	}
	parent := filepath.Join(d, "linked")
	if os.Symlink(d, parent) == nil {
		if _, _, err := readHost(filepath.Join(parent, "unrelated")); err == nil {
			t.Fatal("followed linked parent")
		}
	}
	if _, _, err := readHost(d); err == nil {
		t.Fatal("read directory")
	}
}
func TestDesktopReviewIsScoped(t *testing.T) {
	d := t.TempDir()
	t.Setenv("CODEX_HOME", filepath.Join(d, "Codex"))
	t.Setenv("HOME", d)
	t.Setenv("APPDATA", filepath.Join(d, "Roaming"))
	app := &App{s: &Store{dir: d}, endpoint: Endpoint{URL: "http://127.0.0.1:1234", Token: "test-token"}}
	request := func(body, token string) (int, string) {
		req := httptest.NewRequest(http.MethodPost, app.endpoint.URL+"/api/desktop-setup", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, req)
		return w.Code, w.Body.String()
	}
	for _, body := range []string{`{"op":"review","agent":"other"}`, `{"op":"review","agent":"chatgpt","path":"/other"}`, `{"op":"connect","agent":"chatgpt"}`} {
		if code, _ := request(body, "test-token"); code != 400 {
			t.Fatal("allowed invalid setup request")
		}
	}
	body := `{"op":"review","agent":"chatgpt"}`
	if code, _ := request(body, ""); code != 401 {
		t.Fatal("unauthorized review")
	}
	code, out := request(body, "test-token")
	var review registration
	if code != 200 || json.Unmarshal([]byte(out), &review) != nil || review.Path != filepath.Join(d, "Codex", "config.toml") || review.Entry.Args[4] != d {
		t.Fatal("wrong host/profile")
	}
	var wg sync.WaitGroup
	results := make(chan int, 2)
	for range 2 {
		wg.Go(func() {
			code, _ := request(`{"op":"connect","agent":"chatgpt","approved":"`+review.Approval+`"}`, "test-token")
			results <- code
		})
	}
	wg.Wait()
	if (<-results)+(<-results) != 600 {
		t.Fatal("concurrent registration applied twice")
	}
}

func TestWatchWindowOwnership(t *testing.T) {
	d := t.TempDir()
	e := Endpoint{"http://127.0.0.1:1234", "first", 1234}
	if writeEndpoint(d, e) != nil {
		t.Fatal("write")
	}
	closed := make(chan struct{})
	stop := watchWindow(e, d, func() { close(closed) })
	defer stop()
	e.Token = "replacement"
	if writeEndpoint(d, e) != nil {
		t.Fatal("replacement")
	}
	select {
	case <-closed:
	case <-time.After(3 * time.Second):
		t.Fatal("stale window survived replacement")
	}
	current, _ := loadEndpoint(d)
	if current != e {
		t.Fatal("window altered new service")
	}
}

func TestWindowsCodexPinnedPreviewProfile(t *testing.T) {
	const preview = `C:\Users\Fixture Ω\AppData\Roaming\L-Bridge RC`
	const stable = `C:\Users\Fixture Ω\AppData\Roaming\L-Bridge`
	const app = `C:\Program Files\L-Bridge\L-Bridge.exe`
	entry := func(profile string) desktopEntry {
		return desktopEntry{app, []string{"--mcp", "--agent", "chatgpt", "--data-dir", profile}}
	}
	original := []byte("# keep this setting\r\n[features]\r\n")
	status, configured, err := editCodex(original, entry(preview))
	if err != nil || status != "available" {
		t.Fatal("cannot set up preview directory", status, err)
	}
	var doc struct {
		Servers map[string]struct {
			Command  string   `toml:"command"`
			Args     []string `toml:"args"`
			Approval string   `toml:"default_tools_approval_mode"`
		} `toml:"mcp_servers"`
	}
	if err := toml.Unmarshal(configured, &doc); err != nil {
		t.Fatal(err)
	}
	host := doc.Servers["l-bridge"]
	if host.Command != app || host.Approval != "prompt" || len(host.Args) != 5 ||
		host.Args[3] != "--data-dir" || host.Args[4] != preview {
		t.Fatal("lost explicit profile or approval mode")
	}
	status, next, err := editCodex(configured, entry(stable))
	if err != nil || status != "conflict" || next != nil {
		t.Fatal("default launch must not change a pinned RC profile", status, err)
	}
	status, next, err = editCodex(configured, entry(preview))
	if err != nil || status != "configured" || !bytes.Equal(next, original) {
		t.Fatal("could not remove this exact registration", status, err)
	}
}
