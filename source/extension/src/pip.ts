// Everything that runs inside the always-on-top player window.
//
// This file executes in the Picture-in-Picture window's own JS realm (our
// script is loaded a second time there), so Webamp's `window`/`document`
// listeners attach to the player window, not to Spotify's main window.

import { Spotify, type SpTrack } from "./spotify";
import { SampleAnalyser, HelperClient } from "./vis";
import { LibraryOverlay, type PlaylistStyle } from "./library";
import { WINAMP_BANDS, sliderToDb, dbToSlider, winampToSpotifyGains, spotifyToWinampDb, type SpotifyFilter } from "./eq";
import { loadPrefs, savePrefs, saveSkin, loadSkin, type Prefs } from "./storage";

// Webamp's lazy bundle (no bundled JSZip / music-metadata / butterchurn).
// `require` keeps it out of module init so the main Spotify window never
// evaluates it; only the player window does.
declare const require: (m: string) => any;

export interface Host {
  Spicetify: any;
  /** Called by the player window when it is torn down. */
  onClosed: () => void;
}

const W = 275;
const H = 116;
const SEG_W = 25;
const SEG_H = 29;
const SHADE_H = 14;
const REF_TAG = "#wsp=";
const MAX_SKIN_BYTES = 20 * 1024 * 1024;
const MAX_SKIN_UNPACKED = 50 * 1024 * 1024;

type WindowId = "main" | "equalizer" | "playlist";
const WINDOW_IDS: WindowId[] = ["main", "equalizer", "playlist"];

interface TrackRef {
  uri: string;
  uid: string | null;
  contextUri: string | null;
  index: number | null;
}

export function encodeRef(t: TrackRef): string {
  return t.uri + REF_TAG + encodeURIComponent(JSON.stringify([t.uid, t.contextUri, t.index]));
}

export function decodeRef(url: string | null | undefined): TrackRef | null {
  if (!url || !url.startsWith("spotify:")) return null;
  const at = url.indexOf(REF_TAG);
  if (at < 0) return { uri: url, uid: null, contextUri: null, index: null };
  try {
    const [uid, contextUri, index] = JSON.parse(decodeURIComponent(url.slice(at + REF_TAG.length)));
    return { uri: url.slice(0, at), uid: uid ?? null, contextUri: contextUri ?? null, index: typeof index === "number" ? index : null };
  } catch {
    return { uri: url.slice(0, at), uid: null, contextUri: null, index: null };
  }
}

/** Spotify's bitrate level → Winamp's kbps display (lossless shows its bit depth). */
const KBPS: Record<number, number | string> = { 1: 24000, 2: 96000, 3: 160000, 4: 320000, 5: "16L", 6: "24L" };

function toWebampTrack(t: SpTrack) {
  return {
    url: encodeRef(t),
    duration: t.durationMs > 0 ? t.durationMs / 1000 : 0,
    defaultName: t.artist ? `${t.artist} - ${t.title}` : t.title,
    metaData: { artist: t.artist || null, title: t.title || null, album: t.album || null, albumArtUrl: null },
  };
}

/** Pixel bounding box of the open Webamp windows, from Webamp's own state. */
export function layoutBounds(state: any): { left: number; top: number; right: number; bottom: number } | null {
  const gw = state?.windows?.genWindows ?? {};
  const doubled = !!state?.display?.doubled;
  let box: { left: number; top: number; right: number; bottom: number } | null = null;
  for (const id of WINDOW_IDS) {
    const w = gw[id];
    if (!w?.open) continue;
    const width = (W + (w.size?.[0] ?? 0) * SEG_W) * (doubled && w.canDouble ? 2 : 1);
    const b = { left: w.position.x, top: w.position.y, right: w.position.x + width, bottom: w.position.y + pixelHeight(w, doubled) };
    box = box
      ? { left: Math.min(box.left, b.left), top: Math.min(box.top, b.top), right: Math.max(box.right, b.right), bottom: Math.max(box.bottom, b.bottom) }
      : b;
  }
  return box;
}

const MIN_SCALE = 0.75;
const MAX_SCALE = 4;
export function clampScale(v: number): number {
  if (!Number.isFinite(v)) return 1;
  // Hundredths keep repeated resizes from drifting and make prefs readable.
  return Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, v)) * 100) / 100;
}

/** In the stacked layout the playlist is always exactly as wide as the main window. */
export function lockedPlaylistExtraWidth(state: any): number {
  return state?.display?.doubled ? (2 * W - W) / SEG_W : 0; // 550px -> 11 segments, 275px -> 0
}

function pixelHeight(w: any, doubled: boolean): number {
  const mult = doubled && w.canDouble ? 2 : 1;
  return (w.shade ? SHADE_H : H + (w.size?.[1] ?? 0) * SEG_H) * mult;
}

/**
 * If every open window sits in one column at x=0, return positions that stack
 * them top-to-bottom with no gaps (keeping their order). Otherwise null: the
 * user arranged things themselves, so leave them alone.
 */
export function stackPositions(state: any): Record<string, { x: number; y: number }> | null {
  const gw = state?.windows?.genWindows ?? {};
  const doubled = !!state?.display?.doubled;
  const open = WINDOW_IDS.filter((id) => gw[id]?.open);
  if (open.length === 0 || open.some((id) => gw[id].position.x !== 0)) return null;
  // Closed windows keep their slot (zero height) so they reopen where they were.
  const all = WINDOW_IDS.filter((id) => gw[id]);
  const order = all.sort((a, b) => gw[a].position.y - gw[b].position.y || WINDOW_IDS.indexOf(a) - WINDOW_IDS.indexOf(b));
  let y = 0;
  let changed = false;
  const out: Record<string, { x: number; y: number }> = {};
  for (const id of order) {
    if (gw[id].position.y !== y || gw[id].position.x !== 0) changed = true;
    out[id] = { x: 0, y };
    if (gw[id].open) y += pixelHeight(gw[id], doubled);
  }
  return changed ? out : null;
}

