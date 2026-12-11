# Winamp for Spotify

A [Spicetify](https://spicetify.app) extension that brings back the classic **Winamp 2** player and uses it to control Spotify.

![Winamp for Spotify](preview.png)

Click the **Winamp** button in Spotify's playbar, and a small Winamp window opens with the main player, the equalizer and the playlist. Everything in it works with Spotify: play, pause, skip, seek, volume, shuffle, repeat, the equalizer, the playlist and Liked Songs. It runs [Webamp](https://github.com/captbaritone/webamp), an open-source rebuild of Winamp, so **real Winamp skins (`.wsz` files) work as they are**.

## Contents

- [What you need](#what-you-need)
- [Install](#install)
- [Using the player](#using-the-player)
- [Skins](#skins)
- [The visualizer helper](#the-visualizer-helper-optional)
- [Good to know](#good-to-know)
- [Troubleshooting](#troubleshooting)
- [Uninstall](#uninstall)
- [Building from source](#building-from-source)
- [License](#license)

## What you need

- Spotify for desktop with [Spicetify](https://spicetify.app) installed. Tested with Spotify 1.2.89 and Spicetify 2.44.0.
- Windows, for the optional visualizer helper and the install scripts. The player itself is a normal Spicetify extension.

## Install

**From the Spicetify Marketplace (easiest)**

1. In Spotify, open the **Marketplace**, go to **Extensions** and search for **Winamp for Spotify**.
2. Click **Install**.

This gives you the full player. The visualizer helper and the skins folder (both explained below) need the files from this repository, so also follow the steps below if you want them.

**From this repository (Windows)**

1. Download this repository (**Code → Download ZIP**) and unzip it somewhere you'll keep it, for example `Documents\Winamp for Spotify`.
2. Double-click **install.cmd**. It copies `winamp.js` into Spicetify's Extensions folder, turns it on, runs `spicetify apply`, and copies your skins folder into Spotify.
3. Optional: double-click **install-visualizer-helper.cmd** for a visualizer that moves to the actual music ([details below](#the-visualizer-helper-optional)).

Install it from only one place, the Marketplace or this repository, not both.

## Using the player

Open or close the player with the **Winamp** button at the right of Spotify's playbar, or press **Ctrl+Alt+W**.

| Winamp part | What it does in Spotify |
|---|---|
| Play / Pause / Stop / Prev / Next / seek bar | Controls Spotify. Prev and Next go through Spotify, so your queue, shuffle and autoplay are respected. Stop pauses and goes back to 0:00. |
| Volume | Spotify's volume. Changes either side show on the other. |
| Shuffle / Repeat | Spotify's shuffle and repeat, kept in sync both ways. Repeat-one shows as "on". |
| Equalizer | Controls **Spotify's own equalizer** (Settings → Playback → Equalizer), so the sound really changes. Spotify has 6 bands, so the **6 middle sliders (310 Hz to 12 kHz)** each control one of them. The 2 sliders at each end do nothing. Preamp raises or lowers every band. **ON** turns Spotify's equalizer on or off. |
| Playlist | Shows the playlist or album you're playing, and follows along when you switch. Double-click a song to play it. |
| Media library | Open it with **Eject**, the **L** key, or the playlist's **LIST** button. It lists Now Playing, the play queue, Liked Songs, your playlists (folders too) and saved albums. **Enter** shows a list in the playlist without interrupting the music. **Double-click** or **Shift+Enter** shows it and starts playing. Type to filter. |
| ADD → URL | Paste a Spotify track, album or playlist link to add its songs. |
| Winamp logo | The logo at the bottom right of the main window saves the current song to **Liked Songs**, or removes it. So does the **H** key. The scrolling text confirms. |
| Visualizer | The bars and the oscilloscope. See [the visualizer helper](#the-visualizer-helper-optional). |
| Balance slider | Does nothing: Spotify has no balance control. |

**Moving and sizing the window**

- **Move** the player by dragging any title bar.
- **Resize** by dragging the window's edge or corner. The whole player scales, buttons and text included. Or press **+** and **−**, and **0** to go back to normal size.
- Closing or shading (collapsing) the equalizer or playlist shrinks the window to fit.
- **Ctrl+D** is Winamp's double-size mode.
- Your layout, size and skin are remembered for next time.

**Keyboard shortcuts** (the classic Winamp ones)

| Key | Action | Key | Action |
|---|---|---|---|
| Z | Previous | L | Media library |
| X | Play (restarts if already playing) | H | Like / unlike |
| C | Pause | T | Always on top on/off |
| V | Stop | S | Shuffle |
| B | Next | R | Repeat |
| ← / → | Seek 5 seconds | ↑ / ↓ | Volume |
| + / − / 0 | Zoom in / out / reset | Ctrl+D | Double size |

## Skins

The default skin is **Midnight Amp**, made for this project. Any classic **Winamp 2** skin works: a file ending in **`.wsz`** (newer Winamp 3 and 5 "modern" skins, `.wal`, don't). You can find thousands at the [Winamp Skin Museum](https://skins.webamp.org): open a skin there and use its download button to get the `.wsz` file.

**Use your own skin (any install, including the Marketplace)**

1. Download a `.wsz` file.
2. Open the Winamp player, **right-click** anywhere on it and choose **Skins → Load Skin…**, then pick the file. Or drag the `.wsz` file onto the player.
3. That's it. The player remembers this skin and opens with it next time. Loading another skin replaces it.

To go back to the default, right-click → **Skins → Midnight Amp (default)**. **Skins → `<Base Skin>`** is Winamp's original look.

**Keep a collection of skins in the menu (installed from this repository)**

1. Put your `.wsz` files in the **skins** folder of this repository.
2. Double-click **sync-skins.cmd**.
3. Close and reopen the Winamp player. Your skins are now listed under right-click → **Skins**, ready to pick any time.

Do step 2 again whenever you add or remove skins, and after `spicetify apply` or a Spotify update (install.cmd does it for you).

Why the extra step? The player runs inside Spotify, which works like a web page and can't look into folders on your PC. `sync-skins.cmd` copies the skins into Spotify's own files, where the player can reach them, and `spicetify apply` and Spotify updates reset those files.

Skins in the skins folder stay on your PC: they're never uploaded if you share or publish this repository.

## The visualizer helper (optional)

**What it is.** Spotify doesn't let extensions hear the music it plays, so on its own the Winamp visualizer has no sound to react to. **WinampVisHelper.exe** is a small, free program that fills that gap. It listens to the sound coming out of Spotify and passes it to the Winamp window, so the bars and the oscilloscope dance to the actual song, as they did in real Winamp.

**How it works, in plain terms:**

1. When you open the Winamp player, it asks Windows to start the helper. Install registers a `winampvis://` link for this; it works the same way a `zoom://` link opens Zoom.
2. The helper listens to **Spotify's audio only**: not your microphone, not other apps, nothing else. On older Windows (before Windows 10 version 2004) it can only listen to everything your speakers play.
3. It hands the sound to the Winamp window through a private connection that exists only inside your own PC. Nothing goes to the internet, and nothing is recorded or saved.
4. It only listens while the Winamp window is open. When you close Spotify, the helper closes too. It doesn't start with Windows.

It also makes **always on top** (the T key) work properly. Without the helper, Spotify keeps its player window above all other windows.

**Without the helper**, the visualizer imitates the music using Spotify's per-song analysis data (beats, loudness, pitch). If that data isn't available, it stays flat. Everything else works the same.

**Installing it:** double-click **install-visualizer-helper.cmd**. It copies the helper to `%LOCALAPPDATA%\WinampForSpotify` and registers the link. The helper isn't code-signed, so Windows SmartScreen may warn you the first time. Click **More info → Run anyway**. You can check exactly what it does: the full source is in `source/helper`, and it writes a log at `%LOCALAPPDATA%\WinampForSpotify\helper.log`.

## Good to know

- **The player is a Picture-in-Picture window**, the same kind Spotify uses for its own miniplayer. Only one can be open at a time, so opening Spotify's miniplayer closes Winamp.
- **Spotify updates can switch Spicetify off.** If the Winamp button disappears after an update, run `spicetify backup apply` (or `spicetify apply`), then `sync-skins.cmd` again if you use the skins folder.
- **This relies on Spotify's internal features.** A Spotify update can change them. Each feature is protected on its own, so if one breaks, the rest keeps working.
- **Local files and saving playlists aren't supported.** Winamp's "save list" and opening music files from your PC don't apply to Spotify.
- **The window size can be a few pixels off after a change.** Browsers only let a window resize itself right after a click or key press, so click anywhere in the player and it snaps to size.
- This is a fan project. It isn't affiliated with Spotify or with Winamp's owners.

## Troubleshooting

| Problem | What to try |
|---|---|
| No Winamp button | Run `spicetify apply`. Check that `winamp.js` is listed: `spicetify config extensions`. |
| Visualizer is flat | Install the helper (above). If it's installed, open Task Manager and check that **WinampVisHelper.exe** is running. If it isn't, start it yourself from `%LOCALAPPDATA%\WinampForSpotify`, then close and reopen the player. |
| Helper won't start by itself | Spotify may be blocking the `winampvis://` link. Starting `WinampVisHelper.exe` yourself always works, and it still closes with Spotify. |
| Skins from the folder don't show | Run `sync-skins.cmd`, then reopen the player. Needed again after `spicetify apply` or a Spotify update. |
| Equalizer does nothing | Make sure the **ON** button is lit, and use the 6 middle sliders. Spotify's equalizer also needs to be available in Settings → Playback. |
| Something else | Run `spicetify enable-devtools`, open DevTools in Spotify (Ctrl+Shift+I), and look for messages starting with `[winamp]`. |

## Uninstall

- Double-click **uninstall.cmd** to remove the extension, or uninstall it from the Marketplace.
- Double-click **uninstall-visualizer-helper.cmd** to remove the helper and its link. Then you can delete the `%LOCALAPPDATA%\WinampForSpotify` folder.

## Building from source

Everything is in `source/`:

- `source/extension`: the extension (TypeScript). Run `npm ci`, then `node build.mjs`, and copy `dist/winamp.js` to the repository root.
- `source/helper`: the visualizer helper (Go, standard library only). Build it with:
  `go build -trimpath -ldflags "-s -w -H windowsgui" -o WinampVisHelper.exe .`
- `source/skin/make_skin.py`: generates the Midnight Amp skin (needs Python with Pillow).

## License

This project is released under the MIT License (also in [LICENSE](LICENSE)):

```
MIT License

Copyright (c) 2026 Winamp for Spotify contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

**Third-party parts:** [Webamp](https://github.com/captbaritone/webamp) is © Jordan Eldredge and contributors (MIT). [JSZip](https://github.com/Stuk/jszip) is MIT licensed. Both are included in `winamp.js`, which credits them in its first line and carries JSZip's notice at the end. Winamp is a trademark of its owners. Skins belong to their authors.
