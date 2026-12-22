package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"image/jpeg"
	"os"
	"os/exec"
	"path"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// The floating client attaches to the same running profile. It cannot create,
// restart, upgrade or silently choose a different bridge.
func openSteeringWindow(dir string) error {
	key := strings.TrimPrefix(spcGoal, "ask-")
	if _, err := hex.DecodeString(key); err != nil || (key == spcGoal && len(key) != 12) || (key != spcGoal && len(key) != 32) {
		return errors.New("choose a chat or project in L-Bridge first")
	}
	e, err := loadEndpoint(dir)
	if err != nil {
		return errors.New("open L-Bridge before opening Speak to Change")
	}
	if v, err := probeService(context.Background(), e); err != nil || v != version {
		return errors.New("reopen this version of L-Bridge before opening Speak to Change")
	}
	return openDesktop(e, dir)
}

func (app *App) startSteeringWindow(goal string) (any, error) {
	if _, loaded := app.spcWindows.LoadOrStore(goal, true); loaded {
		return nil, errors.New("Speak to Change is already open for this goal")
	}
	cmd := exec.Command(executablePath(), "--spc", goal, "--data-dir", app.s.dir)
	cmd.Dir = app.s.dir
	cmd.Env = withoutProviderKeys(os.Environ())
	backgroundProcess(cmd)
	if err := cmd.Start(); err != nil {
		app.spcWindows.Delete(goal)
		return nil, errors.New("could not open a floating window. Use the in-window view")
	}
	go func() { _ = cmd.Wait(); app.spcWindows.Delete(goal) }()
	return M{"opened": true}, nil
}

// A steering message is an ordinary shared direction. Do not start a team,
// change permissions or make edits from this endpoint.
func (s *Store) direction(g *Goal, body string) (any, error) {
	if g.Demo {
		return nil, errors.New("create a live goal to send a message")
	}
	text := strings.TrimSpace(body)
	if text == "" || len(text) > 8000 {
		return nil, errors.New("message must be 1–8000 bytes including the selection")
	}
	messages, votes, status := g.Messages, g.Votes, g.Status
	message := g.add("you", "direction", text, text)
	g.Votes = map[string]string{}
	if g.Status == "completed" {
		g.Status = "paused"
	}
	if err := s.save(); err != nil {
		g.Messages, g.Votes, g.Status = messages, votes, status
		return nil, errors.New("could not save this direction. Check the profile folder and try again")
	}
	return M{"ok": true, "seq": message.Seq}, nil
}

// Both preview and send re-read the selected source. Only plain text is
// rendered by the client. No project HTML, scripts or links execute here.
type steeringSource struct {
	FileHash string `json:"file_hash,omitempty"`
	Kind     string `json:"kind"`
	Key      string `json:"key"`
	Label    string `json:"label"`
	Hash     string `json:"hash"`
	Text     string `json:"text"`
}

func steeringPath(key string) bool {
	if key == "" || len(key) > 1024 || path.Clean(key) != key || strings.IndexFunc(key, unicode.IsControl) >= 0 {
		return false
	}
	for _, part := range strings.Split(key, "/") {
		if strings.HasPrefix(part, ".") || part == "" {
			return false
		}
	}
	basename := strings.ToLower(path.Base(key))
	switch basename {
	case "id_rsa", "id_ed25519", "credentials", "credentials.json", "secrets.json", "auth.json", "endpoint.json", "state.json", "state.json.bak":
		return false
	}
	switch path.Ext(basename) {
	case ".key", ".pem", ".pfx", ".p12", ".kdbx", ".env":
		return false
	}
	return true
}

