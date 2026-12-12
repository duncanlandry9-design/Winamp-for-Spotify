// WinampVisHelper streams the audio Spotify is playing to the "Winamp for
// Spotify" extension so its visualizer can show the real signal.
//
// It serves a WebSocket on 127.0.0.1:47201 (loopback only). Audio is captured
// only while the player window is connected, so it costs nothing when idle.
// Frames are 16-bit signed little-endian mono PCM.
package main

import (
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	listenAddr       = "127.0.0.1:47201"
	wsGUID           = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
	frameTarget      = 1024 // samples per WebSocket message (~23 ms at 44.1 kHz)
	spotifyAppOrigin = "https://xpui.app.spotify.com"
	maxClients       = 4       // one player window needs one; more is a misbehaving client
	maxLogSize       = 1 << 20 // the log starts over past this, so it can't fill the disk
)

var anyOrigin = flag.Bool("any-origin", false, "accept WebSocket connections from any page (debugging only)")

// ---------------------------------------------------------------- hub

type client struct {
	ch chan []byte
}

type hub struct {
	mu      sync.Mutex
	clients map[*client]struct{}
	stop    chan struct{}
	done    chan struct{}
}

func newHub() *hub { return &hub{clients: map[*client]struct{}{}} }

// add registers c, or returns false when maxClients are already connected.
func (h *hub) add(c *client) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.clients) >= maxClients {
		return false
	}
	h.clients[c] = struct{}{}
	if len(h.clients) == 1 {
		h.stop = make(chan struct{})
		h.done = make(chan struct{})
		go func(stop <-chan struct{}, done chan<- struct{}) {
			defer close(done)
			captureLoop(stop, h.broadcast)
		}(h.stop, h.done)
		log.Printf("client connected: capture started")
	}
	return true
}

func (h *hub) remove(c *client) {
	h.mu.Lock()
	if _, ok := h.clients[c]; !ok {
		h.mu.Unlock()
		return
	}
	delete(h.clients, c)
	close(c.ch)
	var stop chan struct{}
	var done chan struct{}
	if len(h.clients) == 0 && h.stop != nil {
		stop, done = h.stop, h.done
		h.stop, h.done = nil, nil
	}
	h.mu.Unlock()
	if stop != nil {
		close(stop)
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			log.Printf("capture did not stop within 3s")
		}
		clearPlayerWindow()
		log.Printf("last client gone: capture stopped")
	}
}

// broadcast is called from the capture thread with mono int16 samples.
func (h *hub) broadcast(samples []int16) {
	if len(samples) == 0 {
		return
	}
	buf := make([]byte, len(samples)*2)
	for i, s := range samples {
		binary.LittleEndian.PutUint16(buf[i*2:], uint16(s))
	}
	h.mu.Lock()
	for c := range h.clients {
		select {
		case c.ch <- buf:
		default: // slow client: drop rather than build latency
		}
	}
	h.mu.Unlock()
}

// ------------------------------------------------------------ websocket

func originAllowed(origin string) bool {
	if *anyOrigin {
		return true
	}
	// Only Spotify's desktop app (its xpui page), not every spotify.com website.
	return origin == spotifyAppOrigin
}

func (h *hub) serveWS(w http.ResponseWriter, r *http.Request) {
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") || !headerHasToken(r.Header.Get("Connection"), "upgrade") {
		w.Header().Set("Content-Type", "text/plain")
		fmt.Fprintln(w, "WinampVisHelper is running.")
		return
	}
	origin := r.Header.Get("Origin")
	if !originAllowed(origin) {
		logRejection("rejected WebSocket from origin %q", origin)
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" || r.Header.Get("Sec-WebSocket-Version") != "13" {
		http.Error(w, "bad websocket request", http.StatusBadRequest)
		return
	}
	hj, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "hijack unsupported", http.StatusInternalServerError)
		return
	}
	c := &client{ch: make(chan []byte, 32)}
	if !h.add(c) {
		logRejection("rejected WebSocket from %q: %d clients already connected", origin, maxClients)
		http.Error(w, "too many clients", http.StatusServiceUnavailable)
		return
	}
	conn, rw, err := hj.Hijack()
	if err != nil {
		h.remove(c)
		return
	}
	sum := sha1.Sum([]byte(key + wsGUID))
	accept := base64.StdEncoding.EncodeToString(sum[:])
	resp := "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n"
	if _, err := rw.WriteString(resp); err != nil || rw.Flush() != nil {
		conn.Close()
		h.remove(c)
		return
	}
	log.Printf("WebSocket client from %s", origin)

	var once sync.Once
	closeAll := func() { once.Do(func() { conn.Close(); h.remove(c) }) }

	// Reader: handles ping/close; any read error ends the session.
	go func() {
		defer closeAll()
		for {
			op, payload, err := readFrame(rw.Reader)
			if err != nil {
				return
			}
			switch op {
			case 0x8: // close
				_ = writeFrame(conn, 0x8, nil)
				return
			case 0x9: // ping
				_ = writeFrame(conn, 0xA, payload)
			case 0x1: // text: window settings from the player
				var m struct {
					OnTop *bool  `json:"onTop"`
					Title string `json:"title"`
				}
				if json.Unmarshal(payload, &m) == nil && m.OnTop != nil {
					setPlayerWindow(c, *m.OnTop, m.Title)
				}
			}
		}
	}()
	// Writer.
	go func() {
		defer closeAll()
		for buf := range c.ch {
			conn.SetWriteDeadline(time.Now().Add(2 * time.Second))
			if err := writeFrame(conn, 0x2, buf); err != nil {
				return
			}
		}
	}()
}

var rejections struct {
	mu      sync.Mutex
	last    time.Time
	skipped int
}

