// Thin, defensive adapter over Spicetify / Spotify's internal Platform APIs.
// Every call that touches an undocumented API is guarded so a Spotify update
// degrades one feature instead of breaking the whole player.

export interface SpTrack {
  uri: string;
  uid: string | null;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  /** Context this row was loaded from (playlist/album/collection uri), if any. */
  contextUri: string | null;
  /** Position inside that context. */
  index: number | null;
}

export interface SpState {
  uri: string | null;
  uid: string | null;
  title: string;
  artist: string;
  album: string;
  contextUri: string | null;
  itemIndex: number | null;
  isPaused: boolean;
  shuffle: boolean;
  repeat: number; // 0 off, 1 context, 2 track
  durationMs: number;
}

export interface LibraryEntry {
  kind: "playlist" | "album" | "folder" | "collection" | "queue" | "context";
  uri: string;
  name: string;
  subtitle: string;
}

type AnyObj = any; // Spotify internals are untyped by nature.

const PAGE = 500;
const MAX_TRACKS = 10000;

/** The base62 id at the end of a spotify uri, or null if it isn't one (never put anything else in a Web API url). */
function uriId(uri: string): string | null {
  const id = uri.split(":").pop() ?? "";
  return /^[A-Za-z0-9]{22}$/.test(id) ? id : null;
}

export class Spotify {
  constructor(private S: AnyObj) {}

  get player(): AnyObj {
    return this.S?.Player?.origin;
  }
  get platform(): AnyObj {
    return this.S?.Platform ?? {};
  }

  // ---------------------------------------------------------------- state

  state(): SpState {
    const st = this.player?._state ?? this.S?.Player?.data ?? {};
    const item = st.item ?? null;
    const md = item?.metadata ?? {};
    const artists: string =
      (Array.isArray(item?.artists) && item.artists.length
        ? item.artists.map((a: AnyObj) => a?.name).filter(Boolean).join(", ")
        : md.artist_name) || "";
    const idx = st.index?.itemIndex;
    return {
      uri: item?.uri ?? null,
      uid: item?.uid ?? null,
      title: item?.name || md.title || "",
      artist: artists,
      album: item?.album?.name || md.album_title || "",
      contextUri: st.context?.uri ?? null,
      itemIndex: typeof idx === "number" ? idx : null,
      isPaused: st.isPaused !== false,
      shuffle: !!st.shuffle,
      repeat: typeof st.repeat === "number" ? st.repeat : 0,
      durationMs: Number(st.duration) || Number(item?.duration?.milliseconds) || 0,
    };
  }

  /** Stream quality: 1 low, 2 normal, 3 high, 4 very high, 5 lossless, 6 lossless 24-bit; 0 unknown. */
  quality(): number {
    const st = this.player?._state ?? this.S?.Player?.data;
    return Number(st?.playbackQuality?.bitrateLevel) || 0;
  }

  progressMs(): number {
    try {
      return Math.max(0, Number(this.S.Player.getProgress()) || 0);
    } catch {
      return 0;
    }
  }

  volume(): number {
    try {
      const v = Number(this.S.Player.getVolume());
      return Number.isFinite(v) ? v : 1;
    } catch {
      return 1;
    }
  }

  // -------------------------------------------------------------- control

  resume() {
    this.player?.resume?.();
  }
  pause() {
    this.player?.pause?.();
  }
  next() {
    this.player?.skipToNext?.();
  }
  previous() {
    this.player?.skipToPrevious?.();
  }
  seekMs(ms: number) {
    this.player?.seekTo?.(Math.max(0, Math.round(ms)));
  }
  setVolume(v01: number) {
    this.S?.Player?.setVolume?.(Math.min(1, Math.max(0, v01)));
  }
  setShuffle(on: boolean) {
    this.player?.setShuffle?.(on);
  }
  setRepeat(mode: number) {
    this.player?.setRepeat?.(mode);
  }

  /** Play `track`, inside its context when it has one so next/prev keep working. */
  async playTrack(t: Pick<SpTrack, "uri" | "uid" | "contextUri" | "index">): Promise<void> {
    if (t.contextUri && t.contextUri !== t.uri) {
      const skipTo: AnyObj = { uri: t.uri };
      if (t.uid) skipTo.uid = t.uid;
      else if (t.index != null) skipTo.index = t.index;
      try {
        await this.S.Player.playUri(t.contextUri, {}, { skipTo });
        return;
      } catch (e) {
        console.warn("[winamp] context play failed, falling back to single track", e);
      }
    }
    await this.S.Player.playUri(t.uri);
  }

