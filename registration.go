package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"unicode/utf8"

	"github.com/pelletier/go-toml/v2"
)

// Registration is a local UI operation. No client supplies a file path,
// command, argument list or configuration body. Never return parse errors
// or file contents: a host's other servers can contain credentials.
type desktopEntry struct {
	Command string   `json:"command"`
	Args    []string `json:"args"`
}
type registration struct {
	Agent    string       `json:"agent"`
	Path     string       `json:"path"`
	Entry    desktopEntry `json:"entry"`
	Status   string       `json:"status"`
	Message  string       `json:"message"`
	Action   string       `json:"action,omitempty"`
	Approval string       `json:"approval,omitempty"`
	Backup   string       `json:"backup,omitempty"`
}

const maxDesktopConfig = 4 << 20

var errHostFormat = errors.New("Cannot safely edit this configuration. Check its format or use manual setup.")
var errHostChanged = errors.New("The configuration changed. Review the latest settings and try again.")
var errHostFile = errors.New("Cannot safely access this configuration. Check its permissions and use a regular local file.")

func desktopLocation(agent string) (string, error) {
	switch agent {
	case "chatgpt":
		home := os.Getenv("CODEX_HOME")
		if home == "" {
			root, err := os.UserHomeDir()
			if err != nil {
				return "", errHostFile
			}
			home = filepath.Join(root, ".codex")
		}
		if !filepath.IsAbs(home) {
			return "", errHostFile
		}
		return filepath.Join(home, "config.toml"), nil
	case "claude":
		if runtime.GOOS != "darwin" && runtime.GOOS != "windows" {
			return "", errors.New("Claude Desktop setup requires macOS or Windows.")
		}
		root, err := os.UserConfigDir()
		if err != nil || !filepath.IsAbs(root) {
			return "", errHostFile
		}
		return filepath.Join(root, "Claude", "claude_desktop_config.json"), nil
	}
	return "", errors.New("Choose Claude Desktop or Codex.")
}

func (app *App) desktopSetup(a M) (registration, error) {
	for k := range a {
		if k != "op" && k != "agent" && k != "approved" {
			return registration{}, errors.New("Use the installed app and the selected desktop host.")
		}
	}
	agent := str(a, "agent")
	path, err := desktopLocation(agent)
	if err != nil {
		return registration{}, err
	}
	command := executablePath()
	if strings.Contains(command, "/AppTranslocation/") || strings.HasPrefix(command, "/Volumes/") && runtime.GOOS == "darwin" {
		return registration{}, errors.New("Move L-Bridge into Applications, reopen it and try again.")
	}
	if !filepath.IsAbs(command) || !filepath.IsAbs(app.s.dir) {
		return registration{}, errHostFile
	}
	entry := desktopEntry{command, []string{"--mcp", "--agent", agent, "--data-dir", app.s.dir}}
	app.setupMu.Lock()
	defer app.setupMu.Unlock()
	return updateRegistration(path, agent, entry, app.endpoint.Token, str(a, "op"), str(a, "approved"))
}

func readHost(path string) ([]byte, bool, error) {
	dir, err := os.Lstat(filepath.Dir(path))
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil || !dir.IsDir() || dir.Mode()&os.ModeSymlink != 0 {
		return nil, false, errHostFile
	}
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxDesktopConfig {
		return nil, false, errHostFile
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, false, errHostFile
	}
	defer f.Close()
	actual, err := f.Stat()
	if err != nil || !os.SameFile(info, actual) {
		return nil, false, errHostFile
	}
	data, err := io.ReadAll(io.LimitReader(f, maxDesktopConfig+1))
	if err != nil || len(data) > maxDesktopConfig || !utf8.Valid(data) {
		return nil, false, errHostFile
	}
	return data, true, nil
}

// The backup never leaves the host configuration directory. Creation is
// exclusive, so a prior backup (including a symlink) cannot be overwritten.
func backupHost(path string, data []byte) (string, error) {
	file, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".lbridge-*.bak")
	if err != nil {
		return "", errHostFile
	}
	name := file.Name()
	if _, err = file.Write(data); err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil || closeErr != nil {
		_ = os.Remove(name)
		return "", errHostFile
	}
	return name, nil
}

