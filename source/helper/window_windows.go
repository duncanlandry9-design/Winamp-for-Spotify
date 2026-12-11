//go:build windows

package main

// Chromium keeps Picture-in-Picture windows "always on top". When the player
// asks for a normal window, this clears the topmost flag on the Winamp window
// (and keeps clearing it, since Chromium may set it again), so it behaves like
// any other app: in front when you use it, behind other windows when you don't.

import (
	"log"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	procEnumWindows              = user32.NewProc("EnumWindows")
	procGetWindowThreadProcessId = user32.NewProc("GetWindowThreadProcessId")
	procGetWindowTextW           = user32.NewProc("GetWindowTextW")
	procGetClassNameW            = user32.NewProc("GetClassNameW")
	procIsWindowVisible          = user32.NewProc("IsWindowVisible")
	procGetWindowLongPtrW        = user32.NewProc("GetWindowLongPtrW")
	procSetWindowPos             = user32.NewProc("SetWindowPos")
)

const (
	gwlExStyle       = ^uintptr(19) // -20
	wsExTopmost      = 0x00000008
	wsExToolWindow   = 0x00000080
	swpNoSize        = 0x0001
	swpNoMove        = 0x0002
	swpNoActivate    = 0x0010
	swpNoOwnerZOrder = 0x0200
)

var (
	hwndTopmost   = ^uintptr(0) // -1
	hwndNoTopmost = ^uintptr(1) // -2
)

type windowPrefs struct {
	mu      sync.Mutex
	onTop   bool
	title   string
	active  bool
	running bool
}

var winPrefs windowPrefs

func setPlayerWindow(_ *client, onTop bool, title string) {
	winPrefs.mu.Lock()
	winPrefs.onTop = onTop
	if title != "" {
		winPrefs.title = title
	}
	winPrefs.active = true
	start := !winPrefs.running
	winPrefs.running = true
	winPrefs.mu.Unlock()
	log.Printf("player window: always on top = %v", onTop)
	applyPlayerWindow()
	if start {
		go windowLoop()
	}
}

// clearPlayerWindow stops managing the window once the player disconnects.
func clearPlayerWindow() {
	winPrefs.mu.Lock()
	winPrefs.active = false
	winPrefs.mu.Unlock()
}

func windowLoop() {
	for {
		time.Sleep(400 * time.Millisecond)
		winPrefs.mu.Lock()
		active := winPrefs.active
		if !active {
			winPrefs.running = false
		}
		winPrefs.mu.Unlock()
		if !active {
			return
		}
		applyPlayerWindow()
	}
}

func applyPlayerWindow() {
	winPrefs.mu.Lock()
	onTop, title := winPrefs.onTop, winPrefs.title
	winPrefs.mu.Unlock()
	hwnd := findPlayerWindow(title)
	if hwnd == 0 {
		return
	}
	ex, _, _ := procGetWindowLongPtrW.Call(hwnd, gwlExStyle)
	isTop := ex&wsExTopmost != 0
	if isTop == onTop {
		return
	}
	after := hwndNoTopmost
	if onTop {
		after = hwndTopmost
	}
	procSetWindowPos.Call(hwnd, after, 0, 0, 0, 0, swpNoMove|swpNoSize|swpNoActivate|swpNoOwnerZOrder)
}

func spotifyPIDs() map[uint32]bool {
	out := map[uint32]bool{}
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return out
	}
	defer syscall.CloseHandle(snap)
	var e syscall.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = syscall.Process32First(snap, &e); err == nil; err = syscall.Process32Next(snap, &e) {
		if strings.EqualFold(syscall.UTF16ToString(e.ExeFile[:]), "Spotify.exe") {
			out[e.ProcessID] = true
		}
	}
	return out
}

var (
	enumMu     sync.Mutex
	enumPIDs   map[uint32]bool
	enumTitle  string
	enumByName uintptr // title is exactly the player's
	enumByPart uintptr // title contains it (a song named "...Winamp..." can match the main window)
	enumByTop  uintptr
	enumCB     = syscall.NewCallback(func(hwnd, _ uintptr) uintptr {
		if v, _, _ := procIsWindowVisible.Call(hwnd); v == 0 {
			return 1
		}
		var pid uint32
		procGetWindowThreadProcessId.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
		if !enumPIDs[pid] {
			return 1
		}
		var cls [64]uint16
		procGetClassNameW.Call(hwnd, uintptr(unsafe.Pointer(&cls[0])), uintptr(len(cls)))
		if !strings.HasPrefix(syscall.UTF16ToString(cls[:]), "Chrome_WidgetWin") {
			return 1
		}
		ex, _, _ := procGetWindowLongPtrW.Call(hwnd, gwlExStyle)
		if ex&wsExToolWindow != 0 {
			return 1
		}
		var buf [256]uint16
		procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
		title := syscall.UTF16ToString(buf[:])
		if enumTitle != "" && title == enumTitle && enumByName == 0 {
			enumByName = hwnd
		} else if enumTitle != "" && strings.Contains(title, enumTitle) && enumByPart == 0 {
			enumByPart = hwnd
		}
		if ex&wsExTopmost != 0 && enumByTop == 0 {
			enumByTop = hwnd
		}
		return 1
	})
)

// findPlayerWindow returns the Winamp player's window: a Spotify window titled
// exactly like the player, else one whose title contains it, else Spotify's
// (only) topmost window, which is the Picture-in-Picture window.
func findPlayerWindow(title string) uintptr {
	enumMu.Lock()
	defer enumMu.Unlock()
	enumPIDs = spotifyPIDs()
	if len(enumPIDs) == 0 {
		return 0
	}
	enumTitle, enumByName, enumByPart, enumByTop = title, 0, 0, 0
	procEnumWindows.Call(enumCB, 0)
	for _, h := range []uintptr{enumByName, enumByPart} {
		if h != 0 {
			return h
		}
	}
	return enumByTop
}
