# window.ps1 - the deck's page on Windows: in a headless browser, and in the
# window the icon opens. Run for real on a Windows machine.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\windows\window.ps1
#
# What it does, on the machine it runs on (meant for a throwaway one, such as
# a GitHub Actions Windows runner):
#
#   1. runs the page's own checks (tests\browser\dashboard.js) in a headless
#      browser, in the look the deck ships and in the plain one
#   2. starts a deck to open: the real dashboard with a stand-in harness
#      behind it (tests\browser\dashboard_env.py)
#   3. opens it the way the Start menu shortcut does (app\windows\holon-app.ps1
#      -Mode window), with a debugging port for the browser
#   4. looks inside that window (tests\browser\appwindow.js): PRE's
#      connections in a small window beside the deck, a new conversation, and
#      the full-screen control in each state the window can be in
#   5. closes the window and stops the deck
#
# Needs python, node, a Chromium-family browser, and puppeteer-core:
# HOLON_PUPPETEER names its folder (the workflow installs it). Without node
# or puppeteer-core nothing is run, and that is a failure: this script is
# the only place these are run on Windows.
# With HOLON_PICTURES set, a picture of the screen with the window is kept there.
#
# NOT COVERED: WSL, and the deck itself - the harness here is a stand-in.
#
# Windows PowerShell 5.1 compatible, ASCII only. Exit: the number of failed checks.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$script:failed = 0
function Check {
    param([string]$Name, [bool]$Ok, $Detail = '')
    if ($Ok) { Write-Host ('  ok   ' + $Name) }
    else { $script:failed++; Write-Host ('  FAIL ' + $Name + '  -> ' + $Detail) }
}
function Note { param([string]$Text) Write-Host ('       ' + $Text) }
function Wait-For {
    param([scriptblock]$Test, [int]$Seconds = 30)
    $until = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $until) {
        $got = & $Test
        if ($got) { return $got }
        Start-Sleep -Milliseconds 500
    }
    return $null
}
# A file another program may still hold open, read beside it.
function Read-Shared {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return '' }
    try {
        $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        try { return (New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)).ReadToEnd() } finally { $stream.Close() }
    } catch { return '' }
}
# node, with what it says kept in a file. Returns its exit code (-1: it did not end in time).
function Invoke-Node {
    param([string[]]$Words, [string]$Out, [int]$Seconds = 300)
    $quoted = @($Words | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } })
    $run = Start-Process -FilePath $node.Source -ArgumentList $quoted -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $Out -RedirectStandardError ($Out + '.err')
    # Ask for the handle now: a program started this way gives no exit code once it has ended
    # unless its handle was already held (all the checks passed and the code read as nothing).
    $null = $run.Handle
    if (-not $run.WaitForExit($Seconds * 1000)) { try { $run.Kill() } catch { }; return -1 }
    $run.WaitForExit()
    return [int]$run.ExitCode
}
# What a run of checks said: its failures in full, and its last line.
function Show-Run {
    param([string]$Out)
    $lines = @((Read-Shared $Out) -split "`r?`n" | Where-Object { $_ })
    foreach ($line in $lines) { if ($line -match '^\s+FAIL ') { Note $line.Trim() } }
    $errors = @((Read-Shared ($Out + '.err')) -split "`r?`n" | Where-Object { $_ })
    foreach ($line in ($errors | Select-Object -First 8)) { Note ('stderr: ' + $line) }
    if ($lines.Count) { return $lines[$lines.Count - 1] }
    return ''
}

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('holon-window-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $scratch -Force | Out-Null
$deckHome = Join-Path $scratch 'Holon'
$profileDir = Join-Path $deckHome 'browser'
$debugPort = 9333
$powershellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$pictures = $env:HOLON_PICTURES
if ($pictures) { New-Item -ItemType Directory -Force -Path $pictures | Out-Null }

# The browser processes that hold this deck's own profile (not their helpers).
function Get-DeckBrowsers {
    @(Get-CimInstance Win32_Process | Where-Object {
        $_.CommandLine -and $_.CommandLine.Contains($profileDir) -and ($_.CommandLine -notmatch '--type=')
    })
}
function Save-Screen {
    param([string]$Name)
    if (-not $pictures) { return }
    try {
        Add-Type -AssemblyName System.Drawing
        Add-Type -AssemblyName System.Windows.Forms
        $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $bmp = New-Object System.Drawing.Bitmap($area.Width, $area.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
            $g.CopyFromScreen($area.Left, $area.Top, 0, 0, $bmp.Size)
            $bmp.Save((Join-Path $pictures $Name), [System.Drawing.Imaging.ImageFormat]::Png)
        } finally { $g.Dispose(); $bmp.Dispose() }
        Note ('a picture of the screen was kept: ' + $Name + ' (' + $area.Width + ' x ' + $area.Height + ')')
    } catch { Note ('no picture of the screen (' + $Name + '): ' + $_.Exception.Message) }
}

Write-Host ("Windows PowerShell {0} on {1}" -f $PSVersionTable.PSVersion, [Environment]::OSVersion.VersionString)
Write-Host ''
Write-Host 'what is needed'

$deck = $null
try {
    $python = (Get-Command python -ErrorAction SilentlyContinue)
    if (-not $python) { $python = (Get-Command python3 -ErrorAction SilentlyContinue) }
    Check 'Python is here to run the dashboard' ($null -ne $python) 'neither python nor python3 on PATH'
    $node = (Get-Command node -ErrorAction SilentlyContinue)
    Check 'node is here to drive the browser' ($null -ne $node) 'node is not on PATH'
    $puppeteer = $env:HOLON_PUPPETEER
    $hasPuppeteer = [bool]$puppeteer -and (Test-Path -LiteralPath (Join-Path $puppeteer 'package.json'))
    Check 'and puppeteer-core, where HOLON_PUPPETEER says' $hasPuppeteer "HOLON_PUPPETEER=$puppeteer"
    $chrome = $env:HOLON_CHROME
    if (-not ($chrome -and (Test-Path -LiteralPath $chrome))) {
        $chrome = $null
        foreach ($candidate in @((Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
                                 (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
                                 (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
                                 (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'))) {
            if ((-not $chrome) -and $candidate -and (Test-Path -LiteralPath $candidate)) { $chrome = $candidate }
        }
    }
    Check 'a Chromium-family browser is installed' ($null -ne $chrome) 'neither Chrome nor Edge'
    if (-not ($python -and $node -and $hasPuppeteer -and $chrome)) { exit $script:failed }
    Note ('browser: ' + $chrome)
    Note ('node: ' + (& $node.Source --version))

    $env:HOLON_CHROME = $chrome
    $env:HOLON_PYTHON = $python.Source
    Remove-Item Env:HOLON_THEME -ErrorAction SilentlyContinue
    Remove-Item Env:HOLON_CHROME_ARGS -ErrorAction SilentlyContinue

    # 1. the page's own checks, in a headless browser on this machine
    Write-Host ''
    Write-Host 'the page, in a headless browser'
    $driver = Join-Path $root 'tests\browser\dashboard.js'
    foreach ($look in @('yako', 'plain')) {
        if ($look -eq 'plain') { $env:HOLON_DASH_THEME = 'plain' } else { Remove-Item Env:HOLON_DASH_THEME -ErrorAction SilentlyContinue }
        $out = Join-Path $scratch ("page-$look.log")
        $code = Invoke-Node -Words @($driver) -Out $out -Seconds 420
        $last = Show-Run $out
        Check "the page's checks pass on Windows, in the $look look" (($code -eq 0) -and ($last -match '^all \d+ checks passed')) "exit $code; $last"
        if ($code -eq 0) { Note $last }
        if ($pictures) { Copy-Item -LiteralPath $out -Destination (Join-Path $pictures ("page-$look.log")) -ErrorAction SilentlyContinue }
    }
    Remove-Item Env:HOLON_DASH_THEME -ErrorAction SilentlyContinue

    # 2. a deck to open: the real dashboard, a stand-in harness behind it
    Write-Host ''
    Write-Host 'the deck'
    $portsFile = Join-Path $scratch 'ports.json'
    $deck = Start-Process -FilePath $python.Source -ArgumentList ('"' + (Join-Path $root 'tests\browser\dashboard_env.py') + '"') -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput $portsFile -RedirectStandardError (Join-Path $scratch 'deck.err')
    $ports = Wait-For -Seconds 40 -Test {
        $text = Read-Shared $portsFile
        if ($text -match '\{[^}]*"ambient"[^}]*\}') { try { return ($Matches[0] | ConvertFrom-Json) } catch { return $null } }
    }
    Check 'the dashboard and its stand-in harness run on Windows' ($null -ne $ports) (Read-Shared (Join-Path $scratch 'deck.err'))
    if (-not $ports) { exit $script:failed }
    $base = "http://127.0.0.1:$($ports.ambient)"
    $who = $null
    try { $who = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 -Uri "$base/identity" } catch { }
    Check 'and the dashboard answers' (($null -ne $who) -and ($who.StatusCode -eq 200)) "$base/identity"

    # 3. the window, opened as the Start menu shortcut opens it
    Write-Host ''
    Write-Host 'the window the icon opens'
    $env:HOLON_HOME = $deckHome
    $env:HOLON_BROWSER_ARGS = "--remote-debugging-port=$debugPort"
    Remove-Item Env:HOLON_BROWSER -ErrorAction SilentlyContinue
    $launcher = Join-Path $root 'app\windows\holon-app.ps1'
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $said = @(& $powershellExe -NoProfile -ExecutionPolicy Bypass -File $launcher -Port $ports.ambient -Mode window -Wait 30 2>&1 | ForEach-Object { "$_" })
        $launched = $LASTEXITCODE
    } finally { $ErrorActionPreference = $before }
    foreach ($line in $said) { Note $line }
    Check 'holon-app.ps1 opens the deck in a window' ($launched -eq 0) "exit $launched"
    $window = Wait-For -Seconds 40 -Test { $found = @(Get-DeckBrowsers); if ($found.Count) { return $found[0] } }
    Check '  a browser on the deck''s own profile, with the words it was given' (($null -ne $window) -and $window.CommandLine.Contains("--app=$base/") -and $window.CommandLine.Contains("--remote-debugging-port=$debugPort")) "$($window.CommandLine)"

    # 4. inside it
    Write-Host ''
    Write-Host 'in that window'
    $out = Join-Path $scratch 'appwindow.log'
    $code = Invoke-Node -Words @((Join-Path $root 'tests\browser\appwindow.js'), "$debugPort", "$($ports.ambient)", "$($ports.spy)") -Out $out -Seconds 240
    foreach ($line in @((Read-Shared $out) -split "`r?`n" | Where-Object { $_ })) { Write-Host $line }
    $errors = @((Read-Shared ($out + '.err')) -split "`r?`n" | Where-Object { $_ })
    foreach ($line in ($errors | Select-Object -First 8)) { Note ('stderr: ' + $line) }
    $last = @((Read-Shared $out) -split "`r?`n" | Where-Object { $_ }) | Select-Object -Last 1
    Check 'connections beside the deck, a new conversation and the whole screen work in the window on Windows' (($code -eq 0) -and ("$last" -match '^all \d+ checks passed')) "exit $code; $last"
    Save-Screen 'deck-window-after-checks.png'
    if ($pictures) { Copy-Item -LiteralPath $out -Destination (Join-Path $pictures 'appwindow.log') -ErrorAction SilentlyContinue }
} catch {
    Check 'the run completed' $false ("$_" + ' @ ' + $_.InvocationInfo.PositionMessage)
} finally {
    # 5. close the window, stop the deck
    foreach ($b in Get-DeckBrowsers) { try { Stop-Process -Id $b.ProcessId -Force } catch { } }
    if ($deck -and -not $deck.HasExited) { try { Stop-Process -Id $deck.Id -Force } catch { } }
    $appLog = Join-Path (Join-Path $deckHome 'logs') 'app.log'
    if (Test-Path -LiteralPath $appLog) {
        Write-Host ''
        Write-Host 'the app''s log'
        foreach ($line in (Get-Content -LiteralPath $appLog -ErrorAction SilentlyContinue)) { Note $line }
    }
    Start-Sleep -Seconds 1
    Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($script:failed) { Write-Host "$($script:failed) FAILED" } else { Write-Host 'all checks passed' }
exit $script:failed
