// "Media library" overlay shown inside the player window. Drawn with the
// active skin's playlist colours (PLEDIT.TXT) so it looks native to any skin.

import type { LibraryEntry, Spotify } from "./spotify";

export interface PlaylistStyle {
  normal: string;
  current: string;
  normalbg: string;
  selectedbg: string;
  font: string;
}

export interface PickResult {
  uri: string;
  name: string;
  playNow: boolean;
}

const CSS = `
.wsp-ov{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;box-sizing:border-box;
  border:1px solid var(--n);background:var(--bg);color:var(--n);font:10px/1.35 var(--f),Arial,sans-serif;user-select:none}
.wsp-ov *{box-sizing:border-box}
.wsp-hd{display:flex;gap:4px;align-items:center;padding:3px 4px;border-bottom:1px solid var(--n)}
.wsp-hd b{flex:1;color:var(--c);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:bold}
.wsp-btn{background:var(--bg);color:var(--n);border:1px solid var(--n);font:inherit;padding:0 5px;cursor:pointer;line-height:14px}
.wsp-btn:hover{color:var(--c);border-color:var(--c)}
.wsp-in{width:100%;background:var(--bg);color:var(--c);border:0;border-bottom:1px solid var(--n);font:inherit;padding:3px 5px;outline:none}
.wsp-ls{flex:1;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:var(--n) var(--bg)}
.wsp-r{display:flex;gap:6px;padding:1px 5px;white-space:nowrap;cursor:default}
.wsp-r span{overflow:hidden;text-overflow:ellipsis}
.wsp-r .t{flex:1;min-width:0}
.wsp-r .s{flex:0 1 45%;opacity:.75;text-align:right}
.wsp-r.sel{background:var(--sb);color:var(--c)}
.wsp-msg{padding:8px 6px;color:var(--c);white-space:normal}
.wsp-ft{padding:2px 5px;border-top:1px solid var(--n);opacity:.8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;

export class LibraryOverlay {
  private root: HTMLDivElement | null = null;
  private resolve: ((r: PickResult | null) => void) | null = null;
  private stack: { title: string; folderUri?: string }[] = [];
  private entries: LibraryEntry[] = [];
  private filtered: LibraryEntry[] = [];
  private sel = 0;
  private listEl!: HTMLDivElement;
  private inputEl!: HTMLInputElement;
  private titleEl!: HTMLElement;
  private loadSeq = 0;

  constructor(
    private doc: Document,
    private sp: Spotify,
    private style: () => PlaylistStyle,
  ) {}

  get isOpen() {
    return this.root != null;
  }

  private mount(): HTMLDivElement {
    const d = this.doc;
    if (!d.getElementById("wsp-style")) {
      const st = d.createElement("style");
      st.id = "wsp-style";
      st.textContent = CSS;
      d.head.appendChild(st);
    }
    const s = this.style();
    const root = d.createElement("div");
    root.className = "wsp-ov";
    root.style.setProperty("--n", s.normal);
    root.style.setProperty("--c", s.current);
    root.style.setProperty("--bg", s.normalbg);
    root.style.setProperty("--sb", s.selectedbg);
    root.style.setProperty("--f", JSON.stringify(s.font));
    root.addEventListener("keydown", (e) => e.stopPropagation());
    root.addEventListener("pointerdown", (e) => e.stopPropagation());
    d.body.appendChild(root);
    this.root = root;
    return root;
  }

  close(result: PickResult | null = null) {
    this.root?.remove();
    this.root = null;
    const r = this.resolve;
    this.resolve = null;
    r?.(result);
  }

  /** Browse playlists / albums / liked songs. Resolves with the pick or null. */
  browse(): Promise<PickResult | null> {
    this.close(null);
    const root = this.mount();
    root.innerHTML = `<div class="wsp-hd"><button class="wsp-btn" data-a="back" title="Back (Backspace)">&lt;</button><b>Media Library</b><button class="wsp-btn" data-a="x" title="Close (Esc)">X</button></div>
<input class="wsp-in" placeholder="Type to filter…" spellcheck="false"><div class="wsp-ls" tabindex="-1"></div>
<div class="wsp-ft">Enter: load into playlist · Double-click / Shift+Enter: load &amp; play</div>`;
    this.titleEl = root.querySelector("b")!;
    this.listEl = root.querySelector(".wsp-ls") as HTMLDivElement;
    this.inputEl = root.querySelector(".wsp-in") as HTMLInputElement;
    root.querySelector('[data-a="x"]')!.addEventListener("click", () => this.close(null));
    root.querySelector('[data-a="back"]')!.addEventListener("click", () => this.back());
    this.inputEl.addEventListener("input", () => this.applyFilter());
    this.inputEl.addEventListener("keydown", (e) => this.onKey(e));
    this.listEl.addEventListener("click", (e) => {
      const i = this.rowIndex(e);
      if (i >= 0) this.moveSel(i - this.sel);
      this.inputEl.focus();
    });
    this.listEl.addEventListener("dblclick", (e) => {
      const i = this.rowIndex(e);
      if (i >= 0) this.choose(i, true);
    });
    this.stack = [{ title: "Media Library" }];
    void this.load();
    this.inputEl.focus();
    return new Promise((res) => (this.resolve = res));
  }

  /** Small prompt for a pasted Spotify link. Resolves with a uri or null. */
  promptUrl(): Promise<string | null> {
    this.close(null);
    const root = this.mount();
    root.innerHTML = `<div class="wsp-hd"><b>Add Spotify link</b><button class="wsp-btn" data-a="x">X</button></div>
