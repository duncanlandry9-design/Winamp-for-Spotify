// Visualizer audio for Webamp.
//
// Webamp's spectrum analyser and oscilloscope only ever call
// `analyser.getByteTimeDomainData()` and read `fftSize` / `frequencyBinCount`,
// then run Winamp's own FFT on the samples. So instead of an AudioContext we
// hand it a tiny object with that surface, backed by a ring buffer of samples.
//
// Sample sources, best first:
//   1. "helper": WinampVisHelper.exe streams the real audio Spotify is playing
//      (Windows per-process loopback) over ws://127.0.0.1:47201 as 16-bit mono.
//   2. "analysis": no helper running -> synthesize a signal from Spotify's
//      per-track audio analysis (beats, loudness, pitch) synced to playback.
//   3. silence.

const HELPER_PORT = 47201;
const HELPER_RATE = 44100;
const RING = 16384; // must be power of two
const STALE_MS = 400;
/** Fixed extra gain on every source (~+3 dB): bars sit a little higher across the board. */
const FLAT_GAIN = 1.4;

type VisSource = "helper" | "analysis" | "none";

interface Segment {
  start: number;
  duration: number;
  loudness_max: number;
  loudness_start: number;
  loudness_max_time: number;
  pitches: number[];
  timbre: number[];
}
interface Analysis {
  segments: Segment[];
  beats: { start: number; duration: number }[];
}

export class SampleAnalyser {
  fftSize = 1024;
  smoothingTimeConstant = 0;
  minDecibels = -100;
  maxDecibels = -30;
  readonly sampleRate = HELPER_RATE;

  private ring = new Float32Array(RING);
  private w = 0; // next write position (monotonic)
  private lastPush = 0;

  /** Returns current playback position (s) and whether audio is playing. */
  clock: () => { t: number; playing: boolean } = () => ({ t: 0, playing: false });
  analysis: Analysis | null = null;
  helperConnected = false;
  /** Automatic gain: quiet passages still move the visualizer. */
  agc = true;
  private env = 0;
  private gain = 1;

  get frequencyBinCount() {
    return this.fftSize >> 1;
  }

  get source(): VisSource {
    if (this.helperConnected && performance.now() - this.lastPush < STALE_MS) return "helper";
    if (this.analysis && this.clock().playing) return "analysis";
    return "none";
  }

  pushInt16(buf: ArrayBuffer) {
    const s = new Int16Array(buf);
    const ring = this.ring;
    let w = this.w;
    for (let i = 0; i < s.length; i++) ring[w++ & (RING - 1)] = s[i] / 32768;
    this.w = w;
    this.lastPush = performance.now();
  }

  /** Fill `out` with the most recent samples as floats in [-1, 1]. */
  private latest(out: Float32Array) {
    const n = out.length;
    switch (this.source) {
      case "helper": {
        const start = this.w - n;
        for (let i = 0; i < n; i++) out[i] = this.ring[(start + i) & (RING - 1)];
        return;
      }
      case "analysis":
        this.synth(out);
        return;
      default:
        out.fill(0);
    }
  }

  private tmp = new Float32Array(2048);

  /**
   * Automatic gain control. Tracks the recent peak level (fast attack, slow
   * release) and scales the signal towards ~70% of full scale, up to 12x, so
   * quiet music still draws clearly. Near-silence (< -60 dBFS) is left alone so
   * a paused track doesn't turn into amplified noise.
   */
  private boost(out: Float32Array) {
    if (this.agc) this.trackGain(out);
    const g = (this.agc ? this.gain : 1) * FLAT_GAIN;
    for (let i = 0; i < out.length; i++) {
      const v = out[i] * g;
      out[i] = v > 1 ? 1 : v < -1 ? -1 : v;
    }
  }

  private trackGain(out: Float32Array) {
    let peak = 0;
    for (let i = 0; i < out.length; i++) {
      const a = out[i] < 0 ? -out[i] : out[i];
      if (a > peak) peak = a;
    }
    this.env = peak > this.env ? peak : this.env * 0.98 + peak * 0.02;
    const target = this.env < 0.001 ? 1 : Math.min(12, Math.max(1, 0.7 / this.env));
    this.gain += (target - this.gain) * (target < this.gain ? 0.5 : 0.08);
  }

  getFloatTimeDomainData(arr: Float32Array) {
    this.latest(arr);
    this.boost(arr);
  }

