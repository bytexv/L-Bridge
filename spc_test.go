package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSteerRechecksTextAndBounds(t *testing.T) {
	s, g := fixture(t)
	app := &App{s: s, endpoint: Endpoint{Token: "master-token-for-test"}}
	g.Mode = "read"
	name := "Focus café 🎛.ts"
	target := filepath.Join(g.Root, name)
	if err := os.WriteFile(target, []byte("🌍X\r\nsecond line\r\n"), 0600); err != nil {
		t.Fatal(err)
	}
	args := M{"goal_id": g.ID, "kind": "file", "key": name}
	result, err := app.steer("preview", args)
	if err != nil {
		t.Fatal(err)
	}
	src := result.(steeringSource)
	if src.Text != "🌍X\nsecond line\n" {
		t.Fatal("textarea normalization disagrees")
	}
	selection := M{"kind": "file", "key": name, "hash": src.Hash, "from": 4.0, "to": 10.0}
	send := M{"goal_id": g.ID, "body": "Review this word.", "selection": selection}
	n := len(g.Messages)
	_, err = app.steer("send", send)
	if err != nil {
		t.Fatal(err)
	}
	last := g.Messages[n]
	if last.Kind != "direction" || last.Agent != "you" || !strings.Contains(last.Body, `"second"`) || !strings.Contains(last.Body, "line 2, column 1") || strings.Contains(last.Body, "🌍") {
		t.Fatal("incorrectly scoped direction", last)
	}
	if g.Actions != 0 || g.Mode != "read" || g.Team != nil {
		t.Fatal("unexpected goal action")
	}
	selection["from"] = 1.0
	if _, err = app.steer("send", send); err == nil {
		t.Fatal("split surrogate accepted")
	}
	selection["from"] = 4.0
	if err := os.WriteFile(target, []byte(src.Text), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = app.steer("send", send); err == nil || !strings.Contains(err.Error(), "changed") {
		t.Fatal("source changed after selection")
	}
	if len(g.Messages) != n+1 {
		t.Fatal("invalid selections sent")
	}
	goal := M{"goal_id": g.ID, "kind": "goal"}
	_, err = app.steer("preview", goal)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range []M{{"kind": "task", "key": "bad"}, {"kind": "message", "key": "-1"}, {"kind": "file", "key": "../outside"}, {"kind": "file", "key": ".env"}, {"kind": "file", "key": "private.key"}, {"kind": "file", "key": "x/../y"}, {"kind": "file", "key": "sub/.git/config"}, {"kind": "file", "key": "endpoint.json"}, {"kind": "file", "key": "a\nb"}} {
		a["goal_id"] = g.ID
		if _, err = app.steer("preview", a); err == nil {
			t.Fatal("unexpected preview", a)
		}
	}
	s.runtime.providers.set("claude", authorization{key: "sensitive-test-only"})
	for _, data := range []string{"prefix-sensitive-test-only", app.endpoint.Token, "a\x00b", "\xff\xfd", strings.Repeat("x", 524289)} {
		if err = os.WriteFile(target, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err = app.steer("preview", args); err == nil {
			t.Fatal("unreadable or sensitive text previewed")
		}
	}
	if err = os.Symlink(target, filepath.Join(g.Root, "alias")); err == nil {
		args["key"] = "alias"
		if _, err = app.steer("preview", args); err == nil {
			t.Fatal("symlink previewed")
		}
	}
	original := len(g.Messages)
	old := s.dir
	s.dir = filepath.Join(old, "missing")
	g.Status = "completed"
	g.Votes = map[string]string{"claude": "ok"}
	if _, err = app.steer("send", M{"goal_id": g.ID, "body": "check"}); err == nil || g.Status != "completed" || len(g.Messages) != original || g.Votes["claude"] != "ok" {
		t.Fatal("failed save lost state")
	}
	s.dir = old
	if _, err = app.steer("send", M{"goal_id": g.ID, "body": "check"}); err != nil || g.Status != "paused" || len(g.Votes) > 0 || g.Team != nil {
		t.Fatal("reopened goal should remain paused")
	}
}

func sampleCrop(t *testing.T, size int) string {
	t.Helper()
	var data bytes.Buffer
	if err := jpeg.Encode(&data, image.NewRGBA(image.Rect(0, 0, size, 24)), nil); err != nil {
		t.Fatal(err)
	}
	data.WriteString("end of test data")
	return base64.StdEncoding.EncodeToString(data.Bytes())
}
func TestSteerTemporaryCrops(t *testing.T) {
	s, g := fixture(t)
	app := &App{s: s}
	other, err := s.create("Second", "another project", "", "read", 120)
	if err != nil {
		t.Fatal(err)
	}
	call(t, s, other, "claude", "bridge_join", M{"role": "test"})
	image := sampleCrop(t, 40)
	a := M{"goal_id": g.ID, "body": "Review", "crop": image}
	n := len(g.Messages)
	if _, err = app.steer("send", a); err == nil {
		t.Fatal("unconfirmed crop was sent")
	}
	a["share_crop"] = true
	for _, bad := range []string{"plain-text", sampleCrop(t, 1025), strings.Repeat("a", 560001)} {
		a["crop"] = bad
		if _, err = app.steer("send", a); err == nil {
			t.Fatal("invalid crop accepted")
		}
	}
	if len(g.Messages) != n || len(s.crops) != 0 {
		t.Fatal("rejected content stored")
	}
	a["crop"] = image
	sent, err := app.steer("send", a)
	if err != nil {
		t.Fatal(err)
	}
	key := str(sent.(M), "selection_id")
	if len(key) != 32 || !strings.Contains(g.Messages[n].Body, key) {
		t.Fatal("missing image reference")
	}
	op := M{"op": "selection", "path": key}
	result := call(t, s, g, "claude", "bridge_files", op).(M)
	pixels := str(result["mcp_result"].(M)["content"].([]M)[0], "data")
	raw, _ := base64.StdEncoding.DecodeString(pixels)
	if len(raw) == 0 || bytes.Contains(raw, []byte("test data")) {
		t.Fatal("image metadata survived")
	}
	if err := s.save(); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"state.json", "state.json.bak"} {
		disk, err := os.ReadFile(filepath.Join(s.dir, f))
		if err != nil || bytes.Contains(disk, []byte(pixels[:36])) || bytes.Contains(disk, []byte(image[:36])) {
			t.Fatal("pixels reached persistent state")
		}
	}
	op["goal_id"] = other.ID
	if _, err = s.call(context.Background(), "claude", "bridge_files", op); err == nil {
		t.Fatal("crop crossed goals")
	}
	op["goal_id"] = g.ID
	g.Status = "paused"
	if _, err = s.call(context.Background(), "claude", "bridge_files", op); err == nil {
		t.Fatal("paused agent accessed image")
	}
	if _, err = app.steer("send", a); err == nil {
		t.Fatal("image shared while paused")
	}
	g.Status = "active"
	item := s.crops[key]
	item.expires = time.Now().Add(-time.Second)
	s.crops[key] = item
	if _, err = s.call(context.Background(), "claude", "bridge_files", op); err == nil {
		t.Fatal("expired crop available")
	}
	if _, err := app.steer("forget", M{"goal_id": g.ID, "selection_id": key}); err != nil || len(s.crops) != 0 {
		t.Fatal("revocation failed")
	}
}

func TestPrivateStudioEndpoints(t *testing.T) {
	s, g := fixture(t)
	s.runtime.tokens["runner"] = RunnerScope{g.ID, "claude"}
	app := &App{s: s, endpoint: Endpoint{URL: "http://127.0.0.1:48471", Token: "owner"}}
	body, _ := json.Marshal(M{"goal_id": g.ID, "body": "must not reach agents"})
	for _, path := range []string{"spc/open", "spc/files", "spc/preview", "spc/send", "spc/forget", "runner/models", "runner/usage", "runner/claude-meter"} {
		for _, key := range []string{"runner", "other", ""} {
			req := httptest.NewRequest("POST", app.endpoint.URL+"/api/"+path, bytes.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+key)
			w := httptest.NewRecorder()
			app.ServeHTTP(w, req)
			if w.Code != 401 {
				t.Fatalf("unprivileged %s code %d", path, w.Code)
			}
		}
	}
}
