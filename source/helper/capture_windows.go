//go:build windows

package main

// WASAPI capture using only the standard library (raw COM vtables).
//
// Per-process loopback of Spotify (Windows 10 2004+/Windows 11): only
// Spotify's audio, unaffected by other apps or the system volume. There is
// deliberately no fallback to the whole output device: that would send every
// sound on the PC (calls, other apps) into Spotify's page. Without it, the
// extension's visualizer uses its synthesized signal instead.

import (
	"errors"
	"fmt"
	"log"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

var (
	ole32    = syscall.NewLazyDLL("ole32.dll")
	mmdevapi = syscall.NewLazyDLL("mmdevapi.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")

	procCoInitializeEx              = ole32.NewProc("CoInitializeEx")
	procCoUninitialize              = ole32.NewProc("CoUninitialize")
	procActivateAudioInterfaceAsync = mmdevapi.NewProc("ActivateAudioInterfaceAsync")
	procCreateEventW                = kernel32.NewProc("CreateEventW")
	procSetEvent                    = kernel32.NewProc("SetEvent")
	procOpenProcess                 = kernel32.NewProc("OpenProcess")
	procGetExitCodeProcess          = kernel32.NewProc("GetExitCodeProcess")
	procSetDefaultDllDirectories    = kernel32.NewProc("SetDefaultDllDirectories")
)

// hardenDLLSearch makes every later DLL load come from System32 only, so a
// planted mmdevapi.dll next to the exe is never loaded. kernel32 itself is a
// KnownDLL, always loaded from System32.
func hardenDLLSearch() {
	const loadLibrarySearchSystem32 = 0x800
	if r, _, err := procSetDefaultDllDirectories.Call(loadLibrarySearchSystem32); r == 0 {
		log.Printf("SetDefaultDllDirectories failed: %v", err)
	}
}

type GUID struct {
	Data1 uint32
	Data2 uint16
	Data3 uint16
	Data4 [8]byte
}

var (
	IID_IUnknown                                 = GUID{0x00000000, 0x0000, 0x0000, [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	IID_IAgileObject                             = GUID{0x94ea2b94, 0xe9cc, 0x49e0, [8]byte{0xc0, 0xff, 0xee, 0x64, 0xca, 0x8f, 0x5b, 0x90}}
	IID_IActivateAudioInterfaceCompletionHandler = GUID{0x41D949AB, 0x9862, 0x444A, [8]byte{0x80, 0xF6, 0xC2, 0x61, 0x33, 0x4D, 0xA5, 0xEB}}
	IID_IAudioClient                             = GUID{0x1CB9AD4C, 0xDBFA, 0x4c32, [8]byte{0xB1, 0x78, 0xC2, 0xF5, 0x68, 0xA7, 0x03, 0xB2}}
	IID_IAudioCaptureClient                      = GUID{0xC8ADBD64, 0xE71E, 0x48a0, [8]byte{0xA4, 0xDE, 0x18, 0x5C, 0x39, 0x5C, 0xD3, 0x17}}
)

const (
	COINIT_MULTITHREADED = 0x0

	AUDCLNT_SHAREMODE_SHARED           = 0
	AUDCLNT_STREAMFLAGS_LOOPBACK       = 0x00020000
	AUDCLNT_STREAMFLAGS_EVENTCALLBACK  = 0x00040000
	AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000
	AUDCLNT_BUFFERFLAGS_SILENT         = 0x2

	AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK      = 1
	PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE = 0

	VT_BLOB = 65

	WAVE_FORMAT_PCM = 1

	WAIT_OBJECT_0                     = 0
	STILL_ACTIVE                      = 259
	PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

	captureRate = 44100
)

type WAVEFORMATEX struct {
	FormatTag      uint16
	Channels       uint16
	SamplesPerSec  uint32
	AvgBytesPerSec uint32
	BlockAlign     uint16
	BitsPerSample  uint16
	CbSize         uint16
}

type propVariantBlob struct {
	vt         uint16
	r1, r2, r3 uint16
	cbSize     uint32
	_          uint32
	pBlobData  uintptr
}

type activationParams struct {
	ActivationType      uint32
	TargetProcessId     uint32
	ProcessLoopbackMode uint32
}

// ------------------------------------------------------------ com helpers

func comCall(obj uintptr, method int, args ...uintptr) uintptr {
	vtbl := *(*uintptr)(unsafe.Pointer(obj))
	fn := *(*uintptr)(unsafe.Pointer(vtbl + uintptr(method)*unsafe.Sizeof(uintptr(0))))
	all := append([]uintptr{obj}, args...)
	r, _, _ := syscall.SyscallN(fn, all...)
	return r
}

func release(obj uintptr) {
	if obj != 0 {
		comCall(obj, 2)
	}
}

func failed(hr uintptr) bool { return int32(hr) < 0 }

func hrErr(what string, hr uintptr) error {
	return fmt.Errorf("%s failed: HRESULT 0x%08X", what, uint32(hr))
}

func guidEq(a, b *GUID) bool { return *a == *b }

// --------------------------------------- completion handler (Go-implemented COM object)

type completionHandler struct {
	vtbl  *completionVtbl
	refs  int32
	event uintptr
}

type completionVtbl struct {
	QueryInterface    uintptr
	AddRef            uintptr
	Release           uintptr
	ActivateCompleted uintptr
}

var (
	handlerVtbl = &completionVtbl{
		QueryInterface: syscall.NewCallback(func(this, riid, ppv uintptr) uintptr {
			id := (*GUID)(unsafe.Pointer(riid))
			if guidEq(id, &IID_IUnknown) || guidEq(id, &IID_IAgileObject) || guidEq(id, &IID_IActivateAudioInterfaceCompletionHandler) {
				*(*uintptr)(unsafe.Pointer(ppv)) = this
				atomic.AddInt32(&(*completionHandler)(unsafe.Pointer(this)).refs, 1)
				return 0 // S_OK
			}
			*(*uintptr)(unsafe.Pointer(ppv)) = 0
			return 0x80004002 // E_NOINTERFACE
		}),
		AddRef: syscall.NewCallback(func(this uintptr) uintptr {
			return uintptr(atomic.AddInt32(&(*completionHandler)(unsafe.Pointer(this)).refs, 1))
		}),
		Release: syscall.NewCallback(func(this uintptr) uintptr {
			return uintptr(atomic.AddInt32(&(*completionHandler)(unsafe.Pointer(this)).refs, -1))
		}),
		ActivateCompleted: syscall.NewCallback(func(this, op uintptr) uintptr {
			h := (*completionHandler)(unsafe.Pointer(this))
			procSetEvent.Call(h.event)
			return 0
		}),
	}
	// Keeps handlers reachable while COM holds raw pointers to them. A sync.Map:
	// a stopping capture can overlap a new one for a few seconds.
	liveHandlers sync.Map
)

// --------------------------------------------------------------- capture

type capturer struct {
	client  uintptr // IAudioClient
	capture uintptr // IAudioCaptureClient
	event   syscall.Handle
	format  WAVEFORMATEX
	mode    string
}

func (c *capturer) close() {
	if c.client != 0 {
		comCall(c.client, 11) // Stop
	}
	release(c.capture)
	release(c.client)
	if c.event != 0 {
		syscall.CloseHandle(c.event)
	}
}

func newEvent() (syscall.Handle, error) {
	h, _, err := procCreateEventW.Call(0, 0, 0, 0)
	if h == 0 {
		return 0, err
	}
	return syscall.Handle(h), nil
}

func activateProcessLoopback(pid uint32) (uintptr, error) {
	if err := procActivateAudioInterfaceAsync.Find(); err != nil {
		return 0, err
	}
	params := &activationParams{
		ActivationType:      AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
		TargetProcessId:     pid,
		ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
	}
	pv := &propVariantBlob{vt: VT_BLOB, cbSize: uint32(unsafe.Sizeof(*params)), pBlobData: uintptr(unsafe.Pointer(params))}
	ev, err := newEvent()
	if err != nil {
		return 0, err
	}
	h := &completionHandler{vtbl: handlerVtbl, refs: 1, event: uintptr(ev)}
	liveHandlers.Store(h, struct{}{})

	path, _ := syscall.UTF16PtrFromString(`VAD\Process_Loopback`)
	var op uintptr
	hr, _, _ := procActivateAudioInterfaceAsync.Call(
		uintptr(unsafe.Pointer(path)),
		uintptr(unsafe.Pointer(&IID_IAudioClient)),
		uintptr(unsafe.Pointer(pv)),
		uintptr(unsafe.Pointer(h)),
		uintptr(unsafe.Pointer(&op)),
	)
	if failed(hr) {
		liveHandlers.Delete(h)
		syscall.CloseHandle(ev)
		return 0, hrErr("ActivateAudioInterfaceAsync", hr)
	}
	completed := false
	// Runs after release(op) below, which drops op's own reference to h.
	defer func() {
		if completed {
			liveHandlers.Delete(h)
			syscall.CloseHandle(ev)
		}
	}()
	defer release(op)
	if w, _ := syscall.WaitForSingleObject(ev, 5000); w != WAIT_OBJECT_0 {
		// COM may still call h later: keep h and its event alive (rare, tiny leak)
		// rather than let it touch freed memory or a reused handle.
		return 0, errors.New("process loopback activation timed out")
	}
	completed = true
	runtime.KeepAlive(params)
	runtime.KeepAlive(pv)
	var activateHr uintptr
	var unk uintptr
	if hr := comCall(op, 3, uintptr(unsafe.Pointer(&activateHr)), uintptr(unsafe.Pointer(&unk))); failed(hr) {
		return 0, hrErr("GetActivateResult", hr)
	}
	if failed(activateHr) {
		release(unk)
		return 0, hrErr("process loopback activation", activateHr)
	}
	return unk, nil // IAudioClient
}

// initCapture initialises an activated IAudioClient for event-driven loopback
// in `format`, which must be 16-bit PCM (the only format drain converts).
func initCapture(client uintptr, format *WAVEFORMATEX, mode string) (*capturer, error) {
	c := &capturer{client: client, mode: mode, format: *format}
	ev, err := newEvent()
	if err != nil {
		release(client)
		return nil, err
	}
	c.event = ev
	// Same flags as Microsoft's ApplicationLoopback sample.
	flags := uintptr(AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM)
	const bufferDuration = 200 * 10000 // 200 ms in 100-ns units
	if hr := comCall(client, 3, AUDCLNT_SHAREMODE_SHARED, flags, bufferDuration, 0, uintptr(unsafe.Pointer(format)), 0); failed(hr) {
		c.close()
		return nil, hrErr("IAudioClient.Initialize", hr)
	}
	if hr := comCall(client, 13, uintptr(ev)); failed(hr) { // SetEventHandle
		c.close()
		return nil, hrErr("SetEventHandle", hr)
	}
	if hr := comCall(client, 14, uintptr(unsafe.Pointer(&IID_IAudioCaptureClient)), uintptr(unsafe.Pointer(&c.capture))); failed(hr) {
		c.close()
		return nil, hrErr("GetService(IAudioCaptureClient)", hr)
	}
	if hr := comCall(client, 10); failed(hr) { // Start
		c.close()
		return nil, hrErr("IAudioClient.Start", hr)
	}
	return c, nil
}

// drain reads every available packet and returns mono int16 samples.
func (c *capturer) drain(out []int16) ([]int16, error) {
	ch := int(c.format.Channels)
	if ch < 1 {
		ch = 1
	}
	for {
		var packet uint32
		if hr := comCall(c.capture, 5, uintptr(unsafe.Pointer(&packet))); failed(hr) { // GetNextPacketSize
			return out, hrErr("GetNextPacketSize", hr)
		}
		if packet == 0 {
			return out, nil
		}
		var data uintptr
		var frames uint32
		var flags uint32
		if hr := comCall(c.capture, 3, uintptr(unsafe.Pointer(&data)), uintptr(unsafe.Pointer(&frames)), uintptr(unsafe.Pointer(&flags)), 0, 0); failed(hr) {
			return out, hrErr("GetBuffer", hr)
		}
		n := int(frames)
		if flags&AUDCLNT_BUFFERFLAGS_SILENT != 0 || data == 0 {
			for i := 0; i < n; i++ {
				out = append(out, 0)
			}
		} else {
			src := unsafe.Slice((*int16)(unsafe.Pointer(data)), n*ch)
			for i := 0; i < n; i++ {
				var sum int32
				for k := 0; k < ch; k++ {
					sum += int32(src[i*ch+k])
				}
				out = append(out, int16(sum/int32(ch)))
			}
		}
		if hr := comCall(c.capture, 4, uintptr(frames)); failed(hr) { // ReleaseBuffer
			return out, hrErr("ReleaseBuffer", hr)
		}
	}
}

// ------------------------------------------------------------ processes

func spotifyRootPID() uint32 {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return 0
	}
	defer syscall.CloseHandle(snap)
	type proc struct{ pid, ppid uint32 }
	var spot []proc
	var e syscall.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = syscall.Process32First(snap, &e); err == nil; err = syscall.Process32Next(snap, &e) {
		name := syscall.UTF16ToString(e.ExeFile[:])
		if strings.EqualFold(name, "Spotify.exe") {
			spot = append(spot, proc{e.ProcessID, e.ParentProcessID})
		}
	}
	isSpot := map[uint32]bool{}
	for _, p := range spot {
		isSpot[p.pid] = true
	}
	for _, p := range spot {
		if !isSpot[p.ppid] {
			return p.pid // the root of the Spotify process tree
		}
	}
	return 0
}

func processAlive(pid uint32) bool {
	h, _, _ := procOpenProcess.Call(PROCESS_QUERY_LIMITED_INFORMATION, 0, uintptr(pid))
	if h == 0 {
		return false
	}
	defer syscall.CloseHandle(syscall.Handle(h))
	var code uint32
	r, _, _ := procGetExitCodeProcess.Call(h, uintptr(unsafe.Pointer(&code)))
	return r != 0 && code == STILL_ACTIVE
}

// ------------------------------------------------------------- the loop

func captureLoop(stop <-chan struct{}, emit func([]int16)) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if hr, _, _ := procCoInitializeEx.Call(0, COINIT_MULTITHREADED); failed(hr) {
		log.Printf("CoInitializeEx failed: 0x%08X", uint32(hr))
		return
	}
	defer procCoUninitialize.Call()

	ch := &chunker{emit: emit}
	retry := 2 * time.Second
	lastErr := ""
	for {
		select {
		case <-stop:
			return
		default:
		}
		pid := spotifyRootPID()
		var c *capturer
		if pid != 0 {
			client, err := activateProcessLoopback(pid)
			if err == nil {
				f := WAVEFORMATEX{FormatTag: WAVE_FORMAT_PCM, Channels: 2, SamplesPerSec: captureRate, BitsPerSample: 16, BlockAlign: 4, AvgBytesPerSec: captureRate * 4}
				c, err = initCapture(client, &f, fmt.Sprintf("Spotify process %d", pid))
			}
			if err != nil {
				if msg := err.Error(); msg != lastErr { // don't repeat the same failure every retry
					log.Printf("Spotify capture unavailable (%v); retrying", err)
					lastErr = msg
				}
			}
		}
		if c == nil {
			// Spotify not running, or its capture failed (old Windows, no audio
			// device): wait and retry. Never fall back to the whole PC's audio.
			if waitStop(stop, retry) {
				return
			}
			if pid != 0 {
				retry = min(2*retry, 30*time.Second)
			}
			continue
		}
		retry, lastErr = 2*time.Second, ""
		log.Printf("capturing from %s (%d Hz, %d ch, %d-bit)", c.mode, c.format.SamplesPerSec, c.format.Channels, c.format.BitsPerSample)
		lastCheck := time.Now()
		buf := make([]int16, 0, 4096)
	run:
		for {
			select {
			case <-stop:
				c.close()
				return
			default:
			}
			syscall.WaitForSingleObject(c.event, 100)
			var err error
			buf, err = c.drain(buf[:0])
			if len(buf) > 0 {
				ch.push(buf)
			}
			if err != nil {
				log.Printf("capture error: %v; restarting", err)
				break run
			}
			if time.Since(lastCheck) > 2*time.Second {
				lastCheck = time.Now()
				if !processAlive(pid) {
					log.Printf("Spotify process %d exited; re-scanning", pid)
					break run
				}
			}
		}
		c.close()
		if waitStop(stop, 500*time.Millisecond) {
			return
		}
	}
}

func waitStop(stop <-chan struct{}, d time.Duration) bool {
	select {
	case <-stop:
		return true
	case <-time.After(d):
		return false
	}
}
