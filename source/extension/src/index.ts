// Single entry point, loaded twice:
//  * by Spicetify in Spotify's main window  -> adds the Winamp button
//  * by us inside the player window          -> runs Webamp + the Spotify bridge
import { runPlayer, type Host } from "./pip";
import { runMain } from "./main";

const w = window as any;
const host: Host | undefined = w.__WSP_HOST__;

if (host) {
  runPlayer(window as any, host).catch((e) => {
    console.error("[winamp] player failed to start", e);
    host.Spicetify?.showNotification?.(`Winamp failed to start: ${(e as Error)?.message ?? e}`, true);
  });
} else {
  const cs = document.currentScript as HTMLScriptElement | null;
  let src = cs?.src || null;
  if (!src) {
    const el = [...document.querySelectorAll("script[src]")].find((s) => /extensions\/winamp[^/]*\.js(\?|$)/.test((s as HTMLScriptElement).src));
    src = (el as HTMLScriptElement | undefined)?.src ?? null;
  }
  runMain(src);
}