export function defaultLayout(prefs: Prefs) {
  const p = prefs.windows ?? {};
  // Webamp's WindowLayout uses {left, top}; our prefs store {x, y}.
  const pos = (id: WindowId, y: number) => {
    const q = p[id]?.position;
    return q && Number.isFinite(q.x) && Number.isFinite(q.y) ? { left: q.x, top: q.y } : { left: 0, top: y };
  };
  return {
    main: { position: pos("main", 0), shadeMode: !!p.main?.shadeMode, closed: false },
    equalizer: { position: pos("equalizer", H), shadeMode: !!p.equalizer?.shadeMode, closed: !!p.equalizer?.closed },
    playlist: {
      position: pos("playlist", 2 * H),
      shadeMode: !!p.playlist?.shadeMode,
      closed: !!p.playlist?.closed,
      size: p.playlist?.size ? { extraWidth: p.playlist.size[0], extraHeight: p.playlist.size[1] } : { extraWidth: 0, extraHeight: 2 },
    },
  };
}

export async function runPlayer(win: Window & typeof globalThis, host: Host): Promise<void> {
  const doc = win.document;
  const S = host.Spicetify;
  const sp = new Spotify(S);
  const prefs = loadPrefs();
  const disposers: (() => void)[] = [];
  let disposed = false;
  // Registered first: the window can close during any await below, and the
  // Spicetify listeners live in Spotify's main window, so they must always be removed.
  win.addEventListener("pagehide", teardown);

  doc.title = "Winamp";
  const baseStyle = doc.createElement("style");
  baseStyle.textContent =
    "html,body{margin:0;padding:0;background:#000;overflow:hidden;width:100%;height:100%}#wsp-root{position:relative;width:275px;height:406px;image-rendering:pixelated}#wsp-root canvas{image-rendering:pixelated}";
  doc.head.appendChild(baseStyle);
  // The player window is frameless (like Spotify's own miniplayer), so the OS
  // only lets you move it by areas marked as drag regions. Make Winamp's title
  // bars those regions, and carve the buttons on them back out. Menus too: a
  // drag region under an open menu steals the pointer and the menu closes.
  const dragStyle = doc.createElement("style");
  dragStyle.textContent = `
#webamp #title-bar, #webamp .equalizer-top, #webamp #equalizer-window.shade .draggable,
#webamp .playlist-top, #webamp #playlist-window-shade { -webkit-app-region: drag; app-region: drag; }
#webamp #title-bar > *, #webamp .equalizer-top > *, #webamp #eq-buttons, #webamp #eq-buttons *,
#webamp #equalizer-volume, #webamp #equalizer-balance,
#webamp .playlist-top-right > *, #webamp #playlist-shade-button, #webamp #playlist-close-button,
#webamp #playlist-resize-target, #webamp #main-window .actions, #webamp #main-window .actions *,
#webamp #main-window #eject, #webamp #main-window #position, #webamp #main-window .mini-time,
.wsp-ov, .wsp-ov *,
#webamp-context-menu, #webamp-context-menu * { -webkit-app-region: no-drag; app-region: no-drag; }
#webamp #title-bar, #webamp .playlist-top, #webamp .equalizer-top { cursor: grab; }`;
  doc.head.appendChild(dragStyle);
  const container = doc.createElement("div");
  container.id = "wsp-root";
  doc.body.appendChild(container);

  // ---------------------------------------------------------------- skins
  let pendingSkin: Blob | null = null;
  const jszipWrapper = {
    loadAsync: async (data: any, opts?: any) => {
      const raw = await data;
      const blob: Blob = raw instanceof Blob ? raw : new Blob([raw]);
      // Real skins are under 1 MB; refuse huge files before unzipping them in
      // a window that holds the Spotify session.
      if (blob.size > MAX_SKIN_BYTES) throw new Error(`Skin file too large (${Math.round(blob.size / 1048576)} MB, limit 20 MB)`);
      const JSZip = require("jszip");
      const zip = await JSZip.loadAsync(blob, opts);
      // A small zip can unpack to gigabytes: check the sizes it declares before Webamp unpacks anything.
      let unpacked = 0;
      zip.forEach((_: string, f: any) => (unpacked += f._data?.uncompressedSize ?? 0));
      if (unpacked > MAX_SKIN_UNPACKED) throw new Error(`Skin unpacks too large (${Math.round(unpacked / 1048576)} MB, limit 50 MB)`);
      pendingSkin = blob;
      return zip;
    },
  };
  // Skins from the project's skins folder, copied into Spotify by sync-skins.cmd
  // (a page can't list folders, so the script writes index.json). Absent: just none.
  // Fetched alongside the saved skin so start-up waits for one round trip, not two.
  const skinDir = `${win.origin}/winamp-skins/`;
  const [savedSkin, folderSkins] = await Promise.all([
    prefs.skin === "custom" ? loadSkin() : null,
    fetch(skinDir + "index.json")
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []) as Promise<unknown>,
  ]);
  if (disposed) return;
  const savedSkinUrl = savedSkin ? URL.createObjectURL(savedSkin) : null;
  if (savedSkinUrl) disposers.push(() => URL.revokeObjectURL(savedSkinUrl));
  const setSkinPref = (skin: Prefs["skin"]) => savePrefs({ ...loadPrefs(), skin });
  let restoringSkin = !!savedSkin;
  const extraSkins = (Array.isArray(folderSkins) ? folderSkins : [])
    // sync-skins.ps1 writes web-safe names (Spotify's file server doesn't decode %20); anything else is skipped.
    .filter((n): n is string => typeof n === "string" && /^[\w.-]+\.wsz$/i.test(n))
    .map((n) => ({ url: skinDir + n, name: n.slice(0, -4).replace(/_/g, " ") }));

  // --------------------------------------------------------- media bridge
  const analyser = new SampleAnalyser();
  analyser.clock = () => {
    const st = sp.state();
    return { t: sp.progressMs() / 1000, playing: !st.isPaused };
  };
  // >0 while we mirror Spotify state into Webamp. Starts at 1 so Webamp's own
  // start-up defaults (volume 78, flat EQ) never get pushed to Spotify.
  let fromSpotify = 1;
  const mirror = (fn: () => void) => {
    fromSpotify++;
    try {
      fn();
    } finally {
      fromSpotify--;
    }
  };

  // EQ state (Winamp side, dB) and push to Spotify.
  const bandDb: number[] = WINAMP_BANDS.map(() => 0);
  let preampDb = 0;
  let eqTimer: number | null = null;
  let lastEqWrite = 0;
  // Gains our current Winamp sliders map to, as of the last sync/push. The
  // 10->6 band mapping is lossy, so we only write Spotify bands whose mapped
  // value actually changed; untouched bands keep Spotify's exact values.
  let eqBaseline: number[] | null = null;
  const pushEq = () => {
    eqTimer = null;
    const api = sp.eq;
    if (!api) return;
    let filters: SpotifyFilter[] = [];
    try {
      filters = api.getActivePreset()?.filters ?? [];
    } catch {
      return;
    }
    if (!filters.length) return;
    const gains = winampToSpotifyGains(bandDb, preampDb, filters);
    const base = eqBaseline && eqBaseline.length === filters.length ? eqBaseline : filters.map((f) => Number(f.gain) || 0);
    eqBaseline = gains;
    lastEqWrite = performance.now();
    filters.forEach((f, i) => {
      if (Math.abs(base[i] - gains[i]) >= 0.05) {
        try {
          api.setFilterGain(f.key, gains[i]);
        } catch (e) {
          console.warn("[winamp] setFilterGain failed", e);
        }
      }
    });
  };
  const scheduleEq = () => {
    if (fromSpotify) return;
    if (eqTimer != null) win.clearTimeout(eqTimer);
    eqTimer = win.setTimeout(pushEq, 40);
  };

  type Listener = (...a: any[]) => void;
  const listeners = new Map<string, Listener[]>();
  const emit = (ev: string) => listeners.get(ev)?.forEach((cb) => cb());

  class SpotifyMedia {
    on(ev: string, cb: Listener) {
      const arr = listeners.get(ev) ?? [];
      arr.push(cb);
      listeners.set(ev, arr);
    }
    timeElapsed() {
      return sp.progressMs() / 1000;
    }
    duration() {
      return sp.state().durationMs / 1000;
    }
    timeRemaining() {
      return this.duration() - this.timeElapsed();
    }
    percentComplete() {
      const d = this.duration();
      return d > 0 ? (this.timeElapsed() / d) * 100 : 0;
    }
    async play() {
      if (fromSpotify) return;
      if (sp.state().uri) sp.resume();
    }
    pause() {
      if (fromSpotify) return;
      sp.pause();
    }
    stop() {
      if (fromSpotify) return;
      sp.pause();
      sp.seekMs(0);
    }
    seekToPercentComplete(percent: number) {
      if (fromSpotify) return;
      const d = sp.state().durationMs;
      if (d > 0) sp.seekMs((d * percent) / 100);
    }
    seekToTime(seconds: number) {
      if (fromSpotify) return;
      sp.seekMs(seconds * 1000);
    }
    setVolume(volume: number) {
      if (fromSpotify) return;
      const v = volume / 100;
      if (Math.abs(sp.volume() - v) > 0.004) sp.setVolume(v);
    }
    setBalance() {
      /* Spotify has no balance control; the slider is cosmetic. */
    }
    setPreamp(value: number) {
      preampDb = sliderToDb(value);
      scheduleEq();
    }
    setEqBand(band: number, value: number) {
      const i = WINAMP_BANDS.indexOf(band as any);
      if (i < 0) return;
      bandDb[i] = sliderToDb(value);
      scheduleEq();
    }
    enableEq() {
      if (fromSpotify) return;
      try {
        sp.eq?.setEnabledState(true);
      } catch (e) {
        console.warn("[winamp] enable EQ failed", e);
      }
      scheduleEq();
    }
    disableEq() {
      if (fromSpotify) return;
      try {
        sp.eq?.setEnabledState(false);
      } catch (e) {
        console.warn("[winamp] disable EQ failed", e);
      }
    }
    getAnalyser() {
      return analyser as unknown as AnalyserNode;
    }
    async loadFromUrl(url: string, autoPlay: boolean) {
      const ref = decodeRef(url);
      if (!ref) return;
      const st = sp.state();
      if (ref.uri === st.uri) {
        // Already what Spotify is playing (we are mirroring, or user re-picked it).
        emit("fileLoaded");
        if (!st.isPaused) emit("playing");
        else if (autoPlay && !fromSpotify) sp.resume();
        return;
      }
      if (!autoPlay || fromSpotify) return;
      emit("waiting");
      try {
        await sp.playTrack(ref);
      } catch (e) {
        console.error("[winamp] play failed", e);
      } finally {
        emit("stopWaiting");
      }
    }
    dispose() {
      listeners.clear();
    }
  }

  // ------------------------------------------------------- webamp instance
  const Webamp = require("webamp-lazy");
  const overlay = new LibraryOverlay(doc, sp, () => playlistStyle());
  let webamp: any = null;
  const playlistStyle = (): PlaylistStyle => {
    const s = webamp?.store?.getState()?.display?.skinPlaylistStyle;
    return {
      normal: s?.normal ?? "#00FF00",
      current: s?.current ?? "#FFFFFF",
      normalbg: s?.normalbg ?? "#000000",
      selectedbg: s?.selectedbg ?? "#0000C6",
      font: s?.font ?? "Arial",
    };
  };

  let loadedContext: string | null = null;
  // After the user loads a list by hand, don't auto-replace it until Spotify
  // starts playing from a different context.
  let pinnedCtx: string | null | undefined = undefined;

  const middleware = (store: any) => (next: any) => (action: any) => {
    // Webamp un-focuses all windows on DOM blur, then re-focuses on the next
    // mousedown; each flip remounts the title-bar buttons and eats the click.
    // In a dedicated player window "no window focused" is meaningless: ignore it.
    if (action && action.type === "SET_FOCUSED_WINDOW" && action.window == null) return undefined;
    // Webamp makes up 192 kbps for every track: show Spotify's real stream quality.
    if (action?.type === "SET_MEDIA_TAGS") {
      const kbps = KBPS[sp.quality()];
      if (kbps != null) action = { ...action, bitrate: kbps, sampleRate: 44100 };
    }
    const res = next(action);
    if (!action || typeof action !== "object") return res;
    const st = store.getState();
    switch (action.type) {
      case "TOGGLE_SHUFFLE":
        if (!fromSpotify) sp.setShuffle(!!st.media.shuffle);
        break;
      case "TOGGLE_REPEAT":
        if (!fromSpotify) sp.setRepeat(st.media.repeat ? 1 : 0);
        break;
      case "SET_SKIN_DATA": {
        const blob = pendingSkin;
        pendingSkin = null;
        // A loaded .wsz (file, drag-and-drop or skins folder) becomes the saved
        // skin; the first load of a session may just be the saved one being restored.
        const restored = restoringSkin && blob?.size === savedSkin?.size;
        restoringSkin = false;
        if (blob && !restored) {
          setSkinPref("custom");
          void saveSkin(blob).catch((e) => console.warn("[winamp] could not save skin", e));
        }
        break;
      }
      case "LOAD_DEFAULT_SKIN":
        // Webamp's "<Base Skin>" menu entry (the classic built-in skin).
        setSkinPref("base");
        break;
    }
    return res;
  };

  webamp = new Webamp({
    // No initialSkin = Webamp's built-in classic Winamp skin, the default.
    ...(savedSkinUrl ? { initialSkin: { url: savedSkinUrl } } : {}),
    availableSkins: extraSkins,
    windowLayout: defaultLayout(prefs),
    // Webamp's option name is misleading: true *starts* in double-size mode.
    enableDoubleSizeMode: !!prefs.doubled,
    enableHotkeys: false,
    enableMediaSession: false,
    zIndex: 1,
    requireJSZip: async () => jszipWrapper,
    requireMusicMetadata: async () => {
      throw new Error("Local files are not supported in Winamp for Spotify");
    },
    handleLoadListEvent: async () => {
      await openLibrary();
      return null;
    },
    handleAddUrlEvent: async () => {
      const uri = await overlay.promptUrl();
      if (!uri) return null;
      const tracks = await sp.contextTracks(uri);
      return tracks.map(toWebampTrack);
    },
    handleSaveListEvent: async () => {
      S?.showNotification?.("Saving playlists isn't supported - use Spotify to edit playlists.");
      return null;
    },
    __customMediaClass: SpotifyMedia,
    __customMiddlewares: [middleware],
  });
  const store = webamp.store;
  const dispatch = (a: any) => store.dispatch(a);
  disposers.push(
    webamp.onClose(() => {
      win.close();
    }),
  );

  // -------------------------------------------------- playlist <-> Spotify
  const currentId = (): number | null => store.getState().playlist.currentTrack ?? null;
  const trackOrder = (): number[] => store.getState().playlist.trackOrder ?? [];
  const refOf = (id: number): TrackRef | null => decodeRef(store.getState().tracks?.[id]?.url);

  function findRow(st: ReturnType<Spotify["state"]>): number | null {
    if (!st.uri) return null;
    let byUri: number | null = null;
    let byCtx: number | null = null;
    for (const id of trackOrder()) {
      const r = refOf(id);
      if (!r || r.uri !== st.uri) continue;
      if (st.uid && r.uid === st.uid) return id;
      if (byCtx == null && r.contextUri === st.contextUri && r.index != null && r.index === st.itemIndex) byCtx = id;
      if (byUri == null) byUri = id;
    }
    // Prefer the row that is already current (same song twice in a list).
    const cur = currentId();
    if (cur != null && refOf(cur)?.uri === st.uri && byCtx == null) return cur;
    return byCtx ?? byUri;
  }

  function markCurrent(id: number) {
    mirror(() => {
      if (currentId() !== id) dispatch({ type: "PLAY_TRACK", id });
      else emit("fileLoaded");
    });
  }

  // Each load takes a number; a slower, older load that finishes later is dropped.
  let loadSeq = 0;
  async function loadContext(uri: string, playNow: boolean, byUser = false) {
    const seq = ++loadSeq;
    let tracks: SpTrack[];
    try {
      tracks = uri === "queue" ? await sp.queueTracks() : await sp.contextTracks(uri);
    } catch (e) {
      console.error("[winamp] could not load", uri, e);
      if (seq === loadSeq) S?.showNotification?.("Winamp: could not load that list", true);
      return;
    }
    if (disposed || seq !== loadSeq) return;
    loadedContext = uri === "queue" ? null : uri;
    if (byUser) pinnedCtx = playNow ? undefined : sp.state().contextUri;
    mirror(() => dispatch({ type: "REMOVE_ALL_TRACKS" }));
    if (tracks.length) webamp.appendTracks(tracks.map(toWebampTrack));
    if (playNow && tracks.length) {
      await sp.playTrack(uri === "queue" ? tracks[0] : { ...tracks[0], contextUri: uri, index: 0 });
    } else {
      syncTrack(true);
    }
  }

  async function openLibrary() {
    const pick = await overlay.browse();
    if (pick) await loadContext(pick.uri, pick.playNow, true);
  }

  let lastUri: string | null | undefined;
  let lastUid: string | null | undefined;
  let contextLoading: string | null = null;

  function syncTrack(force = false) {
    const st = sp.state();
    if (!force && st.uri === lastUri && st.uid === lastUid) return;
    lastUri = st.uri;
    lastUid = st.uid;
    if (!st.uri) return;
    const row = findRow(st);
    if (row != null) {
      markCurrent(row);
      return;
    }
    const ctx = st.contextUri;
    const loadable = !!ctx && /:(playlist|album):|:collection$/.test(ctx);
    if (pinnedCtx !== undefined && ctx !== pinnedCtx) pinnedCtx = undefined;
    if (loadable && pinnedCtx === undefined && ctx !== loadedContext && contextLoading !== ctx) {
      contextLoading = ctx;
      void loadContext(ctx!, false).finally(() => {
        if (contextLoading === ctx) contextLoading = null;
      });
      return;
    }
    if (contextLoading) return;
    // Not in the list (queued track, radio, etc.): show it right after the current row.
    const cur = currentId();
    const order = trackOrder();
    const at = cur != null ? order.indexOf(cur) + 1 : 0;
    const t: SpTrack = {
      uri: st.uri,
      uid: st.uid,
      title: st.title,
      artist: st.artist,
      album: st.album,
      durationMs: st.durationMs,
      contextUri: null,
      index: null,
    };
    mirror(() => {
      // Webamp's loadMediaFiles is reached through appendTracks only at the end,
      // so insert via the same action Webamp uses internally.
      const id = Date.now() + Math.floor(Math.random() * 1000);
      const wt = toWebampTrack(t);
      dispatch({ type: "ADD_TRACK_FROM_URL", url: wt.url, duration: wt.duration, defaultName: wt.defaultName, id, atIndex: at });
      dispatch({ type: "SET_MEDIA_DURATION", duration: wt.duration, id });
      dispatch({
        type: "SET_MEDIA_TAGS",
        id,
        artist: wt.metaData.artist,
        title: wt.metaData.title,
        album: wt.metaData.album,
        // Webamp's own defaults; the middleware swaps in Spotify's quality when known.
        sampleRate: 44000,
        bitrate: 192000,
        numberOfChannels: 2,
      });
      dispatch({ type: "PLAY_TRACK", id });
    });
  }

  // The quality can change mid-song (Spotify's "Automatic" setting): retag the current track.
  let qualityKey = "";
  function syncQuality() {
    const q = sp.quality();
    const id = currentId();
    const t = id != null ? store.getState().tracks[id] : null;
    if (KBPS[q] == null || !t || qualityKey === `${id}:${q}:${t.kbps}`) return;
    dispatch({ type: "SET_MEDIA_TAGS", id, title: t.title, artist: t.artist, album: t.album, albumArtUrl: t.albumArtUrl, numberOfChannels: 2 });
    qualityKey = `${id}:${q}:${store.getState().tracks[id!]?.kbps}`;
  }

  function syncState() {
    if (disposed) return;
    syncTrack();
    syncQuality();
    const st = sp.state();
    const ws = store.getState();
    mirror(() => {
      const status = ws.media.status;
      if (st.isPaused) {
        if (status === "PLAYING" || (status === "STOPPED" && sp.progressMs() > 500)) dispatch({ type: "PAUSE" });
      } else if (status !== "PLAYING") {
        dispatch({ type: "IS_PLAYING" });
      }
      if (!!ws.media.shuffle !== st.shuffle) dispatch({ type: "TOGGLE_SHUFFLE" });
      if (!!ws.media.repeat !== st.repeat > 0) dispatch({ type: "TOGGLE_REPEAT" });
      if (st.isPaused && Math.abs(sp.progressMs() / 1000 - (ws.media.timeElapsed ?? 0)) > 0.4) emit("timeupdate");
      const vol = Math.round(sp.volume() * 100);
      if (Math.abs(vol - ws.media.volume) >= 1) dispatch({ type: "SET_VOLUME", volume: vol });
    });
  }

  function syncEqFromSpotify() {
    const api = sp.eq;
    const ws = store.getState();
    if (!api) return;
    let filters: SpotifyFilter[] = [];
    let enabled: boolean | null = null;
    try {
      filters = api.getActivePreset()?.filters ?? [];
    } catch {
      /* ignore */
    }
    try {
      if (typeof api.getEnabledState === "function") enabled = !!api.getEnabledState();
    } catch {
      /* ignore */
    }
    mirror(() => {
      if (filters.length) {
        const db = spotifyToWinampDb(filters);
        db.forEach((v, i) => {
          bandDb[i] = v;
          dispatch({ type: "SET_BAND_VALUE", band: WINAMP_BANDS[i], value: dbToSlider(v) });
        });
        preampDb = 0;
        dispatch({ type: "SET_BAND_VALUE", band: "preamp", value: 50 });
        eqBaseline = winampToSpotifyGains(bandDb, 0, filters);
      }
      if (enabled != null && enabled !== !!ws.equalizer.on) dispatch({ type: enabled ? "SET_EQ_ON" : "SET_EQ_OFF" });
    });
  }

  // ---------------------------------------- render + window bookkeeping
  await webamp.renderInto(container);
  if (disposed) return;

  // Spotify EQ: initial state + external changes (e.g. user edits it in Settings).
  syncEqFromSpotify();
  const eqApi = sp.eq;
  if (eqApi) {
    try {
      const un1 = eqApi.subscribeToPresetChange?.(() => {
        if (performance.now() - lastEqWrite > 600) syncEqFromSpotify();
      });
      if (typeof un1 === "function") disposers.push(un1);
      const un2 = eqApi.subscribeToEnabledState?.((on: boolean) => {
        const cur = !!store.getState().equalizer.on;
        if (on !== cur) mirror(() => dispatch({ type: on ? "SET_EQ_ON" : "SET_EQ_OFF" }));
      });
      if (typeof un2 === "function") disposers.push(un2);
    } catch (e) {
      console.warn("[winamp] EQ subscription failed", e);
    }
  } else {
    console.info("[winamp] Spotify equalizer not available; EQ sliders are cosmetic.");
  }

  // Player state.
  disposers.push(sp.onUpdate(() => syncState()));
  const poll = win.setInterval(syncState, 500);
  disposers.push(() => win.clearInterval(poll));
  const tick = win.setInterval(() => {
    if (!sp.state().isPaused) emit("timeupdate");
  }, 250);
  disposers.push(() => win.clearInterval(tick));

  // Visualizer analysis (fallback when the helper isn't running).
  let analysisFor: string | null = null;
  const refreshAnalysis = () => {
    if (disposed) return;
    const uri = sp.state().uri;
    if (!uri || uri === analysisFor) return;
    analysisFor = uri;
    analyser.analysis = null;
    if (!uri.startsWith("spotify:track:") || typeof S.getAudioData !== "function") return;
    S.getAudioData(uri)
      .then((a: any) => {
        if (analysisFor === uri && a?.segments?.length) analyser.analysis = a;
      })
      .catch(() => {
        /* endpoint unavailable: helper or silence */
      });
  };
  disposers.push(sp.onUpdate(refreshAnalysis));
  let onTop = prefs.onTop === true;
  const sendWindowPrefs = () => helper.send({ onTop, title: doc.title });
  const helper = new HelperClient(analyser, win, (on) => {
    if (!on) return;
    console.info("[winamp] visualizer helper connected (real audio)");
    if (!loadPrefs().helperSeen) savePrefs({ ...loadPrefs(), helperSeen: true });
    sendWindowPrefs();
  });
  helper.start();
  disposers.push(() => helper.stop());
  // Used the helper before but it isn't running now (it starts with Windows).
  const warnTimer = win.setTimeout(() => {
    if (disposed || analyser.helperConnected || !loadPrefs().helperSeen) return;
    S?.showNotification?.("Winamp: the visualizer helper isn't running. Run install-visualizer-helper.cmd again to start it.", true);
  }, 6000);
  disposers.push(() => win.clearTimeout(warnTimer));

  // Marquee messages, like Winamp's "VOLUME: 50%".
  let msgTimer: number | null = null;
  const flash = (message: string) => {
    dispatch({ type: "SET_USER_MESSAGE", message });
    if (msgTimer != null) win.clearTimeout(msgTimer);
    msgTimer = win.setTimeout(() => {
      msgTimer = null;
      if (!disposed) dispatch({ type: "UNSET_USER_MESSAGE" });
    }, 1600);
  };
  disposers.push(() => msgTimer != null && win.clearTimeout(msgTimer));

  // ---- Liked Songs: routed to the skin's own Winamp logo button (bottom right)
  // and the H key. Nothing is drawn over the skin; the marquee confirms.
  // Spotify is asked at each press, so a like made with Spotify's own heart counts too.
  let likeBusy = false;
  const toggleLike = async () => {
    const uri = sp.state().uri;
    if (!uri || !uri.startsWith("spotify:track:")) {
      flash("CAN'T LIKE THIS ITEM");
      return;
    }
    if (likeBusy) return; // a fast second press would read the old state and undo nothing
    likeBusy = true;
    try {
      const next = !(await sp.isLiked(uri));
      if (disposed) return;
      flash(next ? "SAVED TO LIKED SONGS" : "REMOVED FROM LIKED SONGS");
      await sp.setLiked(uri, next);
    } catch (e) {
      console.warn("[winamp] like failed", e);
      flash("COULDN'T UPDATE LIKED SONGS");
    } finally {
      likeBusy = false;
    }
  };
  win.setTimeout(() => {
    const a = doc.querySelector("#webamp #main-window #about");
    if (a) a.setAttribute("title", "Save to Liked Songs (H)");
  }, 0);

  // ---- Always on top (Chromium's default for this window). The helper turns it off.
  const toggleOnTop = () => {
    onTop = !onTop;
    savePrefs({ ...loadPrefs(), onTop });
    const ok = sendWindowPrefs();
    if (onTop) flash("ALWAYS ON TOP: ON");
    else flash(ok ? "ALWAYS ON TOP: OFF" : "ON TOP OFF NEEDS THE VIS HELPER");
  };

  // Next/previous must go through Spotify (its queue, shuffle, autoplay), and
  // eject opens the library. Capture-phase so Webamp's own handlers never run.
  const intercept = (e: Event) => {
    const t = e.target as Element | null;
    if (!t?.closest) return;
    const hit = t.closest("#next, #previous, .playlist-next-button, .playlist-previous-button, #eject, #main-window #about");
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    (e as any).stopImmediatePropagation?.();
    if (e.type !== "click") return;
    if (hit.matches("#next, .playlist-next-button")) sp.next();
    else if (hit.matches("#previous, .playlist-previous-button")) sp.previous();
    else if (hit.matches("#about")) void toggleLike();
    else void openLibrary();
  };
  doc.addEventListener("click", intercept, true);

  // Webamp raises a window on pointerdown by moving its DOM node, and Chrome
  // then drops that first click (the button you pressed is no longer the
  // mousedown target). Our windows never overlap, so raise on hover instead:
  // by the time you press, the window is already on top and clicks always land.
  const WIN_SEL: Record<string, WindowId> = {
    "#main-window": "main",
    "#equalizer-window": "equalizer",
    "#playlist-window": "playlist",
    "#playlist-window-shade": "playlist",
  };
  doc.addEventListener(
    "pointerover",
    (e) => {
      if ((e as PointerEvent).buttons || overlay.isOpen) return;
      const t = e.target as Element | null;
      if (!t?.closest) return;
      for (const sel in WIN_SEL) {
        const winEl = t.closest(sel);
        if (winEl) {
          const id = WIN_SEL[sel];
          const ws = store.getState().windows;
          if (ws.focused !== id || ws.windowOrder[ws.windowOrder.length - 1] !== id) dispatch({ type: "SET_FOCUSED_WINDOW", window: id });
          return;
        }
      }
    },
    true,
  );

  // Classic Winamp keys (Webamp's own hotkeys would bypass Spotify for next/prev).
  doc.addEventListener("keydown", (e) => {
    if (overlay.isOpen || e.altKey || e.metaKey) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey) {
      if (k === "d") {
        e.preventDefault();
        dispatch({ type: "TOGGLE_DOUBLESIZE_MODE" });
      }
      return;
    }
    const st = sp.state();
    const handled = (() => {
      switch (k) {
        case "z":
          sp.previous();
          return true;
        case "x":
          if (st.isPaused) sp.resume();
          else sp.seekMs(0);
          return true;
        case "c":
          if (st.isPaused) sp.resume();
          else sp.pause();
          return true;
        case "v":
          sp.pause();
          sp.seekMs(0);
          return true;
        case "b":
          sp.next();
          return true;
        case "l":
          void openLibrary();
          return true;
        case "h":
          void toggleLike();
          return true;
        case "t":
          toggleOnTop();
          return true;
        case "s":
          sp.setShuffle(!st.shuffle);
          return true;
        case "r":
          sp.setRepeat(st.repeat ? 0 : 1);
          return true;
        case "arrowleft":
          sp.seekMs(sp.progressMs() - 5000);
          return true;
        case "arrowright":
          sp.seekMs(sp.progressMs() + 5000);
          return true;
        case "arrowup":
          sp.setVolume(sp.volume() + 0.02);
          return true;
        case "arrowdown":
          sp.setVolume(sp.volume() - 0.02);
          return true;
        case "+":
        case "=":
          setScale(Math.round((scale + 0.25) * 4) / 4, true);
          return true;
        case "-":
        case "_":
          setScale(Math.round((scale - 0.25) * 4) / 4, true);
          return true;
        case "0":
          setScale(1, true);
          return true;
      }
      return false;
    })();
    if (handled) {
      e.preventDefault();
      win.setTimeout(syncState, 60);
    }
  });

  // Keep the player window exactly as big as the open Winamp windows.
  let fitQueued = false;
  let lastFit = "";
  let pointerDown = false;
  const fitLog: number[][] = [];
  doc.addEventListener("pointerdown", () => (pointerDown = true), true);
  // A PiP window may only resize itself right after a click/key press, and each
  // resizeTo() uses that permission up. So: never resize while the user is
  // dragging something, and remember what we asked for so our own resizes can
  // be told apart from the user dragging the window's edge.
  let expected: { w: number; h: number; until: number } | null = null;
  let scale = clampScale(prefs.scale ?? 1);
  const applyScale = () => {
    container.style.zoom = String(scale);
  };
  const setScale = (v: number, resizeWindow: boolean) => {
    const next = clampScale(v);
    if (next === scale) return;
    scale = next;
    applyScale();
    savePrefs({ ...loadPrefs(), scale });
    if (resizeWindow) {
      lastFit = "";
      queueFit();
    }
  };
  let userResizeAt = 0;
  const fit = () => {
    fitQueued = false;
    if (disposed || pointerDown) return;
    const st = store.getState();
    const box = layoutBounds(st);
    if (!box) return;
    // Stacked layout: keep the playlist as wide as the main window (also after
    // a sideways drag of its resize corner, or toggling double size).
    const gw = st.windows.genWindows;
    if (gw.playlist && !WINDOW_IDS.some((id) => gw[id]?.open && gw[id].position.x !== 0)) {
      const lockW = lockedPlaylistExtraWidth(st);
      if (gw.playlist.size[0] !== lockW) {
        dispatch({ type: "WINDOW_SIZE_CHANGED", windowId: "playlist", size: [lockW, gw.playlist.size[1]] });
        return;
      }
    }
    // Vertical stack (the default layout): close gaps left by closed/shaded windows.
    const restack = stackPositions(st);
    if (restack) {
      dispatch({ type: "UPDATE_WINDOW_POSITIONS", positions: restack, absolute: true });
      return;
    }
    if (box.left !== 0 || box.top !== 0) {
      // Normalise so the top-left window sits at 0,0 (no dead space).
      const positions: Record<string, { x: number; y: number }> = {};
      for (const id of WINDOW_IDS) {
        const w = st.windows.genWindows[id];
        if (w) positions[id] = { x: w.position.x - box.left, y: w.position.y - box.top };
      }
      dispatch({ type: "UPDATE_WINDOW_POSITIONS", positions, absolute: true });
      return; // the store update re-queues fit()
    }
    // Webamp keeps windows inside its container, not the OS window, so a
    // container sized to the layout means a resized/too-small player window
    // never shuffles the Winamp windows around.
    container.style.width = `${box.right}px`;
    container.style.height = `${box.bottom}px`;
    // The whole player is zoomed by `scale`; the window is the zoomed size.
    const tw = Math.round(box.right * scale);
    const th = Math.round(box.bottom * scale);
    const key = `${tw}x${th}`;
    if (Math.abs(win.innerWidth - tw) <= 1 && Math.abs(win.innerHeight - th) <= 1) {
      lastFit = key;
      return;
    }
    if (key === lastFit) return;
    // The user is dragging the window edge right now: let them finish.
    if (performance.now() - userResizeAt < 400) return;
    lastFit = key;
    const dw = win.outerWidth - win.innerWidth;
    const dh = win.outerHeight - win.innerHeight;
    fitLog.push([tw, th, win.innerWidth, win.innerHeight, dw, dh]);
    if (fitLog.length > 20) fitLog.shift();
    try {
      expected = { w: tw, h: th, until: performance.now() + 1500 };
      win.resizeTo(tw + dw, th + dh);
    } catch {
      expected = null;
      /* resizing a PiP window needs a user gesture; the next one will fix it */
      lastFit = "";
    }
  };
  const queueFit = () => {
    if (!fitQueued) {
      fitQueued = true;
      win.requestAnimationFrame(fit);
    }
  };
  disposers.push(store.subscribe(queueFit));
  // Resize attempts that were refused for lack of a gesture: retry on the next click.
  const release = () => {
    pointerDown = false;
    lastFit = "";
    queueFit();
  };
  doc.addEventListener("pointerup", release, true);
  doc.addEventListener("pointercancel", release, true);
  // Key presses also grant permission to resize.
  doc.addEventListener(
    "keydown",
    () => {
      lastFit = "";
      queueFit();
    },
    true,
  );

  // The user dragged the player window's edge: scale the whole player (every
  // button, the text, the visualizer) to fit, keeping Winamp's proportions.
  let resizeQueued = false;
  let snapTimer: number | null = null;
  const onUserResize = () => {
    resizeQueued = false;
    if (disposed) return;
    const box = layoutBounds(store.getState());
    if (!box) return;
    setScale(Math.min(win.innerWidth / box.right, win.innerHeight / box.bottom), false);
  };
  win.addEventListener("resize", () => {
    const e = expected;
    if (e && performance.now() < e.until && Math.abs(win.innerWidth - e.w) <= 2 && Math.abs(win.innerHeight - e.h) <= 2) {
      expected = null; // our own resize landing
      return;
    }
    if (e && performance.now() < e.until) return; // ours, still animating
    userResizeAt = performance.now();
    lastFit = "";
    // After the drag settles, try to snap to the exact Winamp size. This only
    // succeeds if the browser still allows a resize; otherwise the next click does it.
    if (snapTimer != null) win.clearTimeout(snapTimer);
    snapTimer = win.setTimeout(() => {
      snapTimer = null;
      queueFit();
    }, 450);
    if (!resizeQueued) {
      resizeQueued = true;
      win.requestAnimationFrame(onUserResize);
    }
  });
  // Playlist resize corner: Webamp measures the drag in screen pixels, which is
  // wrong once the player is zoomed. Handle the drag ourselves, in unzoomed
  // pixels, and keep the width locked to the main window in the stacked layout.
  doc.addEventListener(
    "mousedown",
    (e) => {
      const t = e.target as Element | null;
      if (!t?.closest?.("#playlist-window #playlist-resize-target") || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const pl = store.getState().windows.genWindows.playlist;
      const start = { x: e.clientX, y: e.clientY, w: pl.size[0], h: pl.size[1] };
      const move = (ev: MouseEvent) => {
        const st = store.getState();
        const gw = st.windows.genWindows;
        const stacked = !WINDOW_IDS.some((id) => gw[id]?.open && gw[id].position.x !== 0);
        const dx = (ev.clientX - start.x) / scale;
        const dy = (ev.clientY - start.y) / scale;
        const w = stacked ? lockedPlaylistExtraWidth(st) : Math.max(0, start.w + Math.round(dx / SEG_W));
        const h = Math.max(0, start.h + Math.round(dy / SEG_H));
        const cur = gw.playlist.size;
        if (cur[0] !== w || cur[1] !== h) dispatch({ type: "WINDOW_SIZE_CHANGED", windowId: "playlist", size: [w, h] });
      };
      const up = () => {
        win.removeEventListener("mousemove", move, true);
        win.removeEventListener("mouseup", up, true);
      };
      win.addEventListener("mousemove", move, true);
      win.addEventListener("mouseup", up, true);
    },
    true,
  );

  applyScale();
  queueFit();

  // Remember layout between sessions.
  const persist = () => {
    const st = store.getState();
    const gw = st.windows.genWindows;
    const windows: Prefs["windows"] = {};
    for (const id of WINDOW_IDS) {
      const w = gw[id];
      if (!w) continue;
      windows[id] = { position: { ...w.position }, shadeMode: !!w.shade, closed: !w.open, size: [w.size[0], w.size[1]] };
    }
    savePrefs({ ...loadPrefs(), windows, doubled: !!st.display.doubled });
  };

  // First sync: show whatever Spotify is playing (its playlist/album, or the queue).
  refreshAnalysis();
  const ctx0 = sp.state().contextUri;
  if (!ctx0 || !/:(playlist|album):|:collection$/.test(ctx0)) await loadContext("queue", false);
  syncState();
  fromSpotify--; // start-up mirroring done: user actions now drive Spotify

  // Hoisted (registered on pagehide at the top). If the window closes before
  // start-up finished, persist/webamp aren't set yet; the try blocks skip them.
  function teardown() {
    if (disposed) return;
    disposed = true;
    try {
      persist();
    } catch {
      /* ignore */
    }
    for (const d of disposers.splice(0)) {
      try {
        d();
      } catch {
        /* ignore */
      }
    }
    try {
      webamp.dispose();
    } catch {
      /* ignore */
    }
    host.onClosed();
  }
  // Expose for debugging from DevTools in the player window.
  (win as any).__wsp = { fitLog, webamp, sp, analyser, loadContext, openLibrary };
}
