package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// 0.2.x shares the adapter RPC contract. A patch update must not make an
// otherwise compatible running service look like a port conflict.
const minimumServiceVersion = "0.2.0"

var serviceStartup sync.Mutex

var errServiceLocked = errors.New("another L-Bridge service is starting or running for this data folder; reopen L-Bridge after it finishes starting")
var errServiceRunning = errors.New("the recorded L-Bridge service is already running")

func holdServiceLock(dir string) (func(), error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	// A second launch is a waiter. Retrying the lifetime lock could start a
	// new service after the first one has already been deliberately stopped.
	return lockServiceFile(filepath.Join(dir, "service.lock"))
}

func listenForService(port int, automatic bool) (net.Listener, error) {
	address := fmt.Sprintf("127.0.0.1:%d", port)
	listener, err := net.Listen("tcp4", address)
	if err == nil || !automatic || port == 0 {
		return listener, err
	}
	// Do not create a second workspace if an unrecorded legacy bridge owns
	// this port. Its data folder may be the same but its endpoint file missing.
	r, probeErr := localClient(time.Second).Get("http://" + address + "/api/health")
	if probeErr == nil {
		r.Body.Close()
		// A locked installation for this same directory would already
		// have prevented holdServiceLock above. New clients can run a
		// different profile without adopting or stopping the first one.
		if _, versionErr := versionParts(r.Header.Get("X-LBridge-Version")); versionErr == nil && r.Header.Get("X-LBridge-Profile-Lock") != "1" {
			return nil, fmt.Errorf("an existing L-Bridge uses this port but could not be matched to this data folder; stop it through its Settings before restarting: %w", err)
		}
	}
	// The OS selects a free loopback port. Adapters discover it from the
	// authenticated endpoint record, so they do not need a fixed port number.
	return net.Listen("tcp4", "127.0.0.1:0")
}

// Only the authenticated service recorded in this data directory can be
// stopped. Never infer ownership from a port number or kill an arbitrary PID.
func validateEndpoint(e Endpoint) error {
	u, err := url.Parse(e.URL)
	if err != nil || u.Scheme != "http" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return errors.New("invalid local endpoint")
	}
	host, port, err := net.SplitHostPort(u.Host)
	n, numberErr := strconv.Atoi(port)
	if err != nil || numberErr != nil || host != "127.0.0.1" || n < 1 || n > 65535 || e.Token == "" {
		return errors.New("invalid local endpoint")
	}
	return nil
}

func versionParts(v string) ([4]int, error) {
	// A stable release sorts after all candidates with the same core version.
	out := [4]int{0, 0, 0, 100001}
	if core, rc, found := strings.Cut(v, "-rc."); found {
		n, err := strconv.Atoi(rc)
		if err != nil || n < 1 || n > 100000 || strconv.Itoa(n) != rc {
			return out, errors.New("invalid bridge candidate")
		}
		v, out[3] = core, n
	}
	parts := strings.Split(v, ".")
	if len(parts) != 3 {
		return out, errors.New("invalid bridge version")
	}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 || n > 100000 || strconv.Itoa(n) != p {
			return out, errors.New("invalid bridge version")
		}
		out[i] = n
	}
	return out, nil
}
func compareVersions(a, b string) int {
	x, _ := versionParts(a)
	y, _ := versionParts(b)
	for i := range x {
		if x[i] < y[i] {
			return -1
		}
		if x[i] > y[i] {
			return 1
		}
	}
	return 0
}
func localClient(timeout time.Duration) *http.Client {
	return &http.Client{Timeout: timeout, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}
}
func probeService(ctx context.Context, e Endpoint) (string, error) {
	if err := validateEndpoint(e); err != nil {
		return "", err
	}
	// New services expose a readiness check that never waits for the goal
	// store lock or serializes a potentially large conversation transcript.
	v, status, err := probePath(ctx, e, "/api/health")
	if status == http.StatusBadRequest || status == http.StatusNotFound {
		v, _, err = probePath(ctx, e, "/api/state") // Older releases.
	}
	return v, err
}
func probePath(ctx context.Context, e Endpoint, path string) (string, int, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", e.URL+path, nil)
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Authorization", "Bearer "+e.Token)
	r, err := localClient(time.Second).Do(req)
	if err != nil {
		return "", 0, err
	}
	defer r.Body.Close()
	v := r.Header.Get("X-LBridge-Version")
	if r.StatusCode != http.StatusOK {
		return "", r.StatusCode, fmt.Errorf("existing service returned HTTP %d", r.StatusCode)
	}
	if _, err = versionParts(v); err != nil {
		return "", r.StatusCode, errors.New("the recorded endpoint did not identify itself as L-Bridge")
	}
	return v, r.StatusCode, nil
}
func alive(e Endpoint) bool {
	v, err := probeService(context.Background(), e)
	return err == nil && compareVersions(v, minimumServiceVersion) >= 0
}

