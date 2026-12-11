// Persistence: small prefs in localStorage, the last-used skin file in IndexedDB
// (skins can be a few MB, too big to be polite in localStorage).

const PREFS_KEY = "winamp-spotify:prefs";
const DB_NAME = "winamp-spotify";
const STORE = "skins";

export interface WindowPrefs {
  position: { x: number; y: number };
  shadeMode?: boolean;
  closed?: boolean;
  size?: [number, number];
}

export interface Prefs {
  windows?: Partial<Record<"main" | "equalizer" | "playlist", WindowPrefs>>;
  doubled?: boolean;
  followContext?: boolean;
  synthVis?: boolean;
  /** Which skin to show on open: our default, Webamp's classic base, or the saved .wsz. */
  skin?: "default" | "base" | "custom";
  /** Zoom of the whole player (dragging the window edge, or +/- keys). */
  scale?: number;
  /** The visualizer helper has connected at least once on this PC. */
  helperSeen?: boolean;
  /** Keep the player above other windows (needs the helper to turn off). */
  onTop?: boolean;
}

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const p = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}

export function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* storage full or blocked: non-fatal */
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveSkin(blob: Blob | null): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      if (blob) tx.objectStore(STORE).put(blob, "current");
      else tx.objectStore(STORE).delete("current");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadSkin(): Promise<Blob | null> {
  try {
    const db = await openDb();
    try {
      return await new Promise<Blob | null>((resolve, reject) => {
        const req = db.transaction(STORE, "readonly").objectStore(STORE).get("current");
        req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}
