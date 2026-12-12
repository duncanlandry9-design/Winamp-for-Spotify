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
- [What the scripts do](#what-the-scripts-do)
- [Building from source](#building-from-source)
- [License](#license)

## What you need

- Spotify for desktop with [Spicetify](https://spicetify.app) installed. Tested with Spotify 1.2.89 and Spicetify 2.44.0.
- Windows, for the optional visualizer helper and the install scripts. The player itself is a normal Spicetify extension.

## Install

- **Windows:** the manual install from this repository is best. It gets you everything.
- **macOS and Linux:** the Spicetify Marketplace is best. The install scripts and the visualizer helper are Windows-only.

**Windows: install from this repository (best for Windows)**

This gets you everything: the player, the visualizer helper and the skins folder.

1. Download **Winamp-for-Spotify-Windows.zip** from the [latest release](https://github.com/duncanlandry9-design/Winamp-for-Spotify/releases/latest) and unzip it somewhere you'll keep it, for example `Documents\Winamp for Spotify`. It has only the files you need. (Downloading this whole repository with **Code → Download ZIP** works too.)
2. Double-click **install.cmd**. It copies `winamp.js` into Spicetify's Extensions folder, turns it on, runs `spicetify apply`, and copies your skins folder into Spotify.
3. Optional: double-click **install-visualizer-helper.cmd** for a visualizer that moves to the actual music ([details below](#the-visualizer-helper-optional)).

**macOS and Linux: install from the Spicetify Marketplace (best for macOS and Linux)**

1. In Spotify, open the **Marketplace** and go to **Extensions**.
2. Set **Sort by** to **Last Updated**, then look for **Winamp for Spotify**. (The Marketplace sorts by stars and its search only looks through the cards already loaded, so a new extension can be hard to find otherwise. Scrolling to the bottom loads more.)
3. Click **Install**.

This gives you the player. Load skins with right-click → **Skins → Load Skin…**. Without the Windows-only helper, the visualizer imitates the music and the player window stays above other windows.

If you're on Windows and installed from the Marketplace anyway, you can still add the helper and the skins folder: download the Windows zip as in step 1 above, then run only **install-visualizer-helper.cmd** and/or **sync-skins.cmd**. Don't run install.cmd, or you'll have the extension twice.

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
| Visualizer | The bars and the oscilloscope. The bars are spaced the way you hear pitch, with bass on the left and treble on the right, and measure loudness in decibels, like modern analysers. See [the visualizer helper](#the-visualizer-helper-optional). |
| kbps / kHz | Spotify's actual stream quality: **24**, **96**, **160** or **320** kbps (Settings → Audio quality), or **16L** / **24L** for Lossless (16-bit or 24-bit). kHz is always 44 (Spotify streams at 44.1 kHz). Podcasts and other streams Spotify gives no quality for keep Winamp's default numbers. |
| Balance slider | Does nothing: Spotify has no balance control. |

**Moving and sizing the window**

- **Move** the player by dragging any title bar.
- **Resize** by dragging the window's edge or corner. The whole player scales, buttons and text included. Or press **+** and **−**, and **0** to go back to normal size.
- Closing or shading (collapsing) the equalizer or playlist shrinks the window to fit.
- **Ctrl+D** is Winamp's double-size mode.
- Your layout, size and skin are remembered for next time.

**Keyboard shortcuts** (the classic Winamp ones). **Ctrl+Alt+W** opens or closes the player from Spotify. The rest work while the Winamp window is the active window: click it first.

| Key | Action | Key | Action |
|---|---|---|---|
| Z | Previous | L | Media library |
| X | Play (restarts if already playing) | H | Like / unlike |
| C | Pause | T | Always on top on/off (needs the helper) |
| V | Stop | S | Shuffle |
| B | Next | R | Repeat |
| ← / → | Seek 5 seconds | ↑ / ↓ | Volume |
| + / − / 0 | Zoom in / out / reset | Ctrl+D | Double size |

In the media library:

| Key | Action | Key | Action |
|---|---|---|---|
| ↑ / ↓ | Move the selection | Page Up / Page Down | Move 10 rows |
| Enter | Open, or show the list in the playlist | Shift+Enter | Show the list and start playing |
| Backspace | Go back (when the filter box is empty) | Esc | Close |
| Any letter | Filter the list | | |

In the **ADD → URL** box, **Enter** adds the link and **Esc** closes it.

## Skins

The player opens with Winamp's own classic skin. Any classic **Winamp 2** skin works: a file ending in **`.wsz`** (newer Winamp 3 and 5 "modern" skins, `.wal`, don't). You can find thousands at the [Winamp Skin Museum](https://skins.webamp.org): open a skin there and use its download button to get the `.wsz` file.

**Use your own skin (any install, including the Marketplace)**

1. Download a `.wsz` file.
2. Open the Winamp player, **right-click** anywhere on it and choose **Skins → Load Skin…**, then pick the file. Or drag the `.wsz` file onto the player.
3. That's it. The player remembers this skin and opens with it next time. Loading another skin replaces it.

To go back to the classic skin, right-click → **Skins → `<Base Skin>`**.

**Keep a collection of skins in the menu (installed from this repository)**

1. Put your `.wsz` files in the **skins** folder (next to install.cmd).
2. Double-click **sync-skins.cmd**.
3. Close and reopen the Winamp player. Your skins are now listed under right-click → **Skins**, ready to pick any time.

Do step 2 again whenever you add or remove skins, and after `spicetify apply` or a Spotify update. Running install.cmd also does it.

Why the extra step? The player runs inside Spotify, which works like a web page and can't look into folders on your PC. `sync-skins.cmd` copies the skins into Spotify's own files, where the player can reach them, and `spicetify apply` and Spotify updates reset those files.

Skins in the skins folder stay on your PC: they're never uploaded if you share or publish this repository.

## The visualizer helper (optional)

**What it is.** Spotify doesn't let extensions hear the music it plays, so on its own the Winamp visualizer has no sound to react to. **WinampVisHelper.exe** is a small, free program that fills that gap. It listens to the sound coming out of Spotify and passes it to the Winamp window, so the bars and the oscilloscope dance to the actual song, as they did in real Winamp.

**How it works, in plain terms:**

1. Once installed, the helper starts with Windows and waits quietly in the background, using no CPU until you open the Winamp player. You install it once; it keeps working after you close and reopen Spotify or restart your PC.
2. The helper listens to **Spotify's audio only**: not your microphone, not other apps, nothing else. It never listens to everything your speakers play: on older Windows (before Windows 10 version 2004), which can't single out one app, the visualizer imitates the music instead.
3. It hands the sound to the Winamp window through a private connection that exists only inside your own PC. Nothing goes to the internet, and nothing is recorded or saved.
4. It only listens while the Winamp window is open. The rest of the time it just waits for the player to connect.

It also lets the player behave like a normal window: other windows can cover it, and **always on top** (the T key) can be switched on and off. Without the helper, the player window always stays above every other window. That's built into Spotify's pop-out windows, and an extension can't change it.

**Without the helper**, the visualizer imitates the music using Spotify's per-song analysis data (beats, loudness, pitch). If that data isn't available, it stays flat. Everything else works the same.

**Installing it:** double-click **install-visualizer-helper.cmd**. It copies the helper to `%LOCALAPPDATA%\WinampForSpotify`, sets it to start with Windows, and starts it right away. The helper isn't code-signed, so Windows SmartScreen may warn you the first time. Click **More info → Run anyway**. You can check exactly what it does: the full source is in `source/helper`, and it writes a log at `%LOCALAPPDATA%\WinampForSpotify\helper.log`.

**Checking the file is genuine (optional):** every file has a unique fingerprint (its SHA-256). To see the helper's, open PowerShell in the folder you unzipped and run `Get-FileHash WinampVisHelper.exe`. It should show:

```
6681CF7F456BA84684D9AB817D817752DFF507C1EFA071B142EA7467E457A18D
```

If it doesn't match, don't run it. To check that it really is built from the published source, install [Go](https://go.dev/dl/) 1.27.4, download this repository (**Code → Download ZIP**), and run this in its `source\helper` folder. It builds a new `WinampVisHelper.exe` there with the same fingerprint:

```powershell
$env:GOOS="windows"; $env:GOARCH="amd64"; go build -buildvcs=false -trimpath -ldflags "-s -w -H windowsgui" -o WinampVisHelper.exe .
```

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
| Visualizer is flat | Install the helper (above). If it's installed, open Task Manager and check that **WinampVisHelper.exe** is running. If it isn't, run **install-visualizer-helper.cmd** again. The open player finds it by itself within about 30 seconds, or reopen the player. |
| Message: "the visualizer helper isn't running" | The helper was installed before but isn't running now (for example, it was closed in Task Manager). Run **install-visualizer-helper.cmd** again. |
| Player stays above every window | The helper isn't running. Run **install-visualizer-helper.cmd** again (it also restarts the helper), then reopen the player. |
| Skins from the folder don't show | Run `sync-skins.cmd`, then reopen the player. Needed again after `spicetify apply` or a Spotify update. |
| "Failed to download skin" for a skin from the folder | Run `sync-skins.cmd` again, then reopen the player. Older versions copied names with spaces, which Spotify can't serve. |
| A skin won't load ("too large") | Skins over 20 MB, or that would unpack to over 50 MB, are refused so a broken or booby-trapped file can't freeze Spotify. Real Winamp skins are far smaller; try another copy of the skin. |
| Equalizer does nothing | Make sure the **ON** button is lit, and use the 6 middle sliders. Spotify's equalizer also needs to be available in Settings → Playback. |
| Something else | Run `spicetify enable-devtools`, open DevTools in Spotify (Ctrl+Shift+I), and look for messages starting with `[winamp]`. |

## Uninstall

- Double-click **uninstall.cmd** to remove the extension, or uninstall it from the Marketplace.
- Double-click **uninstall-visualizer-helper.cmd** to stop the helper and stop it starting with Windows. Then you can delete the `%LOCALAPPDATA%\WinampForSpotify` folder.

## What the scripts do

Every script in this repository, word for word, so you can see exactly what you're running before you double-click it. Click a name to see its code.

**install.cmd**: Runs install.ps1 (the double-click version).

<details>
<summary>Show install.cmd</summary>

```bat
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
```

</details>

**install.ps1**: Copies `winamp.js` into Spicetify's Extensions folder, adds it to Spicetify's extension list (only if it isn't there yet), runs `spicetify apply`, then runs sync-skins.ps1.

<details>
<summary>Show install.ps1</summary>

```powershell
# Installs the Winamp for Spotify extension into Spicetify and re-applies it.
# Easiest: double-click install.cmd in this folder.
# (or in a terminal:  powershell -ExecutionPolicy Bypass -File .\install.ps1)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not (Get-Command spicetify -ErrorAction SilentlyContinue)) {
    Write-Host "Spicetify isn't on your PATH. Install it first: https://spicetify.app" -ForegroundColor Red
    Read-Host "Press Enter to exit"; exit 1
}

$configFile = (spicetify -c).Trim()
$extDir = Join-Path (Split-Path -Parent $configFile) "Extensions"
New-Item -ItemType Directory -Force -Path $extDir | Out-Null
Copy-Item (Join-Path $here "winamp.js") (Join-Path $extDir "winamp.js") -Force
Write-Host "Copied winamp.js to $extDir"

# Add to the extension list only if it isn't there already.
$current = (Select-String -Path $configFile -Pattern '^\s*extensions\s*=' | Select-Object -First 1).Line
if ($current -notmatch '(^|[=|\s])winamp\.js(\||\s|$)') {
    spicetify config extensions winamp.js
}
spicetify apply
# apply resets Spotify's files, so copy the skins folder in afterwards.
& (Join-Path $here "sync-skins.ps1")

Write-Host ""
Write-Host "Done. In Spotify, click the new Winamp button at the right of the playbar (or press Ctrl+Alt+W)." -ForegroundColor Green
Write-Host "Optional: double-click install-visualizer-helper.cmd for the real-audio visualizer (see README)."
Read-Host "Press Enter to close"
```

</details>

**sync-skins.cmd**: Runs sync-skins.ps1 and waits for a key press so you can read the result.

<details>
<summary>Show sync-skins.cmd</summary>

```bat
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0sync-skins.ps1"
pause
```

</details>

**sync-skins.ps1**: Finds Spotify's folder (from Spicetify's settings), clears its `winamp-skins` folder, copies every `.wsz` from the **skins** folder into it under a web-safe name (spaces and other special characters become `_`; the player shows `_` as a space), and writes the list of names the player reads.

<details>
<summary>Show sync-skins.ps1</summary>

```powershell
# Makes every .wsz in the "skins" folder show up in the Winamp player (right-click > Skins).
# The player runs inside Spotify and can only read files Spotify serves, so this copies them
# into Spotify's xpui folder. Run it again after adding skins, and after `spicetify apply`
# or a Spotify update (both reset that folder). install.cmd runs it too.
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $here "skins"

$spotify = Join-Path $env:APPDATA "Spotify"
if (Get-Command spicetify -ErrorAction SilentlyContinue) {
    $line = Select-String -Path (spicetify -c).Trim() -Pattern '^\s*spotify_path\s*=\s*(\S.*)$' | Select-Object -First 1
    if ($line) { $spotify = $line.Matches[0].Groups[1].Value.Trim() }
}
$xpui = Join-Path $spotify "Apps\xpui"
if (-not (Test-Path $xpui -PathType Container)) {
    Write-Host "Spotify's xpui folder wasn't found at $xpui. Run 'spicetify apply' first, then try again." -ForegroundColor Red
    exit 1
}

$dst = Join-Path $xpui "winamp-skins"
if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
New-Item -ItemType Directory -Path $dst | Out-Null
# Spotify's file server doesn't decode %20 and the like, so each copy gets a web-safe name
# (anything but letters, digits, . _ - becomes _). The player shows _ as a space.
$taken = @{}
$names = @(Get-ChildItem -Path $src -Filter *.wsz -File -ErrorAction SilentlyContinue | Where-Object Extension -eq ".wsz" | ForEach-Object {
    $base = $_.BaseName -replace '[^A-Za-z0-9._-]', '_'
    $name = "$base.wsz"; $i = 2
    while ($taken.ContainsKey($name)) { $name = "$base-$i.wsz"; $i++ }
    $taken[$name] = $true
    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $dst $name)
    $name
})
# The player reads this list (a browser page can't list folders). No BOM.
[IO.File]::WriteAllText((Join-Path $dst "index.json"), (ConvertTo-Json -InputObject $names -Compress))
Write-Host "Synced $($names.Count) skin(s) to $dst. Reopen the Winamp player to see them under Skins." -ForegroundColor Green
```

</details>

**uninstall.cmd**: Runs uninstall.ps1.

<details>
<summary>Show uninstall.cmd</summary>

```bat
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1"
```

</details>

**uninstall.ps1**: Removes `winamp.js` from Spicetify's extension list and Extensions folder, then runs `spicetify apply`.

<details>
<summary>Show uninstall.ps1</summary>

```powershell
# Removes the Winamp for Spotify extension from Spicetify.
$ErrorActionPreference = "Stop"
$configFile = (spicetify -c).Trim()
spicetify config extensions winamp.js-
$ext = Join-Path (Join-Path (Split-Path -Parent $configFile) "Extensions") "winamp.js"
if (Test-Path $ext) { Remove-Item $ext }
spicetify apply
Write-Host "Removed. If you installed the visualizer helper, also double-click uninstall-visualizer-helper.cmd" -ForegroundColor Green
Read-Host "Press Enter to close"
```

</details>

**install-visualizer-helper.cmd**: Stops any running copy of the helper, then runs `WinampVisHelper.exe --install`. The install itself happens inside the helper: it copies itself to `%LOCALAPPDATA%\WinampForSpotify`, adds a start-with-Windows entry (`HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run`, value `WinampVisHelper`), and starts. That code is in `source/helper/install_windows.go`.

<details>
<summary>Show install-visualizer-helper.cmd</summary>

```bat
@echo off
rem Stop an older running copy so it can be replaced.
taskkill /IM WinampVisHelper.exe /F >nul 2>&1
timeout /t 1 /nobreak >nul
"%~dp0WinampVisHelper.exe" --install
```

</details>

**uninstall-visualizer-helper.cmd**: Runs `WinampVisHelper.exe --uninstall`, which removes the start-with-Windows entry, then stops the helper.

<details>
<summary>Show uninstall-visualizer-helper.cmd</summary>

```bat
@echo off
"%LOCALAPPDATA%\WinampForSpotify\WinampVisHelper.exe" --uninstall
taskkill /IM WinampVisHelper.exe /F >nul 2>&1
```

</details>

## Building from source

Everything is in `source/`:

- `source/extension`: the extension (TypeScript). Run `npm ci`, then `node build.mjs`, and copy `dist/winamp.js` to the repository root.
- `source/helper`: the visualizer helper (Go 1.27.4, standard library only). In that folder, build it into the repository root with:
  `go build -buildvcs=false -trimpath -ldflags "-s -w -H windowsgui" -o ../../WinampVisHelper.exe .` (on Windows; elsewhere set `GOOS=windows GOARCH=amd64`). This gives the exact file whose fingerprint is listed [above](#the-visualizer-helper-optional).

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
