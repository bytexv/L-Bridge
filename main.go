package main

import (
	"context"
	"crypto/subtle"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

//go:embed web/* TERMS.md PRIVACY.md
var web embed.FS

// Set by the isolated release builders.
var buildCommit = "local"

type Endpoint struct {
	URL   string `json:"url"`
	Token string `json:"token"`
	PID   int    `json:"pid"`
}

func dataDir() string {
	if p := os.Getenv("LBRIDGE_HOME"); p != "" {
		return p
	}
	d, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	if strings.Contains(version, "-rc.") {
		return filepath.Join(d, "L-Bridge RC")
	}
	return filepath.Join(d, "L-Bridge")
}
func endpointFile(dir string) string { return filepath.Join(dir, "endpoint.json") }
func loadEndpoint(dir string) (Endpoint, error) {
	var e Endpoint
	b, err := os.ReadFile(endpointFile(dir))
	if err != nil {
		return e, err
	}
	err = json.Unmarshal(b, &e)
	if err != nil {
		return e, err
	}
	return e, validateEndpoint(e)
}
func openBrowser(url string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "rundll32.exe"), "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	cmd.Env = withoutProviderKeys(os.Environ())
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}
func main() {
	flag.StringVar(&spcGoal, "spc", "", "Open Speak to Change for a local goal or chat")
	meterSession := flag.String("claude-meter", "", "Read Claude Code status-line limits from stdin")
	showVersion := flag.Bool("version", false, "Print version and build commit")
	licenses := flag.Bool("licenses", false, "Print desktop component license notices")
	mcp := flag.Bool("mcp", false, "Run the MCP stdio adapter")
	agent := flag.String("agent", "chatgpt", "Host identity: chatgpt or claude")
	serve := flag.Bool("serve", false, "Run local bridge service")
	noOpen := flag.Bool("no-open", false, "Start the service without a window")
	browser := flag.Bool("browser", false, "Use the default browser instead of the desktop window")
	restart := flag.Bool("restart", false, "Gracefully stop the recorded bridge and launch this version")
	update := flag.Bool("update", false, "Check and install the latest Windows GitHub release")
	stopOnly := flag.Bool("stop", false, "Gracefully stop the recorded local bridge")
	dir := flag.String("data-dir", dataDir(), "Local state directory")
	port := flag.Int("port", 48471, "Loopback service port")
	flag.Parse()
	reportStartupError := func(err error) {
		// A hidden service or a caller using --no-open cannot dismiss a
		// modal Windows error. Keep normal interactive launcher feedback.
		if *serve || *noOpen || *mcp {
			fmt.Fprintln(os.Stderr, "L-Bridge:", err)
			return
		}
		showStartupError(err.Error())
	}
	if *showVersion {
		fmt.Println(version, buildCommit)
		return
	}
	if *licenses {
		data, _ := web.ReadFile("web/notices.txt")
		fmt.Print(string(data))
		return
	}
	automaticPort := true
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "port" {
			automaticPort = false
		}
	})
	absolute, err := filepath.Abs(*dir)
	if err != nil {
		reportStartupError(err)
		os.Exit(1)
	}
	*dir = absolute
	if *meterSession != "" {
		fmt.Println(meterStatus(absolute, *meterSession, os.Stdin))
		return
	}
	if spcGoal != "" {
		if err := openSteeringWindow(absolute); err != nil {
			fmt.Fprintln(os.Stderr, "L-Bridge:", err)
			os.Exit(1)
		}
		return
	}
	// Keep private candidate launches separate from a running stable release,
	// while preserving explicit ports and existing custom profile behavior.
	if automaticPort && strings.Contains(version, "-rc.") && filepath.Base(absolute) == "L-Bridge RC" {
		*port = 48472
	}
	if *update {
		if err := launchUpdate(*dir); err != nil {
			reportStartupError(err)
			os.Exit(1)
		}
		return
	}
	if *stopOnly {
		if err := stopRecordedService(*dir); err != nil {
			reportStartupError(err)
			os.Exit(1)
		}
		return
	}
	if *mcp {
		if *agent != "claude" && *agent != "chatgpt" {
			log.Fatal("agent must be claude or chatgpt")
		}
		stdio(*dir, *agent)
		return
	}
	choose := func(running string) bool {
		if *serve || *noOpen {
			return false
		}
		return offerRestart(running)
	}
	e, found, err := existingService(*dir, *restart, choose)
	if err != nil {
		reportStartupError(err)
		os.Exit(1)
	}
	// A desktop window and stdio adapters are independent clients. Closing
	// either must not interrupt a tool call in another host.
	interactive := !*noOpen && !*serve
	desktopOS := runtime.GOOS == "darwin" || runtime.GOOS == "windows"
	if interactive && desktopOS {
		if !found {
			args := []string{"--serve", "--no-open", "--data-dir", *dir}
			if !automaticPort {
				args = append(args, "--port", fmt.Sprint(*port))
			}
			e, err = startServiceProcess(context.Background(), *dir, args)
		}
		if err == nil {
			if *browser {
				err = openBrowser(e.URL + "/#token=" + e.Token)
			} else {
				err = openDesktop(e, *dir)
			}
		}
		if err != nil {
			reportStartupError(err)
			os.Exit(1)
		}
		return
	}
	if found {
		if interactive {
			_ = openBrowser(e.URL + "/#token=" + e.Token)
		}
		return
	}
	if err := runLocalServer(*dir, *port, !*noOpen && !*serve, automaticPort); err != nil {
		// Another launch can bind between the initial probe and Listen.
		if errors.Is(err, errPortInUse) || errors.Is(err, errServiceLocked) || errors.Is(err, errServiceRunning) {
			for i := 0; i < 40; i++ {
				if existing, er := loadEndpoint(*dir); er == nil && alive(existing) {
					if !*noOpen && !*serve {
						openBrowser(existing.URL + "/#token=" + existing.Token)
					}
					return
				}
				time.Sleep(100 * time.Millisecond)
			}
		}
		reportStartupError(err)
		os.Exit(1)
	}
}

