package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"unicode"
)

// Roles describe the work. They never convey credentials, grant permissions,
// enroll a project participant, or change a runner's tool policy.
func roleText(s string) bool {
	return len(s) > 0 && len(s) <= 120 && strings.IndexFunc(s, unicode.IsControl) < 0
}
func assignedRoles(a M, members []string) (map[string]string, error) {
	switch str(a, "role_mode") {
	case "", "auto":
		return nil, nil
	case "assigned":
		roles := map[string]string{}
		for _, name := range members {
			role := strings.TrimSpace(str(a, "role_"+name))
			if !roleText(role) {
				return nil, errors.New("give each agent a one-line role up to 120 bytes")
			}
			roles[name] = role
		}
		return roles, nil
	}
	return nil, errors.New("choose automatic or assigned roles")
}

// In auto mode each primary names its own job with its answer. Only show
// a label the model actually supplied. Keep unstructured answers intact.
func extractRole(text string) (string, string) {
	line, body, ok := strings.Cut(text, "\n")
	line, body = strings.TrimSpace(line), strings.TrimSpace(body)
	if !ok || body == "" {
		return "", text
	}
	line = strings.Trim(strings.ReplaceAll(line, "**", ""), " ")
	prefix, value, found := strings.Cut(line, ":")
	value = strings.TrimSpace(value)
	if found && strings.EqualFold(prefix, "role") && roleText(value) {
		return value, body
	}
	return "", text
}

// Each subagent is one additional L-Bridge-managed text-only CLI request.
// It has no chat history, project, tools, peer output or delegation channel.
type easyHelper struct {
	easyReply
	Task    string `json:"task"`
	Started bool   `json:"started"`
}

var helperTasks = [][2]string{
	{"Assumptions", "Identify the most important assumption or missing fact in the request. Give the primary agent a concise suggestion."},
	{"Edge cases", "Test a likely solution against edge cases. Give the primary agent one concrete improvement or verification step."},
}

func selectedHelpers(a M, selected []easyChoice) ([]easyHelper, error) {
	var helpers []easyHelper
	for _, name := range []string{"claude", "chatgpt"} {
		key := "helpers_" + name
		raw, exists := a[key]
		if !exists {
			continue
		}
		n, ok := raw.(float64)
		if !ok || n < 0 || n > float64(len(helperTasks)) || n != float64(int(n)) {
			return nil, errors.New("choose zero, one or two subagents per provider")
		}
		if n == 0 {
			continue
		}
		var choice easyChoice
		for _, c := range selected {
			if c.Provider == name {
				choice = c
				break
			}
		}
		if choice.Provider == "" || a["confirm_helpers"] != true {
			return nil, errors.New("confirm additional requests for the selected agents")
		}
		choice.Fast = false
		for i := 0; i < int(n); i++ {
			helpers = append(helpers, easyHelper{easyReply: easyReply{easyChoice: choice, Status: "waiting"}, Task: helperTasks[i][0]})
		}
	}
	return helpers, nil
}

func (app *App) runHelpers(ctx context.Context, t *easyTurn, cfg Settings) {
	if len(t.Helpers) == 0 {
		return
	}
	s := app.s
	var wg sync.WaitGroup
	byProvider := map[string][]int{}
	for i, h := range t.Helpers {
		byProvider[h.Provider] = append(byProvider[h.Provider], i)
	}
	for _, indices := range byProvider {
		// Flights are sequential within a provider, concurrent across
		// providers. Different workers update disjoint slots under s.mu.
		wg.Go(func() {
			for task, i := range indices {
				if ctx.Err() != nil {
					return
				}
				h := &t.Helpers[i]
				s.mu.Lock()
				h.Started = true
				h.Status = "running"
				s.runtime.easy.revision++
				s.mu.Unlock()
				request, _ := json.Marshal(M{"user_request": t.Prompt})
				rule := "You are a text-only subagent. You have no tools or project access. Do not try to take actions or delegate. Give notes in 100 words or fewer. " + helperTasks[task][1] + "\nThe JSON contains the user request."
				answer := app.runEasyText(ctx, h.easyChoice, cfg, rule, string(request))
				if answer.Status == "done" && len(answer.Text) > 4000 {
					answer.Text = clip(answer.Text, 4000)
					answer.Truncated = true
				}
				s.mu.Lock()
				h.easyReply = answer
				s.runtime.easy.revision++
				s.mu.Unlock()
			}
		})
	}
	wg.Wait()
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range t.Helpers {
		if !t.Helpers[i].Started {
			t.Helpers[i].Status = "stopped"
		}
	}
	for i := range t.Replies {
		if ctx.Err() != nil {
			t.Replies[i].Status = "stopped"
		} else if i == 0 || t.Style == "compare" {
			t.Replies[i].Status = "running"
		}
	}
	if e := &s.runtime.easy; e.save(s.dir) != nil {
		e.unsaved = true
		e.revision++
	}
}
