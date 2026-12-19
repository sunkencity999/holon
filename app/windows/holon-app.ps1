# holon-app.ps1 - what the deck's Start menu and Desktop icons run on Windows.
#
# The deck runs in WSL (Docker). Its dashboard is published on this machine's
# loopback, so its window is a Windows browser's:
#
#   holon-app.ps1 -HolonPath /home/me/holon/holon [-Distro Ubuntu] [-Port 7750]
#                 [-Mode fullscreen|window|kiosk|tab] [-Wait 120] [-Plan]
#
#   1. If the dashboard does not answer, the deck is started in WSL
#      (wsl.exe ... holon start). Docker Desktop is started first when it is
#      installed and not running, and the start is tried again until -Wait
#      seconds have passed.
#   2. If the deck's window is already open it is brought to the front.
#   3. Otherwise the dashboard opens in a Chromium-family browser in app mode,
#      with a profile of its own (%LOCALAPPDATA%\Holon\browser): it remembers
#      that this one page may use the microphone, and nothing else about you.
#      HOLON_BROWSER names a browser; without one the page opens in the usual
#      browser. -Mode tab asks for that. HOLON_BROWSER_ARGS: more words for
#      the browser, separated by spaces.
#
# The shortcut runs this hidden, so whatever goes wrong is said in a message
# box, and kept in %LOCALAPPDATA%\Holon\logs\app.log. -Plan prints what would
# be done and does none of it. Exit: 0 open, 1 could not, 2 bad arguments.
#
# RUN ON WINDOWS BY tests\windows\icon.ps1 ONLY, on a GitHub Actions runner
# (Windows Server, Windows PowerShell 5.1): the shortcuts, the icon, the click
# and the second click that brings the window forward. NOT YET RUN FROM WSL:
# starting the deck through wsl.exe, and Docker Desktop, are untried.
#
# Windows PowerShell 5.1 compatible, ASCII only.

param(
    [string]$HolonPath = '',
    [string]$Distro = '',
    [int]$Port = 7750,
    [string]$Mode = 'fullscreen',
    [int]$Wait = 120,
    [switch]$Plan
)