func updateRegistration(path, agent string, entry desktopEntry, key, op, approved string) (registration, error) {
	result := registration{Agent: agent, Entry: entry, Path: path}
	data, exists, err := readHost(path)
	if err != nil {
		return registration{}, err
	}
	status, next, err := editHost(agent, data, entry)
	if err != nil {
		return registration{}, err
	}
	result.Status = status
	switch status {
	case "available":
		result.Message = "Ready to set up"
		result.Action = "connect"
	case "configured":
		result.Message = "Configured for this app"
		result.Action = "remove"
	case "manual":
		result.Message = "Configured manually. Keep this entry or edit it in the host."
	case "conflict":
		result.Message = "A different L-Bridge entry already exists. Review it in the host."
	default:
		return registration{}, errHostFormat
	}
	if result.Action != "" {
		if len(next) > maxDesktopConfig {
			return registration{}, errHostFile
		}
		mac := hmac.New(sha256.New, []byte(key))
		_ = json.NewEncoder(mac).Encode([]any{agent, path, entry, result.Action, exists})
		mac.Write(data)
		result.Approval = hex.EncodeToString(mac.Sum(nil))
	}
	if op == "review" {
		return result, nil
	}
	if op == "" || result.Action == "" || result.Action != op || key == "" || !hmac.Equal([]byte(result.Approval), []byte(approved)) {
		return registration{}, errHostChanged
	}
	// Verify the edited document before touching either the host or backup.
	after, _, err := editHost(agent, next, entry)
	if err != nil || (op == "connect" && after != "configured") || (op == "remove" && after != "available") {
		return registration{}, errHostFormat
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return registration{}, errHostFile
	}
	release, err := lockServiceFile(filepath.Join(filepath.Dir(path), ".lbridge-setup.lock"))
	if err != nil {
		return registration{}, errors.New("Another setup may be in progress. Recheck the host and try again.")
	}
	defer release()
	unchanged := func() bool {
		latest, present, e := readHost(path)
		return e == nil && present == exists && bytes.Equal(data, latest)
	}
	if !unchanged() {
		return registration{}, errHostChanged
	}
	if exists {
		result.Backup, err = backupHost(path, data)
		if err != nil {
			return registration{}, err
		}
	}
	if !unchanged() {
		return registration{}, errHostChanged
	}
	if err = atomicWrite(path, next); err != nil {
		return registration{}, errors.New("Could not save the host configuration. Fully quit the host and check folder permissions.")
	}
	saved, present, err := readHost(path)
	if err != nil || !present || !bytes.Equal(saved, next) {
		return registration{}, errHostChanged
	}
	result.Status = after
	result.Approval = ""
	result.Action = ""
	result.Message = "Saved. Fully quit and reopen the desktop app to reload its tools."
	return result, nil
}

func editHost(agent string, data []byte, entry desktopEntry) (string, []byte, error) {
	bom := []byte{0xef, 0xbb, 0xbf}
	if bytes.HasPrefix(data, bom) {
		status, next, err := editHostDocument(agent, data[len(bom):], entry)
		return status, append(bom, next...), err
	}
	return editHostDocument(agent, data, entry)
}
func editHostDocument(agent string, data []byte, entry desktopEntry) (string, []byte, error) {
	switch agent {
	case "chatgpt":
		return editCodex(data, entry)
	case "claude":
		return editClaude(data, entry)
	}
	return "", nil, errHostFormat
}

func editCodex(data []byte, entry desktopEntry) (string, []byte, error) {
	var doc map[string]any
	if toml.Unmarshal(data, &doc) != nil {
		return "", nil, errHostFormat
	}
	command, _ := json.Marshal(entry.Command)
	args, _ := json.Marshal(entry.Args)
	const start = "# BEGIN L-Bridge desktop MCP"
	const end = "# END L-Bridge desktop MCP"
	block := fmt.Sprintf("\n%s\n[mcp_servers.l-bridge]\ncommand = %s\nargs = %s\ntool_timeout_sec = 125\ndefault_tools_approval_mode = \"prompt\"\n%s\n", start, command, args, end)
	if bytes.Contains(data, []byte("\r\n")) {
		block = strings.ReplaceAll(block, "\n", "\r\n")
	}
	var servers map[string]any
	if raw, ok := doc["mcp_servers"]; ok {
		var valid bool
		servers, valid = raw.(map[string]any)
		if !valid {
			return "", nil, errHostFormat
		}
	}
	if raw, found := servers["l-bridge"]; found {
		server, ok := raw.(map[string]any)
		expected := make([]any, len(entry.Args))
		for i, a := range entry.Args {
			expected[i] = a
		}
		if !ok || server["command"] != entry.Command || !reflect.DeepEqual(server["args"], expected) || server["enabled"] == false {
			return "conflict", nil, nil
		}
		if bytes.Count(data, []byte(block)) != 1 {
			return "manual", nil, nil
		}
		next := bytes.Replace(data, []byte(block), nil, 1)
		var check map[string]any
		if toml.Unmarshal(next, &check) != nil {
			return "manual", nil, nil
		}
		// Removing the marker must have exactly one semantic effect. Appended
		// options and unrelated tables must never migrate to another TOML section.
		delete(servers, "l-bridge")
		if len(servers) == 0 && check["mcp_servers"] == nil {
			delete(doc, "mcp_servers")
		}
		if len(doc) == 0 && len(check) == 0 {
			return "configured", next, nil
		}
		if !reflect.DeepEqual(doc, check) {
			return "manual", nil, nil
		}
		return "configured", next, nil
	}
	if bytes.Contains(data, []byte(start)) || bytes.Contains(data, []byte(end)) {
		return "", nil, errHostFormat
	}
	next := append(bytes.Clone(data), block...)
	var check map[string]any
	if toml.Unmarshal(next, &check) != nil {
		return "", nil, errHostFormat
	}
	return "available", next, nil
}

