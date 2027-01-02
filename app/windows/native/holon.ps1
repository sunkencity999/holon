# holon.ps1 - holon on Windows without WSL or Docker.
#
# The deck's dashboard (image\classes\deck-container\ambient\server.py, standard
# library Python) runs on this machine and talks to PRE on 127.0.0.1:7749. PRE
# runs from a staged copy that carries Holon's protocol (stage-pre.ps1, beside
# this file). install.ps1, also beside it, puts the `holon` command and the
# Start menu icons in place. What this makes lives in %LOCALAPPDATA%\Holon; the
# checkout is only read, and pulled by `holon update`.
#
#   holon help            every command; holon help <command> for one of them
#   holon doctor          check the whole installation; --fix repairs what it can
#
# Env: HOLON_REPO (the checkout this file is in)  PRE_SRC (%USERPROFILE%\pre)
#      AMBIENT_PORT (7750)  PRE_WEB_PORT (7749)
#
# RUN ON ONE MACHINE SO FAR: Windows 11, Windows PowerShell 5.1, Node 26,
# Python 3.12, a mind reached over an OpenAI-compatible endpoint. On a GitHub
# Actions runner only its parsing and its help are checked
# (tests\windows\native.ps1). docs\WINDOWS-NATIVE.md says what it expects.
#
# Windows PowerShell 5.1 compatible, ASCII only.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Command = 'open'
$Rest = @()
if ($args.Count -gt 0) { $Command = "$($args[0])"; if ($args.Count -gt 1) { $Rest = @($args[1..($args.Count - 1)]) } }
$Mode = 'fullscreen'
if ($Command -match '^--(fullscreen|window|kiosk|tab)$') { $Mode = $Matches[1]; $Command = 'open' }
if ($Command -eq 'open') { foreach ($word in $Rest) { if ("$word" -match '^--(fullscreen|window|kiosk|tab)$') { $Mode = $Matches[1] } } }
# holon --doctor: check, and repair what can be repaired.
if ($Command -eq '--doctor') { $Command = 'doctor'; $Rest = @('--fix') + $Rest }
if ($Command -in @('-h', '--help', '/?', '-?')) { $Command = 'help' }

$Repo = $env:HOLON_REPO
if (-not $Repo) { $Repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path }
$DeckHome = Join-Path $env:LOCALAPPDATA 'Holon'
$LogDir = Join-Path $DeckHome 'logs'
$PidFile = Join-Path $DeckHome 'ambient.pid'
$Port = 7750
if ($env:AMBIENT_PORT) { $Port = [int]$env:AMBIENT_PORT }
$PrePort = 7749
if ($env:PRE_WEB_PORT) { $PrePort = [int]$env:PRE_WEB_PORT }
$Base = "http://127.0.0.1:$Port"
$Class = Join-Path $Repo 'image\classes\deck-container'
$Server = Join-Path $Class 'ambient\server.py'
$Probe = Join-Path $Class 'mind_probe.py'
$Client = Join-Path $Repo 'deck\holon_deck.py'
$AppScript = Join-Path $Repo 'app\windows\holon-app.ps1'
$PreSrc = $env:PRE_SRC
if (-not $PreSrc) { $PreSrc = Join-Path $env:USERPROFILE 'pre' }
# PRE runs from the staged copy that carries Holon's protocol (stage-pre.ps1
# makes it); the checkout in the home folder is the fallback.
$StageDir = Join-Path $DeckHome 'pre'
$StageWeb = Join-Path $StageDir 'web'
$PreWeb = $StageWeb
if (-not (Test-Path -LiteralPath (Join-Path $PreWeb 'server.js'))) { $PreWeb = Join-Path $PreSrc 'web' }
$StagePre = Join-Path $PSScriptRoot 'stage-pre.ps1'
$StampFile = Join-Path $StageDir 'holon-stage.json'
$Startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\PRE-Server.vbs'
$Gate = Join-Path $env:USERPROFILE '.holon\desktop-gate.json'
$CompanionDir = Join-Path $DeckHome 'companion'
$WantOrigins = @("http://localhost:$Port", "http://127.0.0.1:$Port")

$script:InDoctor = $false
function Say { param([string]$Text) Write-Host ('[holon] ' + $Text) }
function Stop-With {
    param([string]$Text)
    if ($script:InDoctor) { throw $Text }
    [Console]::Error.WriteLine('[holon] ' + $Text); exit 1
}

# A shortcut or a login entry starts with the environment of whoever started
# it; take PATH and PRE's origin list from the registry, where installers put them.
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$origins = [Environment]::GetEnvironmentVariable('PRE_ALLOWED_ORIGINS', 'User')
if ($origins) { $env:PRE_ALLOWED_ORIGINS = $origins }

# ---- help -------------------------------------------------------------------

