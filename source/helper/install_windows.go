//go:build windows

package main

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

var (
	advapi32            = syscall.NewLazyDLL("advapi32.dll")
	user32              = syscall.NewLazyDLL("user32.dll")
	procRegCreateKeyExW = advapi32.NewProc("RegCreateKeyExW")
	procRegSetValueExW  = advapi32.NewProc("RegSetValueExW")
	procRegDeleteValueW = advapi32.NewProc("RegDeleteValueW")
	procRegDeleteTreeW  = advapi32.NewProc("RegDeleteTreeW")
	procRegCloseKey     = advapi32.NewProc("RegCloseKey")
	procMessageBoxW     = user32.NewProc("MessageBoxW")
)

const (
	hkeyCurrentUser = 0x80000001
	keyWrite        = 0x20006
	regSZ           = 1
	runKey          = `Software\Microsoft\Windows\CurrentVersion\Run`
	runValue        = "WinampVisHelper"
	protoKey        = `Software\Classes\winampvis`
	mbOK            = 0x0
	mbIconInfo      = 0x40
	mbIconError     = 0x10
)

func msg(text string, isErr bool) {
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString("Winamp for Spotify - visualizer helper")
	icon := uintptr(mbIconInfo)
	if isErr {
		icon = mbIconError
	}
	procMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), mbOK|icon)
}

func createKey(path string) (uintptr, error) {
	var key uintptr
	sub, _ := syscall.UTF16PtrFromString(path)
	r, _, _ := procRegCreateKeyExW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(sub)), 0, 0, 0, keyWrite, 0, uintptr(unsafe.Pointer(&key)), 0)
	if r != 0 {
		return 0, syscall.Errno(r)
	}
	return key, nil
}

// setString writes a REG_SZ value; name "" is the key's default value.
func setString(path, name, value string) error {
	key, err := createKey(path)
	if err != nil {
		return err
	}
	defer procRegCloseKey.Call(key)
	var namePtr *uint16
	if name != "" {
		namePtr, _ = syscall.UTF16PtrFromString(name)
	}
	data, _ := syscall.UTF16FromString(value)
	r, _, _ := procRegSetValueExW.Call(key, uintptr(unsafe.Pointer(namePtr)), 0, regSZ, uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)*2))
	if r != 0 {
		return syscall.Errno(r)
	}
	return nil
}

func deleteValue(path, name string) {
	key, err := createKey(path)
	if err != nil {
		return
	}
	defer procRegCloseKey.Call(key)
	n, _ := syscall.UTF16PtrFromString(name)
	procRegDeleteValueW.Call(key, uintptr(unsafe.Pointer(n)))
}

func deleteTree(path string) {
	p, _ := syscall.UTF16PtrFromString(path)
	procRegDeleteTreeW.Call(hkeyCurrentUser, uintptr(unsafe.Pointer(p)))
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".new"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	_ = os.Remove(dst)
	return os.Rename(tmp, dst)
}

func doInstall() {
	self, err := os.Executable()
	if err != nil {
		msg("Could not locate this program: "+err.Error(), true)
		return
	}
	dir := dataDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		msg("Could not create "+dir+": "+err.Error(), true)
		return
	}
	dst := filepath.Join(dir, "WinampVisHelper.exe")
	if !sameFile(self, dst) {
		if err := copyFile(self, dst); err != nil {
			msg("Could not copy the helper (is it running? close Spotify and try again):\n"+err.Error(), true)
			return
		}
	}
	// winampvis:// launcher: the Winamp player opens this link to start the helper.
	for _, kv := range [][3]string{
		{protoKey, "", "URL:Winamp for Spotify visualizer helper"},
		{protoKey, "URL Protocol", ""},
		{protoKey + `\shell\open\command`, "", `"` + dst + `" "%1"`},
	} {
		if err := setString(kv[0], kv[1], kv[2]); err != nil {
			msg("Could not register the winampvis:// launcher: "+err.Error(), true)
			return
		}
	}
	// Older versions started with Windows; that's no longer needed.
	deleteValue(runKey, runValue)

	started := ""
	if spotifyRootPID() != 0 {
		cmd := exec.Command(dst)
		if err := cmd.Start(); err == nil {
			_ = cmd.Process.Release()
			started = "\n\nSpotify is running, so the helper has been started now."
		}
	}
	msg(fmt.Sprintf("Installed.\n\nThe helper now starts when you open the Winamp player and exits when you close Spotify. It no longer starts with Windows.%s\n\nLocation: %s", started, dst), false)
}

func doUninstall() {
	deleteTree(protoKey)
	deleteValue(runKey, runValue)
	msg("Removed the visualizer helper's launcher and startup entry.\n\nYou can delete this folder:\n"+dataDir(), false)
}

func sameFile(a, b string) bool {
	fa, err1 := os.Stat(a)
	fb, err2 := os.Stat(b)
	return err1 == nil && err2 == nil && os.SameFile(fa, fb)
}