func stopService(ctx context.Context, dir string, e Endpoint) error {
	if _, err := probeService(ctx, e); err != nil {
		return fmt.Errorf("could not verify the recorded L-Bridge service; no process was stopped: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, "POST", e.URL+"/api/shutdown", strings.NewReader("{}"))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+e.Token)
	req.Header.Set("Content-Type", "application/json")
	r, err := localClient(4 * time.Second).Do(req)
	if err != nil {
		return fmt.Errorf("could not stop the existing bridge: %w", err)
	}
	r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return fmt.Errorf("bridge refused shutdown (HTTP %d)", r.StatusCode)
	}
	deadline := time.NewTimer(8 * time.Second)
	defer deadline.Stop()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	address := strings.TrimPrefix(e.URL, "http://")
	for {
		// Old versions remove endpoint.json after cancelling their jobs. Wait
		// for that handoff as well as the listener closing before loading state.
		_, fileErr := os.Stat(endpointFile(dir))
		if os.IsNotExist(fileErr) {
			conn, dialErr := net.DialTimeout("tcp4", address, 100*time.Millisecond)
			if dialErr != nil {
				// The endpoint is removed just before the old process releases
				// its file handle. Do not send a restart into that gap.
				release, lockErr := lockServiceFile(filepath.Join(dir, "service.lock"))
				if lockErr == nil {
					release()
					return nil
				}
				if !errors.Is(lockErr, errServiceLocked) {
					return lockErr
				}
			} else {
				conn.Close()
			}
		} else if current, err := loadEndpoint(dir); err == nil && (current.Token != e.Token || current.URL != e.URL) {
			return errors.New("another bridge started during restart; close connected hosts and try again")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-deadline.C:
			return errors.New("the old bridge has not finished stopping; close connected hosts and retry the restart")
		case <-tick.C:
		}
	}
}

// restart is an explicit launcher operation. Normal launches offer an upgrade
// only for older versions; a newer running version is reopened, never downgraded.
func existingService(dir string, restart bool, choose func(string) bool) (Endpoint, bool, error) {
	e, err := loadEndpoint(dir)
	if err != nil {
		return Endpoint{}, false, nil
	}
	running, err := probeService(context.Background(), e)
	if err != nil {
		return Endpoint{}, false, nil
	}
	if compareVersions(running, version) > 0 {
		return e, true, nil
	}
	if restart || (running != version && choose(running)) {
		if err = stopService(context.Background(), dir, e); err != nil {
			return Endpoint{}, false, err
		}
		return Endpoint{}, false, nil
	}
	return e, true, nil
}

func ensureServer(dir string) (Endpoint, error) {
	return ensureServerContext(context.Background(), dir)
}
func ensureServerContext(ctx context.Context, dir string) (Endpoint, error) {
	serviceStartup.Lock()
	defer serviceStartup.Unlock()
	if err := ctx.Err(); err != nil {
		return Endpoint{}, err
	}
	if e, err := loadEndpoint(dir); err == nil {
		if running, err := probeService(ctx, e); err == nil {
			if compareVersions(running, minimumServiceVersion) >= 0 {
				return e, nil
			}
			return Endpoint{}, fmt.Errorf("L-Bridge %s is still running. Closing its window does not stop it. Close the connected hosts and restart from the %s folder, then reopen the hosts. On Windows, use Restart L-Bridge.cmd", running, version)
		}
	}
	return startServiceProcess(ctx, dir, []string{"--serve", "--no-open", "--data-dir", dir})
}

func startServiceProcess(ctx context.Context, dir string, args []string) (Endpoint, error) {
	return coordinateStartup(ctx, dir, func() (Endpoint, error) {
		return launchService(ctx, dir, args)
	})
}

// serviceStartup serializes callers in this process. This separate OS handle
// arbitrates between independent desktop adapters before spawning a child.
// Contenders can observe the winner but never queue a delayed replacement.
func coordinateStartup(ctx context.Context, dir string, launch func() (Endpoint, error)) (Endpoint, error) {
	if err := ctx.Err(); err != nil {
		return Endpoint{}, err
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return Endpoint{}, err
	}
	release, err := lockServiceFile(filepath.Join(dir, "startup.lock"))
	if errors.Is(err, errServiceLocked) {
		return waitForService(ctx, dir, nil)
	}
	if err != nil {
		return Endpoint{}, err
	}
	defer release()
	// Another launcher could have published the endpoint between the caller's
	// initial probe and acquiring the startup lock.
	if e, err := loadEndpoint(dir); err == nil {
		if v, err := probeService(ctx, e); err == nil {
			if compareVersions(v, minimumServiceVersion) >= 0 {
				return e, nil
			}
			return Endpoint{}, errors.New("an older bridge is running. Stop that copy before reconnecting")
		}
	}
	if err := ctx.Err(); err != nil {
		return Endpoint{}, err
	}
	return launch()
}

func launchService(ctx context.Context, dir string, args []string) (Endpoint, error) {
	exe, err := os.Executable()
	if err != nil {
		return Endpoint{}, err
	}
	cmd := exec.Command(exe, args...)
	cmd.Env = withoutProviderKeys(os.Environ())
	backgroundProcess(cmd)
	if err = cmd.Start(); err != nil {
		return Endpoint{}, err
	}
	finished := make(chan error, 1)
	go func() { finished <- cmd.Wait() }()
	return waitForService(ctx, dir, finished)
}
func waitForService(ctx context.Context, dir string, finished <-chan error) (Endpoint, error) {
	deadline := time.NewTimer(12 * time.Second)
	defer deadline.Stop()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		if e, err := loadEndpoint(dir); err == nil {
			if v, err := probeService(ctx, e); err == nil && compareVersions(v, minimumServiceVersion) >= 0 {
				return e, nil
			}
		}
		select {
		case <-ctx.Done():
			return Endpoint{}, ctx.Err()
		case <-deadline.C:
			return Endpoint{}, errors.New("local bridge did not become ready; reopen L-Bridge and check that both plugins use the same data folder")
		case <-finished:
			finished = nil // The other adapter may still be starting the shared service.
		case <-tick.C:
		}
	}
}

// The service still holds the lifetime lock. On Windows a status reader
// can briefly prevent a delete. Re-read the record before every attempt so
// a retry never targets a replacement service or an unrecognized record.
func removeOwnedEndpoint(dir string, owner Endpoint, remove func(string) error) error {
	var err error
	for retry := 0; retry <= 7; retry++ {
		if retry > 0 {
			time.Sleep((10 * time.Millisecond) << (retry - 1))
		}
		var current Endpoint
		current, err = loadEndpoint(dir)
		if err == nil {
			if current != owner {
				return nil
			}
			err = remove(endpointFile(dir))
		}
		if err == nil || os.IsNotExist(err) {
			return nil
		}
	}
	return fmt.Errorf("could not clear the stopped bridge's endpoint: %w", err)
}

func stopRecordedService(dir string) error {
	e, err := loadEndpoint(dir)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	// An existing but unreachable record is not permission to kill anything.
	return stopService(context.Background(), dir, e)
}

func writeEndpoint(dir string, e Endpoint) error {
	b, err := json.Marshal(e)
	if err != nil {
		return err
	}
	return atomicWrite(filepath.Join(dir, "endpoint.json"), b)
}