var errPortInUse = errors.New("bridge port unavailable")

func runServer(dir string, port int, show bool) error {
	return runLocalServer(dir, port, show, false)
}
func runLocalServer(dir string, port int, show, automaticPort bool) error {
	release, err := holdServiceLock(dir)
	if err != nil {
		return err
	}
	defer release()
	// Legacy services do not take the new lock. A reachable recorded endpoint
	// is still authoritative; never open a second store alongside that process.
	if recorded, er := loadEndpoint(dir); er == nil {
		if _, er = probeService(context.Background(), recorded); er == nil {
			return errServiceRunning
		}
		if conn, dialErr := net.DialTimeout("tcp4", strings.TrimPrefix(recorded.URL, "http://"), 200*time.Millisecond); dialErr == nil {
			conn.Close()
			return errors.New("the recorded bridge port is reachable but could not be authenticated; no second service was started. Reopen the original bridge or use Settings > Stop local bridge, then update both plugin packages")
		}
	}
	listener, err := listenForService(port, automaticPort)
	if err != nil {
		return fmt.Errorf("%w: cannot listen on 127.0.0.1:%d.\n\nClosing the window leaves L-Bridge running. Close connected hosts and restart the bridge. You can also reopen the running bridge and choose Settings > Stop local bridge.\n\nIf another application owns this port, leave it running and start L-Bridge with --port followed by an unused port number.\n\nDetails: %v", errPortInUse, port, err)
	}
	defer listener.Close()
	s, err := newStore(dir)
	if err != nil {
		return err
	}
	defer s.runtime.close()
	defer func() { s.mu.Lock(); defer s.mu.Unlock(); s.runtime.forgetMeter("claude") }()
	e := Endpoint{"http://" + listener.Addr().String(), id() + id(), os.Getpid()}
	if err = writeEndpoint(dir, e); err != nil {
		return err
	}
	app := &App{s: s, endpoint: e}
	// Cancel in-flight prompt, picker, sign-in and review subprocesses before
	// returning from Serve. Shutdown alone closes listeners before handlers exit.
	serviceCtx, cancelRequests := context.WithCancel(context.Background())
	defer cancelRequests()
	finished := make(chan struct{})
	var shutdownOnce sync.Once
	server := http.Server{Handler: app, BaseContext: func(net.Listener) context.Context { return serviceCtx }, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 150 * time.Second, IdleTimeout: 60 * time.Second}
	app.shutdown = func() {
		shutdownOnce.Do(func() {
			app.draining.Store(true)
			cancelRequests()
			s.runtime.close()
			go func() {
				defer close(finished)
				ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
				defer cancel()
				// Let the handler send its response and reap cancelled children.
				if err := server.Shutdown(ctx); err != nil {
					server.Close()
				}
			}()
		})
	}
	fmt.Fprintln(os.Stderr, "L-Bridge", version, "listening on", e.URL)
	if show {
		openBrowser(e.URL + "/#token=" + e.Token)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() { <-ctx.Done(); app.shutdown() }()
	err = server.Serve(listener)
	app.shutdown()
	<-finished
	jobs.Lock()
	for _, cancel := range jobs.items {
		cancel()
	}
	jobs.Unlock()
	cleanupErr := removeOwnedEndpoint(dir, e, os.Remove)
	if errors.Is(err, http.ErrServerClosed) || err == nil {
		return cleanupErr
	}
	return err
}

type App struct {
	claudeSeen  atomic.Int64
	codexSeen   atomic.Int64
	setupMu     sync.Mutex
	windowLoads atomic.Uint64
	spcWindows  sync.Map
	focusDrafts sync.Map
	requests    sync.RWMutex
	draining    atomic.Bool
	s           *Store
	endpoint    Endpoint
	shutdown    func()
}

func (app *App) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-LBridge-Version", version)
	w.Header().Set("X-LBridge-Profile-Lock", "1")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)")
	w.Header().Set("Cache-Control", "no-store")
	if r.Host != strings.TrimPrefix(app.endpoint.URL, "http://") {
		http.Error(w, "Invalid host", 403)
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" && origin != app.endpoint.URL {
		http.Error(w, "Invalid origin", 403)
		return
	}
	w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
	if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/rpc" {
		master := subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+app.endpoint.Token)) == 1
		var scope RunnerScope
		scoped := false
		if !master && app.s.runtime != nil {
			scope, scoped = app.s.runtime.scope(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
		}
		if !master && (!scoped || r.URL.Path != "/rpc" || r.Method != "POST") {
			http.Error(w, "Reopen L-Bridge to connect this window.", 401)
			return
		}
		if r.Method != "GET" && r.Method != "POST" {
			http.Error(w, "Method not allowed", 405)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		// Only an idle, matching service may yield its installation to the updater.
		// Refuse the handoff if a request is active. Do not queue a shutdown
		// that could unexpectedly fire after the updater has timed out.
		if r.Method == "POST" {
			if r.URL.Path == "/api/update-stop" {
				if !app.requests.TryLock() {
					apiError(w, errors.New("bridge still handling work"))
					return
				}
				defer app.requests.Unlock()
			} else {
				app.requests.RLock()
				defer app.requests.RUnlock()
			}
			if app.draining.Load() {
				apiError(w, errors.New("bridge is shutting down for update"))
				return
			}
		}
		if r.URL.Path == "/api/health" && r.Method == "GET" {
			json.NewEncoder(w).Encode(M{"version": version, "commit": buildCommit, "ready": true})
			return
		}
		var a M
		if r.Method == "POST" {
			r.Body = http.MaxBytesReader(w, r.Body, 8*1024*1024)
			defer r.Body.Close()
			if err := json.NewDecoder(r.Body).Decode(&a); err != nil {
				apiError(w, errors.New("invalid JSON or request exceeds the 8 MiB limit"))
				return
			}
		}
		if a != nil && app.s.runtime != nil && (app.s.runtime.providers.containsKey(a) || (scoped && containsValue(a, strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")))) {
			apiError(w, errors.New("request contains protected credentials"))
			return
		}
		if r.URL.Path == "/rpc" && r.Method == "POST" {
			params, _ := a["arguments"].(map[string]any)
			if scoped {
				if str(a, "agent") != scope.Agent || str(params, "goal_id") != scope.Goal || str(a, "name") == "bridge_create" || str(a, "name") == "bridge_goals" {
					apiError(w, errors.New("runner tools are restricted to the assigned goal"))
					return
				}
			}
			result, err := app.s.call(r.Context(), str(a, "agent"), str(a, "name"), params)
			if err != nil {
				apiError(w, err)
			} else {
				json.NewEncoder(w).Encode(result)
			}
			return
		}
		result, err := app.ui(r, a)
		if err != nil {
			apiError(w, err)
			return
		}
		json.NewEncoder(w).Encode(result)
		return
	}
	if r.Method != "GET" && r.Method != "HEAD" {
		http.Error(w, "Method not allowed", 405)
		return
	}
	if r.URL.Path == "/" {
		// Resolve the palette before the browser paints, including on a new port.
		// Only these fixed HTML attributes can be selected by profile data.
		index, err := web.ReadFile("web/index.html")
		if err != nil {
			http.Error(w, "Dashboard unavailable", http.StatusInternalServerError)
			return
		}
		app.s.mu.Lock()
		prefs := app.s.appearance
		app.s.mu.Unlock()
		page := string(index)
		if prefs.valid() {
			if prefs.Mode == "advanced" {
				page = strings.Replace(page, `data-mode="easy"`, `data-mode="advanced"`, 1)
			}
			page = strings.NewReplacer(
				`data-appearance="dark"`, `data-appearance="`+prefs.Theme+`"`,
				`data-text-size="standard"`, `data-text-size="`+prefs.TextSize+`"`,
				`data-reduce-motion="false"`, `data-reduce-motion="`+strconv.FormatBool(prefs.ReduceMotion)+`"`,
			).Replace(page)
			if prefs.Theme != "system" {
				page = strings.Replace(page, `content="light dark"`, `content="`+prefs.Theme+`"`, 1)
			}
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		http.ServeContent(w, r, "index.html", time.Time{}, strings.NewReader(page))
		return
	}
	// Permit WASM compilation only in the dedicated local speech worker.
	if r.URL.Path == "/voice/recognizer.js" {
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; frame-ancestors 'none'")
	}
	if strings.HasPrefix(r.URL.Path, "/voice/") && strings.HasSuffix(r.URL.Path, ".gz") {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Encoding", "gzip")
	}
	if r.URL.Path == "/voice/engine.wasm" {
		w.Header().Set("Content-Type", "application/wasm")
	}
	files, _ := fs.Sub(web, "web")
	http.FileServer(http.FS(files)).ServeHTTP(w, r)
}
func apiError(w http.ResponseWriter, err error) {
	w.WriteHeader(400)
	json.NewEncoder(w).Encode(M{"error": err.Error()})
}
func (app *App) ui(r *http.Request, a M) (any, error) {
	s := app.s
	if r.URL.Path == "/api/desktop-apps" && r.Method == "POST" {
		return discoverDesktop(r.Context()), nil
	}
	if r.URL.Path == "/api/desktop-presence" && r.Method == "POST" {
		switch str(a, "agent") {
		case "chatgpt":
			app.codexSeen.Store(time.Now().Unix())
		case "claude":
			app.claudeSeen.Store(time.Now().Unix())
		default:
			return nil, errors.New("unknown desktop host")
		}
		return M{"ok": true}, nil
	}
	if r.URL.Path == "/api/desktop-setup" && r.Method == "POST" {
		return app.desktopSetup(a)
	}
	// Diagnostic only. A successful first render in an embedded window
	// acknowledges the authenticated round trip. Keep no device or user data.
	if r.URL.Path == "/api/desktop-window" {
		if r.Method == "POST" {
			app.windowLoads.Add(1)
		}
		return M{"loads": app.windowLoads.Load()}, nil
	}
	if strings.HasPrefix(r.URL.Path, "/api/spc/") {
		if r.Method != "POST" {
			return nil, errors.New("POST required")
		}
		return app.steer(strings.TrimPrefix(r.URL.Path, "/api/spc/"), a)
	}
	if r.URL.Path == "/api/local-model" && r.Method == "POST" {
		return app.localModel(r, a)
	}
	if r.URL.Path == "/api/local-app" && r.Method == "POST" {
		return app.localApp(r, a)
	}
	if r.URL.Path == "/api/workspace-input" {
		return workspaceInput(r, a)
	}
	if r.URL.Path == "/api/create" && r.Method == "POST" && str(a, "root") != "" {
		if err := validateWorkspace(str(a, "root")); err != nil {
			return nil, err
		}
	}
	if r.URL.Path == "/api/delete-project" && r.Method == "POST" {
		return app.deleteProject(a)
	}
	if strings.HasPrefix(r.URL.Path, "/api/easy/") {
		if r.Method != http.MethodPost {
			return nil, errors.New("POST required")
		}
		return app.easyAPI(r.Context(), strings.TrimPrefix(r.URL.Path, "/api/easy/"), a)
	}
	if strings.HasPrefix(r.URL.Path, "/api/team/") || strings.HasPrefix(r.URL.Path, "/api/runner/") || strings.HasPrefix(r.URL.Path, "/api/mcp/") {
		if r.Method != "POST" {
			return nil, errors.New("POST required")
		}
		return app.runtimeUI(r, a)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	switch r.URL.Path {
	case "/api/appearance":
		if r.Method != http.MethodPost {
			return nil, errors.New("POST required")
		}
		return s.updateAppearance(a)
	case "/api/state":
		if r.Method != "GET" {
			break
		}
		cutoff := time.Now().Unix() - 25
		b, _ := json.Marshal(M{
			"easy_revision": s.runtime.easy.revision, "easy_active": s.runtime.easy.active,
			"account_usage":  s.runtime.meters,
			"claude_meter":   s.runtime.claudeLink.session != "",
			"desktop_recent": M{"claude": app.claudeSeen.Load() > cutoff, "chatgpt": app.codexSeen.Load() > cutoff},
			"commit":         buildCommit, "appearance": s.appearance, "offline_review": s.runtime.local.offline != "",
			"provider_modes": M{"claude": s.runtime.providers.status("claude"), "chatgpt": s.runtime.providers.status("chatgpt")},
			"busy":           s.runtime.busy() || s.runtime.hub.busy() || activeCommands(), "version": version, "goals": s.state.Goals,
			"data_dir": s.dir, "platform": runtime.GOOS, "executable": executablePath(), "settings": s.state.Settings, "mcp_status": s.runtime.hub.snapshot(),
		})
		return json.RawMessage(b), nil
	case "/api/create":
		if r.Method != "POST" {
			break
		}
		roles, err := assignedRoles(a, []string{"claude", "chatgpt"})
		if err != nil {
			return nil, err
		}
		for _, role := range roles {
			if app.protected(role) {
				return nil, errors.New("remove credentials from project roles")
			}
		}
		g, err := s.createProject(str(a, "title"), str(a, "prompt"), str(a, "root"), str(a, "mode"), num(a, "limit", 120), roles, a)
		if err != nil {
			return nil, err
		}
		return M{"id": g.ID}, nil
	case "/api/demo":
		if r.Method != "POST" {
			break
		}
		for _, g := range s.state.Goals {
			if g.Demo {
				return M{"id": g.ID}, nil
			}
		}
		g, err := s.create("Keyboard shortcuts for project search", "Make it possible to open search, choose a result and return to the editor without using a mouse.", "", "files", 120)
		if err != nil {
			return nil, err
		}
		g.Demo = true
		g.Status = "demo"
		g.Agents = map[string]Agent{"claude": {"Interaction design", now()}, "chatgpt": {"Implementation", now()}}
		g.add("claude", "decision", `{"focus":"return to editor","keys":["Escape","Enter"]}`, "Escape should return focus to the exact line the user was editing. I’ll cover that in the keyboard test.")
		g.add("chatgpt", "work", `{"change":"preserve cursor","test":"arrow keys"}`, "The search panel now remembers the cursor. Arrow keys move through matches without moving focus out of the search field.")
		g.add("claude", "review", `{"test":"stale results","expected":"selection preserved"}`, "I’ll test what happens if a result disappears just before Enter is pressed.")
		g.Summary = "Search remembers the cursor and keeps the keyboard in the search field.\n\nCodex is finishing result selection. Claude will check that Escape restores focus and that a stale result cannot open."
		g.SummaryBy = "demo"
		g.SummaryVersion = 1
		g.Tasks = []Task{{ID: "demo1", Title: "Restore the editor cursor", Owner: "claude", Status: "done", Evidence: "Scripted example"}, {ID: "demo2", Title: "Navigate results with arrow keys", Owner: "chatgpt", Status: "doing"}, {ID: "demo3", Title: "Check stale results and Escape", Owner: "", Status: "todo"}}
		g.Actions = 7
		g.BytesSent = 286
		return M{"id": g.ID}, s.save()
	case "/api/control":
		if r.Method != "POST" {
			break
		}
		g, err := s.get(str(a, "goal_id"))
		if err != nil {
			return nil, err
		}
		if g.Demo {
			return nil, errors.New("demo is read-only; create a live goal")
		}
		switch str(a, "op") {
		case "pause":
			g.Status = "paused"
			cancelGoal(g.ID)
			s.runtime.stop(g.ID)
		case "resume":
			if g.Actions >= g.Limit {
				return nil, errors.New("increase the action allowance before resuming")
			}
			g.Status = "active"
			g.Votes = map[string]string{}
		case "settings":
			limit := num(a, "limit", g.Limit)
			mode := str(a, "mode")
			if limit < 10 || limit > 10000 {
				return nil, errors.New("allowance must be 10–10000")
			}
			if mode != "read" && mode != "files" && mode != "commands" {
				return nil, errors.New("invalid access mode")
			}
			if value, ok := a["web_access"].(bool); ok {
				if value != g.WebAccess {
					s.runtime.stop(g.ID)
				}
				g.WebAccess = value
			}
			if value, ok := a["auto_switch"].(bool); ok {
				if value != g.AutoSwitch {
					s.runtime.stop(g.ID)
				}
				g.AutoSwitch = value
			}
			g.Limit = limit
			g.Mode = mode
			if mode != "commands" {
				cancelGoal(g.ID)
				s.runtime.stop(g.ID)
			}
		default:
			return nil, errors.New("unknown control")
		}
		g.add("you", "status", "Workspace control: "+str(a, "op"), "You updated the workspace: "+str(a, "op"))
		return M{"status": g.Status}, s.save()
	case "/api/message":
		if r.Method != "POST" {
			break
		}
		g, err := s.get(str(a, "goal_id"))
		if err != nil {
			return nil, err
		}
		return s.direction(g, str(a, "body"))
	case "/api/export":
		if r.Method != "GET" {
			break
		}
		g, err := s.get(r.URL.Query().Get("goal"))
		if err != nil {
			return nil, err
		}
		b, _ := json.MarshalIndent(g, "", "  ")
		return json.RawMessage(b), nil
	case "/api/open-folder":
		if r.Method != "POST" {
			break
		}
		g, err := s.get(str(a, "goal_id"))
		if err != nil {
			return nil, err
		}
		return M{"ok": true}, openBrowser(g.Root)
	case "/api/update-stop":
		if r.Method != "POST" {
			break
		}
		if app.endpoint.PID <= 0 || a["pid"] != float64(app.endpoint.PID) || str(a, "version") != version {
			return nil, errors.New("update target changed")
		}
		if s.runtime.busy() || s.runtime.hub.busy() || activeCommands() {
			return nil, errors.New("wait for active work before updating")
		}
		for _, g := range s.state.Goals {
			if g.Team != nil && g.Team.Status == "running" {
				return nil, errors.New("a team is still running")
			}
		}
		app.draining.Store(true)
		app.shutdown()
		return M{"ok": true}, nil
	case "/api/shutdown":
		if r.Method != "POST" {
			break
		}
		app.shutdown()
		return M{"ok": true}, nil
	}
	return nil, errors.New("unknown route or method")
}
func executablePath() string { p, _ := os.Executable(); return p }
