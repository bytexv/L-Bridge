package main

import (
	"context"
	"encoding/json"
	"time"
)

var spcGoal string // set once from the --spc flag of a dedicated window process

// The token stays inside the view. Never put it in window titles, navigation
// URLs, command lines or persistent browser storage.
func windowScript(e Endpoint) string {
	origin, _ := json.Marshal(e.URL)
	token, _ := json.Marshal(e.Token)
	set := "window.__lbridgeBootstrap = " + string(token) + ";"
	// An explicitly retained older service only understands sessionStorage.
	if v, err := probeService(context.Background(), e); err == nil && compareVersions(v, "0.5.0-rc.2") < 0 {
		set = "sessionStorage.setItem('lbridge-token', " + string(token) + ");"
	}
	if spcGoal != "" {
		goal, _ := json.Marshal(spcGoal)
		set += "window.__lbridgeSPC = " + string(goal) + ";"
	}
	return `if (window.top === window && location.origin === ` + string(origin) + ` && location.pathname === "/") {
   ` + set + `
 }`
}

// Only close our own client when its endpoint has gone away or changed.
// A transient read failure during an atomic file replacement is harmless.
func watchWindow(e Endpoint, dir string, closeWindow func()) func() {
	done := make(chan struct{})
	go func() {
		tick := time.NewTicker(500 * time.Millisecond)
		defer tick.Stop()
		missing := 0
		for {
			select {
			case <-done:
				return
			case <-tick.C:
				live, err := loadEndpoint(dir)
				if err == nil && live == e {
					missing = 0
					continue
				}
				missing++
				if err == nil || missing >= 3 {
					closeWindow()
					return
				}
			}
		}
	}()
	return func() { close(done) }
}
