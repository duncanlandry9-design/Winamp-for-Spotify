// Pure helpers that map Winamp's 10-band EQ onto Spotify's own 6-band
// equalizer and back: the 6 middle Winamp sliders, one per Spotify band.
// Kept free of browser/Spotify globals so it can be unit-tested in Node.

/** Winamp 2.x band centre frequencies, in slider order. */
export const WINAMP_BANDS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000] as const;

/** Winamp sliders are +/-12 dB, stored by Webamp as 0..100 with 50 = 0 dB. */
const WINAMP_MAX_DB = 12;

/** Spotify's equalizer range. Spotify's settings UI uses the same +/-12 dB scale. */
const SPOTIFY_MAX_DB = 12;

export const sliderToDb = (value: number): number => (value / 100) * 24 - 12;
export const dbToSlider = (db: number): number => clamp(((db + 12) / 24) * 100, 0, 100);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Round to Spotify's slider step (0.1 dB) and kill negative zero. */
export function roundGain(db: number): number {
  const r = Math.round(db * 10) / 10;
  return r === 0 ? 0 : r;
}

export interface SpotifyFilter {
  key: string;
  frequency: number;
  gain: number;
  [extra: string]: unknown;
}

/** Winamp sliders that drive Spotify: the 6 middle ones (310 Hz..12 kHz). The 2 at each end do nothing. */
const FIRST_LIVE_BAND = 2;
const LIVE_BANDS = 6;

/** Winamp band index for each filter: the n-th lowest Spotify filter gets the n-th middle slider. */
function bandFor(filters: ReadonlyArray<Pick<SpotifyFilter, "frequency">>): number[] {
  const rank = filters.map((_, i) => i).sort((a, b) => filters[a].frequency - filters[b].frequency);
  const out = new Array<number>(filters.length);
  // shortcut: a 7th+ Spotify band would share the 12 kHz slider, revisit if Spotify adds bands.
  rank.forEach((fi, r) => (out[fi] = FIRST_LIVE_BAND + Math.min(r, LIVE_BANDS - 1)));
  return out;
}

/**
 * Winamp state (10 band dB values + preamp dB) -> gain for each Spotify filter.
 * Spotify has no preamp, so the preamp is added to every band and the result
 * is clamped to Spotify's range.
 */
export function winampToSpotifyGains(
  bandsDb: ReadonlyArray<number>,
  preampDb: number,
  filters: ReadonlyArray<Pick<SpotifyFilter, "frequency">>,
): number[] {
  return bandFor(filters).map((b) => roundGain(clamp((bandsDb[b] ?? 0) + preampDb, -SPOTIFY_MAX_DB, SPOTIFY_MAX_DB)));
}

/** Spotify filters -> 10 Winamp band dB values (outer 4 and preamp at 0). */
export function spotifyToWinampDb(filters: ReadonlyArray<Pick<SpotifyFilter, "frequency" | "gain">>): number[] {
  const out = WINAMP_BANDS.map(() => 0);
  bandFor(filters).forEach((b, i) => (out[b] = clamp(Number(filters[i].gain) || 0, -WINAMP_MAX_DB, WINAMP_MAX_DB)));
  return out;
}
