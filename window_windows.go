//go:build windows && (amd64 || arm64)

package main

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/combridge"
	"github.com/wailsapp/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

// WebView2 Win32 IDL (Microsoft.Web.WebView2 1.0.2903.40). Bind only the
// base interfaces used here. COM owns the interfaces and keeps references
// to the Go event handlers through combridge until Close. BOOL is a 32-bit
// value, LPWSTR output parameters are double pointers, and a 16-byte RECT
// is passed indirectly on 64-bit Windows.
type winCOM struct{ vt *[61]uintptr }

const (
	comAddRef              = 1
	comRelease             = 2
	envCreateController    = 3
	ctrlShow               = 4
	ctrlBounds             = 6
	ctrlFocus              = 12
	ctrlPosition           = 23
	ctrlClose              = 24
	ctrlView               = 25
	viewSettings           = 3
	viewNavigate           = 5
	viewNavigationStarting = 7
	viewPermissions        = 23
	viewBootstrap          = 27
	viewNewWindow          = 44
	setWebMessages         = 6
	setStatusBar           = 10
	setDevTools            = 12
	setHostObjects         = 16
	eventURI               = 3
	navCancel              = 8
	newWindowHandled       = 6
	newWindowUserInitiated = 8
	permissionKind         = 4
	permissionGesture      = 5
	permissionState        = 7
)

//go:uintptrescapes
func (p *winCOM) invoke(slot int, args ...uintptr) uint32 {
	hr, _, _ := syscall.SyscallN(p.vt[slot], append([]uintptr{uintptr(unsafe.Pointer(p))}, args...)...)
	runtime.KeepAlive(p)
	return uint32(hr)
}

func (p *winCOM) uri() string {
	var s *uint16
	if p.invoke(eventURI, uintptr(unsafe.Pointer(&s))) != 0 || s == nil {
		return ""
	}
	defer windows.CoTaskMemFree(unsafe.Pointer(s))
	return windows.UTF16PtrToString(s)
}

type controllerReady interface{ controllerReady(uint32, *winCOM) }
type scriptReady interface{ scriptReady(uint32) }
type beforeNavigation interface{ beforeNavigation(*winCOM) }
type newWindow interface{ newWindow(*winCOM) }
type permissionRequest interface{ permissionRequested(*winCOM) }

func registerViewHandlers() {
	combridge.RegisterVTable[combridge.IUnknown, controllerReady]("{6c4819f3-c9b7-4260-8127-c9f5bde7f68c}",
		func(this uintptr, hr uint32, c *winCOM) uintptr {
			combridge.Resolve[controllerReady](this).controllerReady(hr, c)
			return 0
		})
	combridge.RegisterVTable[combridge.IUnknown, scriptReady]("{b99369f3-9b11-47b5-bc6f-8e7895fcea17}",
		func(this uintptr, hr uint32, _ *uint16) uintptr {
			combridge.Resolve[scriptReady](this).scriptReady(hr)
			return 0
		})
	combridge.RegisterVTable[combridge.IUnknown, beforeNavigation]("{9adbe429-f36d-432b-9ddc-f8881fbd76e3}",
		func(this, _ uintptr, a *winCOM) uintptr {
			combridge.Resolve[beforeNavigation](this).beforeNavigation(a)
			return 0
		})
	combridge.RegisterVTable[combridge.IUnknown, newWindow]("{d4c185fe-c81c-4989-97af-2d3fa7ab5651}",
		func(this, _ uintptr, a *winCOM) uintptr { combridge.Resolve[newWindow](this).newWindow(a); return 0 })
	combridge.RegisterVTable[combridge.IUnknown, permissionRequest]("{15e1c6a3-c72a-4df3-91d7-d097fbec6bfd}",
		func(this, _ uintptr, a *winCOM) uintptr {
			combridge.Resolve[permissionRequest](this).permissionRequested(a)
			return 0
		})
}

