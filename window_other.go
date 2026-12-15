//go:build (!windows && (!darwin || !cgo)) || (windows && !amd64 && !arm64)

package main

import "errors"

func openDesktop(Endpoint, string) error {
	return errors.New("this build has no desktop window. Use a packaged desktop build or launch with --browser")
}