func (s *Store) steeringText(g *Goal, kind, key, protected string) (steeringSource, error) {
	src := steeringSource{Kind: kind, Key: key}
	switch kind {
	case "goal":
		src.Label, src.Text = "Goal instructions", g.Prompt
	case "summary":
		src.Label, src.Text = "Shared summary", g.Summary
	case "message":
		seq, err := strconv.Atoi(key)
		if err == nil && seq > 0 && seq <= len(g.Messages) && g.Messages[seq-1].Seq == seq {
			m := g.Messages[seq-1]
			src.Label, src.Text = fmt.Sprintf("Message #%d from %s", seq, m.Agent), m.Body
		}
	case "task":
		for _, t := range g.Tasks {
			if t.ID == key {
				src.Label, src.Text = "Task "+key, t.Title
				if t.Evidence != "" {
					src.Text += "\n" + t.Evidence
				}
				break
			}
		}
	case "file":
		if !steeringPath(key) {
			return src, errors.New("choose a non-hidden project text file using a relative path")
		}
		data, err := s.files(g, "you", M{"op": "read", "path": key})
		if err != nil {
			return src, errors.New("cannot read this project file. Check its path and size (512 KiB maximum)")
		}
		src.Label, src.Text = "File "+strconv.Quote(key), str(data.(M), "content")
		src.FileHash = str(data.(M), "hash")
		if !utf8.ValidString(src.Text) || strings.ContainsRune(src.Text, 0) {
			return src, errors.New("choose a UTF-8 text file")
		}
		if containsValue(src.Text, protected) || (s.runtime != nil && s.runtime.providers.containsKey(src.Text)) {
			return steeringSource{}, errors.New("this file contains a protected credential")
		}
	}
	if src.Label == "" {
		return src, errors.New("this selection is no longer available")
	}
	src.Hash = hash([]byte(src.Label + "\x00" + src.Text))
	// Textareas expose LF only, even for CRLF files. Keep the original hash.
	src.Text = strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(src.Text)
	return src, nil
}

// DOM ranges count UTF-16 code units. Return valid UTF-8 byte boundaries and
// human-readable line/column numbers, including around supplementary runes.
func steeringOffset(text string, units int) (int, int, int) {
	line, col := 1, 1
	for i, r := range text {
		if units == 0 {
			return i, line, col
		}
		units--
		if r > 0xffff {
			units--
		}
		if units < 0 {
			return -1, 0, 0
		}
		if r == '\n' {
			line++
			col = 1
		} else {
			col++
		}
	}
	if units == 0 {
		return len(text), line, col
	}
	return -1, 0, 0
}

func (s *Store) steeringQuote(g *Goal, ref M, protected string) (string, error) {
	src, err := s.steeringText(g, str(ref, "kind"), str(ref, "key"), protected)
	if err != nil {
		return "", err
	}
	if str(ref, "hash") != src.Hash {
		return "", errors.New("the selected text changed. Refresh the preview and select it again")
	}
	from, to := num(ref, "from", -1), num(ref, "to", -1)
	if from < 0 || to <= from || float64(from) != ref["from"] || float64(to) != ref["to"] {
		return "", errors.New("select a passage first")
	}
	a, line, column := steeringOffset(src.Text, from)
	b, _, _ := steeringOffset(src.Text, to)
	if a < 0 || b <= a || b-a > 2048 || strings.TrimSpace(src.Text[a:b]) == "" {
		return "", errors.New("choose a passage of up to 2,048 bytes")
	}
	return fmt.Sprintf("\n\nSelected reference · %s, line %d, column %d · %d bytes\n%s", src.Label, line, column, b-a, strconv.Quote(src.Text[a:b])), nil
}

const cropTTL = 15 * time.Minute

type steeringCrop struct {
	goal    string
	data    string
	expires time.Time
}

// Accept only a small, explicitly shared crop. Re-encoding strips metadata,
// additional frames and trailing bytes. The full preview never reaches here.
func cleanCrop(a M) (string, error) {
	text := str(a, "crop")
	if text == "" && a["crop"] == nil {
		return "", nil
	}
	if share, ok := a["share_crop"].(bool); !ok || !share || len(text) > 560000 {
		return "", errors.New("confirm the selected area before sharing")
	}
	data, err := base64.StdEncoding.Strict().DecodeString(text)
	if err != nil {
		return "", errors.New("choose a valid image area")
	}
	header, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || header.Width < 1 || header.Height < 1 || header.Width > 1024 || header.Height > 1024 {
		return "", errors.New("choose a smaller image area")
	}
	pic, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil {
		return "", errors.New("choose a valid image area")
	}
	var clean bytes.Buffer
	if jpeg.Encode(&clean, pic, &jpeg.Options{Quality: 87}) != nil || clean.Len() > 420000 {
		return "", errors.New("choose a smaller image area")
	}
	return base64.StdEncoding.EncodeToString(clean.Bytes()), nil
}

