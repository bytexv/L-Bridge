package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type fixtureTransport func(*http.Request) (*http.Response, error)

func (fn fixtureTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
func responseForFixture(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}
}

func TestLocalModelBoundary(t *testing.T) {
	s, g := fixture(t)
	app := &App{s: s, endpoint: Endpoint{Token: id()}}
	client := s.runtime.local
	calls := 0
	private := id()
	s.runtime.providers.set("chatgpt", authorization{key: private})
	if client.http.Transport.(*http.Transport).Proxy != nil {
		t.Fatal("model requests must bypass proxies")
	}
	client.http.Transport = fixtureTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Host != "127.0.0.1:11434" || r.Header.Get("Authorization") != "" {
			t.Fatal("request left its boundary")
		}
		switch r.URL.Path {
		case "/api/tags":
			return responseForFixture(200, `{"models":[{"name":"one"},{"name":"one"},{"name":"other","remote_host":"elsewhere"},{"name":"model:cloud"},{"name":"remote","remote_model":"fake"}]}`), nil
		case "/api/show":
			b, _ := io.ReadAll(r.Body)
			if string(b) != `{"model":"one"}` {
				t.Fatal("metadata check included extra data")
			}
			return responseForFixture(200, `{"capabilities":["completion"]}`), nil
		case "/v1/chat/completions":
			b, _ := io.ReadAll(r.Body)
			var body M
			if json.Unmarshal(b, &body) != nil || body["tools"] != nil || body["model"] != "one" || !strings.Contains(string(b), "Question only") {
				t.Fatal("invalid local request")
			}
			for _, value := range []string{g.Prompt, g.Root, g.ID, private, app.endpoint.Token} {
				if strings.Contains(string(b), value) {
					t.Fatal("unexpected local context")
				}
			}
			return responseForFixture(200, `{"choices":[{"message":{"content":"<think>private</think>Check focus."}}]}`), nil
		}
		t.Fatal("unexpected route")
		return nil, nil
	})
	r := httptest.NewRequest("POST", "/api/local-model", nil)
	data := M{"op": "review", "model": "one", "provider": "https://example.invalid", "prompt": "Question only", "goal_id": g.ID}
	if _, err := app.localModel(r, data); err == nil || calls != 0 {
		t.Fatal("custom destination accepted")
	}
	data["provider"] = "ollama"
	data["model"] = "other"
	if _, err := app.localModel(r, data); err == nil || calls != 1 {
		t.Fatal("remote model accepted")
	}
	data["model"] = "one"
	before, _ := json.Marshal(s.state)
	result, err := app.localModel(r, data)
	if err != nil || result.(M)["reply"] != "Check focus." || calls != 4 {
		t.Fatal("unexpected review", err)
	}
	after, _ := json.Marshal(s.state)
	if string(before) != string(after) {
		t.Fatal("unapproved model reply was persisted")
	}
	client.http.Transport = fixtureTransport(func(req *http.Request) (*http.Response, error) {
		res := responseForFixture(302, "")
		res.Header.Set("Location", "https://example.invalid/")
		if req.URL.Host != "127.0.0.1:1234" {
			t.Fatal("redirect followed")
		}
		return res, nil
	})
	if _, err := client.models(r.Context(), "lmstudio"); err == nil {
		t.Fatal("redirect accepted")
	}
	client.http.Transport = fixtureTransport(func(*http.Request) (*http.Response, error) {
		return responseForFixture(200, strings.Repeat("a", 1<<20+1)), nil
	})
	if _, err := client.models(r.Context(), "llamacpp"); err == nil {
		t.Fatal("large response accepted")
	}
}