$HelpOrder = @('open', 'start', 'stop', 'restart', 'status', 'talk', 'doctor', 'resume', 'ears', 'mouth', 'body', 'update', 'stage-pre', 'companion', 'web', 'help')
$Help = @{
    'open' = @('holon [--window | --tab | --kiosk | --fullscreen]',
        'Open the deck. Starts PRE, the ears and the dashboard first if they are down,',
        'then opens the dashboard in a window of its own; if that window is already',
        'open it is brought to the front.',
        '',
        '  (nothing)      full-screen (F11 leaves full-screen)',
        '  --window       an ordinary window',
        '  --tab          a tab in your usual browser',
        '  --kiosk        full-screen with no way out but closing it (Alt+F4)',
        '',
        "The page is always at http://127.0.0.1:$Port/ .")
    'start' = @('holon start',
        'Bring the deck up and open nothing: PRE if it is down, the speech server if',
        'there is one, then the dashboard.')
    'stop' = @('holon stop',
        'Stop the dashboard. PRE and the speech server are left running; holon or',
        'holon start brings the dashboard back.')
    'restart' = @('holon restart',
        'Stop the dashboard and start it again, with its settings (ears, loopback',
        'binding). Reload an open deck window afterwards.')
    'status' = @('holon status',
        'One line each: is the dashboard up, does PRE answer, are the ears there, which',
        'revisions are installed, and whether desktop actions are paused.')
    'talk' = @('holon talk [words for the deck client]',
        'Talk to the deck in this terminal instead of the page.',
        '',
        '  holon talk                         a conversation; Ctrl-C stops a reply',
        '  holon talk --say "what uses the disk?"   one message, the reply on stdout',
        '                                     (exit 0 full mind, 3 reflex, 2 no mind)',
        '  holon talk --thinking              show the mind''s reasoning stream',
        '  holon talk --help                  every option of the client itself',
        '',
        'In a conversation: /tier sets the tier, /flush hands queued work to the full',
        'mind, y / n answers an approval request.')
    'doctor' = @('holon doctor [--fix] [--quick]      (holon --doctor is  holon doctor --fix)',
        'Check the whole installation and say what is wrong, in order:',
        '',
        '  tools        git, node, npm, tar, python',
        '  checkouts    holon and PRE; whether holon has updates waiting',
        '  staged PRE   present, carries Holon''s protocol, at the pinned revision, and',
        '               carries the checkout''s uncommitted edits',
        '  launchers    the login entry, the pre command and the Start menu icons all',
        '               start the staged PRE; PRE accepts the dashboard''s origin',
        '  PRE          answers, accepts the dashboard, offers Show me / Step',
        '  ears         the local speech server, and that the dashboard uses it',
        '  mouth        the local speech synthesiser, and that the dashboard uses it',
        '  body         the StackChan listener runs and is the checkout''s',
        '  dashboard    answers, listens on loopback only',
        '  companion    Electron is installed and at the version the checkout asks for,',
        '               and the copy it runs from is the checkout''s',
        '  desktop      whether desktop actions are paused (holon resume re-arms them)',
        '  mind         the model answers a real message through PRE',
        '',
        '  --fix        repair what can be repaired: start what is down, restart what',
        '               is misconfigured, re-stage PRE, repoint launchers, reinstall',
        '               the companion''s Electron. It never updates holon, never',
        '               resumes a paused desktop, and never changes PRE''s model.',
        '  --quick      skip the mind check (no message is sent to the model)',
        '',
        'Exit code: 0 when nothing is left wrong, 1 otherwise. Warnings do not count.',
        'Run from inside a PRE turn, --fix will not restart PRE: that would end the turn.')
    'resume' = @('holon resume',
        'Re-arm desktop actions after a pause. Esc held for a second while the',
        'HOLON WORKING indicator is on the screen, the companion''s Stop (F14, or',
        'Ctrl+Shift+Escape) and a pointer takeover all pause the agent''s desktop',
        'tools; this is the same as Resume in the companion. Start a fresh turn after.')
    'ears' = @('holon ears [model | off]',
        'Give the deck ears: a speech recogniser that runs on this machine only',
        '(faster-whisper, on 127.0.0.1:8870). The first time, this makes a Python',
        'environment in %LOCALAPPDATA%\Holon\voice, installs faster-whisper into it',
        '(about 200 MB) and fetches the model. After that the launcher starts the',
        'ears with the deck.',
        '',
        '  (nothing)      set up with base.en, or keep the model already chosen',
        '  <model>        base.en (about 150 MB, quick), small.en (about 500 MB,',
        '                 more accurate), medium.en, large-v3 ...',
        '  off            a deck you type to; the environment is kept',
        '',
        'A machine with a speech server of its own beside the checkout',
        '(voice\start_stt.ps1) keeps using it until holon ears is run.')
    'mouth' = @('holon mouth [voice | off]',
        'Give the deck a voice of its own: replies read aloud by a speech synthesiser',
        'that runs on this machine only (Piper, on 127.0.0.1:8871). The first time,',
        'this installs piper-tts into the Python environment in',
        '%LOCALAPPDATA%\Holon\voice (about 100 MB) and fetches the voice (about',
        '60 MB). After that the launcher starts the mouth with the deck. Whether',
        'replies are spoken is a switch in the deck: Studio > More > Voice.',
        '',
        '  (nothing)      set up with en_US-lessac-medium, or keep the voice chosen',
        '  <voice>        a Piper voice: en_US-amy-medium, en_GB-alba-medium,',
        '                 de_DE-thorsten-medium, es_ES-davefx-medium ...',
        '  off            the deck falls back to a voice this system carries, if',
        '                 it has one; the environment and the voices are kept',
        '',
        'The words of a reply never leave this machine.')
    'body' = @('holon body [--remove]',
        'Give the deck a body: a StackChan robot on a USB data cable. This installs',
        'its listener for your account (%LOCALAPPDATA%\Holon\StackChan) and starts it,',
        'now and at every login. Its Python packages are fetched when a robot is',
        'first seen. Run it again to repair it.',
        '',
        '  (nothing)      install or repair the listener',
        '  --remove       stop it and keep it off; preferences and backups are kept',
        '',
        'It never writes firmware. Choose, pair and prepare the robot in the deck:',
        'Home > StackChan. holon update brings the listener along.')
    'update' = @('holon update',
        'Pull the holon checkout (fast-forward only). If the pinned PRE revision or',
        'Holon''s integration moved, PRE is staged again and restarted. The dashboard',
        'is restarted on the new code, and the companion''s copy of its files and',
        'the StackChan listener are brought along. Reload an open deck window',
        'afterwards.',
        '',
        'PRE''s own update.ps1 and holon''s update.ps1 / update.sh are not for this',
        'machine: they act on the checkout or on a WSL and Docker installation.')
    'stage-pre' = @('holon stage-pre [-Ref <commit>] [-NoRestart]',
        'Build the copy of PRE that actually runs (%LOCALAPPDATA%\Holon\pre): PRE''s',
        'web\ at the revision holon pins, taken from the PRE checkout''s Git history,',
        'with its packages installed and Holon''s protocol integrated. Uncommitted',
        'edits under web\ in the checkout come along when the checkout is at that',
        'revision. PRE is stopped, the copies are swapped, PRE is started again.',
        '',
        '  -Ref <commit>  stage another PRE revision instead of the pinned one',
        '  -NoRestart     leave PRE stopped after the swap',
        '',
        'The copy that was replaced is kept beside it as pre.old.')
    'web' = @('holon web', 'Open the deck with the isolated browser. Uses the optional Electron companion runtime.')
    'companion' = @('holon companion [--install | --remove]',
        'Start the companion: the floating panel for controlling one window and for',
        'the saved-chart routine. It is optional and not installed until this is',
        'run: its files are then staged in %LOCALAPPDATA%\Holon\companion and its',
        'packages installed (about 360 MB), and again when the checkout''s lockfile',
        'changed.',
        '',
        '  --install      stage and install only; open nothing',
        '  --remove       take it away: its staged copy and its Start menu icon.',
        '                 The doctor and holon update then leave it alone.',
        '',
        'Keys: Ctrl+Shift+Space brings the panel to the pointer; F13 opens the saved',
        'routine; F14 or Ctrl+Shift+Escape pauses desktop actions (holon resume).',
        'Its model suggestions need a model on this machine (loopback, port 1234).')
    'help' = @('holon help [command]',
        'This list, or one command in full.')
}
function Show-Help {
    param([string]$Topic)
    if ($Topic -and $Help.ContainsKey($Topic)) {
        $lines = $Help[$Topic]
        Write-Host ''
        Write-Host ('  ' + $lines[0])
        Write-Host ''
        foreach ($line in $lines[1..($lines.Count - 1)]) { Write-Host ('  ' + $line) }
        Write-Host ''
        return
    }
    if ($Topic) { Write-Host "[holon] no such command: $Topic" }
    Write-Host ''
    Write-Host '  holon - the deck on this machine'
    Write-Host ''
    Write-Host '  Every day'
    Write-Host '    holon                  open the deck (starts whatever is down)'
    Write-Host '    holon --window         ... in a window rather than full-screen'
    Write-Host '    holon talk             talk to it in this terminal'
    Write-Host '    holon status           what is up, and which revisions are installed'
    Write-Host '    holon web              open the deck with the isolated browser'
    Write-Host '    holon companion        the floating panel for window control'
    Write-Host ''
    Write-Host '  When something is off'
    Write-Host '    holon doctor           check everything and say what is wrong'
    Write-Host '    holon doctor --fix     ... and repair what can be repaired (also: holon --doctor)'
    Write-Host '    holon restart          restart the dashboard'
    Write-Host '    holon resume           re-arm desktop actions after a pause'
    Write-Host ''
    Write-Host '  Keeping it current'
    Write-Host '    holon update           pull holon; re-stage PRE if its pin moved'
    Write-Host '    holon stage-pre        rebuild the copy of PRE that runs (-Ref <commit>)'
    Write-Host '    holon ears [model]     give the deck ears: local speech recognition (off removes them)'
    Write-Host '    holon mouth [voice]    give the deck a voice: replies read aloud, made here (off removes it)'
    Write-Host '    holon body             give the deck a body: a StackChan robot on USB (--remove stops it)'
    Write-Host ''
    Write-Host '  Also'
    Write-Host '    holon start | stop     the dashboard, without opening a window'
    Write-Host '    holon help <command>   one command in full (or: holon <command> --help)'
    Write-Host ''
    Write-Host '  PRE itself, without the deck'
    Write-Host '    pre                    start PRE and open its own page (127.0.0.1:7749)'
    Write-Host '    pre -status | -stop    is PRE running; stop it'
    Write-Host '    Start menu > PRE Terminal    PRE''s own terminal chat'
    Write-Host ''
    Write-Host "  Where things are"
    Write-Host "    dashboard   http://127.0.0.1:$Port/        code: $Repo"
    Write-Host "    PRE         http://127.0.0.1:$PrePort/        code: $StageDir (staged from $PreSrc)"
    Write-Host "    data        $env:USERPROFILE\.pre            logs: $LogDir"
    Write-Host ''
}
if ($Command -eq 'help') { Show-Help -Topic ("$($Rest | Select-Object -First 1)"); exit 0 }
# holon <command> --help. (holon talk --help is the client's own, passed through.)
if ($Command -ne 'talk' -and @($Rest | Where-Object { "$_" -in @('-h', '--help', '/?') }).Count -gt 0) { Show-Help -Topic $Command; exit 0 }

# ---- parts ------------------------------------------------------------------

function Find-Python {
    foreach ($c in @(Get-Command python.exe -All -ErrorAction SilentlyContinue)) {
        if ($c.Source -notmatch '\\WindowsApps\\') { return $c.Source }
    }
    $py = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($py) { return $py.Source }
    return $null
}

function Test-Url {
    param([string]$Url)
    try { return ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri $Url).StatusCode -eq 200) } catch { return $false }
}
function Get-Json {
    param([string]$Url)
    try { return ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Uri $Url).Content | ConvertFrom-Json) } catch { return $null }
}
function Test-Deck { return (Test-Url "$Base/identity") }
function Test-Pre { return (Test-Url "http://127.0.0.1:$PrePort/api/health") }
function Get-Listener {
    param([int]$OnPort)
    # The comma keeps this an array on its way out. Without it PowerShell hands
    # back a lone listener as the object itself, and a CIM object has no Count:
    # one listener then read as "none" wherever the count was asked for.
    return ,@(Get-NetTCPConnection -LocalPort $OnPort -State Listen -ErrorAction SilentlyContinue)
}

# The dashboard's own process, if the pid file still names one.
function Get-DeckProcess {
    if (-not (Test-Path -LiteralPath $PidFile)) { return $null }
    $id = 0
    try { $id = [int]((Get-Content -LiteralPath $PidFile -TotalCount 1).Trim()) } catch { return $null }
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
    if ($p -and $p.CommandLine -and $p.CommandLine.Contains('ambient\server.py')) { return $p }
    return $null
}
# The dashboard however it was started: the pid file's, else whoever listens on its port.
function Find-DeckProcess {
    $p = Get-DeckProcess
    if ($p) { return $p }
    foreach ($c in (Get-Listener $Port)) {
        $q = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
        if ($q -and $q.CommandLine -and $q.CommandLine.Contains('ambient\server.py')) { return $q }
    }
    return $null
}

# Is this script running underneath PRE's own server - that is, was it started
# by the agent from inside a turn? Restarting PRE from there ends the turn.
function Test-InsidePre {
    $serverIds = @((Get-Listener $PrePort) | ForEach-Object { $_.OwningProcess })
    if ($serverIds.Count -eq 0) { return $false }
    $id = $PID
    for ($i = 0; $i -lt 12 -and $id; $i++) {
        if ($serverIds -contains $id) { return $true }
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
        if (-not $p) { break }
        $id = $p.ParentProcessId
    }
    return $false
}