func (s *Store) readCrop(g *Goal, key string) (any, error) {
	crop, ok := s.crops[key]
	if !ok || crop.goal != g.ID || !crop.expires.After(time.Now()) {
		return nil, errors.New("selection unavailable or expired. Ask the user to share a new area")
	}
	if err := g.active(); err != nil {
		return nil, err
	}
	return M{"selection_id": key, "mcp_result": M{"content": []M{{"type": "image", "mimeType": "image/jpeg", "data": crop.data}}}}, nil
}

func (app *App) steer(op string, a M) (any, error) {
	var crop string
	var err error
	if op == "send" {
		crop, err = cleanCrop(a)
		if err != nil {
			return nil, err
		}
	}
	s := app.s
	s.mu.Lock()
	defer s.mu.Unlock()
	g, err := s.get(str(a, "goal_id"))
	if err != nil {
		return nil, err
	}
	if g.Demo {
		return nil, errors.New("choose a live goal for Speak to Change")
	}
	switch op {
	case "open":
		return app.startSteeringWindow(g.ID)
	case "preview":
		return s.steeringText(g, str(a, "kind"), str(a, "key"), app.endpoint.Token)
	case "files":
		dir := str(a, "key")
		if dir != "" && !steeringPath(dir) {
			return nil, errors.New("invalid project folder")
		}
		out, err := s.files(g, "you", M{"op": "list", "path": dir})
		if err != nil {
			return nil, errors.New("cannot list this project folder")
		}
		result := out.(M)
		entries := []M{}
		for _, item := range result["entries"].([]M) {
			name := str(item, "name")
			if item["symlink"] == false && steeringPath(path.Join(dir, name)) && !strings.ContainsAny(name, "/\\:") {
				entries = append(entries, item)
			}
		}
		return M{"entries": entries, "truncated": result["truncated"]}, nil
	case "forget":
		key := str(a, "selection_id")
		if sel, ok := s.crops[key]; ok && sel.goal == g.ID {
			delete(s.crops, key)
		}
		return M{"ok": true}, nil
	case "send":
		body := strings.TrimSpace(str(a, "body"))
		if body == "" {
			return nil, errors.New("type or dictate a direction first")
		}
		if input, exists := a["selection"]; exists {
			ref, ok := input.(M)
			if !ok {
				return nil, errors.New("invalid selection")
			}
			quoted, err := s.steeringQuote(g, ref, app.endpoint.Token)
			if err != nil {
				return nil, err
			}
			body += quoted
		}
		if crop == "" {
			return s.direction(g, body)
		}
		if err := g.active(); err != nil {
			return nil, errors.New("resume the goal before sharing a temporary image")
		}
		if s.crops == nil {
			s.crops = make(map[string]steeringCrop)
		}
		for key, item := range s.crops {
			if !item.expires.After(time.Now()) {
				delete(s.crops, key)
			}
		}
		if len(s.crops) >= 8 {
			return nil, errors.New("remove an earlier image or wait until one expires")
		}
		key := id()
		body += "\n\nSelected image area · read with bridge_files op=selection path=" + key + " (this goal only, available for 15 minutes)."
		out, err := s.direction(g, body)
		if err != nil {
			return nil, err
		}
		s.crops[key] = steeringCrop{g.ID, crop, time.Now().Add(cropTTL)}
		time.AfterFunc(cropTTL, func() { s.mu.Lock(); defer s.mu.Unlock(); delete(s.crops, key) })
		out.(M)["selection_id"] = key
		return out, nil
	}
	return nil, errors.New("unknown Speak to Change action")
}
