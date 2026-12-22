package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestReportPrivacyAndCounting(t *testing.T) {
	s, g := fixture(t)
	rt := s.runtime
	app := &App{s: s, endpoint: Endpoint{URL: "http://127.0.0.1:48471", Token: id()}}
	secret := id()
	rt.providers.set("claude", authorization{key: secret})
	rt.tokens["agent"] = RunnerScope{g.ID, "claude"}
	r := easyReply{easyChoice: easyChoice{Provider: "claude"}, Input: 71, Output: 25, Cached: 21, Usage: true, Text: secret}
	c := &easyChat{ID: id(), Title: "Résumer 本", Turns: []*easyTurn{
		{Created: "2026-03-07T22:00:00Z", Prompt: "not part of the report", Replies: []easyReply{r, {easyChoice: easyChoice{Provider: "chatgpt"}, Status: "error", Error: "not part of the report"}}, Helpers: []easyHelper{
			{easyReply: r, Started: true, Task: secret},
			{easyReply: r, Started: false},
		}},
		{Created: "2026-03-08T09:00:00Z", Replies: []easyReply{{easyChoice: easyChoice{Provider: "llamacpp"}, Input: 0, Output: 0, Usage: true}}},
	}}
	rt.easy.Chats = []*easyChat{c}
	g.Team = &TeamRun{ID: id(), Started: "2026-03-07T13:00:00Z", Agents: map[string]*RunnerState{"chatgpt": {InputTokens: 20, OutputTokens: 10, CachedTokens: 8, UsageReported: true, PartialUsage: true, Message: secret}}}
	g.Team.Agents["claude"] = &RunnerState{Status: "skipped"}
	g.Team.Agents["chatgpt"].Status = "queued" // Measured in an earlier round.
	g.RunHistory = []*TeamRun{nil, g.Team, {ID: id(), Started: "2026-03-06T14:25:00Z", Agents: map[string]*RunnerState{"claude": {InputTokens: 10, OutputTokens: 11, UsageReported: true}}}}
	s.state.Goals = append(s.state.Goals, &Goal{Demo: true, ID: id(), Title: "private demo"})
	rt.countReview(g.ID, "2026-03-12T02:11:13Z", usageItem{Provider: "ollama", Input: 88, Output: 13, Reported: true})
	request := func(token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", app.endpoint.URL+"/api/easy/report", strings.NewReader("{}"))
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, req)
		return w
	}
	for _, token := range []string{"agent", "", "invalid"} {
		if request(token).Code != 401 {
			t.Fatal("report was not restricted to dashboard")
		}
	}
	w := request(app.endpoint.Token)
	if w.Code != 200 {
		t.Fatal("report failed", w.Code)
	}
	for _, v := range []string{app.endpoint.Token, secret, "not part of the report", "private demo", g.Prompt, g.Root} {
		if v != "" && strings.Contains(w.Body.String(), v) {
			t.Fatal("report contains unnecessary content")
		}
	}
	var out struct {
		Groups []usageGroup `json:"groups"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || len(out.Groups) != 2 {
		t.Fatal("invalid report", err)
	}
	chat, project := out.Groups[0], out.Groups[1]
	if chat.Source != "chat" || chat.ID != c.ID || chat.Title != c.Title || len(chat.Entries) != 2 || len(chat.Entries[0].Items) != 3 {
		t.Fatal("bad chat counts")
	}
	items := chat.Entries[0].Items
	if items[0].Input != 71 || items[0].Output != 25 || items[0].Helper || items[1].Reported || !items[2].Helper || !chat.Entries[1].Items[0].Reported {
		t.Fatal("missing or doubled usage")
	}
	if project.Source != "project" || project.ID != g.ID || len(project.Entries) != 3 || len(project.Entries[0].Items) != 1 || !project.Entries[0].Items[0].Partial || !project.Entries[2].Review || project.Entries[2].Items[0].Input != 88 {
		t.Fatal("attempt deduplication or usage classification failed")
	}
	known := c.Title
	c.Title = secret
	if request(app.endpoint.Token).Code == 200 {
		t.Fatal("protected credential in title")
	}
	c.Title = known
	rt.easy.Chats = nil
	s.state.Goals = nil
	if w := request(app.endpoint.Token); w.Code != 200 || !strings.Contains(w.Body.String(), `"groups":[]`) {
		t.Fatal("removed records still in report")
	}
}
func TestReportMeterSession(t *testing.T) {
	s, g := fixture(t)
	rt := s.runtime
	val, bad := 24.6, 101.0
	sample := func(at int64) {
		rt.updatePlan("chatgpt", meterSnapshot{Checked: at, Windows: []usageWindow{
			{Name: "5 hours", Used: &val, Checked: at, Reset: at + 1200},
			{Name: "Expired", Used: &val, Checked: at, Reset: at},
			{Name: "Extra usage", Used: &val, Checked: at},
			{Name: "Stale", Used: &val, Checked: at - 80},
			{Name: "Invalid", Used: &bad, Checked: at},
			{Name: "Status", Checked: at},
		}})
	}
	sample(61)
	val = 34.3
	sample(76)
	val = 52.1
	if rows := rt.planHistory["chatgpt"]; len(rows) != 1 || *rows[0].Used != 34.3 || rows[0].Checked != 76 {
		t.Fatal("minute sampling failed")
	}
	for i := 2; i <= 120; i++ {
		sample(60 * int64(i))
		rt.countReview(g.ID, now(), usageItem{Provider: "ollama", Input: i, Reported: true})
	}
	if len(rt.localReviews[g.ID]) != 100 || rt.localReviews[g.ID][0].Items[0].Input != 21 {
		t.Fatal("local review memory bound")
	}
	rows := rt.planHistory["chatgpt"]
	if len(rows) != 96 || rows[0].Name != "5 hours" || rows[0].Checked != 25*60 {
		t.Fatal("window sampling bound")
	}
	if err := s.save(); err != nil {
		t.Fatal(err)
	}
	reopened, err := newStore(s.dir)
	if err != nil || len(reopened.runtime.localReviews) != 0 || len(reopened.runtime.planHistory) != 0 {
		t.Fatal("session data persisted", err)
	}
	rt.forgetMeter("chatgpt")
	if len(rt.planHistory["chatgpt"]) > 0 || len(rt.meters["chatgpt"].Windows) != 0 {
		t.Fatal("history survived meter disconnect")
	}
}
