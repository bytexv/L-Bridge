//go:build darwin && cgo

package main

/*
#cgo CFLAGS: -fblocks -Wno-deprecated-declarations
#cgo LDFLAGS: -framework Cocoa -framework WebKit -framework ScreenCaptureKit -framework CoreMedia -framework CoreVideo -framework CoreImage
#include <stdlib.h>
void LBOpen(const char *url, const char *script, int floating, int projectCue);
void LBClose(void);
*/
import "C"

import (
	"runtime"
	"strings"
	"unsafe"
)

// AppKit must be initialized and run from the original main thread.
func init() { runtime.LockOSThread() }

func openDesktop(e Endpoint, dir string) error {
	if err := validateEndpoint(e); err != nil {
		return err
	}
	location := C.CString(e.URL + "/")
	script := C.CString(windowScript(e))
	defer C.free(unsafe.Pointer(location))
	defer C.free(unsafe.Pointer(script))
	stop := watchWindow(e, dir, func() { C.LBClose() })
	defer stop()
	var floating, projectCue C.int
	if spcGoal != "" {
		floating = 1
		// Only project Cue can select a window or crop an image.
		if !strings.HasPrefix(spcGoal, "ask-") {
			projectCue = 1
		}
	}
	C.LBOpen(location, script, floating, projectCue)
	return nil
}
