//go:build windows

package main

// WASAPI capture using only the standard library (raw COM vtables).
//
// Preferred: per-process loopback of Spotify (Windows 10 2004+/Windows 11):
// only Spotify's audio, unaffected by other apps or the system volume.
// Fallback: loopback of the default output device (all PC audio).

import (
	"errors"
	"fmt"
	"log"
	"os"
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
	procCoCreateInstance            = ole32.NewProc("CoCreateInstance")
	procCoTaskMemFree               = ole32.NewProc("CoTaskMemFree")
	procActivateAudioInterfaceAsync = mmdevapi.NewProc("ActivateAudioInterfaceAsync")
	procCreateEventW                = kernel32.NewProc("CreateEventW")
	procSetEvent                    = kernel32.NewProc("SetEvent")
	procOpenProcess                 = kernel32.NewProc("OpenProcess")
	procGetExitCodeProcess          = kernel32.NewProc("GetExitCodeProcess")
)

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
	CLSID_MMDeviceEnumerator                     = GUID{0xBCDE0395, 0xE52F, 0x467C, [8]byte{0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E}}
	IID_IMMDeviceEnumerator                      = GUID{0xA95664D2, 0x9614, 0x4F35, [8]byte{0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6}}
	KSDATAFORMAT_SUBTYPE_IEEE_FLOAT              = GUID{0x00000003, 0x0000, 0x0010, [8]byte{0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71}}
	KSDATAFORMAT_SUBTYPE_PCM                     = GUID{0x00000001, 0x0000, 0x0010, [8]byte{0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71}}
)