var winUser = windows.NewLazySystemDLL("user32.dll")
var winPost = winUser.NewProc("PostMessageW")
var winDefault = winUser.NewProc("DefWindowProcW")
var winClient = winUser.NewProc("GetClientRect")

type winRect struct{ left, top, right, bottom int32 }
type winMessage struct {
	window  uintptr
	message uint32
	w, l    uintptr
	time    uint32
	x, y    int32
	private uint32
}
type winClass struct {
	style                              uint32
	procedure                          uintptr
	classExtra, windowExtra            int32
	instance, icon, cursor, background uintptr
	menu, name                         *uint16
}
type nativeWin struct {
	e                Endpoint
	hwnd             uintptr
	controller, view *winCOM
	err              error
	closing          bool
}

func winText(s string) *uint16 { p, _ := windows.UTF16PtrFromString(s); return p }
func (h *nativeWin) fail(stage string, hr uint32) {
	if h.err == nil {
		h.err = fmt.Errorf("could not start the desktop window (%s, 0x%08x). Check Microsoft Edge WebView2 Runtime and reopen L-Bridge. You can also use L-Bridge.exe --browser", stage, hr)
	}
	winPost.Call(h.hwnd, 0x10, 0, 0)
}

func (h *nativeWin) EnvironmentCompleted(hr webviewloader.HRESULT, env *webviewloader.ICoreWebView2Environment) webviewloader.HRESULT {
	if h.closing {
		return 0
	}
	if hr != 0 || env == nil {
		h.fail("environment", uint32(hr))
		return 0
	}
	ready := combridge.New[controllerReady](h)
	defer ready.Close()
	w := (*winCOM)(unsafe.Pointer(env))
	if code := w.invoke(envCreateController, h.hwnd, ready.Ref()); code != 0 {
		h.fail("create view", code)
	}
	return 0
}
func (h *nativeWin) controllerReady(hr uint32, c *winCOM) {
	if h.closing {
		return
	}
	if hr != 0 || c == nil {
		h.fail("controller", hr)
		return
	}
	c.invoke(comAddRef)
	h.controller = c
	if code := c.invoke(ctrlView, uintptr(unsafe.Pointer(&h.view))); code != 0 || h.view == nil {
		h.fail("view", code)
		return
	}
	var settings *winCOM
	if code := h.view.invoke(viewSettings, uintptr(unsafe.Pointer(&settings))); code != 0 || settings == nil {
		h.fail("settings", code)
		return
	}
	defer settings.invoke(comRelease)
	for _, field := range []int{setWebMessages, setHostObjects, setDevTools, setStatusBar} {
		if code := settings.invoke(field, 0); code != 0 {
			h.fail("isolation", code)
			return
		}
	}
	nav := combridge.New[beforeNavigation](h)
	pop := combridge.New[newWindow](h)
	permissions := combridge.New[permissionRequest](h)
	defer nav.Close()
	defer pop.Close()
	defer permissions.Close()
	for _, ev := range []struct {
		slot     int
		callback uintptr
	}{{viewNavigationStarting, nav.Ref()}, {viewNewWindow, pop.Ref()}, {viewPermissions, permissions.Ref()}} {
		var token int64
		if code := h.view.invoke(ev.slot, ev.callback, uintptr(unsafe.Pointer(&token))); code != 0 {
			h.fail("navigation policy", code)
			return
		}
	}
	script := combridge.New[scriptReady](h)
	defer script.Close()
	if code := h.view.invoke(viewBootstrap, uintptr(unsafe.Pointer(winText(windowScript(h.e)))), script.Ref()); code != 0 {
		h.fail("initialize", code)
	}
}
func (h *nativeWin) scriptReady(hr uint32) {
	if h.closing {
		return
	}
	if hr != 0 {
		h.fail("initialize script", hr)
		return
	}
	h.resize()
	h.controller.invoke(ctrlShow, 1)
	if code := h.view.invoke(viewNavigate, uintptr(unsafe.Pointer(winText(h.e.URL+"/")))); code != 0 {
		h.fail("open workspace", code)
		return
	}
	h.controller.invoke(ctrlFocus, 0)
}
func (h *nativeWin) beforeNavigation(a *winCOM) {
	target := a.uri()
	root := h.e.URL + "/"
	if target != root && !strings.HasPrefix(target, root+"#") && !strings.HasPrefix(target, "blob:"+root) {
		a.invoke(navCancel, 1)
	}
}
func (h *nativeWin) newWindow(a *winCOM) {
	a.invoke(newWindowHandled, 1)
	var clicked int32
	if a.invoke(newWindowUserInitiated, uintptr(unsafe.Pointer(&clicked))) != 0 || clicked == 0 {
		return
	}
	switch target := a.uri(); target {
	case "https://claude.ai/settings/usage", "https://chatgpt.com/codex/settings/usage",
		"https://developers.openai.com/codex/mcp/", "https://developers.openai.com/codex/app/", "https://claude.com/download",
		"https://github.com/bytexv/L-Bridge/releases", "https://code.claude.com/docs/en/setup", "https://developers.openai.com/codex/cli",
		"https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop":
		_ = openBrowser(target)
	}
}
func (h *nativeWin) permissionRequested(a *winCOM) {
	// Only a click in our own document may reach WebView2's microphone
	// permission prompt. The app never grants permission on the user's behalf.
	var kind, clicked int32
	if a.invoke(permissionKind, uintptr(unsafe.Pointer(&kind))) == 0 && kind == 1 &&
		a.invoke(permissionGesture, uintptr(unsafe.Pointer(&clicked))) == 0 && clicked != 0 &&
		strings.TrimSuffix(a.uri(), "/") == h.e.URL {
		return
	}
	a.invoke(permissionState, 2)
}
func (h *nativeWin) resize() {
	var rc winRect
	if ok, _, _ := winClient.Call(h.hwnd, uintptr(unsafe.Pointer(&rc))); ok != 0 && h.controller != nil {
		h.controller.invoke(ctrlBounds, uintptr(unsafe.Pointer(&rc)))
	}
}
func (h *nativeWin) procedure(hwnd uintptr, msg uint32, w, l uintptr) uintptr {
	switch msg {
	case 0x10: // WM_CLOSE
		if !h.closing {
			h.closing = true
			if h.controller != nil {
				h.controller.invoke(ctrlClose)
				if h.view != nil {
					h.view.invoke(comRelease)
					h.view = nil
				}
				h.controller.invoke(comRelease)
				h.controller = nil
			}
			winUser.NewProc("DestroyWindow").Call(hwnd)
		}
		return 0
	case 2: // WM_DESTROY
		winUser.NewProc("PostQuitMessage").Call(0)
		return 0
	case 5: // WM_SIZE
		if h.controller != nil && !h.closing {
			if w == 1 {
				h.controller.invoke(ctrlShow, 0)
			} else {
				h.resize()
				h.controller.invoke(ctrlShow, 1)
			}
		}
		return 0
	case 3: // WM_MOVE
		if h.controller != nil && !h.closing {
			h.controller.invoke(ctrlPosition)
		}
	case 7: // WM_SETFOCUS
		if h.controller != nil && !h.closing {
			h.controller.invoke(ctrlFocus, 0)
		}
	}
	result, _, _ := winDefault.Call(hwnd, uintptr(msg), w, l)
	return result
}