  // ---------------------------------------------------------- liked songs

  /** Is `uri` in Liked Songs? */
  async isLiked(uri: string): Promise<boolean> {
    const lib = this.platform.LibraryAPI;
    try {
      const r = await lib?.contains?.(uri);
      if (Array.isArray(r)) return !!r[0];
      if (typeof r === "boolean") return r;
    } catch {
      /* fall through */
    }
    const item = this.player?._state?.item;
    return item?.uri === uri && item?.metadata?.["collection.in_collection"] === "true";
  }

  /** Add to / remove from Liked Songs. */
  async setLiked(uri: string, liked: boolean): Promise<void> {
    const lib = this.platform.LibraryAPI;
    if (lib?.add && lib?.remove) {
      await (liked ? lib.add({ uris: [uri] }) : lib.remove({ uris: [uri] }));
      return;
    }
    this.S?.Player?.setHeart?.(liked);
  }

  // --------------------------------------------------------------- events

  /** Subscribe to Spotify player updates. Returns an unsubscribe function. */
  onUpdate(cb: () => void): () => void {
    const P = this.S?.Player;
    const handler = () => cb();
    P?.addEventListener?.("songchange", handler);
    P?.addEventListener?.("onplaypause", handler);
    // Shuffle/repeat/duration changes do not fire Spicetify events; listen to the
    // raw player emitter when available, otherwise the caller's poll catches them.
    const ev = this.player?._events;
    let raw: (() => void) | null = null;
    if (ev?.addListener) {
      raw = () => cb();
      try {
        ev.addListener("update", raw);
      } catch {
        raw = null;
      }
    }
    return () => {
      P?.removeEventListener?.("songchange", handler);
      P?.removeEventListener?.("onplaypause", handler);
      if (raw) {
        try {
          (ev.removeListener ?? ev.off)?.call(ev, "update", raw);
        } catch {
          /* ignore */
        }
      }
    };
  }

  // ------------------------------------------------------------ equalizer

  get eq(): AnyObj | null {
    const api = this.platform.EqualizerAPI;
    if (!api) return null;
    try {
      if (typeof api.isSupported === "function" && !api.isSupported()) return null;
    } catch {
      return null;
    }
    return api;
  }

  // -------------------------------------------------------------- library

  username(): string | null {
    try {
      const u = this.platform.username ?? this.platform.UserAPI?._product_state?.username;
      if (u) return String(u);
    } catch {
      /* fallthrough */
    }
    return null;
  }

  async libraryEntries(folderUri?: string): Promise<LibraryEntry[]> {
    const out: LibraryEntry[] = [];
    const lib = this.platform.LibraryAPI;
    let items: AnyObj[] | null = null;
    if (lib?.getContents) {
      try {
        const res = await lib.getContents({ offset: 0, limit: 5000, ...(folderUri ? { folderUri } : {}) });
        items = res?.items ?? null;
      } catch (e) {
        console.warn("[winamp] LibraryAPI.getContents failed", e);
      }
    }
    if (!items && this.platform.RootlistAPI?.getContents) {
      try {
        const res = await this.platform.RootlistAPI.getContents(folderUri ? { folderUri } : {});
        items = res?.items ?? null;
      } catch (e) {
        console.warn("[winamp] RootlistAPI.getContents failed", e);
      }
    }
    for (const it of items ?? []) {
      if (!it?.uri) continue;
      const type = String(it.type ?? "");
      const name = String(it.name ?? "");
      if (type === "folder") out.push({ kind: "folder", uri: it.uri, name, subtitle: "Folder" });
      else if (type === "playlist")
        out.push({ kind: "playlist", uri: it.uri, name, subtitle: it.owner?.name ? `Playlist · ${it.owner.name}` : "Playlist" });
      else if (type === "album")
        out.push({
          kind: "album",
          uri: it.uri,
          name,
          subtitle: `Album · ${(it.artists ?? []).map((a: AnyObj) => a?.name).filter(Boolean).join(", ")}`,
        });
      else if (type === "collection" || /:collection$/.test(it.uri))
        out.push({ kind: "collection", uri: it.uri, name: name || "Liked Songs", subtitle: "Liked Songs" });
    }
    return out;
  }

  async likedSongsUri(): Promise<string | null> {
    let u = this.username();
    if (!u) {
      try {
        u = (await this.platform.UserAPI?.getUser?.())?.username ?? null;
      } catch {
        u = null;
      }
    }
    return u ? `spotify:user:${u}:collection` : null;
  }

