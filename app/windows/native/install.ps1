# install.ps1 - put holon in place on Windows without WSL or Docker.
#
# holon's own installer builds the deck in Docker, which on Windows means WSL.
# This is the other way: the dashboard runs on Windows itself, against a PRE
# staged from an existing or newly fetched checkout. See docs\WINDOWS-NATIVE.md.
#
#   install.ps1                 the holon command, the Start menu icons, PRE at
#                               login, and then `holon doctor --fix`, which
#                               stages PRE with Holon's protocol and starts it all
#   install.ps1 -NoDoctor       only the command, the icons and the login entry
#   install.ps1 -NoLogin        do not start PRE at login
#   install.ps1 -Ears [-EarsModel small.en]
#                               also give the deck ears: local speech
#                               recognition (holon ears; about 350 MB with the
#                               default model, base.en)
#   install.ps1 -Mouth [-MouthVoice en_GB-alba-medium]
#                               also give the deck a voice: replies read aloud
#                               by Piper on this machine (holon mouth; about
#                               160 MB with the default voice)
#   install.ps1 -Companion      also the companion (the floating panel for
#                               window control): its Start menu icon, and its
#                               packages (about 360 MB). Off unless asked for;
#                               a companion that is already installed keeps
#                               its icon. holon companion --remove takes it away.
#   HOLON_STACKCHAN=off         in the environment: do not register the StackChan
#                               listener (holon body), which otherwise waits for
#                               a robot on USB and never writes firmware
#   install.ps1 -Remove         take the command, the icons and the login entry
#                               away (the staged PRE and its data are left)
#   install.ps1 -Plan           say what would be written, and write nothing
#   -BinDir, -StartMenuDir, -StartupDir     other folders (tests)
#
# What it writes:
#   %USERPROFILE%\.local\bin\holon.cmd     runs holon.ps1, beside this file
#   Start menu > Holon                     the deck's window
#   Start menu > Holon Companion           only with the companion (-Companion)
#   Startup > PRE-Server.vbs               the staged PRE and its tray icon, at
#                                          login (left alone if there is one)
#   the user's PATH                        gains %USERPROFILE%\.local\bin
#
# Run it again after moving the checkout.
#
# RUN ON ONE MACHINE SO FAR (see holon.ps1).
#
# Windows PowerShell 5.1 compatible, ASCII only.