function Start-Pre {
    if (Test-Pre) { return }
    $script = Join-Path $PreWeb 'pre-server.ps1'
    if (-not (Test-Path -LiteralPath $script)) { Stop-With "PRE does not answer on 127.0.0.1:$PrePort and $script is not there to start it." }
    Say 'PRE is down - starting it ...'
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -WorkingDirectory $PreWeb `
        -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $script + '"'), '-quiet') | Out-Null
    for ($i = 0; $i -lt 45; $i++) { Start-Sleep -Seconds 2; if (Test-Pre) { return } }
    Stop-With "PRE did not answer on 127.0.0.1:$PrePort within 90 seconds. Look in $env:USERPROFILE\.pre\logs\server-start.log"
}
function Stop-Pre {
    if (Test-InsidePre) { Stop-With 'this was started from inside a PRE turn: stopping PRE here would end the turn. Run it from a terminal instead.' }
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'pre-server\.ps1' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    foreach ($c in (Get-Listener $PrePort)) {
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
        if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -match 'server\.js') { Stop-Process -Id $p.ProcessId -Force }
    }
    Start-Sleep -Seconds 2
}

# Which mind PRE is wired to, measured the way the container's entrypoint does
# it: mind_probe.py probe writes ~/.pre/holon-deck.json, which the page shows.
# (Its "wire" step is left out on purpose: PRE here is already wired, by its owner.)
function Update-Identity {
    param([string]$Python)
    try {
        $helper = Join-Path $PreWeb 'setup-provider.js'
        if ((Test-Path -LiteralPath $helper) -and (Get-Command node -ErrorAction SilentlyContinue)) {
            $current = (& node $helper --current | Select-Object -Last 1) | ConvertFrom-Json
            if ($current.base_url) {
                $env:MIND_URL = "$($current.base_url)"
                $env:MODEL_NAME = "$($current.model)"
                $env:ENGINE_NAME = "$($current.label)"
            }
        }
        $cs = Get-CimInstance Win32_ComputerSystem
        $ram = [int][math]::Round($cs.TotalPhysicalMemory / 1GB)
        $class = 'full'
        if ($ram -lt 24) { $class = 'thin' } elseif ($ram -lt 96) { $class = 'mid' }
        $env:HOLON_BODY = "os=windows,arch=$($env:PROCESSOR_ARCHITECTURE.ToLower()),ram_gb=$ram,cores=$($cs.NumberOfLogicalProcessors),class=$class,docker=none"
        $env:MIND_WAIT = '10'
        $before = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        & $Python $Probe probe 2>&1 | ForEach-Object { Add-Content -LiteralPath (Join-Path $LogDir 'probe.log') -Value "$_" -Encoding UTF8 }
        $ErrorActionPreference = $before
    } catch {
        Add-Content -LiteralPath (Join-Path $LogDir 'probe.log') -Value "probe failed: $_" -Encoding UTF8
    }
}

# The deck's ears on this machine: a local speech server (faster-whisper).
# `holon ears` sets one up from the server this checkout carries
# (voice\stt_server.py beside this file); its Python environment and its
# settings live in %LOCALAPPDATA%\Holon\voice. A machine may instead keep a
# server of its own beside the checkout (voice\start_stt.ps1, which names its
# model and port in $env:HOLON_VOICE_MODEL and $env:HOLON_VOICE_PORT); that one
# is used where `holon ears` was never run. With ears, the dashboard is told
# where they listen, and they are started when they are down. Without: a deck
# you type to.
$VoiceHome = Join-Path $DeckHome 'voice'
$VoiceConf = Join-Path $VoiceHome 'ears.json'
$VoicePython = Join-Path $VoiceHome 'venv\Scripts\python.exe'
$VoiceServer = Join-Path $PSScriptRoot 'voice\stt_server.py'
$VoiceNeeds = Join-Path $PSScriptRoot 'voice\requirements.txt'
$VoiceStart = Join-Path $Repo 'voice\start_stt.ps1'
function Get-VoiceSetting {
    param([string]$Name, [string]$Default)
    try {
        $m = Select-String -LiteralPath $VoiceStart -Pattern ('\$env:' + $Name + '\s*=\s*"([^"]+)"') | Select-Object -First 1
        if ($m) { return $m.Matches[0].Groups[1].Value }
    } catch { }
    return $Default
}
# The ears this machine has: @{ Kind = 'holon' | 'own'; Port; Model }, or nothing.
function Get-Ears {
    if ((Test-Path -LiteralPath $VoiceConf) -and (Test-Path -LiteralPath $VoicePython) -and (Test-Path -LiteralPath $VoiceServer)) {
        try {
            $c = Get-Content -LiteralPath $VoiceConf -Raw | ConvertFrom-Json
            if ("$($c.model)" -match '^[A-Za-z0-9._-]+$' -and [int]$c.port -gt 0) {
                return @{ Kind = 'holon'; Port = [int]$c.port; Model = "$($c.model)" }
            }
        } catch { }
    }
    if (Test-Path -LiteralPath $VoiceStart) {
        return @{ Kind = 'own'; Port = [int](Get-VoiceSetting -Name 'HOLON_VOICE_PORT' -Default '8870')
                  Model = (Get-VoiceSetting -Name 'HOLON_VOICE_MODEL' -Default 'whisper') }
    }
    return $null
}
function Start-Voice {
    $ears = Get-Ears
    if (-not $ears) { return }
    $env:HOLON_STT_URL = "http://127.0.0.1:$($ears.Port)/v1/audio/transcriptions"
    $env:HOLON_STT_NAME = $ears.Model
    if ((Get-Listener $ears.Port).Count -gt 0) { return }
    Say 'the ears are down - starting them (the model takes about 20 seconds to load) ...'
    if ($ears.Kind -eq 'own') {
        Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -WorkingDirectory (Split-Path -Parent $VoiceStart) `
            -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $VoiceStart + '"')) | Out-Null
        return
    }
    if (-not (Test-Path -LiteralPath $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }
    $env:HOLON_VOICE_MODEL = $ears.Model
    $env:HOLON_VOICE_PORT = "$($ears.Port)"
    $env:PYTHONUTF8 = '1'
    $env:PYTHONUNBUFFERED = '1'
    # Through cmd, as the dashboard is: nothing of this command's output pipe goes with it.
    $line = '/c ""' + $VoicePython + '" "' + $VoiceServer + '" >> "' + (Join-Path $LogDir 'ears.log') + '" 2>&1"'
    Start-Process -FilePath $env:ComSpec -ArgumentList $line -WindowStyle Hidden -WorkingDirectory $VoiceHome | Out-Null
}
# The speech server listening on a port, when it is one: never some other program that has the port.
function Stop-Voice {
    param([int]$VoicePort)
    foreach ($l in @(Get-Listener $VoicePort)) {
        $p = Get-CimInstance Win32_Process -Filter "ProcessId = $($l.OwningProcess)" -ErrorAction SilentlyContinue
        if ($p -and "$($p.CommandLine)" -match 'stt_server\.py') { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    }
}
# holon ears [model] | off
function Set-Ears {
    param([string]$Word)
    $voicePort = 8870
    $was = Get-Ears
    if ($was) { $voicePort = $was.Port }
    if ($Word -eq 'off') {
        if (Test-Path -LiteralPath $VoiceConf) { Remove-Item -LiteralPath $VoiceConf -Force }
        if ($was -and $was.Kind -eq 'holon') { Stop-Voice $voicePort }
        $now = Get-Ears
        if ($now) { Say 'the ears holon set up are off. This machine''s own speech server (voice\start_stt.ps1) is used again.' }
        else { Say 'the ears are off: a deck you type to. (Their Python environment is kept; holon ears brings them back.)' }
        if (Find-DeckProcess) { Stop-Deck; Start-Deck }
        return
    }
    $model = $Word
    if (-not $model) { if ($was) { $model = $was.Model } else { $model = 'base.en' } }
    if ($model -notmatch '^[A-Za-z0-9._-]+$') { Stop-With "that is not a model name: $model (base.en, small.en, medium.en, large-v3 ...)" }
    if (-not (Test-Path -LiteralPath $VoiceServer)) { Stop-With "$VoiceServer is missing. Is holon checked out at $Repo?" }
    if (-not (Test-Path -LiteralPath $VoicePython)) {
        $python = Find-Python
        if (-not $python) { Stop-With 'Python 3 was not found on this machine.' }
        Say "making a Python environment for the ears in $VoiceHome ..."
        if (-not (Test-Path -LiteralPath $VoiceHome)) { New-Item -ItemType Directory -Path $VoiceHome -Force | Out-Null }
        & $python -m venv (Join-Path $VoiceHome 'venv')
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $VoicePython)) { Stop-With 'the Python environment could not be made (python -m venv).' }
    }
    & $VoicePython -c 'import importlib.util as u, sys; sys.exit(0 if u.find_spec(''faster_whisper'') and u.find_spec(''numpy'') else 1)'
    if ($LASTEXITCODE -ne 0) {
        Say 'installing the speech recogniser (faster-whisper: a download of about 200 MB) ...'
        & $VoicePython -m pip install --quiet --disable-pip-version-check -r $VoiceNeeds
        if ($LASTEXITCODE -ne 0) { Stop-With 'faster-whisper could not be installed; see above.' }
    }
    [System.IO.File]::WriteAllText($VoiceConf, ('{"model": "' + $model + '", "port": ' + $voicePort + '}'))
    Stop-Voice $voicePort                  # so that the model loaded is the one asked for
    Start-Sleep -Seconds 1
    Start-Voice
    Say "loading $model (the first time it is fetched: base.en is about 150 MB, small.en about 500 MB) ..."
    $ready = $false
    for ($i = 0; $i -lt 450 -and -not $ready; $i++) {
        Start-Sleep -Seconds 2
        $health = Get-Json "http://127.0.0.1:$voicePort/health"
        if ($health -and $health.error) { Stop-With "the model could not be loaded: $($health.error)" }
        $ready = [bool]($health -and $health.ready)
    }
    if (-not $ready) { Stop-With "the ears did not come up. Look in $LogDir\ears.log" }
    if (Find-DeckProcess) { Stop-Deck }
    Start-Deck
    Say "the deck has ears: $model, on this machine only (127.0.0.1:$voicePort). Reload an open deck window."
}