<input class="wsp-in" placeholder="Paste a track, album or playlist link / URI" spellcheck="false">
<div class="wsp-msg">Examples:<br>https://open.spotify.com/album/…<br>spotify:playlist:…</div><div class="wsp-ls"></div>`;
    const input = root.querySelector(".wsp-in") as HTMLInputElement;
    const msg = root.querySelector(".wsp-msg") as HTMLDivElement;
    return new Promise((res) => {
      this.resolve = (r) => res(r ? r.uri : null);
      root.querySelector('[data-a="x"]')!.addEventListener("click", () => this.close(null));
      input.addEventListener("keydown", (e) => {
        if (e.key === "Escape") this.close(null);
        if (e.key !== "Enter") return;
        const uri = (this.sp.constructor as typeof Spotify).parseLink(input.value);
        if (!uri) {
          msg.textContent = "That is not a Spotify track, album or playlist link.";
          return;
        }
        this.close({ uri, name: uri, playNow: false });
      });
      input.focus();
    });
  }

  private rowIndex(e: Event): number {
    const row = (e.target as HTMLElement).closest(".wsp-r") as HTMLElement | null;
    return row ? Number(row.dataset.i) : -1;
  }

  private async load() {
    const seq = ++this.loadSeq;
    const top = this.stack[this.stack.length - 1];
    this.titleEl.textContent = top.title;
    this.listEl.innerHTML = `<div class="wsp-msg">Loading…</div>`;
    let entries: LibraryEntry[] = [];
    try {
      if (!top.folderUri) {
        const st = this.sp.state();
        if (st.contextUri && !st.contextUri.includes(":track:")) {
          entries.push({ kind: "context", uri: st.contextUri, name: "Now Playing", subtitle: await this.sp.contextName(st.contextUri) });
        }
        entries.push({ kind: "queue", uri: "queue", name: "Play Queue", subtitle: "Up next in Spotify" });
        const liked = await this.sp.likedSongsUri();
        if (liked) entries.push({ kind: "collection", uri: liked, name: "Liked Songs", subtitle: "Your liked songs" });
      }
      const lib = await this.sp.libraryEntries(top.folderUri);
      for (const e of lib) if (!(e.kind === "collection" && entries.some((x) => x.kind === "collection"))) entries.push(e);
    } catch (err) {
      console.error("[winamp] library load failed", err);
      if (seq === this.loadSeq) {
        const m = this.doc.createElement("div");
        m.className = "wsp-msg";
        m.textContent = `Could not read your library (${String(err).slice(0, 80)}).`;
        this.listEl.replaceChildren(m);
      }
      return;
    }
    if (seq !== this.loadSeq || !this.root) return;
    this.entries = entries;
    this.inputEl.value = "";
    this.applyFilter();
  }

  private applyFilter() {
    const q = this.inputEl.value.trim().toLowerCase();
    this.filtered = q ? this.entries.filter((e) => (e.name + " " + e.subtitle).toLowerCase().includes(q)) : this.entries;
    this.sel = 0;
    this.render();
  }

  private render() {
    const d = this.doc;
    const frag = d.createDocumentFragment();
    if (!this.filtered.length) {
      const m = d.createElement("div");
      m.className = "wsp-msg";
      m.textContent = this.entries.length ? "No matches." : "Nothing here.";
      frag.appendChild(m);
    }
    this.filtered.forEach((e, i) => {
      const r = d.createElement("div");
      r.className = "wsp-r" + (i === this.sel ? " sel" : "");
      r.dataset.i = String(i);
      const t = d.createElement("span");
      t.className = "t";
      t.textContent = (e.kind === "folder" ? "[+] " : "") + e.name;
      const s = d.createElement("span");
      s.className = "s";
      s.textContent = e.subtitle;
      r.append(t, s);
      frag.appendChild(r);
    });
    this.listEl.replaceChildren(frag);
  }

  private moveSel(delta: number) {
    if (!this.filtered.length) return;
    this.sel = Math.max(0, Math.min(this.filtered.length - 1, this.sel + delta));
    const rows = this.listEl.children;
    for (let i = 0; i < rows.length; i++) rows[i].classList.toggle("sel", i === this.sel);
    (rows[this.sel] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
  }

  private onKey(e: KeyboardEvent) {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        this.moveSel(1);
        break;
      case "ArrowUp":
        e.preventDefault();
        this.moveSel(-1);
        break;
      case "PageDown":
        e.preventDefault();
        this.moveSel(10);
        break;
      case "PageUp":
        e.preventDefault();
        this.moveSel(-10);
        break;
      case "Enter":
        e.preventDefault();
        if (this.filtered.length) this.choose(this.sel, e.shiftKey);
        break;
      case "Escape":
        e.preventDefault();
        this.close(null);
        break;
      case "Backspace":
        if (!this.inputEl.value) {
          e.preventDefault();
          this.back();
        }
        break;
    }
  }

  private back() {
    if (this.stack.length > 1) {
      this.stack.pop();
      void this.load();
    }
  }

  private choose(i: number, playNow: boolean) {
    const e = this.filtered[i];
    if (!e) return;
    if (e.kind === "folder") {
      this.stack.push({ title: e.name, folderUri: e.uri });
      void this.load();
      return;
    }
    this.close({ uri: e.uri, name: e.name, playNow });
  }
}
