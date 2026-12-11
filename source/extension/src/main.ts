// Runs in Spotify's main window: adds the "Winamp" button and opens the
// always-on-top player window (Document Picture-in-Picture, the same
// mechanism Spotify's own miniplayer uses).

import { clampScale, defaultLayout, layoutBounds, type Host } from "./pip";
import { loadPrefs } from "./storage";

const ICON = `<svg role="img" height="16" width="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
<path d="M1.5 2A1.5 1.5 0 0 0 0 3.5v9A1.5 1.5 0 0 0 1.5 14h13a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 14.5 2h-13zM1.5 3.5h13v2h-13v-2zm0 3.5h5.25v5.5H1.5V7zm6.75 0h6.25v1.25H8.25V7zm0 2.5h6.25v1.25H8.25V9.5zm0 2.5h4v.5h-4V12z"/>
<path d="M2.5 11.75V9.5h.9v2.25h-.9zm1.3 0V8.25h.9v3.5h-.9zm1.3 0V10h.9v1.75h-.9z"/></svg>`;

export function initialSize(): { width: number; height: number } {
  const prefs = loadPrefs();
  const layout = defaultLayout(prefs);
  const doubled = !!prefs.doubled;
  const pseudo = {
    display: { doubled },
    windows: {
      genWindows: {
        main: { open: true, shade: layout.main.shadeMode, size: [0, 0], position: { x: layout.main.position.left, y: layout.main.position.top }, canDouble: true },
        equalizer: { open: !layout.equalizer.closed, shade: layout.equalizer.shadeMode, size: [0, 0], position: { x: layout.equalizer.position.left, y: layout.equalizer.position.top }, canDouble: true },
        playlist: {
          open: !layout.playlist.closed,
          shade: layout.playlist.shadeMode,
          size: [layout.playlist.size.extraWidth, layout.playlist.size.extraHeight],
          position: { x: layout.playlist.position.left, y: layout.playlist.position.top },
          canDouble: false,
        },
      },
    },
  };
  const b = layoutBounds(pseudo) ?? { left: 0, top: 0, right: 275, bottom: 116 };
  const k = clampScale(prefs.scale ?? 1);
  return { width: Math.round(Math.max(275, b.right - b.left) * k), height: Math.round(Math.max(14, b.bottom - b.top) * k) };
}

export function runMain(scriptSrc: string | null) {
  const w = window as any;
  if (w.__WSP_MAIN__) return;
  w.__WSP_MAIN__ = true;

  let pip: Window | null = null;
  let opening = false;
  let button: any = null;

  const S = () => w.Spicetify;

  // Hand the winampvis:// link to Windows from a hidden frame, so Spotify's
  // own page never navigates away. Once per Spotify session is enough: the
  // helper then keeps running until Spotify closes.
  let launched = false;
  function launchHelper() {
    if (launched) return;
    launched = true;
    try {
      const f = document.createElement("iframe");
      f.style.display = "none";
      f.src = "winampvis://start";
      document.body.appendChild(f);
      setTimeout(() => f.remove(), 3000);
    } catch (e) {
      console.warn("[winamp] could not launch the visualizer helper", e);
    }
  }

  async function open() {
    const Sp = S();
    if (pip && !pip.closed) {
      pip.close();
      return;
    }
    if (opening) return;
    const dpip = w.documentPictureInPicture;
    if (!dpip?.requestWindow) {
      Sp?.showNotification?.("Winamp: this Spotify version has no Picture-in-Picture support.", true);
      return;
    }
    if (!scriptSrc) {
      Sp?.showNotification?.("Winamp: could not find the extension's script URL.", true);
      return;
    }
    opening = true;
    try {
      const { width, height } = initialSize();
      const win: Window = await dpip.requestWindow({ width, height, disallowReturnToOpener: true });
      pip = win;
      const host: Host = {
        Spicetify: Sp,
        onClosed: () => {
          if (pip === win) pip = null;
          if (button) button.active = false;
        },
        launchHelper,
      };
      (win as any).__WSP_HOST__ = host;
      const s = win.document.createElement("script");
      s.src = scriptSrc;
      s.onerror = () => {
        Sp?.showNotification?.("Winamp: failed to load the player script.", true);
        win.close();
      };
      // Also here, not only in the player: the window can close before its script runs.
      win.addEventListener("pagehide", host.onClosed);
      win.document.head.appendChild(s);
      if (button) button.active = true;
    } catch (e) {
      console.error("[winamp] could not open player window", e);
      Sp?.showNotification?.(`Winamp: could not open the player window (${(e as Error)?.message ?? e}).`, true);
    } finally {
      opening = false;
    }
  }

  (function waitForSpicetify() {
    const Sp = S();
    if (!Sp?.Player?.origin || !Sp?.Platform || !Sp?.Playbar?.Button) {
      setTimeout(waitForSpicetify, 300);
      return;
    }
    button = new Sp.Playbar.Button("Winamp", ICON, () => void open(), false, false, true);
    try {
      Sp.Mousetrap?.bind?.("ctrl+alt+w", (e: Event) => {
        e?.preventDefault?.();
        void open();
      });
    } catch {
      /* shortcut is optional */
    }
    w.WinampForSpotify = { open };
  })();
}