# The deck's mouth on this machine: a local speech synthesiser (Piper), from the
# server the checkout carries (image\classes\deck-container\mouth\server.py).
# It shares the ears' Python environment; its voices and its settings live
# beside it. With a mouth, the dashboard is told where it speaks.
$MouthConf = Join-Path $VoiceHome 'mouth.json'
$MouthVoices = Join-Path $VoiceHome 'voices'
$MouthServer = Join-Path $Repo 'image\classes\deck-container\mouth\server.py'
$MouthNeeds = Join-Path $Repo 'image\classes\deck-container\mouth\requirements.txt'
# The mouth this machine has: @{ Port; Voice }, or nothing.
function Get-Mouth {
    if ((Test-Path -LiteralPath $MouthConf) -and (Test-Path -LiteralPath $VoicePython) -and (Test-Path -LiteralPath $MouthServer)) {
        try {
            $c = Get-Content -LiteralPath $MouthConf -Raw | ConvertFrom-Json
            if ("$($c.voice)" -match '^[A-Za-z0-9_-]+$' -and [int]$c.port -gt 0) { return @{ Port = [int]$c.port; Voice = "$($c.voice)" } }
        } catch { }
    }
    return $null
}
function Start-Mouth {
    $mouth = Get-Mouth
    if (-not $mouth) { return }
    $env:HOLON_TTS_URL = "http://127.0.0.1:$($mouth.Port)/speak"
    $env:HOLON_TTS_NAME = "Piper $([char]0xB7) $($mouth.Voice)"
    if ((Get-Listener $mouth.Port).Count -gt 0) { return }
    Say 'the mouth is down - starting it ...'
    if (-not (Test-Path -LiteralPath $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }
    $env:PYTHONUTF8 = '1'
    $env:PYTHONUNBUFFERED = '1'
    $line = '/c ""' + $VoicePython + '" "' + $MouthServer + '" --voice ' + $mouth.Voice + ' --dir "' + $MouthVoices + '" --port ' + $mouth.Port +
        ' >> "' + (Join-Path $LogDir 'mouth.log') + '" 2>&1"'
    Start-Process -FilePath $env:ComSpec -ArgumentList $line -WindowStyle Hidden -WorkingDirectory $VoiceHome | Out-Null
}
# The mouth listening on a port, when it is one: never some other program that has the port.
function Stop-Mouth {
    param([int]$MouthPort)
    foreach ($l in @(Get-Listener $MouthPort)) {
        $p = Get-CimInstance Win32_Process -Filter "ProcessId = $($l.OwningProcess)" -ErrorAction SilentlyContinue
        if ($p -and "$($p.CommandLine)" -match 'mouth[\\/]server\.py') { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    }
}
# holon mouth [voice] | off
function Set-Mouth {
    param([string]$Word)
    $mouthPort = 8871
    $was = Get-Mouth
    if ($was) { $mouthPort = $was.Port }
    if ($Word -eq 'off') {
        if (Test-Path -LiteralPath $MouthConf) { Remove-Item -LiteralPath $MouthConf -Force }
        if ($was) { Stop-Mouth $mouthPort }
        Remove-Item Env:HOLON_TTS_URL, Env:HOLON_TTS_NAME -ErrorAction SilentlyContinue
        Say 'the mouth is off. (Its voices and its Python environment are kept; holon mouth brings it back.)'
        if (Find-DeckProcess) { Stop-Deck; Start-Deck }
        return
    }
    $voice = $Word
    if (-not $voice) { if ($was) { $voice = $was.Voice } else { $voice = 'en_US-lessac-medium' } }
    if ($voice -cnotmatch '^[a-z]{2,3}_[A-Z]{2}-[A-Za-z0-9_]+-(x_low|low|medium|high)$') {
        Stop-With "that is not a Piper voice name: $voice (en_US-lessac-medium, en_GB-alba-medium, de_DE-thorsten-medium ...)"
    }
    if (-not (Test-Path -LiteralPath $MouthServer)) { Stop-With "$MouthServer is missing. Is holon checked out at $Repo?" }
    if (-not (Test-Path -LiteralPath $VoicePython)) {
        $python = Find-Python
        if (-not $python) { Stop-With 'Python 3 was not found on this machine.' }
        Say "making a Python environment for the mouth in $VoiceHome ..."
        if (-not (Test-Path -LiteralPath $VoiceHome)) { New-Item -ItemType Directory -Path $VoiceHome -Force | Out-Null }
        & $python -m venv (Join-Path $VoiceHome 'venv')
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $VoicePython)) { Stop-With 'the Python environment could not be made (python -m venv).' }
    }
    & $VoicePython -c 'import importlib.util as u, sys; sys.exit(0 if (u.find_spec(''piper_tts'') or u.find_spec(''piper'')) else 1)'
    if ($LASTEXITCODE -ne 0) {
        Say 'installing the speech synthesiser (piper-tts: a download of about 100 MB) ...'
        & $VoicePython -m pip install --quiet --disable-pip-version-check -r $MouthNeeds
        if ($LASTEXITCODE -ne 0) { Stop-With 'piper-tts could not be installed; see above.' }
    }
    if (-not (Test-Path -LiteralPath $MouthVoices)) { New-Item -ItemType Directory -Path $MouthVoices -Force | Out-Null }
    if (-not (Test-Path -LiteralPath (Join-Path $MouthVoices "$voice.onnx"))) {
        Say "fetching the voice $voice (about 60 MB for a medium voice) ..."
        $env:PYTHONUTF8 = '1'
        & $VoicePython $MouthServer --voice $voice --dir $MouthVoices --fetch-only
        if ($LASTEXITCODE -ne 0) { Stop-With "the voice $voice could not be fetched. Is that its name?  https://huggingface.co/rhasspy/piper-voices lists them." }
    }
    [System.IO.File]::WriteAllText($MouthConf, ('{"voice": "' + $voice + '", "port": ' + $mouthPort + '}'))
    Stop-Mouth $mouthPort                  # so that the voice loaded is the one asked for
    Start-Sleep -Seconds 1
    Start-Mouth
    $ready = $false
    for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
        Start-Sleep -Seconds 1
        $health = Get-Json "http://127.0.0.1:$mouthPort/health"
        if ($health -and $health.error) { Stop-With "the voice could not be loaded: $($health.error)" }
        $ready = [bool]($health -and $health.ready)
    }
    if (-not $ready) { Stop-With "the mouth did not come up. Look in $LogDir\mouth.log" }
    if (Find-DeckProcess) { Stop-Deck }
    Start-Deck
    Say "the deck has a voice: $voice, made on this machine only (127.0.0.1:$mouthPort)."
    Say 'Reload an open deck window, then: Studio > More > Voice > Speak replies aloud.'
}

# The deck's body: the StackChan listener (install\stackchan.py), the same one
# the WSL install registers. It keeps its own copy of the kit, so a checkout that
# moves on leaves it behind until it is installed again.
$BodyScript = Join-Path $Repo 'install\stackchan.py'
$BodyHome = Join-Path $DeckHome 'StackChan'
function Test-Body { return ((Test-Path -LiteralPath (Join-Path $BodyHome 'generation')) -and -not (Test-Path -LiteralPath (Join-Path $BodyHome 'disabled'))) }
function Get-StaleBody {
    $stale = @()
    foreach ($pair in @(@('install\stackchan.py', 'listener.py'), @('install\stackchan-kit\bridge.pyz', 'stackchan-kit\bridge.pyz'), @('install\stackchan-kit\firmware.zip', 'stackchan-kit\firmware.zip'))) {
        $src = Join-Path $Repo $pair[0]; $dst = Join-Path $BodyHome $pair[1]
        if (-not (Test-Path -LiteralPath $src)) { continue }
        if (-not (Test-Path -LiteralPath $dst) -or (Get-FileHash -LiteralPath $src).Hash -ne (Get-FileHash -LiteralPath $dst).Hash) { $stale += $pair[1] }
    }
    return ,$stale
}
function Get-BodyProcess {
    return ,@(Get-CimInstance Win32_Process -Filter "Name='pythonw.exe'" | Where-Object { "$($_.CommandLine)" -match 'StackChan\\listener\.py' })
}
# holon body [--remove | --auto]
function Set-Body {
    param([string[]]$Words)
    foreach ($word in $Words) { if ($word -notin @('--remove', '--auto')) { Stop-With "holon body does not know $word (holon help body)." } }
    $python = Find-Python
    if (-not $python) { Stop-With 'Python 3 was not found on this machine.' }
    if (-not (Test-Path -LiteralPath $BodyScript)) { Stop-With "$BodyScript is missing. Is holon checked out at $Repo?" }
    $token = Join-Path $env:USERPROFILE '.pre\auth-token'
    $line = @('-I', $BodyScript, '--token-file', $token, '--harness', "$PrePort", '--dashboard', "$Port") + @($Words)
    & $python @line
    if ($LASTEXITCODE -ne 0) { Stop-With 'the StackChan listener could not be set up; see above. It needs Python 3.10 or later and a deck that has been started once.' }
}