// logRejection logs at most one refused connection a minute: any web page can
// try to connect over and over, and each attempt must not cost a log line.
func logRejection(format string, args ...any) {
	rejections.mu.Lock()
	defer rejections.mu.Unlock()
	if time.Since(rejections.last) < time.Minute {
		rejections.skipped++
		return
	}
	if rejections.skipped > 0 {
		log.Printf("(%d more refused connections not logged)", rejections.skipped)
	}
	rejections.last, rejections.skipped = time.Now(), 0
	log.Printf(format, args...)
}

func headerHasToken(v, token string) bool {
	for _, part := range strings.Split(v, ",") {
		if strings.EqualFold(strings.TrimSpace(part), token) {
			return true
		}
	}
	return false
}

func writeFrame(w io.Writer, opcode byte, payload []byte) error {
	n := len(payload)
	hdr := make([]byte, 0, 10)
	hdr = append(hdr, 0x80|opcode)
	switch {
	case n < 126:
		hdr = append(hdr, byte(n))
	case n <= 0xFFFF:
		hdr = append(hdr, 126, byte(n>>8), byte(n))
	default:
		hdr = append(hdr, 127)
		var b [8]byte
		binary.BigEndian.PutUint64(b[:], uint64(n))
		hdr = append(hdr, b[:]...)
	}
	if _, err := w.Write(append(hdr, payload...)); err != nil {
		return err
	}
	return nil
}

// readFrame reads one client frame. Clients must mask (RFC 6455 5.1), so an
// unmasked frame ends the connection. Fragmented messages are not expected
// from the extension; continuation frames are just consumed.
func readFrame(r io.Reader) (byte, []byte, error) {
	var h [2]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		return 0, nil, err
	}
	op := h[0] & 0x0F
	if h[1]&0x80 == 0 {
		return 0, nil, errors.New("unmasked client frame")
	}
	n := uint64(h[1] & 0x7F)
	switch n {
	case 126:
		var b [2]byte
		if _, err := io.ReadFull(r, b[:]); err != nil {
			return 0, nil, err
		}
		n = uint64(binary.BigEndian.Uint16(b[:]))
	case 127:
		var b [8]byte
		if _, err := io.ReadFull(r, b[:]); err != nil {
			return 0, nil, err
		}
		n = binary.BigEndian.Uint64(b[:])
	}
	if n > 1<<20 {
		return 0, nil, errors.New("frame too large")
	}
	var mask [4]byte
	if _, err := io.ReadFull(r, mask[:]); err != nil {
		return 0, nil, err
	}
	p := make([]byte, n)
	if _, err := io.ReadFull(r, p); err != nil {
		return 0, nil, err
	}
	for i := range p {
		p[i] ^= mask[i%4]
	}
	return op, p, nil
}

// --------------------------------------------------------------- framing

// chunker turns arbitrary-size captured blocks into ~frameTarget messages.
type chunker struct {
	buf  []int16
	emit func([]int16)
}

func (c *chunker) push(s []int16) {
	c.buf = append(c.buf, s...)
	for len(c.buf) >= frameTarget {
		out := make([]int16, frameTarget)
		copy(out, c.buf[:frameTarget])
		c.emit(out)
		c.buf = c.buf[frameTarget:]
	}
	if cap(c.buf) > 64*frameTarget { // keep memory bounded
		c.buf = append([]int16(nil), c.buf...)
	}
}

// ------------------------------------------------------------------ main

func dataDir() string {
	if d := os.Getenv("LOCALAPPDATA"); d != "" {
		return filepath.Join(d, "WinampForSpotify")
	}
	d, _ := os.UserCacheDir()
	return filepath.Join(d, "WinampForSpotify")
}

// cappedFile empties the log once it passes maxLogSize. The helper runs for
// weeks, so checking only at startup isn't enough. log.Logger serializes writes.
type cappedFile struct {
	path string
	f    *os.File
	size int64
}

func (c *cappedFile) Write(p []byte) (int, error) {
	if c.size+int64(len(p)) > maxLogSize {
		// Reopen empty: on Windows an O_APPEND handle has no right to Truncate.
		if nf, err := os.Create(c.path); err == nil {
			c.f.Close()
			c.f, c.size = nf, 0
		}
	}
	n, err := c.f.Write(p)
	c.size += int64(n)
	return n, err
}

func setupLog() {
	dir := dataDir()
	_ = os.MkdirAll(dir, 0o755)
	p := filepath.Join(dir, "helper.log")
	f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err == nil {
		cf := &cappedFile{path: p, f: f}
		if fi, err := f.Stat(); err == nil {
			cf.size = fi.Size()
		}
		log.SetOutput(io.MultiWriter(cf, os.Stderr))
	}
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)
}

func main() {
	install := flag.Bool("install", false, "copy to %LOCALAPPDATA%\\WinampForSpotify and start it with Windows")
	uninstall := flag.Bool("uninstall", false, "stop starting it with Windows")
	flag.Parse()
	hardenDLLSearch()

	if *install {
		doInstall()
		return
	}
	if *uninstall {
		doUninstall()
		return
	}

	setupLog()
	ln, err := net.Listen("tcp", listenAddr)
	if err != nil {
		// Most likely another copy is already running: that's fine.
		log.Printf("cannot listen on %s (%v); is it already running? exiting", listenAddr, err)
		return
	}
	log.Printf("WinampVisHelper listening on ws://%s/ (args %q)", listenAddr, flag.Args())
	// Starts with Windows and stays up, idle until the player connects.
	h := newHub()
	srv := &http.Server{Handler: http.HandlerFunc(h.serveWS), ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(srv.Serve(ln))
}