  async contextName(uri: string): Promise<string> {
    try {
      if (uri.includes(":playlist:")) return (await this.platform.PlaylistAPI.getMetadata(uri))?.name ?? "Playlist";
    } catch {
      /* ignore */
    }
    if (uri.endsWith(":collection")) return "Liked Songs";
    return uri.includes(":album:") ? "Album" : "Playlist";
  }

  /** Load the tracks of any context the player can play. */
  async contextTracks(uri: string): Promise<SpTrack[]> {
    if (uri.includes(":playlist:")) return this.playlistTracks(uri);
    if (uri.includes(":album:")) return this.albumTracks(uri);
    if (uri.endsWith(":collection") || uri.includes(":collection:")) return this.likedTracks(uri);
    if (uri.includes(":track:")) {
      const one = await this.trackMeta([uri]);
      return one.map((t) => ({ ...t, contextUri: null, index: null }));
    }
    return [];
  }

  private fromPlatformItem(it: AnyObj, contextUri: string | null, index: number): SpTrack | null {
    if (!it?.uri) return null;
    return {
      uri: it.uri,
      uid: it.uid ?? null,
      title: String(it.name ?? ""),
      artist: (it.artists ?? []).map((a: AnyObj) => a?.name).filter(Boolean).join(", "),
      album: String(it.album?.name ?? ""),
      durationMs: Number(it.duration?.milliseconds) || 0,
      contextUri,
      index,
    };
  }

  async playlistTracks(uri: string): Promise<SpTrack[]> {
    const api = this.platform.PlaylistAPI;
    const out: SpTrack[] = [];
    let offset = 0;
    for (;;) {
      const res = await api.getContents(uri, { offset, limit: PAGE });
      const items: AnyObj[] = res?.items ?? [];
      items.forEach((it, i) => {
        const t = this.fromPlatformItem(it, uri, offset + i);
        if (t) out.push(t);
      });
      offset += items.length;
      const total = Number(res?.totalLength ?? 0);
      if (items.length === 0 || offset >= total || offset >= MAX_TRACKS) break;
    }
    return out;
  }

  async likedTracks(contextUri: string): Promise<SpTrack[]> {
    const api = this.platform.LibraryAPI;
    const out: SpTrack[] = [];
    let offset = 0;
    for (;;) {
      const res = await api.getTracks({ offset, limit: PAGE });
      const items: AnyObj[] = res?.items ?? [];
      items.forEach((it, i) => {
        const t = this.fromPlatformItem(it, contextUri, offset + i);
        if (t) out.push(t);
      });
      offset += items.length;
      const total = Number(res?.totalLength ?? 0);
      if (items.length === 0 || offset >= total || offset >= MAX_TRACKS) break;
    }
    return out;
  }

  async albumTracks(uri: string): Promise<SpTrack[]> {
    const G = this.S?.GraphQL;
    const defs = G?.Definitions ?? {};
    const locale = this.S?.Locale?.getLocale?.() ?? "en";
    // Spotify's own album page uses queryAlbumTracks {uri, offset, limit};
    // getAlbum additionally takes a locale. Try both before the Web API.
    const attempts: [any, (offset: number) => Record<string, unknown>][] = [];
    if (defs.queryAlbumTracks) attempts.push([defs.queryAlbumTracks, (offset) => ({ uri, offset, limit: 300 })]);
    if (defs.getAlbum) attempts.push([defs.getAlbum, (offset) => ({ uri, locale, offset, limit: 300 })]);
    for (const [def, vars] of G?.Request ? attempts : []) {
      try {
        const out: SpTrack[] = [];
        let offset = 0;
        for (;;) {
          const res = await G.Request(def, vars(offset));
          const tv = res?.data?.albumUnion?.tracksV2 ?? res?.data?.albumUnion?.tracks;
          const albumName = String(res?.data?.albumUnion?.name ?? "");
          const items: AnyObj[] = tv?.items ?? [];
          items.forEach((row, i) => {
            const tr = row?.track ?? row;
            if (!tr?.uri) return;
            out.push({
              uri: tr.uri,
              uid: row?.uid ?? null,
              title: String(tr.name ?? ""),
              artist: (tr.artists?.items ?? []).map((a: AnyObj) => a?.profile?.name).filter(Boolean).join(", "),
              album: albumName,
              durationMs: Number(tr.duration?.totalMilliseconds) || 0,
              contextUri: uri,
              index: offset + i,
            });
          });
          offset += items.length;
          const total = Number(tv?.totalCount ?? 0);
          if (items.length === 0 || offset >= total || offset >= MAX_TRACKS) break;
        }
        if (out.length) return out;
      } catch (e) {
        console.warn("[winamp] GraphQL album query failed", e);
      }
    }
    // Fallback: public Web API through Spotify's own authenticated client.
    const id = uriId(uri);
    const out: SpTrack[] = [];
    if (!id) return out;
    let url: string | null = `https://api.spotify.com/v1/albums/${id}/tracks?limit=50`;
    const meta = await this.S.CosmosAsync.get(`https://api.spotify.com/v1/albums/${id}`).catch(() => null);
    while (url && out.length < MAX_TRACKS) {
      const res: AnyObj = await this.S.CosmosAsync.get(url);
      for (const tr of res?.items ?? []) {
        out.push({
          uri: tr.uri,
          uid: null,
          title: String(tr.name ?? ""),
          artist: (tr.artists ?? []).map((a: AnyObj) => a?.name).filter(Boolean).join(", "),
          album: String(meta?.name ?? ""),
          durationMs: Number(tr.duration_ms) || 0,
          contextUri: uri,
          index: out.length,
        });
      }
      url = res?.next ?? null;
    }
    return out;
  }

