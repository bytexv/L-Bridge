//go:build !windows && (!darwin || !cgo)

package main

import "errors"

func vault(op, id, value string) (string, error) { return "", errors.New("vault unavailable") }
