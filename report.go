package main

import (
	"encoding/json"
	"errors"
	"slices"
)

// Counts are derived from the same retained chat turns and project attempts
// as the detail views. No second transcript, account identifier or disk ledger.
type usageItem struct {
	Provider string `json:"provider"`
	Input    int    `json:"input"`
	Output   int    `json:"output"`
	Reported bool   `json:"reported"`
	Partial  bool   `json:"partial,omitempty"`
	Helper   bool   `json:"helper,omitempty"`
}
type usageEntry struct {
	Start  string      `json:"start"`
	Review bool        `json:"review,omitempty"`
	Items  []usageItem `json:"items"`
}
type usageGroup struct {
	ID      string       `json:"id"`
	Title   string       `json:"title"`
	Source  string       `json:"source"`
	Created string       `json:"created"`
	Entries []usageEntry `json:"entries"`
}

func usageFromEasy(r easyReply, helper bool) usageItem {
	return usageItem{Provider: r.Provider, Input: r.Input, Output: r.Output, Reported: r.Usage, Helper: helper}
}

// Under the store lock, keep at most 96 samples per provider in memory.
// Each observation belongs to a named limit window. Do not invent points
// between reports or store account information in project records.
func (rt *Runtime) updatePlan(agent string, snapshot meterSnapshot) {
	if rt.meters == nil {
		rt.meters = make(map[string]meterSnapshot)
	}
	rt.meters[agent] = snapshot
	if rt.planHistory == nil {
		rt.planHistory = make(map[string][]usageWindow)
	}
	rows := rt.planHistory[agent]
	for _, w := range snapshot.Windows {
		if percent(w.Used) == nil || w.Checked <= 0 || w.Checked != snapshot.Checked || w.Name == "Extra usage" ||
			(w.Reset > 0 && w.Reset <= w.Checked) {
			continue
		}
		value := *w.Used
		point := usageWindow{Name: w.Name, Checked: w.Checked, Used: &value, Reset: w.Reset}
		found := slices.IndexFunc(rows, func(prior usageWindow) bool {
			return prior.Name == point.Name && prior.Checked/60 == point.Checked/60
		})
		if found >= 0 {
			rows[found] = point
		} else {
			rows = append(rows, point)
		}
	}
	if len(rows) > 96 {
		rows = slices.Clone(rows[len(rows)-96:])
	}
	rt.planHistory[agent] = rows
}

// Advanced local reviews are ephemeral drafts. Only their reported counts
// and start times belong in this bounded in-memory session history.
func (rt *Runtime) countReview(goalID, started string, item usageItem) {
	rt.s.mu.Lock()
	defer rt.s.mu.Unlock()
	if rt.localReviews == nil {
		rt.localReviews = make(map[string][]usageEntry)
	}
	entries := append(rt.localReviews[goalID], usageEntry{Start: started, Review: true, Items: []usageItem{item}})
	if len(entries) > 100 {
		entries = slices.Clone(entries[len(entries)-100:])
	}
	rt.localReviews[goalID] = entries
	rt.easy.revision++
}

// Only the authenticated dashboard can ask for titles and counts. MCP
// clients receive neither this report nor the Easy history.
func (app *App) usageReport() (any, error) {
	s := app.s
	rt := s.runtime
	groups := make([]usageGroup, 0, len(rt.easy.Chats)+len(s.state.Goals))
	for _, c := range rt.easy.Chats {
		group := usageGroup{ID: c.ID, Title: c.Title, Source: "chat", Created: c.Turns[0].Created}
		for _, turn := range c.Turns {
			row := usageEntry{Start: turn.Created}
			for _, r := range turn.steps() {
				if r.counted() {
					row.Items = append(row.Items, usageFromEasy(*r, false))
				}
			}
			for _, h := range turn.Helpers {
				if h.Started {
					row.Items = append(row.Items, usageFromEasy(h.easyReply, true))
				}
			}
			group.Entries = append(group.Entries, row)
		}
		groups = append(groups, group)
	}
	for _, goal := range s.state.Goals {
		if goal.Demo {
			continue
		}
		group := usageGroup{ID: goal.ID, Title: goal.Title, Source: "project", Created: goal.Created, Entries: []usageEntry{}}
		seen := map[string]bool{}
		add := func(attempt *TeamRun) {
			if attempt == nil || (attempt.ID != "" && seen[attempt.ID]) {
				return
			}
			seen[attempt.ID] = true
			row := usageEntry{Start: attempt.Started}
			for _, agent := range []string{"claude", "chatgpt"} {
				if r := attempt.Agents[agent]; r != nil {
					// A queued or skipped check made no call in this round.
					// Never discard measured or partial usage from earlier rounds.
					if !r.UsageReported && !r.PartialUsage && (r.Status == "queued" || r.Status == "skipped" || r.Status == "unavailable") {
						continue
					}
					row.Items = append(row.Items, usageItem{Provider: agent, Input: r.InputTokens, Output: r.OutputTokens,
						Reported: r.UsageReported, Partial: r.PartialUsage})
				}
			}
			group.Entries = append(group.Entries, row)
		}
		add(goal.Team)
		for _, previous := range goal.RunHistory {
			add(previous)
		}
		group.Entries = append(group.Entries, rt.localReviews[goal.ID]...)
		groups = append(groups, group)
	}
	b, err := json.Marshal(M{"groups": groups, "series": rt.planHistory, "locked": rt.easy.locked})
	if err != nil || app.protected(string(b)) {
		return nil, errors.New("could not display usage safely")
	}
	return json.RawMessage(b), nil
}