const (
	COINIT_MULTITHREADED = 0x0
	CLSCTX_ALL           = 0x17

	AUDCLNT_SHAREMODE_SHARED           = 0
	AUDCLNT_STREAMFLAGS_LOOPBACK       = 0x00020000
	AUDCLNT_STREAMFLAGS_EVENTCALLBACK  = 0x00040000
	AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000
	AUDCLNT_BUFFERFLAGS_SILENT         = 0x2

	AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK      = 1
	PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE = 0

	VT_BLOB = 65

	eRender  = 0
	eConsole = 0

	WAVE_FORMAT_PCM        = 1
	WAVE_FORMAT_IEEE_FLOAT = 3
	WAVE_FORMAT_EXTENSIBLE = 0xFFFE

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
	isFloat bool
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

func activateDefaultRender() (uintptr, error) {
	var enum uintptr
	hr, _, _ := procCoCreateInstance.Call(
		uintptr(unsafe.Pointer(&CLSID_MMDeviceEnumerator)), 0, CLSCTX_ALL,
		uintptr(unsafe.Pointer(&IID_IMMDeviceEnumerator)), uintptr(unsafe.Pointer(&enum)))
	if failed(hr) {
		return 0, hrErr("CoCreateInstance(MMDeviceEnumerator)", hr)
	}
	defer release(enum)
	var dev uintptr
	if hr := comCall(enum, 4, eRender, eConsole, uintptr(unsafe.Pointer(&dev))); failed(hr) {
		return 0, hrErr("GetDefaultAudioEndpoint", hr)
	}
	defer release(dev)
	var client uintptr
	if hr := comCall(dev, 3, uintptr(unsafe.Pointer(&IID_IAudioClient)), CLSCTX_ALL, 0, uintptr(unsafe.Pointer(&client))); failed(hr) {
		return 0, hrErr("IMMDevice.Activate", hr)
	}
	return client, nil
}

// initCapture initialises an activated IAudioClient for event-driven loopback.
func initCapture(client uintptr, format *WAVEFORMATEX, mode string) (*capturer, error) {
	c := &capturer{client: client, mode: mode}
	ev, err := newEvent()
	if err != nil {
		release(client)
		return nil, err
	}
	c.event = ev
	flags := uintptr(AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK)
	var fmtPtr uintptr
	if format != nil {
		// Same flags as Microsoft's ApplicationLoopback sample.
		flags |= AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
		c.format = *format
		fmtPtr = uintptr(unsafe.Pointer(format))
	} else {
		var mix uintptr
		if hr := comCall(client, 8, uintptr(unsafe.Pointer(&mix))); failed(hr) { // GetMixFormat
			c.close()
			return nil, hrErr("GetMixFormat", hr)
		}
		defer procCoTaskMemFree.Call(mix)
		// WAVEFORMATEX is byte-packed in C (18 bytes), so read fields by offset
		// rather than through a Go struct (which would be padded).
		u16 := func(off uintptr) uint16 { return *(*uint16)(unsafe.Pointer(mix + off)) }
		u32 := func(off uintptr) uint32 { return *(*uint32)(unsafe.Pointer(mix + off)) }
		c.format = WAVEFORMATEX{
			FormatTag:      u16(0),
			Channels:       u16(2),
			SamplesPerSec:  u32(4),
			AvgBytesPerSec: u32(8),
			BlockAlign:     u16(12),
			BitsPerSample:  u16(14),
			CbSize:         u16(16),
		}
		switch c.format.FormatTag {
		case WAVE_FORMAT_IEEE_FLOAT:
			c.isFloat = true
		case WAVE_FORMAT_EXTENSIBLE:
			// WAVEFORMATEXTENSIBLE: Format(18) Samples(2) ChannelMask(4) SubFormat(16) -> SubFormat at 24.
			if c.format.CbSize >= 22 {
				sub := (*GUID)(unsafe.Pointer(mix + 24))
				c.isFloat = guidEq(sub, &KSDATAFORMAT_SUBTYPE_IEEE_FLOAT)
			}
		}
		fmtPtr = mix
	}
	const bufferDuration = 200 * 10000 // 200 ms in 100-ns units
	if hr := comCall(client, 3, AUDCLNT_SHAREMODE_SHARED, flags, bufferDuration, 0, fmtPtr, 0); failed(hr) {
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
	bits := int(c.format.BitsPerSample)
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
		} else if c.isFloat && bits == 32 {
			src := unsafe.Slice((*float32)(unsafe.Pointer(data)), n*ch)
			for i := 0; i < n; i++ {
				var sum float32
				for k := 0; k < ch; k++ {
					sum += src[i*ch+k]
				}
				v := sum / float32(ch)
				if v > 1 {
					v = 1
				} else if v < -1 {
					v = -1
				}
				out = append(out, int16(v*32767))
			}
		} else if bits == 16 {
			src := unsafe.Slice((*int16)(unsafe.Pointer(data)), n*ch)
			for i := 0; i < n; i++ {
				var sum int32
				for k := 0; k < ch; k++ {
					sum += int32(src[i*ch+k])
				}
				out = append(out, int16(sum/int32(ch)))
			}
		} else if bits == 32 { // 32-bit integer PCM
			src := unsafe.Slice((*int32)(unsafe.Pointer(data)), n*ch)
			for i := 0; i < n; i++ {
				var sum int64
				for k := 0; k < ch; k++ {
					sum += int64(src[i*ch+k])
				}
				out = append(out, int16((sum/int64(ch))>>16))
			}
		} else {
			for i := 0; i < n; i++ {
				out = append(out, 0)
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
	processLoopbackBroken := false
	for {
		select {
		case <-stop:
			return
		default:
		}
		pid := spotifyRootPID()
		var c *capturer
		if pid != 0 && !processLoopbackBroken {
			client, err := activateProcessLoopback(pid)
			if err == nil {
				f := WAVEFORMATEX{FormatTag: WAVE_FORMAT_PCM, Channels: 2, SamplesPerSec: captureRate, BitsPerSample: 16, BlockAlign: 4, AvgBytesPerSec: captureRate * 4}
				c, err = initCapture(client, &f, fmt.Sprintf("Spotify process %d", pid))
			}
			if err != nil {
				log.Printf("per-process capture unavailable (%v); falling back to system output", err)
				processLoopbackBroken = true
			}
		}
		if c == nil && (pid != 0 || processLoopbackBroken) {
			client, err := activateDefaultRender()
			if err == nil {
				c, err = initCapture(client, nil, "default output device")
			}
			if err != nil {
				log.Printf("system loopback failed: %v", err)
			}
		}
		if c == nil {
			// Spotify not running (or no audio device): wait and retry.
			if waitStop(stop, 2*time.Second) {
				return
			}
			continue
		}
		log.Printf("capturing from %s (%d Hz, %d ch, %d-bit, float=%v)", c.mode, c.format.SamplesPerSec, c.format.Channels, c.format.BitsPerSample, c.isFloat)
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
				if pid != 0 && !processAlive(pid) {
					log.Printf("Spotify process %d exited; re-scanning", pid)
					break run
				}
				if pid == 0 && spotifyRootPID() != 0 && !processLoopbackBroken {
					break run // Spotify started: switch to per-process capture
				}
			}
		}
		c.close()
		if waitStop(stop, 500*time.Millisecond) {
			return
		}
	}
}

// watchSpotify exits the helper once Spotify has been closed: checked every
// 3 s, after a 15 s grace period, and only after two misses in a row so a
// Spotify restart/update doesn't kill it.
func watchSpotify() {
	time.Sleep(15 * time.Second)
	missing := 0
	for {
		if spotifyRootPID() == 0 {
			missing++
		} else {
			missing = 0
		}
		if missing >= 2 {
			log.Printf("Spotify is closed; exiting")
			os.Exit(0)
		}
		time.Sleep(3 * time.Second)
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