param(
    [switch]$NoDoctor,
    [switch]$NoLogin,
    [switch]$Remove,
    [switch]$Plan,
    [switch]$Ears,
    [string]$EarsModel = '',
    [switch]$Mouth,
    [string]$MouthVoice = '',
    [switch]$Companion,
    [string]$BinDir = '',
    [string]$StartMenuDir = '',
    [string]$StartupDir = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Say { param([string]$Text) Write-Host ('[holon] ' + $Text) }
function Stop-With { param([string]$Text) [Console]::Error.WriteLine('[holon] ' + $Text); exit 1 }

$Launcher = Join-Path $PSScriptRoot 'holon.ps1'
$Repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
$Icon = Join-Path $Repo 'app\icons\holon.ico'
$DeckHome = Join-Path $env:LOCALAPPDATA 'Holon'
$StageWeb = Join-Path $DeckHome 'pre\web'
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$ownFolders = (-not $BinDir) -and (-not $StartMenuDir) -and (-not $StartupDir)
if (-not $BinDir) { $BinDir = Join-Path $env:USERPROFILE '.local\bin' }
if (-not $StartMenuDir) { $StartMenuDir = [Environment]::GetFolderPath('Programs') }
if (-not $StartupDir) { $StartupDir = [Environment]::GetFolderPath('Startup') }
$Cmd = Join-Path $BinDir 'holon.cmd'
$Login = Join-Path $StartupDir 'PRE-Server.vbs'
# The companion is for those who ask for it: with -Companion, or where it is
# already installed. Otherwise its icon is not placed, and one this installer
# placed before is taken away.
$WithCompanion = [bool]$Companion -or (Test-Path -LiteralPath (Join-Path $DeckHome 'companion\main.cjs'))
$CompanionIcon = @{ Name = 'Holon Companion'; Words = ' companion'; Says = 'The deck''s companion: window controls and Stop' }
$AllShortcuts = @(@{ Name = 'Holon'; Words = ''; Says = 'Open the deck' }, $CompanionIcon)
$Shortcuts = @($AllShortcuts | Where-Object { $WithCompanion -or $_.Name -ne $CompanionIcon.Name })

if (-not (Test-Path -LiteralPath $Launcher)) { Stop-With "holon.ps1 is not beside this file ($PSScriptRoot)." }

if ($Remove) {
    $gone = @($Cmd) + @($AllShortcuts | ForEach-Object { Join-Path $StartMenuDir ($_.Name + '.lnk') })
    # The login entry is PRE's as much as holon's: only one that starts the staged PRE is ours to take.
    if ((Test-Path -LiteralPath $Login) -and ([System.IO.File]::ReadAllText($Login)).Contains($StageWeb)) { $gone += $Login }
    foreach ($file in $gone) {
        if (-not (Test-Path -LiteralPath $file)) { continue }
        if ($Plan) { Write-Host "PLAN remove $file" } else { Remove-Item -LiteralPath $file -Force; Say "removed $file" }
    }
    if ($ownFolders -and (Test-Path -LiteralPath (Join-Path $DeckHome 'StackChan\generation'))) {
        if ($Plan) { Write-Host 'PLAN remove the StackChan listener' }
        else { & $PowerShellExe -NoProfile -ExecutionPolicy Bypass -File $Launcher body --remove }
    }
    if (-not $Plan) { Say "left in place: $DeckHome (the staged PRE, the companion, logs) and PRE's own data." }
    exit 0
}

# ---- what must already be here ----
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$missing = @()
foreach ($tool in @('git', 'node', 'npm.cmd', 'tar')) { if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { $missing += $tool } }
$python = @(Get-Command python.exe -All -ErrorAction SilentlyContinue | Where-Object { $_.Source -notmatch '\\WindowsApps\\' })
if ($python.Count -eq 0 -and -not (Get-Command py.exe -ErrorAction SilentlyContinue)) { $missing += 'python' }
$PreSrc = $env:PRE_SRC
if (-not $PreSrc) { $PreSrc = Join-Path $env:USERPROFILE 'pre' }
$havePre = Test-Path -LiteralPath (Join-Path $PreSrc '.git')
$fetchPre = -not $env:PRE_SRC -and -not (Test-Path -LiteralPath $PreSrc)

if ($Plan) {
    if ($fetchPre) { Write-Host "PLAN fetch public PRE into $PreSrc" }
    Write-Host "PLAN command=$Cmd runs=$Launcher"
    foreach ($s in $Shortcuts) { Write-Host "PLAN shortcut=$(Join-Path $StartMenuDir ($s.Name + '.lnk')) icon=$Icon" }
    if ($NoLogin) { Write-Host 'PLAN login=none' }
    elseif (Test-Path -LiteralPath $Login) { Write-Host "PLAN login=$Login (already there: left alone)" }
    else { Write-Host "PLAN login=$Login starts=$StageWeb\pre-server.ps1" }
    Write-Host ('PLAN missing=' + $(if ($missing.Count) { $missing -join ',' } else { 'nothing' }) + ' pre=' + $(if ($havePre) { $PreSrc } else { 'none' }))
    Write-Host ('PLAN doctor=' + $(if ($NoDoctor) { 'no' } else { 'yes' }))
    Write-Host ('PLAN ears=' + $(if ($Ears -and -not $NoDoctor) { $(if ($EarsModel) { $EarsModel } else { 'base.en' }) } else { 'no' }))
    Write-Host ('PLAN mouth=' + $(if ($Mouth -and -not $NoDoctor) { $(if ($MouthVoice) { $MouthVoice } else { 'en_US-lessac-medium' }) } else { 'no' }))
    Write-Host ('PLAN stackchan=' + $(if ($NoDoctor -or $env:HOLON_STACKCHAN -eq 'off') { 'no' } else { 'listener' }))
    Write-Host ('PLAN companion=' + $(if ($Companion) { 'yes' } elseif ($WithCompanion) { 'kept (already installed)' } else { 'no' }))
    exit 0
}

if ($missing.Count) { Stop-With ('not found on this machine: ' + ($missing -join ', ') + '. Install them (winget install Git.Git OpenJS.NodeJS Python.Python.3.12), open a new window, and run this again.') }
if ($fetchPre) {
    Say "fetching public PRE into $PreSrc (the running copy uses Holon's PRE_REVISION) ..."
    & git clone --quiet -- https://github.com/sunkencity999/pre.git $PreSrc
    if ($LASTEXITCODE -ne 0) { Stop-With "Could not clone PRE. Check network access or name an existing PRE checkout in PRE_SRC." }
} elseif (-not $havePre) {
    Stop-With "No PRE checkout at $PreSrc. Nothing was overwritten. Point PRE_SRC at a PRE checkout."
}

# ---- the command ----
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
$cmdText = "@echo off`r`n:: holon on Windows without WSL or Docker. Written by app\windows\native\install.ps1.`r`n" +
    ":: holon help lists the commands.`r`n" +
    "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$Launcher`" %*`r`n"
[System.IO.File]::WriteAllText($Cmd, $cmdText, [System.Text.Encoding]::ASCII)
Say "the holon command: $Cmd"
if ($ownFolders) {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $onPath = @("$userPath" -split ';' | Where-Object { $_.TrimEnd('\') -ieq $BinDir.TrimEnd('\') }).Count -gt 0
    if (-not $onPath) {
        [Environment]::SetEnvironmentVariable('Path', ("$userPath".TrimEnd(';') + ';' + $BinDir).TrimStart(';'), 'User')
        Say "added $BinDir to your PATH (new windows will have it)."
    }
}

# ---- the icons ----
New-Item -ItemType Directory -Force -Path $StartMenuDir | Out-Null
$shell = New-Object -ComObject WScript.Shell
foreach ($s in $Shortcuts) {
    $lnk = $shell.CreateShortcut((Join-Path $StartMenuDir ($s.Name + '.lnk')))
    $lnk.TargetPath = $PowerShellExe
    $lnk.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $Launcher + '"' + $s.Words
    $lnk.WorkingDirectory = $env:USERPROFILE
    $lnk.Description = $s.Says
    $lnk.WindowStyle = 7
    if (Test-Path -LiteralPath $Icon) { $lnk.IconLocation = "$Icon,0" }
    $lnk.Save()
}
if (-not $WithCompanion) {
    # An icon from an earlier install, for a companion that is not here: ours to take.
    $old = Join-Path $StartMenuDir ($CompanionIcon.Name + '.lnk')
    if ((Test-Path -LiteralPath $old) -and $shell.CreateShortcut($old).Arguments.Contains('holon.ps1')) { Remove-Item -LiteralPath $old -Force }
}
Say ('Start menu: ' + (($Shortcuts | ForEach-Object { $_.Name }) -join ', ') + $(if (-not $WithCompanion) { '  (the companion is not installed: install.ps1 -Companion, or holon companion)' } else { '' }))

# ---- PRE at login ----
# The staged PRE, with its tray icon. An entry that is already there may carry
# its owner's settings; the doctor repoints it at the staged copy and keeps them.
if (-not $NoLogin) {
    if (Test-Path -LiteralPath $Login) {
        Say "PRE already starts at login ($Login): left as it is."
    } else {
        New-Item -ItemType Directory -Force -Path $StartupDir | Out-Null
        $vbs = "Set WshShell = CreateObject(`"WScript.Shell`")`r`n" +
            "WshShell.CurrentDirectory = `"$StageWeb`"`r`n" +
            "WshShell.Run `"powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"`"$StageWeb\pre-server.ps1`"`" -quiet`", 0, False`r`n" +
            "WshShell.Run `"powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"`"$StageWeb\pre-tray.ps1`"`"`", 0, False`r`n"
        [System.IO.File]::WriteAllText($Login, $vbs, [System.Text.Encoding]::Unicode)
        Say "PRE starts at login: $Login"
    }
}

if ($NoDoctor) { Say 'done. holon doctor --fix stages PRE and starts the deck.'; exit 0 }

# ---- the rest is the doctor's: stage PRE, tell it the dashboard's origin, start everything ----
& $PowerShellExe -NoProfile -ExecutionPolicy Bypass -File $Launcher doctor --fix
$code = $LASTEXITCODE
if ($code -eq 0 -and $Ears) {
    $words = @('ears'); if ($EarsModel) { $words += $EarsModel }
    & $PowerShellExe -NoProfile -ExecutionPolicy Bypass -File $Launcher @words
    if ($LASTEXITCODE -ne 0) { Say 'the ears could not be set up (above). The deck works without them; holon ears tries again.' }
}
if ($code -eq 0 -and $Mouth) {
    $words = @('mouth'); if ($MouthVoice) { $words += $MouthVoice }
    & $PowerShellExe -NoProfile -ExecutionPolicy Bypass -File $Launcher @words
    if ($LASTEXITCODE -ne 0) { Say 'the mouth could not be set up (above). The deck works without it; holon mouth tries again.' }
}
if ($code -eq 0 -and $env:HOLON_STACKCHAN -ne 'off') {
    & $PowerShellExe -NoProfile -ExecutionPolicy Bypass -File $Launcher body --auto
    if ($LASTEXITCODE -ne 0) { Say 'the StackChan listener was skipped (above). The deck works without it; holon body tries again.' }
}
if ($code -eq 0 -and $Companion) {
    & $PowerShellExe -NoProfile -ExecutionPolicy Bypass -File $Launcher companion --install
    if ($LASTEXITCODE -ne 0) { Say 'the companion could not be installed (above). The deck works without it; holon companion tries again.' }
}
if ($code -eq 0) {
    Say 'holon is installed. Open it from the Start menu, or type holon in a new window.'
    Say 'Opt in to Wrench under Home > Mail & Body. Holon uses your Chat model to explain readings. No separate model or key.'
}
else { Say 'holon is in place, and the doctor found something it could not repair (above).' }
exit $code
