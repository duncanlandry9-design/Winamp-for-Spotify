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