function Start-Deck {
    if (Test-Deck) { return }
    foreach ($needed in @($Server, $Probe)) {
        if (-not (Test-Path -LiteralPath $needed)) { Stop-With "$needed is missing. Is holon checked out at $Repo? (HOLON_REPO names another place.)" }
    }
    $python = Find-Python
    if (-not $python) { Stop-With 'Python 3 was not found on this machine.' }
    if (-not (Test-Path -LiteralPath $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }
    Start-Pre
    Update-Identity -Python $python
    Start-Voice
    Start-Mouth
    $env:AMBIENT_PORT = "$Port"
    $env:AMBIENT_BIND = '127.0.0.1'
    $env:AMBIENT_PRE_PORT = "$PrePort"
    $env:HOLON_SETTINGS_FILE = Join-Path $DeckHome 'settings.json'
    $env:PYTHONUTF8 = '1'
    $env:PYTHONUNBUFFERED = '1'
    Say 'the deck is down - starting it ...'
    # Started through cmd with no redirection on Start-Process itself: that way
    # the dashboard does not inherit this command's output pipe, and a caller
    # that captures the output (a script, PRE's agent) is not left waiting on it.
    $outLog = Join-Path $LogDir 'ambient.out.log'
    $errLog = Join-Path $LogDir 'ambient.err.log'
    $line = '/c ""' + $python + '" "' + $Server + '" > "' + $outLog + '" 2> "' + $errLog + '""'
    Start-Process -FilePath $env:ComSpec -ArgumentList $line -WindowStyle Hidden `
        -WorkingDirectory (Split-Path -Parent $Server) | Out-Null
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 1
        if (Test-Deck) {
            $owner = @(Get-Listener $Port) | Select-Object -First 1
            if ($owner) { Set-Content -LiteralPath $PidFile -Value $owner.OwningProcess -Encoding ASCII }
            return
        }
    }
    Stop-With "the dashboard did not answer at $Base within 30 seconds. Look in $LogDir\ambient.err.log"
}

function Stop-Deck {
    $p = Find-DeckProcess
    if ($p) {
        Stop-Process -Id $p.ProcessId -Force
        Start-Sleep -Seconds 1
        Say 'the deck is stopped. (holon starts it again. PRE, the ears and the mouth are left running.)'
    } else {
        Say 'the deck was not running.'
    }
    if (Test-Path -LiteralPath $PidFile) { Remove-Item -LiteralPath $PidFile -Force }
}

# The desktop latch (~\.holon\desktop-gate.json), read and re-armed as the
# companion does: a new epoch, written beside the file and moved over it.
function Get-GateState {
    if (-not (Test-Path -LiteralPath $Gate)) { return 'armed' }
    try { $g = Get-Content -LiteralPath $Gate -Raw | ConvertFrom-Json } catch { return 'paused' }
    if ($g.paused -eq $false -and $g.epoch) { return 'armed' }
    return 'paused'
}
function Resume-Gate {
    $dir = Split-Path -Parent $Gate
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $epoch = [guid]::NewGuid().ToString()
    $tmp = "$Gate.$epoch"
    [System.IO.File]::WriteAllText($tmp, ('{"paused":false,"epoch":"' + $epoch + '"}'), (New-Object System.Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tmp -Destination $Gate -Force
}

# What the repo's app\windows\companion.ps1 does - the panel's files copied to
# %LOCALAPPDATA%\Holon\companion, its locked packages installed when the
# lockfile changed - plus a net under it: an Electron whose own unzip step
# stalled (extract-zip on Node 26, before Electron 41.10) left no electron.exe,
# so the verified zip it downloaded is unpacked here. Returns electron.exe.
# The companion runs from a copy of its files. The names of those that differ
# from the checkout's (its packages are another matter: see Install-Companion).
function Get-StaleCompanion {
    $source = Join-Path $Repo 'app\companion'
    if (-not (Test-Path -LiteralPath $source)) { return ,@() }
    return ,@(Get-ChildItem -LiteralPath $source -File | Where-Object {
        $there = Join-Path $CompanionDir $_.Name
        (-not (Test-Path -LiteralPath $there)) -or ((Get-FileHash -LiteralPath $_.FullName).Hash -ne (Get-FileHash -LiteralPath $there).Hash)
    } | ForEach-Object { $_.Name })
}
function Copy-Companion {
    $source = Join-Path $Repo 'app\companion'
    New-Item -ItemType Directory -Force -Path $CompanionDir | Out-Null
    Get-ChildItem -LiteralPath $source -File | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $CompanionDir -Force }
}
function Install-Companion {
    $source = Join-Path $Repo 'app\companion'
    if (-not (Test-Path -LiteralPath (Join-Path $source 'main.cjs'))) { Stop-With 'this copy of holon has no app\companion.' }
    Copy-Companion
    Push-Location $CompanionDir
    try {
        $stamp = 'node_modules\.holon-lock'
        $install = -not (Test-Path $stamp) -or -not (Test-Path 'node_modules\electron\dist\electron.exe') -or (Get-FileHash $stamp).Hash -ne (Get-FileHash 'package-lock.json').Hash
        if ($install) {
            if ([version](& node -p 'process.versions.node') -lt [version]'22.12.0') { Stop-With 'Companion setup needs Windows Node.js 22.12+ and npm.' }
            if (@(Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.ExecutablePath -like "$CompanionDir\*" }).Count -gt 0) {
                Stop-With 'the companion is open and its packages need reinstalling: close the panel, then run this again.'
            }
            Say 'installing the companion''s packages ...'
            $before = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            & npm.cmd ci --no-audit --no-fund --loglevel=error 2>&1 | ForEach-Object { Write-Host "    $_" }
            $npmExit = $LASTEXITCODE
            $ErrorActionPreference = $before
            if ($npmExit) { Stop-With 'Companion setup needs Node.js and npm for Windows.' }
        }
        $electronDir = Join-Path $CompanionDir 'node_modules\electron'
        $exe = Join-Path $electronDir 'dist\electron.exe'
        if (-not (Test-Path -LiteralPath $exe)) {
            $version = (Get-Content -LiteralPath (Join-Path $electronDir 'package.json') -Raw | ConvertFrom-Json).version
            $name = "electron-v$version-win32-x64.zip"
            $cache = Join-Path $env:LOCALAPPDATA 'electron\Cache'
            $zip = Get-ChildItem -LiteralPath $cache -Recurse -Filter $name -ErrorAction SilentlyContinue | Select-Object -First 1
            if (-not $zip) {
                & node (Join-Path $electronDir 'install.js') | Out-Null
                $zip = Get-ChildItem -LiteralPath $cache -Recurse -Filter $name -ErrorAction SilentlyContinue | Select-Object -First 1
            }
            if (-not (Test-Path -LiteralPath $exe)) {
                if (-not $zip) { Stop-With "Electron $version could not be downloaded." }
                $want = (Get-Content -LiteralPath (Join-Path $electronDir 'checksums.json') -Raw | ConvertFrom-Json).$name
                if ((-not $want) -or ((Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash.ToLower() -ne $want)) { Stop-With "the downloaded $name does not match Electron's published checksum." }
                $dist = Join-Path $electronDir 'dist'
                if (Test-Path -LiteralPath $dist) { Remove-Item -LiteralPath $dist -Recurse -Force }
                New-Item -ItemType Directory -Path $dist | Out-Null
                & tar -xf $zip.FullName -C $dist
                if ($LASTEXITCODE -or -not (Test-Path -LiteralPath $exe)) { Stop-With 'Electron could not be unpacked.' }
                [System.IO.File]::WriteAllText((Join-Path $electronDir 'path.txt'), 'electron.exe')
            }
        }
        if ($install) { Copy-Item 'package-lock.json' $stamp }
        return $exe
    } finally {
        Pop-Location
    }
}

# Does the running PRE accept the dashboard's origin on its WebSocket, and does
# it speak Holon's protocol? One connection, as the page makes it.
function Test-PreProtocol {
    $ws = Join-Path $PreWeb 'node_modules\ws'
    if (-not (Test-Path -LiteralPath $ws) -or -not (Get-Command node -ErrorAction SilentlyContinue)) { return $null }
    if (-not (Test-Path -LiteralPath $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }
    $probe = Join-Path $LogDir 'ws-probe.cjs'
    $code = @'
const WebSocket = require(process.argv[2]);
const out = {accepted: false, policies: null};
const done = () => { console.log(JSON.stringify(out)); process.exit(0); };
const ws = new WebSocket(process.argv[3], {headers: {Origin: process.argv[4]}});
const timer = setTimeout(() => { try { ws.terminate(); } catch (e) {} done(); }, 4000);
ws.on('open', () => { out.accepted = true; });
ws.on('message', raw => {
  try { const m = JSON.parse(raw); if (m.type === 'holon_capabilities') { out.policies = m.policies; clearTimeout(timer); ws.close(); done(); } } catch (e) {}
});
ws.on('error', e => { out.error = e.message; clearTimeout(timer); done(); });
'@
    [System.IO.File]::WriteAllText($probe, $code, (New-Object System.Text.UTF8Encoding($false)))
    try { return ((& node $probe $ws "ws://127.0.0.1:$PrePort/" $WantOrigins[1] | Select-Object -Last 1) | ConvertFrom-Json) } catch { return $null }
}

function Get-Stamp {
    if (-not (Test-Path -LiteralPath $StampFile)) { return $null }
    try { return (Get-Content -LiteralPath $StampFile -Raw | ConvertFrom-Json) } catch { return $null }
}
function Get-Pin {
    try { return (Get-Content -LiteralPath (Join-Path $Class 'PRE_REVISION') -TotalCount 1).Trim() } catch { return '' }
}
function Invoke-Git {
    param([string[]]$Arguments)
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { return @(& git @Arguments 2>$null | ForEach-Object { "$_" }) } finally { $ErrorActionPreference = $before }
}

# ---- doctor -----------------------------------------------------------------

function Invoke-Doctor {
    $fix = @($Rest | Where-Object { "$_" -eq '--fix' }).Count -gt 0
    $quick = @($Rest | Where-Object { "$_" -eq '--quick' }).Count -gt 0
    $script:InDoctor = $true
    $script:Wrong = 0
    $script:Repaired = 0
    $script:Warned = 0
    $inside = Test-InsidePre

    function Row { param([string]$Mark, [string]$Label, [string]$Text) Write-Host ('  {0,-5} {1,-11} {2}' -f $Mark, $Label, $Text) }
    function Good { param([string]$Label, [string]$Text) Row 'ok' $Label $Text }
    function Note { param([string]$Label, [string]$Text) $script:Warned++; Row 'warn' $Label $Text }
    # A check: $Test gives nothing when all is well, or what is wrong. With
    # --fix and a $Repair, the repair is run and the check made again.
    function Check {
        param([string]$Label, [scriptblock]$Test, [scriptblock]$Repair, [string]$Ok, [string]$Hint)
        $problem = & $Test
        if (-not $problem) { if ($Ok) { Good $Label $Ok }; return $true }
        if ($fix -and $Repair) {
            try { & $Repair | Out-Null } catch { Row 'FAIL' $Label "$problem"; Row '' '' "could not repair: $_"; $script:Wrong++; return $false }
            $after = & $Test
            if (-not $after) { $script:Repaired++; Row 'fixed' $Label "$problem"; return $true }
            Row 'FAIL' $Label "$after  (still, after a repair)"
            $script:Wrong++
            return $false
        }
        Row 'FAIL' $Label "$problem"
        if ($Repair) { Row '' '' 'holon doctor --fix repairs this' } elseif ($Hint) { Row '' '' $Hint }
        $script:Wrong++
        return $false
    }

    Write-Host ''
    Write-Host ('  holon doctor' + $(if ($fix) { ' --fix' } else { '' }) + ' - the deck on this machine')
    if ($inside) { Write-Host '  (started from inside a PRE turn: PRE itself will not be restarted)' }
    Write-Host ''

    # -- tools
    $missing = @()
    foreach ($tool in @('git', 'node', 'npm.cmd', 'tar')) { if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { $missing += $tool } }
    $python = Find-Python
    if (-not $python) { $missing += 'python' }
    Check 'tools' { if ($missing.Count) { 'not found on this machine: ' + ($missing -join ', ') } } $null 'git, node, npm, tar, python' 'install them (winget), then run the doctor again' | Out-Null
    $haveGit = [bool](Get-Command git -ErrorAction SilentlyContinue)

    # -- checkouts
    $haveRepo = Check 'holon' { if (-not (Test-Path -LiteralPath $Server)) { "no holon checkout at $Repo" } } $null $null 'this launcher belongs inside a holon checkout (app\windows\native); HOLON_REPO names another'
    if ($haveRepo -and $haveGit) {
        Invoke-Git @('-C', $Repo, 'fetch', '--quiet') | Out-Null
        $behind = "$(Invoke-Git @('-C', $Repo, 'rev-list', '--count', 'HEAD..@{u}') | Select-Object -Last 1)"
        $at = "$(Invoke-Git @('-C', $Repo, 'rev-parse', '--short', 'HEAD') | Select-Object -Last 1)"
        if ($behind -match '^\d+$' -and [int]$behind -gt 0) { Note 'holon' "at $at; $behind update(s) waiting: holon update" } else { Good 'holon' "at $at, nothing waiting" }
    }
    $havePreSrc = Test-Path -LiteralPath (Join-Path $PreSrc '.git')
    if (-not $havePreSrc) { Note 'PRE source' "no PRE checkout at ${PreSrc}: PRE cannot be staged again until there is one" }

    # -- the staged PRE
    $stageProblem = {
        $stamp = Get-Stamp
        if (-not (Test-Path -LiteralPath (Join-Path $StageWeb 'server.js')) -or -not $stamp) { return "there is no staged PRE in $StageDir" }
        if (-not $stamp.integrated) { return 'the staged PRE does not carry Holon''s protocol (no Show me / Step)' }
        $pin = Get-Pin
        if ($pin -and "$($stamp.pre_ref)" -ne $pin) { return "the staged PRE is at $("$($stamp.pre_ref)".Substring(0,7)) but holon pins $($pin.Substring(0,7))" }
        # Holon's own part of the staged PRE: integrated from an older checkout?
        if ($haveRepo -and $haveGit -and "$($stamp.holon_ref)") {
            $moved = @(Invoke-Git @('-C', $Repo, 'diff', '--name-only', "$($stamp.holon_ref)", 'HEAD', '--', 'image/classes/deck-container/integrate.py', 'image/classes/deck-container/holon-*'))
            if ($moved.Count -gt 0) { return "the staged PRE carries an older Holon protocol than this checkout ($("$($stamp.holon_ref)".Substring(0,7)))" }
        }
        if ($havePreSrc -and $haveGit) {
            $head = "$(Invoke-Git @('-C', $PreSrc, 'rev-parse', 'HEAD') | Select-Object -Last 1)"
            if ($head -eq "$($stamp.pre_ref)") {
                $edits = @(Invoke-Git @('-C', $PreSrc, 'diff', 'HEAD', '--name-only', '--', 'web')) -join ', '
                if ($edits -ne "$($stamp.local_edits)") {
                    if ($edits) { return "the checkout has uncommitted edits the running PRE does not carry: $edits" }
                    return "the running PRE carries local edits the checkout no longer has: $($stamp.local_edits)"
                }
                if ($edits) {
                    # The same files may have been edited again since they were staged.
                    foreach ($file in ($edits -split ', ')) {
                        $a = Join-Path $PreSrc ($file -replace '/', '\'); $b = Join-Path $StageDir ($file -replace '/', '\')
                        if ((Test-Path -LiteralPath $a) -and (Test-Path -LiteralPath $b)) {
                            $ta = ([System.IO.File]::ReadAllText($a)) -replace "`r`n", "`n"; $tb = ([System.IO.File]::ReadAllText($b)) -replace "`r`n", "`n"
                            if ($ta -ne $tb) { return "$file was edited in the checkout after it was staged" }
                        }
                    }
                }
            }
        }
        return $null
    }
    $stageRepair = {
        if ($inside) { throw 'staging restarts PRE, and this was started from inside a PRE turn. Run holon doctor --fix from a terminal.' }
        if (-not $havePreSrc) { throw "there is no PRE checkout at $PreSrc to stage from" }
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $StagePre | ForEach-Object { Write-Host "        $_" }
        if ($LASTEXITCODE -ne 0) { throw 'stage-pre did not go through' }
    }
    $staged = Check 'staged PRE' $stageProblem $stageRepair $null $null
    if ($staged) {
        $stamp = Get-Stamp
        $carry = ''
        if ("$($stamp.local_edits)") { $carry = "; carries local edits: $($stamp.local_edits)" }
        Good 'staged PRE' ("at $("$($stamp.pre_ref)".Substring(0,7)) with Holon's protocol" + $carry)
        $script:PreWebNow = $StageWeb
    }

    # -- launch points and PRE's origin list
    $needRestart = $false
    Check 'origins' {
        $have = @("$([Environment]::GetEnvironmentVariable('PRE_ALLOWED_ORIGINS', 'User'))" -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
        $lack = @($WantOrigins | Where-Object { $have -notcontains $_ })
        if ($lack.Count) { 'PRE is not told to accept the dashboard (PRE_ALLOWED_ORIGINS lacks ' + ($lack -join ', ') + ')' }
    } {
        $have = @("$([Environment]::GetEnvironmentVariable('PRE_ALLOWED_ORIGINS', 'User'))" -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
        $all = @($have + $WantOrigins | Select-Object -Unique) -join ','
        [Environment]::SetEnvironmentVariable('PRE_ALLOWED_ORIGINS', $all, 'User')
        $env:PRE_ALLOWED_ORIGINS = $all
    } "PRE is told to accept the dashboard's origin" $null | Out-Null

    if ($staged) {
        $checkoutWeb = Join-Path $PreSrc 'web'
        if (Test-Path -LiteralPath $Startup) {
            Check 'login entry' {
                $t = [System.IO.File]::ReadAllText($Startup)
                if (-not $t.Contains((Join-Path $StageWeb 'pre-server.ps1'))) { 'the login entry does not start the staged PRE' }
            } {
                $t = [System.IO.File]::ReadAllText($Startup)
                if (-not $t.Contains($checkoutWeb)) { throw "it does not start the checkout's PRE either; look at $Startup" }
                [System.IO.File]::WriteAllText($Startup, $t.Replace($checkoutWeb, $StageWeb), [System.Text.Encoding]::Unicode)
            } 'starts the staged PRE and its tray icon at login' $null | Out-Null
        } else {
            Note 'login entry' 'PRE is not started at login (no PRE-Server.vbs in the Startup folder)'
        }
        $preCmd = Join-Path $env:USERPROFILE '.local\bin\pre.cmd'
        if (Test-Path -LiteralPath $preCmd) {
            Check 'pre command' {
                if (-not ([System.IO.File]::ReadAllText($preCmd)).Contains($StageWeb)) { 'the pre command does not start the staged PRE' }
            } {
                $t = [System.IO.File]::ReadAllText($preCmd)
                if (-not $t.Contains($checkoutWeb)) { throw "it does not start the checkout's PRE either; look at $preCmd" }
                [System.IO.File]::WriteAllText($preCmd, $t.Replace($checkoutWeb, $StageWeb), [System.Text.Encoding]::ASCII)
            } 'starts the staged PRE' $null | Out-Null
        }
        $menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'PRE'
        if (Test-Path -LiteralPath $menu) {
            Check 'PRE icons' {
                $shell = New-Object -ComObject WScript.Shell
                $stray = @(Get-ChildItem -LiteralPath $menu -Filter '*.lnk' | Where-Object { $l = $shell.CreateShortcut($_.FullName); -not ("$($l.TargetPath) $($l.Arguments)").Contains($StageDir) })
                if ($stray.Count) { 'Start menu icons that do not start the staged PRE: ' + (($stray | ForEach-Object { $_.BaseName }) -join ', ') }
            } {
                & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $StageWeb 'launchers\install-launchers.ps1') -Quiet -NoDesktop | Out-Null
            } 'Start menu icons start the staged PRE' $null | Out-Null
        }
    }

    # -- PRE, running
    $preUp = Check 'PRE' { if (-not (Test-Pre)) { "PRE does not answer on 127.0.0.1:$PrePort" } } { Start-Pre } $null $null
    if ($preUp) {
        $protocol = {
            $seen = Test-PreProtocol
            if (-not $seen) { return $null }
            if (-not $seen.accepted) { return 'the running PRE refuses the dashboard''s connection (it was started without the origin list)' }
            if ($staged -and -not $seen.policies) { return 'the running PRE does not speak Holon''s protocol: it was started from another copy' }
            return $null
        }
        $spoke = Check 'PRE' $protocol { Stop-Pre; Start-Pre } $null $null
        if ($spoke) {
            $status = Get-Json "http://127.0.0.1:$PrePort/api/status"
            $seen = Test-PreProtocol
            $modes = ''
            if ($seen -and $seen.policies) { $modes = '; modes: ' + (($seen.policies | ForEach-Object { switch ($_) { 'guide' { 'Show me' } 'step' { 'Step' } default { 'PRE' } } }) -join ', ') }
            Good 'PRE' ("answers on 127.0.0.1:$PrePort, accepts the dashboard" + $modes)
            if ($status -and $status.provider -and $status.provider -ne 'ollama') {
                $router = Get-Json "http://127.0.0.1:$PrePort/api/router"
                if ($router -and $router.enabled) { Note 'router' 'PRE''s router is on: short messages go to a local fast tier, not to the wired model (PRE settings > Model)' }
            }
        }
    }

    # -- ears
    $ears = Get-Ears
    $hasVoice = [bool]$ears
    if ($hasVoice) {
        $voicePort = $ears.Port
        Check 'ears' { if ((Get-Listener $voicePort).Count -eq 0) { "the speech server is not running (port $voicePort)" } } {
            Start-Voice
            for ($i = 0; $i -lt 30 -and (Get-Listener $voicePort).Count -eq 0; $i++) { Start-Sleep -Seconds 2 }
        } ("speech server on port $voicePort ($($ears.Model)" + $(if ($ears.Kind -eq 'own') { ', this machine''s own' } else { '' }) + ')') $null | Out-Null
    } else {
        Row '-' 'ears' 'none set up: a deck you type to (holon ears sets them up)'
    }

    # -- mouth
    $mouth = Get-Mouth
    if ($mouth) {
        $mouthPort = $mouth.Port
        Check 'mouth' {
            if ((Get-Listener $mouthPort).Count -eq 0) { return "the speech synthesiser is not running (port $mouthPort)" }
            $h = Get-Json "http://127.0.0.1:$mouthPort/health"
            if ($h -and $h.error) { return "the voice could not be loaded: $($h.error)" }
        } {
            Stop-Mouth $mouthPort
            Start-Mouth
            for ($i = 0; $i -lt 30; $i++) { Start-Sleep -Seconds 1; $h = Get-Json "http://127.0.0.1:$mouthPort/health"; if ($h -and $h.ready) { break } }
        } "speech synthesiser on port $mouthPort ($($mouth.Voice))" $null | Out-Null
    } else {
        Row '-' 'mouth' 'none set up: replies are read, not heard (holon mouth sets one up)'
    }

    # -- body
    if (Test-Body) {
        Check 'body' {
            $stale = Get-StaleBody
            if ($stale.Count) { return "the StackChan listener is behind the checkout ($($stale -join ', '))" }
            if ((Get-BodyProcess).Count -eq 0) { return 'the StackChan listener is not running' }
        } { Set-Body @('--auto'); Start-Sleep -Seconds 2 } 'the StackChan listener runs (robots: Home > StackChan)' $null | Out-Null
    } else {
        Row '-' 'body' 'none set up: optional, a StackChan robot (holon body sets it up)'
    }

    # -- dashboard
    if ($haveRepo) {
        if ((Test-Path -LiteralPath $PidFile) -and -not (Get-DeckProcess)) { Remove-Item -LiteralPath $PidFile -Force }
        $deckUp = Check 'dashboard' { if (-not (Test-Deck)) { "the dashboard does not answer at $Base" } } { Start-Deck } $null $null
        if ($deckUp) {
            $deckOk = Check 'dashboard' {
                $wide = @((Get-Listener $Port) | Where-Object { $_.LocalAddress -notin @('127.0.0.1', '::1') })
                if ($wide.Count) { return "the dashboard listens beyond this machine ($($wide[0].LocalAddress):$Port)" }
                if ($hasVoice) {
                    $voice = Get-Json "$Base/voice"
                    if (-not $voice -or -not $voice.available) { return 'the dashboard was started without its ears' }
                }
                if ($mouth) {
                    $spoken = Get-Json "$Base/mouth"
                    if (-not $spoken -or -not $spoken.available) { return 'the dashboard was started without its mouth' }
                }
                $who = Find-DeckProcess
                if ($who -and -not $who.CommandLine.Contains($Server)) { return 'the dashboard runs from another copy of holon' }
                # Python read server.py once, when it started: a newer file is not what runs.
                if ($who -and $who.CreationDate -and (Get-Item -LiteralPath $Server).LastWriteTime -gt $who.CreationDate) {
                    return 'the dashboard was started before its server was last updated'
                }
                return $null
            } { Stop-Deck | Out-Null; Start-Deck } $null $null
            if ($deckOk) { Good 'dashboard' ("$Base/  loopback only" + $(if ($hasVoice) { ', with ears' } else { '' }) + $(if ($mouth) { ', with a mouth' } else { '' })) }
        }
    }

    # -- companion
    if (Test-Path -LiteralPath (Join-Path $CompanionDir 'main.cjs')) {
        Check 'companion' {
            $exe = Join-Path $CompanionDir 'node_modules\electron\dist\electron.exe'
            if (-not (Test-Path -LiteralPath $exe)) { return 'the companion''s Electron is not installed (no electron.exe)' }
            $src = Join-Path $Repo 'app\companion\package-lock.json'
            $stampLock = Join-Path $CompanionDir 'node_modules\.holon-lock'
            if ((Test-Path -LiteralPath $src) -and ((-not (Test-Path -LiteralPath $stampLock)) -or (Get-FileHash -LiteralPath $src).Hash -ne (Get-FileHash -LiteralPath $stampLock).Hash)) {
                return 'the companion''s packages are behind the checkout'
            }
            $stale = Get-StaleCompanion
            if ($stale.Count) { return "the companion's files are behind the checkout ($($stale -join ', '))" }
            return $null
        } { Install-Companion | Out-Null } $null $null | Out-Null
        $exe = Join-Path $CompanionDir 'node_modules\electron\dist\electron.exe'
        if (Test-Path -LiteralPath $exe) {
            $stampLock = Join-Path $CompanionDir 'node_modules\.holon-lock'
            $src = Join-Path $Repo 'app\companion\package-lock.json'
            if ((Test-Path -LiteralPath $stampLock) -and (Test-Path -LiteralPath $src) -and (Get-FileHash -LiteralPath $src).Hash -eq (Get-FileHash -LiteralPath $stampLock).Hash -and (Get-StaleCompanion).Count -eq 0) {
                Good 'companion' ('installed, Electron ' + (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion)
            }
        }
    } else {
        Row '-' 'companion' 'not installed: optional (holon companion installs it on first use)'
    }

    # -- desktop latch, memory
    if ((Get-GateState) -eq 'paused') { Note 'desktop' 'desktop actions are paused. holon resume re-arms them (the doctor never does)' } else { Good 'desktop' 'desktop actions are armed' }
    $free = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB, 1)
    if ($free -lt 1.5) {
        # For the person at the machine to know. It names nothing to stop: an
        # agent that reads this must not take it as an instruction, and the
        # deck's own parts (PRE, the dashboard, the ears) are meant to be running.
        Note 'memory' "$free GB free. Nothing of the deck's needs stopping; this is only for you to know."
    }

    # -- the mind: the deck client's own doctor
    $mindWrong = $false
    if ($quick) {
        Row '-' 'mind' 'not checked (--quick)'
    } elseif ($python -and (Test-Path -LiteralPath $Client) -and (Test-Pre)) {
        Write-Host ''
        $env:PYTHONUTF8 = '1'
        $before = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $said = @(& $python $Client --doctor 2>&1 | ForEach-Object { "$_" })
        $mindExit = $LASTEXITCODE
        $ErrorActionPreference = $before
        # An engine that streams its thinking under another name can fill the
        # short speed test with thinking alone. Ask once more before believing it.
        if ($mindExit -ne 0 -and ($said -join "`n") -match 'returned no tokens') {
            $ErrorActionPreference = 'Continue'
            $said = @(& $python $Client --doctor 2>&1 | ForEach-Object { "$_" })
            $mindExit = $LASTEXITCODE
            $ErrorActionPreference = $before
        }
        $said | ForEach-Object { Write-Host "  $_" }
        if ($mindExit -ne 0) { $mindWrong = $true; $script:Wrong++ }
    } else {
        Row 'FAIL' 'mind' 'not checked: PRE is not answering'
    }

    Write-Host ''
    $summary = "$($script:Wrong) wrong"
    if ($script:Repaired) { $summary += ", $($script:Repaired) repaired" }
    if ($script:Warned) { $summary += ", $($script:Warned) to know about" }
    if ($script:Wrong -eq 0) {
        Write-Host "  verdict   the deck is in order ($summary)"
    } elseif (-not $fix -and ($script:Wrong -gt 1 -or -not $mindWrong)) {
        Write-Host "  verdict   $summary. holon doctor --fix repairs what it can"
    } else {
        Write-Host "  verdict   $summary"
    }
    Write-Host ''
    $script:InDoctor = $false
    if ($script:Wrong -eq 0) { return 0 }
    return 1
}