// Use byte offsets instead of re-encoding the other host settings. Keep
// comments in TOML, and all unrelated JSON strings, numbers and whitespace.
type jsonField struct {
	name              string
	start, value, end int
}

func jsonObject(data []byte) ([]jsonField, error) {
	dec := json.NewDecoder(bytes.NewReader(data))
	ch, err := dec.Token()
	if err != nil || ch != json.Delim('{') {
		return nil, errHostFormat
	}
	var fields []jsonField
	seen := map[string]bool{}
	for dec.More() {
		key, err := dec.Token()
		name, ok := key.(string)
		if err != nil || !ok || seen[name] {
			return nil, errHostFormat
		}
		seen[name] = true
		var raw json.RawMessage
		if dec.Decode(&raw) != nil {
			return nil, errHostFormat
		}
		last := int(dec.InputOffset())
		start := bytes.IndexByte(data[:last], '{') + 1
		if len(fields) > 0 {
			prev := fields[len(fields)-1].end
			start = prev + bytes.IndexByte(data[prev:last], ',') + 1
		}
		fields = append(fields, jsonField{name, start, last - len(raw), last})
	}
	if ch, err = dec.Token(); err != nil || ch != json.Delim('}') {
		return nil, errHostFormat
	}
	if _, err = dec.Token(); err != io.EOF {
		return nil, errHostFormat
	}
	return fields, nil
}
func splice(data []byte, i, j int, replacement []byte) []byte {
	result := make([]byte, 0, len(data)+len(replacement)-(j-i))
	result = append(result, data[:i]...)
	result = append(result, replacement...)
	return append(result, data[j:]...)
}
func addJSON(data []byte, fields []jsonField, key string, raw []byte) []byte {
	pos := bytes.IndexByte(data, '{') + 1
	item := append([]byte(fmt.Sprintf("%q: ", key)), raw...)
	if len(fields) > 0 {
		item = append(item, ',')
	}
	return splice(data, pos, pos, item)
}
func editClaude(data []byte, entry desktopEntry) (string, []byte, error) {
	if len(bytes.TrimSpace(data)) == 0 {
		data = []byte("{}\n")
	}
	outer, err := jsonObject(data)
	if err != nil {
		return "", nil, err
	}
	raw, _ := json.Marshal(entry)
	for _, f := range outer {
		if f.name != "mcpServers" {
			continue
		}
		object := data[f.value:f.end]
		fields, err := jsonObject(object)
		if err != nil {
			return "", nil, err
		}
		for i, item := range fields {
			if item.name != "l-bridge" {
				continue
			}
			block := object[item.value:item.end]
			keys, err := jsonObject(block)
			var got desktopEntry
			if err != nil || json.Unmarshal(block, &got) != nil || !reflect.DeepEqual(got, entry) {
				return "conflict", nil, nil
			}
			if len(keys) != 2 || !((keys[0].name == "command" && keys[1].name == "args") || (keys[1].name == "command" && keys[0].name == "args")) {
				return "manual", nil, nil
			}
			start, end := item.start, item.end
			if i > 0 {
				start = fields[i-1].end
			} else if len(fields) > 1 {
				end = fields[1].start
			}
			return "configured", splice(data, f.value+start, f.value+end, nil), nil
		}
		return "available", splice(data, f.value, f.end, addJSON(object, fields, "l-bridge", raw)), nil
	}
	return "available", addJSON(data, outer, "mcpServers", addJSON([]byte("{}"), nil, "l-bridge", raw)), nil
}