  getByteTimeDomainData(arr: Uint8Array) {
    const n = arr.length;
    if (this.tmp.length < n) this.tmp = new Float32Array(n);
    const f = this.tmp.subarray(0, n);
    this.latest(f);
    this.boost(f);
    for (let i = 0; i < n; i++) {
      const v = 128 + f[i] * 128;
      arr[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }

  // Only here so the object also satisfies code that pokes these.
  getByteFrequencyData(arr: Uint8Array) {
    arr.fill(0);
  }
  getFloatFrequencyData(arr: Float32Array) {
    arr.fill(-Infinity);
  }
  connect() {}
  disconnect() {}

  // ---------------------------------------------------------- synthesis

  private segIdx = 0;
  private beatIdx = 0;

  private findSeg(t: number): Segment | null {
    const segs = this.analysis?.segments;
    if (!segs?.length) return null;
    let i = Math.min(this.segIdx, segs.length - 1);
    if (segs[i].start > t) i = 0;
    while (i < segs.length - 1 && segs[i + 1].start <= t) i++;
    this.segIdx = i;
    return segs[i];
  }

  private beatPhase(t: number): number {
    const beats = this.analysis?.beats;
    if (!beats?.length) return 1;
    let i = Math.min(this.beatIdx, beats.length - 1);
    if (beats[i].start > t) i = 0;
    while (i < beats.length - 1 && beats[i + 1].start <= t) i++;
    this.beatIdx = i;
    return Math.max(0, t - beats[i].start);
  }

  private synth(out: Float32Array) {
    const { t } = this.clock();
    const seg = this.findSeg(t);
    if (!seg) {
      out.fill(0);
      return;
    }
    const sr = HELPER_RATE;
    // Loudness envelope inside the segment (attack to loudness_max, then decay).
    const local = t - seg.start;
    const dbStart = seg.loudness_start ?? -60;
    const dbMax = seg.loudness_max ?? -60;
    const peakT = Math.max(0.001, seg.loudness_max_time ?? 0.05);
    const db = local < peakT ? dbStart + (dbMax - dbStart) * (local / peakT) : dbMax - 18 * Math.min(1, (local - peakT) / Math.max(0.05, seg.duration));
    const amp = Math.min(1, Math.pow(10, db / 20) * 2.2);
    const beatEnv = Math.exp(-this.beatPhase(t) / 0.12);
    const bright = Math.min(1, Math.max(0, ((seg.timbre?.[1] ?? 0) + 60) / 160));
    const pitches = seg.pitches?.length === 12 ? seg.pitches : new Array(12).fill(0.3);

    // Partials: kick (beat), chroma tones over 3 octaves, airy highs.
    const freqs: number[] = [];
    const gains: number[] = [];
    freqs.push(55, 82);
    gains.push(0.9 * beatEnv, 0.5 * beatEnv);
    for (let pc = 0; pc < 12; pc++) {
      const p = pitches[pc];
      if (p < 0.15) continue;
      for (let oct = 3; oct <= 5; oct++) {
        const midi = 12 * (oct + 1) + pc;
        freqs.push(440 * Math.pow(2, (midi - 69) / 12));
        gains.push(p * (oct === 4 ? 0.35 : 0.22));
      }
    }
    for (const hf of [2500, 4200, 6800, 9500, 12500]) {
      freqs.push(hf);
      gains.push(0.12 * bright * (0.4 + 0.6 * beatEnv));
    }
    let gsum = 0;
    for (const g of gains) gsum += g;
    const norm = gsum > 0 ? amp / Math.max(1, gsum * 0.6) : 0;

    // Keep phase continuous frame to frame by anchoring on playback time.
    const t0 = t;
    const n = out.length;
    out.fill(0);
    const tStart = t0 - n / sr;
    // Rotating phasor per partial: 2 sin/cos per partial instead of one per sample.
    for (let k = 0; k < freqs.length; k++) {
      const w = 6.283185307179586 * freqs[k];
      const g = gains[k] * norm;
      const th = w * tStart;
      let sn = Math.sin(th);
      let cs = Math.cos(th);
      const sd = Math.sin(w / sr);
      const cd = Math.cos(w / sr);
      for (let i = 0; i < n; i++) {
        out[i] += g * sn;
        const s2 = sn * cd + cs * sd;
        cs = cs * cd - sn * sd;
        sn = s2;
      }
    }
  }
}

/** Keeps a WebSocket to the helper open while the player is visible. */
export class HelperClient {
  private ws: WebSocket | null = null;
  private timer: number | null = null;
  private stopped = false;
  private delay = 2000;

  constructor(
    private analyser: SampleAnalyser,
    private win: Window,
    private onStatus: (connected: boolean) => void,
  ) {}

  get connected() {
    return this.ws?.readyState === 1;
  }

  /** Send a small JSON message (window settings) to the helper. */
  send(msg: object): boolean {
    if (this.ws?.readyState !== 1) return false;
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  private connect() {
    if (this.stopped) return;
    let ws: WebSocket;
    try {
      ws = new (this.win as any).WebSocket(`ws://127.0.0.1:${HELPER_PORT}/`);
    } catch {
      this.retry();
      return;
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.delay = 2000;
      this.analyser.helperConnected = true;
      this.onStatus(true);
    };
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer || (ev.data && typeof ev.data.byteLength === "number")) this.analyser.pushInt16(ev.data);
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (this.analyser.helperConnected) this.onStatus(false);
      this.analyser.helperConnected = false;
      this.retry();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  /** Try connecting again soon (e.g. right after launching the helper). */
  kick(afterMs: number) {
    if (this.stopped || this.ws) return;
    if (this.timer != null) this.win.clearTimeout(this.timer);
    this.timer = null;
    this.delay = 1000;
    this.timer = this.win.setTimeout(() => {
      this.timer = null;
      this.connect();
    }, afterMs);
  }

  private retry() {
    if (this.stopped || this.timer != null) return;
    this.timer = this.win.setTimeout(() => {
      this.timer = null;
      this.connect();
    }, this.delay);
    this.delay = Math.min(30000, this.delay * 2);
  }

  stop() {
    this.stopped = true;
    if (this.timer != null) this.win.clearTimeout(this.timer);
    this.timer = null;
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.analyser.helperConnected = false;
  }
}
