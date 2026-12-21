package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync/atomic"
	"time"
)

// Local reviews are one-shot, tool-free drafts. A model is never a dashboard
// client and cannot start work or write to a project. The person reviews and
// shares a reply through the ordinary direction workflow.
type modelClient struct {
	offline string
	http    *http.Client
	busy    atomic.Bool
}

func newModelClient() *modelClient {
	return &modelClient{offline: bundledModel(), http: &http.Client{
		Transport:     &http.Transport{Proxy: nil, DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}
func modelAddress(provider string) string {
	return map[string]string{"ollama": "http://127.0.0.1:11434", "lmstudio": "http://127.0.0.1:1234", "llamacpp": "http://127.0.0.1:8080"}[provider]
}
func (client *modelClient) request(ctx context.Context, url string, body M, out any) error {
	var reader io.Reader
	method := "GET"
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(b)
		method = "POST"
	}
	req, err := http.NewRequestWithContext(ctx, method, url, reader)
	if err != nil {
		return errors.New("invalid model service")
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.http.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return errors.New("local request cancelled or timed out. Try a shorter prompt")
		}
		return errors.New("cannot reach the local server. Start it on the displayed port, then refresh the models")
	}
	defer resp.Body.Close()
	if resp.StatusCode == 401 || resp.StatusCode == 403 {
		return errors.New("this server requires authorization. Local reviews only support trusted, unauthenticated loopback servers")
	}
	if resp.StatusCode != 200 {
		return errors.New("the local server rejected the request. Check the model, context size and server settings")
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20+1))
	if err != nil || len(data) > 1<<20 || json.Unmarshal(data, out) != nil {
		return errors.New("invalid or oversized reply from the local server")
	}
	return nil
}

func (client *modelClient) models(ctx context.Context, provider string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if provider == "builtin" {
		if client.offline == "" {
			return nil, badModelPack
		}
		return []string{offlineID}, nil
	}
	base := modelAddress(provider)
	if base == "" {
		return nil, errors.New("choose a supported model server")
	}
	path := "/v1/models"
	switch provider {
	case "ollama":
		path = "/api/tags"
	case "lmstudio":
		// The OpenAI-compatible list also advertises embeddings and
		// decision models. Only a loaded LLM instance can answer a review.
		path = "/api/v1/models"
	}
	var result struct {
		Data   []struct{ ID string }
		Models []struct {
			Name        string
			Type        string
			Key         string
			Instances   []struct{ ID string } `json:"loaded_instances"`
			RemoteHost  string                `json:"remote_host"`
			RemoteModel string                `json:"remote_model"`
		}
	}
	if err := client.request(ctx, base+path, nil, &result); err != nil {
		return nil, err
	}
	list := []string{}
	add := func(id string) {
		if id == "" || len(id) > 256 || strings.ContainsAny(id, "\x00\r\n") || len(list) >= 200 || strings.Contains(strings.ToLower(id), "cloud") {
			return
		}
		list = append(list, id)
	}
	switch provider {
	case "ollama":
		for _, m := range result.Models {
			if m.RemoteHost == "" && m.RemoteModel == "" {
				add(m.Name)
			}
		}
	case "lmstudio":
		for _, m := range result.Models {
			if m.Type != "llm" || strings.Contains(strings.ToLower(m.Key), "cloud") || m.RemoteHost != "" || m.RemoteModel != "" {
				continue
			}
			for _, instance := range m.Instances {
				add(instance.ID)
			}
		}
	default:
		for _, m := range result.Data {
			add(m.ID)
		}
	}
	slices.Sort(list)
	return slices.Compact(list), nil
}
func (app *App) localModel(r *http.Request, a M) (any, error) {
	provider, model, op := str(a, "provider"), str(a, "model"), str(a, "op")
	if op != "models" && op != "review" {
		return nil, errors.New("unknown local request")
	}
	rt := app.s.runtime
	client := rt.local
	ctx, cancel := context.WithTimeout(r.Context(), 110*time.Second)
	defer cancel()
	if op == "review" {
		if !client.busy.CompareAndSwap(false, true) {
			return nil, errors.New("finish the current local review first")
		}
		defer client.busy.Store(false)
	}
	ids, err := client.models(ctx, provider)
	if err != nil {
		return nil, err
	}
	if rt.providers.containsKey(ids) || containsValue(ids, app.endpoint.Token) {
		return nil, errors.New("model list withheld")
	}
	if op == "models" {
		return M{"models": ids}, nil
	}
	if !slices.Contains(ids, model) {
		return nil, errors.New("refresh and choose an available local model")
	}
	prompt := strings.TrimSpace(str(a, "prompt"))
	if len(prompt) == 0 || len(prompt) > 32000 {
		return nil, errors.New("use 1–32,000 bytes of text for a local review")
	}
	app.s.mu.Lock()
	g, err := app.s.get(str(a, "goal_id"))
	allowed := err == nil && !g.Demo
	app.s.mu.Unlock()
	if !allowed {
		return nil, errors.New("select a live goal before requesting a review")
	}
	started := now()
	result, err := client.answer(ctx, provider, model, prompt, "You are a local reviewer. Reply concisely in plain text. Give actionable feedback on the provided material only. You have no tools or files. Do not claim to execute actions.")
	if err != nil {
		return nil, err
	}
	if rt.providers.containsKey(result.text) || containsValue(result.text, app.endpoint.Token) {
		return nil, errors.New("no shareable answer. Try a different model or shorter question")
	}
	in, out, ok := result.counts()
	rt.countReview(g.ID, started, usageItem{Provider: provider, Reported: ok, Input: in, Output: out})
	return M{"reply": clip(result.text, 7500), "truncated": len(result.text) > 7500 || result.truncated}, nil
}

