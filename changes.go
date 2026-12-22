package main

import (
	"strings"
	"unicode/utf8"
)

// File changes are receipts for successful bridge writes. Store positions
// and sizes only. Do not make a second copy of project text in goal data.
type fileChange struct {
	Path         string       `json:"path"`
	Action       string       `json:"action"`
	Before       int          `json:"before"`
	After        int          `json:"after"`
	PreviousHash string       `json:"previous_hash,omitempty"`
	Hash         string       `json:"hash"`
	Lines        []lineChange `json:"lines,omitempty"`
	RangeOnly    bool         `json:"range_only,omitempty"`
}

// Start positions are one-based. A deletion may have zero new lines.
type lineChange struct {
	Old     int `json:"old"`
	New     int `json:"new"`
	Removed int `json:"removed"`
	Added   int `json:"added"`
}

func describeChange(path string, before []byte, after string, previous, digest string) *fileChange {
	c := &fileChange{Path: path, Before: len(before), After: len(after), PreviousHash: previous, Hash: digest, Action: "updated"}
	if previous == "" {
		c.Action = "created"
	}
	old := string(before)
	if !utf8.ValidString(old) || !utf8.ValidString(after) || strings.ContainsRune(old, 0) || strings.ContainsRune(after, 0) {
		return c
	}
	// Keep line endings in the comparison so a trailing newline counts.
	// Cue previews normalize CRLF and lone CR to LF, so count them once.
	split := func(text string) []string {
		var lines []string
		from := 0
		for i := 0; i < len(text); i++ {
			if text[i] != '\n' && text[i] != '\r' {
				continue
			}
			if text[i] == '\r' && i+1 < len(text) && text[i+1] == '\n' {
				i++
			}
			lines = append(lines, text[from:i+1])
			from = i + 1
			if len(lines) > 32768 {
				return nil
			}
		}
		if from < len(text) {
			lines = append(lines, text[from:])
		}
		return lines
	}
	a, b := split(old), split(after)
	if (len(old) > 0 && a == nil) || (len(after) > 0 && b == nil) {
		return c
	}
	start := 1
	for len(a) > 0 && len(b) > 0 && a[0] == b[0] {
		start++
		a, b = a[1:], b[1:]
	}
	for len(a) > 0 && len(b) > 0 && a[len(a)-1] == b[len(b)-1] {
		a, b = a[:len(a)-1], b[:len(b)-1]
	}
	if len(a) == 0 && len(b) == 0 {
		return c
	}
	envelope := []lineChange{{start, start, len(a), len(b)}}
	if len(a) == 0 || len(b) == 0 {
		c.Lines = envelope
		return c
	}
	// A bounded longest-common-subsequence pass separates non-adjacent
	// edits. Report just the affected range for very large/complex edits.
	width := len(b) + 1
	if (len(a)+1)*width > 1_000_000 {
		c.RangeOnly, c.Lines = true, envelope
		return c
	}
	lcs := make([]uint16, (len(a)+1)*width)
	for i := len(a) - 1; i >= 0; i-- {
		for j := len(b) - 1; j >= 0; j-- {
			k := i*width + j
			if a[i] == b[j] {
				lcs[k] = lcs[k+width+1] + 1
			} else {
				lcs[k] = max(lcs[k+width], lcs[k+1])
			}
		}
	}
	for i, j := 0, 0; i < len(a) || j < len(b); {
		if i < len(a) && j < len(b) && a[i] == b[j] {
			i++
			j++
			continue
		}
		part := lineChange{Old: start + i, New: start + j}
		for i < len(a) || j < len(b) {
			if i < len(a) && j < len(b) && a[i] == b[j] {
				break
			}
			k := i*width + j
			if j == len(b) || (i < len(a) && lcs[k+width] >= lcs[k+1]) {
				i++
				part.Removed++
			} else {
				j++
				part.Added++
			}
		}
		c.Lines = append(c.Lines, part)
		if len(c.Lines) > 24 {
			c.RangeOnly, c.Lines = true, envelope
			break
		}
	}
	return c
}