# ---- go ---------------------------------------------------------------------

switch ($Command) {
    'open' {
        Start-Deck
        if (-not (Test-Path -LiteralPath $AppScript)) { Start-Process "$Base/" | Out-Null; exit 0 }
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $AppScript -Port $Port -Mode $Mode
        exit $LASTEXITCODE
    }
    'start' { Start-Deck; Say "the deck is up:  $Base/"; exit 0 }
    'stop' { Stop-Deck; exit 0 }
    'restart' { Stop-Deck; Start-Deck; Say "the deck is up again:  $Base/  (reload an open window)"; exit 0 }
    'status' {
        if (Test-Deck) { Say "the deck is up:  $Base/" } else { Say 'the deck is down. (holon starts it.)' }
        if (Test-Pre) { Say "PRE answers on 127.0.0.1:$PrePort" } else { Say "PRE does not answer on 127.0.0.1:$PrePort" }
        if (Get-Ears) {
            $voice = Get-Json "$Base/voice"
            if ($voice -and $voice.available) { Say "ears: $($voice.name)" } else { Say 'ears: not available to the dashboard (holon doctor)' }
        }
        if (Get-Mouth) {
            $spoken = Get-Json "$Base/mouth"
            if ($spoken -and $spoken.available) { Say "mouth: $($spoken.name)" } else { Say 'mouth: not available to the dashboard (holon doctor)' }
        }
        if (Get-Command git -ErrorAction SilentlyContinue) {
            $line = "holon $(Invoke-Git @('-C', $Repo, 'rev-parse', '--short', 'HEAD') | Select-Object -Last 1)"
            $stamp = Get-Stamp
            if ($stamp) { $line += "   PRE $("$($stamp.pre_ref)".Substring(0,7)) (staged" + $(if ($stamp.integrated) { ', with Holon''s protocol' } else { '' }) + ')' }
            Say $line
        }
        if ((Get-GateState) -eq 'paused') { Say 'desktop actions are paused (holon resume re-arms them)' }
        exit 0
    }
    { $_ -eq 'talk' -or $_ -eq 'doctor' } {
        if ($Command -eq 'doctor') { $verdict = Invoke-Doctor | Select-Object -Last 1; exit ([int]$verdict) }
        $python = Find-Python
        if (-not $python) { Stop-With 'Python 3 was not found on this machine.' }
        $env:PYTHONUTF8 = '1'
        if (@($Rest | Where-Object { "$_" -in @('-h', '--help') }).Count -eq 0) { Start-Pre }
        & $python $Client @Rest
        exit $LASTEXITCODE
    }
    'ears' { Set-Ears -Word ("$($Rest | Select-Object -First 1)"); exit 0 }
    'mouth' { Set-Mouth -Word ("$($Rest | Select-Object -First 1)"); exit 0 }
    'body' { Set-Body -Words @($Rest | ForEach-Object { "$_" }); if ($Rest -contains '--remove') { Say 'the StackChan listener is off. (holon body brings it back.)' }; exit 0 }
    'resume' {
        $was = Get-GateState
        Resume-Gate
        if ($was -eq 'paused') { Say 'desktop actions are armed again. Start a fresh turn.' } else { Say 'desktop actions were not paused; the latch has a new epoch all the same.' }
        exit 0
    }
    'update' {
        if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Stop-With 'git was not found.' }
        & git -C $Repo pull --ff-only
        if ($LASTEXITCODE -ne 0) { Stop-With 'git pull did not go through; the deck is as it was.' }
        # The staged PRE follows holon's pin: stage again when the pin or holon's
        # integration moved (this restarts PRE).
        $stamp = Get-Stamp
        if ((Test-Path -LiteralPath $StagePre) -and $stamp) {
            $pin = Get-Pin
            $moved = @(Invoke-Git @('-C', $Repo, 'diff', '--name-only', "$($stamp.holon_ref)", 'HEAD', '--', 'image/classes/deck-container/integrate.py', 'image/classes/deck-container/holon-*'))
            if ($pin -ne "$($stamp.pre_ref)" -or $moved.Count -gt 0) {
                if (Test-InsidePre) { Stop-With 'PRE has to be staged again, which restarts it, and this was started from inside a PRE turn. Run holon update from a terminal.' }
                & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $StagePre
                if ($LASTEXITCODE -ne 0) { Stop-With 'PRE could not be staged again; see above.' }
            }
        }
        # The companion runs from a copy: bring its files along. Changed packages
        # are installed the next time it is started (or by holon doctor --fix).
        if ((Test-Path -LiteralPath (Join-Path $CompanionDir 'main.cjs')) -and (Get-StaleCompanion).Count) {
            Copy-Companion
            Say 'the companion''s files are refreshed. (Close and reopen its panel if it is open.)'
        }
        if ((Test-Body) -and (Get-StaleBody).Count) { Set-Body @('--auto') }
        if (Find-DeckProcess) { Stop-Deck; Start-Deck; Say "the deck is up again:  $Base/  (reload an open window)" }
        exit 0
    }
    'stage-pre' {
        if (Test-InsidePre) { Stop-With 'staging restarts PRE, and this was started from inside a PRE turn. Run it from a terminal.' }
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $StagePre @Rest
        exit $LASTEXITCODE
    }
    'web' {
        Start-Deck
        $exe = Install-Companion
        $env:HOLON_WEB_PORT = "$Port"
        $env:HOLON_PRE_PORT = "$PrePort"
        Push-Location $CompanionDir
        try { & $exe web-host.cjs; exit $LASTEXITCODE } finally { Pop-Location }
    }
    'companion' {
        #   holon companion            start the panel
        #   holon companion --install  stage and install only
        #   holon companion --remove   take the staged copy and the icon away
        if ($Rest -contains '--remove') {
            if (@(Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.ExecutablePath -like "$CompanionDir\*" }).Count) {
                Stop-With 'the companion is open: close its panel, then run this again.'
            }
            if (Test-Path -LiteralPath $CompanionDir) { Remove-Item -LiteralPath $CompanionDir -Recurse -Force }
            $icon = Join-Path ([Environment]::GetFolderPath('Programs')) 'Holon Companion.lnk'
            if (Test-Path -LiteralPath $icon) { Remove-Item -LiteralPath $icon -Force }
            Say 'the companion is removed. (holon companion installs it again.)'
            exit 0
        }
        $exe = Install-Companion
        if ($Rest -contains '--install') { Say "the companion is installed in $CompanionDir"; exit 0 }
        Push-Location $CompanionDir
        try { & $exe .; exit $LASTEXITCODE } finally { Pop-Location }
    }
    default {
        [Console]::Error.WriteLine("[holon] unknown command: $Command")
        Show-Help
        exit 2
    }
}
