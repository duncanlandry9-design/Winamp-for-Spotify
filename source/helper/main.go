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
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	listenAddr  = "127.0.0.1:47201"
	wsGUID      = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
	frameTarget = 1024 // samples per WebSocket message (~23 ms at 44.1 kHz)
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

func (h *hub) add(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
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
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	host := strings.ToLower(u.Hostname())
	return host == "spotify.com" || strings.HasSuffix(host, ".spotify.com")
}

func (h *hub) serveWS(w http.ResponseWriter, r *http.Request) {
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") || !headerHasToken(r.Header.Get("Connection"), "upgrade") {
		w.Header().Set("Content-Type", "text/plain")
		fmt.Fprintln(w, "WinampVisHelper is running.")
		return
	}
	origin := r.Header.Get("Origin")
	if !originAllowed(origin) {
		log.Printf("rejected WebSocket from origin %q", origin)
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
	conn, rw, err := hj.Hijack()
	if err != nil {
		return
	}
	sum := sha1.Sum([]byte(key + wsGUID))
	accept := base64.StdEncoding.EncodeToString(sum[:])
	resp := "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n"
	if _, err := rw.WriteString(resp); err != nil || rw.Flush() != nil {
		conn.Close()
		return
	}
	log.Printf("WebSocket client from %s", origin)

	c := &client{ch: make(chan []byte, 32)}
	h.add(c)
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

// readFrame reads one (client, therefore masked) frame. Fragmented messages
// are not expected from the extension; continuation frames are just consumed.
func readFrame(r io.Reader) (byte, []byte, error) {
	var h [2]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		return 0, nil, err
	}
	op := h[0] & 0x0F
	masked := h[1]&0x80 != 0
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
	if masked {
		if _, err := io.ReadFull(r, mask[:]); err != nil {
			return 0, nil, err
		}
	}
	p := make([]byte, n)
	if _, err := io.ReadFull(r, p); err != nil {
		return 0, nil, err
	}
	if masked {
		for i := range p {
			p[i] ^= mask[i%4]
		}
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

func setupLog() {
	dir := dataDir()
	_ = os.MkdirAll(dir, 0o755)
	p := filepath.Join(dir, "helper.log")
	if fi, err := os.Stat(p); err == nil && fi.Size() > 1<<20 {
		_ = os.Remove(p)
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err == nil {
		log.SetOutput(io.MultiWriter(f, os.Stderr))
	}
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)
}

func main() {
	install := flag.Bool("install", false, "copy to %LOCALAPPDATA%\\WinampForSpotify and register the winampvis:// launcher")
	uninstall := flag.Bool("uninstall", false, "remove the winampvis:// launcher")
	flag.Parse()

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
	// Started by the player (via winampvis://); leave when Spotify closes.
	go watchSpotify()
	h := newHub()
	srv := &http.Server{Handler: http.HandlerFunc(h.serveWS), ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(srv.Serve(ln))
}
