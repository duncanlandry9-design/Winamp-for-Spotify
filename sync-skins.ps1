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
