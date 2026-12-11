# Removes the Winamp for Spotify extension from Spicetify.
$ErrorActionPreference = "Stop"
$configFile = (spicetify -c).Trim()
spicetify config extensions winamp.js-
$ext = Join-Path (Join-Path (Split-Path -Parent $configFile) "Extensions") "winamp.js"
if (Test-Path $ext) { Remove-Item $ext }
spicetify apply
Write-Host "Removed. If you installed the visualizer helper, also double-click uninstall-visualizer-helper.cmd" -ForegroundColor Green
Read-Host "Press Enter to close"