# Windows PowerShell started from a PowerShell 7 window inherits PowerShell 7's
# module folders, and then loads PowerShell 7's copies of its own modules.
# Leave those folders out, for this process and the ones it starts.
if ($PSVersionTable.PSVersion.Major -le 5 -and $env:PSModulePath) {
    try {
        $ownModules = "$PSHOME\Modules"
        $kept = @($env:PSModulePath -split ";" | Where-Object {
            $_ -and (($_.TrimEnd("\") -eq $ownModules) -or (
                ($_ -notmatch '\\PowerShell\\Modules\\?$') -and
                -not (Test-Path -LiteralPath ($_.TrimEnd("\") + "\Microsoft.PowerShell.Utility"))))
        })
        if (-not ($kept | Where-Object { $_.TrimEnd("\") -eq $ownModules })) { $kept += $ownModules }
        $env:PSModulePath = ($kept -join ";")
    } catch { }
}

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Where the deck's window keeps its browser profile, and this script its log.
$deckHome = $env:HOLON_HOME
if (-not $deckHome) {
    if ($env:LOCALAPPDATA) { $deckHome = Join-Path $env:LOCALAPPDATA 'Holon' } else { $deckHome = Join-Path $HOME '.holon' }
}
$browserProfile = Join-Path $deckHome 'browser'
$logFile = Join-Path (Join-Path $deckHome 'logs') 'app.log'

function Write-Log {
    param([string]$Text)
    if ($Plan) { return }
    try {
        $dir = Split-Path -Parent $logFile
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        Add-Content -LiteralPath $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $Text) -Encoding UTF8
    } catch { }
}

function Show-Problem {
    param([string]$Text)
    Write-Log ('problem: ' + $Text)
    if ($Plan) { Write-Output ('PROBLEM ' + $Text); return }
    try {
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show($Text, 'Holon')
    } catch {
        Write-Host $Text
    }
}

if (@('fullscreen', 'window', 'kiosk', 'tab') -notcontains $Mode) {
    Show-Problem "Unknown -Mode: $Mode (fullscreen, window, kiosk, tab)."
    exit 2
}
if ($Port -lt 1 -or $Port -gt 65535) {
    Show-Problem "The dashboard's port is not a port number: $Port."
    exit 2
}
if ($HolonPath -and (($HolonPath -notmatch '^/') -or ($HolonPath -match "['`"]"))) {
    Show-Problem "-HolonPath is holon's path inside WSL, such as /home/me/holon/holon. Got: $HolonPath"
    exit 2
}
if ($Distro -and ($Distro -notmatch '^[A-Za-z0-9._-]+$')) {
    Show-Problem "-Distro is the name of a WSL distribution. Got: $Distro"
    exit 2
}

$base = "http://127.0.0.1:$Port"
$url = "$base/"

function Test-Deck {
    try {
        $answer = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "$base/identity"
        return ($answer.StatusCode -eq 200)
    } catch {
        return $false
    }
}

# The command that starts the deck in WSL, as a list of arguments for wsl.exe.
function Get-StartArguments {
    $line = "exec '" + $HolonPath + "' start"
    $list = @()
    if ($Distro) { $list += @('-d', $Distro) }
    $list += @('-e', 'bash', '-lc', $line)
    return $list
}

# Run holon in WSL and give back what it said. A native program's error
# output must not end this script, so errors are not fatal while it runs.
function Invoke-HolonStart {
    $list = Get-StartArguments
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $said = ''
    try {
        $env:WSL_UTF8 = '1'
        try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
        $said = (& wsl.exe @list 2>&1 | ForEach-Object { "$_" }) -join "`r`n"
    } catch {
        $said = "$_"
    } finally {
        $ErrorActionPreference = $before
    }
    Write-Log ('holon start said: ' + $said)
    return $said
}

# Docker Desktop, when it is installed: started if it is not running.
# True when it is installed, so waiting for its engine makes sense.
function Start-DockerDesktop {
    $exe = $null
    foreach ($root in @($env:ProgramFiles, $env:LOCALAPPDATA)) {
        if (-not $root) { continue }
        foreach ($tail in @('Docker\Docker\Docker Desktop.exe', 'Programs\Docker\Docker\Docker Desktop.exe')) {
            $candidate = Join-Path $root $tail
            if ((-not $exe) -and (Test-Path -LiteralPath $candidate)) { $exe = $candidate }
        }
    }
    if (-not $exe) { return $false }
    if (-not (Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue)) {
        Write-Log 'starting Docker Desktop'
        try { Start-Process -FilePath $exe | Out-Null } catch { Write-Log ('Docker Desktop did not start: ' + $_) }
    }
    return $true
}

# Bring the deck up. Nothing when it answers; otherwise the reason.
function Start-Deck {
    if (-not $HolonPath) { return 'This shortcut does not say where holon is. In WSL, run:  holon app' }
    if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) { return 'WSL was not found (wsl.exe). The deck runs in WSL.' }
    $deadline = (Get-Date).AddSeconds($Wait)
    $said = Invoke-HolonStart
    if (Test-Deck) { return $null }
    if (Start-DockerDesktop) {
        while ((Get-Date) -lt $deadline) {
            Start-Sleep -Seconds 5
            $said = Invoke-HolonStart
            if (Test-Deck) { return $null }
        }
    }
    if (-not $said) { $said = 'The deck did not start, and holon said nothing.' }
    return $said
}

function Find-Browser {
    if ($env:HOLON_BROWSER) {
        if (Test-Path -LiteralPath $env:HOLON_BROWSER) { return $env:HOLON_BROWSER }
        $named = Get-Command $env:HOLON_BROWSER -ErrorAction SilentlyContinue
        if ($named) { return $named.Source }
        return ''
    }
    $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) | Where-Object { $_ }
    $tails = @(
        'Google\Chrome\Application\chrome.exe',
        'Chromium\Application\chrome.exe',
        'BraveSoftware\Brave-Browser\Application\brave.exe',
        'Microsoft\Edge\Application\msedge.exe',
        'Vivaldi\Application\vivaldi.exe'
    )
    foreach ($tail in $tails) {
        foreach ($root in $roots) {
            $candidate = Join-Path $root $tail
            if (Test-Path -LiteralPath $candidate) { return $candidate }
        }
    }
    return $null
}

# The deck's window, if one is open: brought to the front.
# 'focused', 'found' (open, but Windows did not let it come forward) or 'none'.
function Show-DeckWindow {
    param([string]$Browser)
    try {
        Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class HolonAppWindow {
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static bool Show(IntPtr h) {
    if (IsIconic(h)) ShowWindowAsync(h, 9);
    if (SetForegroundWindow(h)) return true;
    // Windows refuses a foreground change from a process that holds no input:
    // a tap of Alt lifts that for the next call.
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    return SetForegroundWindow(h);
  }
}
'@
        $name = Split-Path -Leaf $Browser
        $handle = [IntPtr]::Zero
        foreach ($p in @(Get-CimInstance Win32_Process -Filter ("Name='" + $name.Replace("'", "''") + "'"))) {
            if (-not $p.CommandLine) { continue }
            if (-not $p.CommandLine.Contains($browserProfile)) { continue }
            if ($p.CommandLine -match '--type=') { continue }
            $running = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
            if ($running -and $running.MainWindowHandle -ne [IntPtr]::Zero) { $handle = $running.MainWindowHandle; break }
        }
        if ($handle -eq [IntPtr]::Zero) { return 'none' }
        if ([HolonAppWindow]::Show($handle)) { return 'focused' }
        return 'found'
    } catch {
        Write-Log ('looking for an open window failed: ' + $_)
        return 'none'
    }
}

# ---- go ----

$browser = $null
if ($Mode -ne 'tab') {
    $browser = Find-Browser
    if ($browser -eq '') {
        Show-Problem "HOLON_BROWSER names nothing that is here: $($env:HOLON_BROWSER)"
        exit 1
    }
    if (-not $browser) { $Mode = 'tab' }
}

$up = Test-Deck

# A kiosk's page is told that it is one: it cannot see that for itself, and would
# otherwise name a key for leaving full-screen (F11) that a kiosk ignores.
$appUrl = $url
if ($Mode -eq 'kiosk') { $appUrl = $url + '?kiosk=1' }

if ($Plan) {
    $state = 'down'
    if ($up) { $state = 'up' }
    $shown = 'default'
    if ($browser) { $shown = $browser }
    $start = 'none'
    if ($HolonPath) { $start = 'wsl.exe ' + ((Get-StartArguments) -join ' ') }
    Write-Output "PLAN deck=$state url=$appUrl mode=$Mode browser=$shown profile=$browserProfile start=$start"
    exit 0
}

Write-Log "open: mode=$Mode port=$Port"
if (-not $up) {
    $why = Start-Deck
    if ($why) {
        Show-Problem ("The deck could not be started.`r`n`r`n" + $why + "`r`n`r`nMore in " + $logFile)
        exit 1
    }
}

if ($Mode -eq 'tab') {
    Start-Process $url | Out-Null
    exit 0
}

# One window is enough: two would be two conversations with the same mind.
$seen = Show-DeckWindow -Browser $browser
Write-Log "open window: $seen"
if ($seen -ne 'none') { exit 0 }

if (-not (Test-Path -LiteralPath $browserProfile)) { New-Item -ItemType Directory -Path $browserProfile -Force | Out-Null }
# Start-Process joins these with spaces: the profile's path carries its own quotes.
$flags = @("--app=$appUrl", ('--user-data-dir="' + $browserProfile + '"'), '--no-first-run', '--no-default-browser-check')
if ($Mode -eq 'fullscreen') { $flags += '--start-fullscreen' }
if ($Mode -eq 'kiosk') { $flags += '--kiosk' }
# More words for the browser, for whoever needs them (a scale factor; a
# debugging port, which is how the tests look inside the window).
if ($env:HOLON_BROWSER_ARGS) { $flags += @($env:HOLON_BROWSER_ARGS -split ' ' | Where-Object { $_ }) }
try {
    Start-Process -FilePath $browser -ArgumentList $flags | Out-Null
} catch {
    Show-Problem ("The deck is up at $url, but its window did not open: " + $_)
    exit 1
}
exit 0