  /** Metadata for loose track uris (queue items, pasted links). */
  async trackMeta(allUris: string[]): Promise<SpTrack[]> {
    const out: SpTrack[] = [];
    const uris = allUris.filter((u) => uriId(u));
    for (let i = 0; i < uris.length; i += 50) {
      const ids = uris.slice(i, i + 50).map(uriId);
      try {
        const res: AnyObj = await this.S.CosmosAsync.get(`https://api.spotify.com/v1/tracks?ids=${ids.join(",")}`);
        for (const tr of res?.tracks ?? []) {
          if (!tr?.uri) continue;
          out.push({
            uri: tr.uri,
            uid: null,
            title: String(tr.name ?? ""),
            artist: (tr.artists ?? []).map((a: AnyObj) => a?.name).filter(Boolean).join(", "),
            album: String(tr.album?.name ?? ""),
            durationMs: Number(tr.duration_ms) || 0,
            contextUri: null,
            index: null,
          });
        }
      } catch (e) {
        console.warn("[winamp] track metadata lookup failed", e);
        for (const u of uris.slice(i, i + 50)) out.push({ uri: u, uid: null, title: u, artist: "", album: "", durationMs: 0, contextUri: null, index: null });
      }
    }
    return out;
  }

  /** Upcoming queue (user-queued + context continuation) as seen by Spotify. */
  async queueTracks(): Promise<SpTrack[]> {
    let next: AnyObj[] = this.S?.Queue?.nextTracks ?? [];
    if (!next.length) {
      try {
        const q = await this.player?.getQueue?.();
        next = [...(q?.queued ?? []), ...(q?.nextUp ?? [])];
      } catch {
        next = [];
      }
    }
    const out: SpTrack[] = [];
    for (const row of next) {
      if (row?.provider === "autoplay") continue;
      if (row?.name && row?.uri?.startsWith("spotify:track:")) {
        const t = this.fromPlatformItem(row, null, null as unknown as number);
        if (t) out.push({ ...t, index: null });
        if (out.length >= 500) break;
        continue;
      }
      const ct = row?.contextTrack ?? row;
      const uri: string | undefined = ct?.uri;
      if (!uri || !uri.startsWith("spotify:track:")) continue;
      const md = ct.metadata ?? {};
      out.push({
        uri,
        uid: ct.uid ?? null,
        title: String(md.title ?? uri),
        artist: String(md.artist_name ?? ""),
        album: String(md.album_title ?? ""),
        durationMs: Number(md.duration) || 0,
        contextUri: null,
        index: null,
      });
      if (out.length >= 500) break;
    }
    return out;
  }

  /** Turn a pasted link (open.spotify.com/… or spotify:…) into a uri. */
  static parseLink(text: string): string | null {
    const s = text.trim();
    const m1 = s.match(/^spotify:(track|album|playlist):([A-Za-z0-9]{22})$/);
    if (m1) return `spotify:${m1[1]}:${m1[2]}`;
    const m2 = s.match(/open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-zA-Z]{2})?\/)?(track|album|playlist)\/([A-Za-z0-9]{22})/);
    if (m2) return `spotify:${m2[1]}:${m2[2]}`;
    return null;
  }
}