func openDesktop(e Endpoint, dir string) error {
	if err := validateEndpoint(e); err != nil {
		return err
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err != nil && !errors.Is(err, syscall.Errno(1)) {
		return fmt.Errorf("initialize the desktop window: %w", err)
	}
	defer windows.CoUninitialize()
	registerViewHandlers()
	// Separate transient user data keeps the embedded page out of the
	// user's regular Edge profile. WebView2 can hold a file briefly on exit.
	cache, err := os.MkdirTemp("", "LBridge-Window-*")
	if err != nil {
		return errors.New("could not create a private temporary window folder")
	}
	defer func() {
		for i := 0; i < 15; i++ {
			if os.RemoveAll(cache) == nil {
				return
			}
			time.Sleep(100 * time.Millisecond)
		}
	}()
	if proc := winUser.NewProc("SetProcessDpiAwarenessContext"); proc.Find() == nil {
		proc.Call(^uintptr(3))
	}
	h := &nativeWin{e: e}
	instance, _, _ := windows.NewLazySystemDLL("kernel32.dll").NewProc("GetModuleHandleW").Call(0)
	cursor, _, _ := winUser.NewProc("LoadCursorW").Call(0, 32512)
	icon, _, _ := winUser.NewProc("LoadIconW").Call(instance, 1)
	class := winClass{procedure: windows.NewCallback(h.procedure), instance: instance, icon: icon, cursor: cursor, background: 6, name: winText("LBridgeWorkspace")}
	if atom, _, er := winUser.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&class))); atom == 0 {
		return fmt.Errorf("create L-Bridge window class: %w", er)
	}
	var area winRect
	if ok, _, _ := winUser.NewProc("SystemParametersInfoW").Call(0x30, 0, uintptr(unsafe.Pointer(&area)), 0); ok == 0 {
		area = winRect{0, 0, 1250, 800}
	}
	dpi := uintptr(96)
	if proc := winUser.NewProc("GetDpiForSystem"); proc.Find() == nil {
		dpi, _, _ = proc.Call()
	}
	width := min(int32(1240*dpi/96), (area.right-area.left)*93/100)
	height := min(int32(860*dpi/96), (area.bottom-area.top)*94/100)
	title, extra := "L-Bridge", uintptr(0)
	x, y := area.left+(area.right-area.left-width)/2, area.top+(area.bottom-area.top-height)/2
	if spcGoal != "" {
		title, extra = "SPC · Speak to Change", 8 // WS_EX_TOPMOST
		width = min(width, int32(480*dpi/96))
		height = min(height, int32(780*dpi/96))
		x, y = area.right-width-max(1, (area.right-area.left-width)/30), area.top+(area.bottom-area.top-height)/3
	}
	h.hwnd, _, err = winUser.NewProc("CreateWindowExW").Call(extra, uintptr(unsafe.Pointer(class.name)), uintptr(unsafe.Pointer(winText(title))), 0x00cf0000|0x02000000,
		uintptr(x), uintptr(y), uintptr(width), uintptr(height), 0, 0, instance, 0)
	if h.hwnd == 0 {
		return fmt.Errorf("create L-Bridge window: %w", err)
	}
	stop := watchWindow(e, dir, func() { winPost.Call(h.hwnd, 0x10, 0, 0) })
	defer stop()
	winUser.NewProc("ShowWindow").Call(h.hwnd, 5)
	winUser.NewProc("UpdateWindow").Call(h.hwnd)
	if err := webviewloader.CreateCoreWebView2EnvironmentWithOptions(h, webviewloader.WithUserDataFolder(cache)); err != nil {
		h.procedure(h.hwnd, 0x10, 0, 0)
		return errors.New("L-Bridge needs Microsoft Edge WebView2 Runtime. Install or repair Evergreen Runtime from https://developer.microsoft.com/microsoft-edge/webview2/ and reopen the app. For a browser window, explicitly run L-Bridge.exe --browser")
	}
	get := winUser.NewProc("GetMessageW")
	translate := winUser.NewProc("TranslateMessage")
	dispatch := winUser.NewProc("DispatchMessageW")
	for {
		var m winMessage
		result, _, er := get.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(result) == -1 {
			return fmt.Errorf("desktop message loop: %w", er)
		}
		if result == 0 {
			break
		}
		translate.Call(uintptr(unsafe.Pointer(&m)))
		dispatch.Call(uintptr(unsafe.Pointer(&m)))
	}
	runtime.KeepAlive(h)
	return h.err
}