type localAnswer struct {
	text      string
	truncated bool
	usage     *struct {
		Input  *int `json:"prompt_tokens"`
		Output *int `json:"completion_tokens"`
	}
}

func (r *localAnswer) counts() (int, int, bool) {
	u := r.usage
	if u == nil || u.Input == nil || u.Output == nil || *u.Input < 0 || *u.Output < 0 || *u.Input > 100000000 || *u.Output > 100000000 {
		return 0, 0, false
	}
	return *u.Input, *u.Output, true
}

// Both workflows validate the listing and use the same tool-free text endpoint.
// The caller supplies exactly the context described by the chosen workflow.
func (client *modelClient) answer(ctx context.Context, provider, model, prompt, instruction string) (*localAnswer, error) {
	var err error
	if provider == "ollama" {
		// A local tag can also be an embedding model. Check the selected
		// model without sending the question or fetching every model manifest.
		var info struct {
			Capabilities []string
			RemoteHost   string `json:"remote_host"`
			RemoteModel  string `json:"remote_model"`
		}
		if err := client.request(ctx, modelAddress(provider)+"/api/show", M{"model": model}, &info); err != nil {
			return nil, err
		}
		if info.RemoteHost != "" || info.RemoteModel != "" || !slices.Contains(info.Capabilities, "completion") {
			return nil, errors.New("choose a locally installed Ollama chat model that supports text generation")
		}
	}
	body := M{"model": model, "stream": false, "temperature": 0, "max_tokens": 1024, "messages": []M{
		{"role": "system", "content": instruction},
		{"role": "user", "content": prompt},
	}}
	var result struct {
		Usage *struct {
			Input  *int `json:"prompt_tokens"`
			Output *int `json:"completion_tokens"`
		}
		Choices []struct {
			Message struct{ Content string }
			Finish  string `json:"finish_reason"`
		}
	}
	if provider == "builtin" {
		if len(prompt) > 6500 {
			return nil, errors.New("shorten the question to 6,500 bytes for the built-in model")
		}
		err = client.offlineReview(ctx, body, &result)
	} else {
		err = client.request(ctx, modelAddress(provider)+"/v1/chat/completions", body, &result)
	}
	if err != nil {
		return nil, err
	}
	if len(result.Choices) == 0 {
		return nil, errors.New("no answer from the selected model")
	}
	content := strings.TrimSpace(result.Choices[0].Message.Content)
	if _, final, found := strings.Cut(content, "</think>"); found {
		content = strings.TrimSpace(final)
	}
	if content == "" || strings.Contains(content, "<think>") {
		return nil, errors.New("no shareable answer. Try a different model or shorter question")
	}
	return &localAnswer{content, result.Choices[0].Finish == "length", result.Usage}, nil
}