func TestLocalReviewCancellation(t *testing.T) {
	s, g := fixture(t)
	app := &App{s: s}
	started := make(chan struct{})
	s.runtime.local.http.Transport = fixtureTransport(func(r *http.Request) (*http.Response, error) {
		close(started)
		<-r.Context().Done()
		return nil, r.Context().Err()
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	request := httptest.NewRequest("POST", "/api/local-model", nil).WithContext(ctx)
	result := make(chan error, 1)
	go func() {
		_, err := app.localModel(request, M{"op": "review", "model": "one", "provider": "llamacpp", "goal_id": g.ID, "prompt": "Review"})
		result <- err
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("not started")
	}
	if !s.runtime.busy() {
		t.Fatal("missing updater guard")
	}
	cancel()
	select {
	case err := <-result:
		if err == nil || s.runtime.busy() {
			t.Fatal("cancellation failed")
		}
	case <-time.After(time.Second):
		t.Fatal("review did not stop")
	}
}

func TestUpdateStopGuard(t *testing.T) {
	s, g := fixture(t)
	stopped := false
	app := &App{s: s, endpoint: Endpoint{URL: "http://127.0.0.1:48471", Token: id(), PID: 42}, shutdown: func() { stopped = true }}
	check := func(route string, body M) int {
		b, _ := json.Marshal(body)
		r := httptest.NewRequest("POST", app.endpoint.URL+route, strings.NewReader(string(b)))
		r.Header.Set("Authorization", "Bearer "+app.endpoint.Token)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		return w.Code
	}
	valid := M{"pid": 42, "version": version}
	for _, bad := range []M{{"pid": 43, "version": version}, {"pid": 42, "version": "0.1.0"}, {}} {
		if check("/api/update-stop", bad) != 400 || stopped {
			t.Fatal("stopped wrong service")
		}
	}
	app.requests.RLock()
	if check("/api/update-stop", valid) != 400 || stopped {
		t.Fatal("stopped during request")
	}
	app.requests.RUnlock()
	g.Team = &TeamRun{Status: "running"}
	if check("/api/update-stop", valid) != 400 || stopped {
		t.Fatal("stopped active team")
	}
	g.Team = nil
	if check("/api/update-stop", valid) != 200 || !stopped {
		t.Fatal("matching idle service refused")
	}
	if check("/api/message", M{"goal_id": g.ID, "body": "late"}) != 400 {
		t.Fatal("accepted work after handoff")
	}
}

func TestLocalChatModelSelection(t *testing.T) {
	s, g := fixture(t)
	app := &App{s: s}
	c := s.runtime.local
	c.http.Transport = fixtureTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/api/v1/models" || r.URL.Host != "127.0.0.1:1234" {
			t.Fatal("unexpected model discovery")
		}
		return responseForFixture(200, `{"models":[
            {"type":"embedding","loaded_instances":[{"id":"a-search"}]},
            {"type":"decision","loaded_instances":[{"id":"decision"}]},
            {"type":"llm","key":"unloaded","loaded_instances":[]},
            {"type":"llm","key":"remote-cloud","loaded_instances":[{"id":"hidden"}]},
            {"type":"llm","key":"remote","remote_host":"elsewhere","loaded_instances":[{"id":"hidden"}]},
            {"type":"llm","key":"qwen","loaded_instances":[{"id":"review-2"},{"id":"review-1"},{"id":"review-1"}]}
        ]}`), nil
	})
	models, err := c.models(context.Background(), "lmstudio")
	if err != nil || strings.Join(models, ",") != "review-1,review-2" {
		t.Fatal("unexpected language model list", models, err)
	}
	for _, metadata := range []string{`{"capabilities":["embedding"]}`, `{}`, `{"capabilities":["completion"],"remote_model":"remote"}`} {
		c.http.Transport = fixtureTransport(func(r *http.Request) (*http.Response, error) {
			switch r.URL.Path {
			case "/api/tags":
				return responseForFixture(200, `{"models":[{"name":"unknown"}]}`), nil
			case "/api/show":
				data, _ := io.ReadAll(r.Body)
				if string(data) != `{"model":"unknown"}` {
					t.Fatal("prompt sent before approval")
				}
				return responseForFixture(200, metadata), nil
			default:
				t.Fatal("sent a question to a model without local text generation")
			}
			return nil, nil
		})
		_, err := app.localModel(httptest.NewRequest("POST", "/api/local-model", nil), M{"provider": "ollama", "op": "review", "goal_id": g.ID, "model": "unknown", "prompt": "do not send"})
		if err == nil || !strings.Contains(err.Error(), "chat model") {
			t.Fatal("invalid model guard", err)
		}
	}
}
