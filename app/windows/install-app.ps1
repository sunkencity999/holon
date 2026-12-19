# install-app.ps1 - put the deck's icon in the Start menu and on the Desktop.
#
#   Start menu > Holon     open the deck, or bring its window to the front
#   Desktop > Holon        (leave out with -NoDesktop)
#
# Run from WSL by `holon app` (app/install-app.sh), which fills in the
# arguments. By hand, in Windows PowerShell:
#
#   install-app.ps1 -HolonPath /home/me/holon/holon [-Distro Ubuntu] [-Port 7750]
#                   [-Mode fullscreen|window|kiosk|tab] [-NoDesktop] [-Quiet]
#   install-app.ps1 -Remove       take the shortcuts and the copied files away
#   install-app.ps1 -Plan ...     say what would be written, and write nothing
#   -InstallDir, -StartMenuDir, -DesktopDir     other folders (tests)
#
# holon lives inside WSL, where Windows may not be able to run a script from.
# So what the shortcut runs (holon-app.ps1) and the icon are copied to
# %LOCALAPPDATA%\Holon, and the shortcut carries where holon is in WSL.
# Run this again after moving holon, and after an update that changes
# holon-app.ps1. Pin "Holon" to the taskbar from its right-click menu.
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
    [switch]$Remove,
    [switch]$NoDesktop,
    [switch]$Quiet,
    [switch]$Plan,
    [string]$InstallDir = '',
    [string]$StartMenuDir = '',
    [string]$DesktopDir = ''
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

function Say {
    param([string]$Text)
    if (-not $Quiet) { Write-Host ('[holon] ' + $Text) }
}
function Stop-With {
    param([string]$Text, [int]$Code = 1)
    [Console]::Error.WriteLine('[holon] app: ' + $Text)
    exit $Code
}

if (-not $InstallDir) {
    if (-not $env:LOCALAPPDATA) { Stop-With 'LOCALAPPDATA is not set; say where to put the files with -InstallDir.' }
    $InstallDir = Join-Path $env:LOCALAPPDATA 'Holon'
}
if (-not $StartMenuDir) { $StartMenuDir = [Environment]::GetFolderPath('Programs') }
if (-not $DesktopDir) { $DesktopDir = [Environment]::GetFolderPath('DesktopDirectory') }
if (-not $StartMenuDir) { Stop-With 'The Start menu folder was not found; name it with -StartMenuDir.' }

$menuLink = Join-Path $StartMenuDir 'Holon.lnk'
$deskLink = $null
if ((-not $NoDesktop) -and $DesktopDir) { $deskLink = Join-Path $DesktopDir 'Holon.lnk' }
$appScript = Join-Path $InstallDir 'holon-app.ps1'
$appIcon = Join-Path $InstallDir 'holon.ico'

# A shortcut this script wrote runs holon-app.ps1; any other "Holon" is left alone.
function Test-OwnShortcut {
    param([string]$Path, $Shell)
    if (-not (Test-Path -LiteralPath $Path)) { return $false }
    try { return ($Shell.CreateShortcut($Path).Arguments -match 'holon-app\.ps1') } catch { return $false }
}

if ($Remove) {
    $links = @($menuLink)
    if ($DesktopDir) { $links += (Join-Path $DesktopDir 'Holon.lnk') }
    if ($Plan) {
        Write-Output ('PLAN app=remove os=windows links=' + ($links -join ';') + ' files=' + $InstallDir)
        exit 0
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($link in $links) {
        if (Test-OwnShortcut -Path $link -Shell $shell) { Remove-Item -LiteralPath $link -Force }
    }
    foreach ($file in @($appScript, $appIcon)) {
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }
    }
    Say "Holon's shortcuts are gone. (The deck itself is untouched; its window's browser profile stays in $InstallDir.)"
    exit 0
}

if (@('fullscreen', 'window', 'kiosk', 'tab') -notcontains $Mode) { Stop-With "unknown -Mode: $Mode (fullscreen, window, kiosk, tab)" 2 }
if ($Port -lt 1 -or $Port -gt 65535) { Stop-With "not a port number: $Port" 2 }
if ((-not $HolonPath) -or ($HolonPath -notmatch '^/') -or ($HolonPath -match "['`"]")) {
    Stop-With "-HolonPath is holon's path inside WSL, such as /home/me/holon/holon. Got: $HolonPath" 2
}
if ($Distro -and ($Distro -notmatch '^[A-Za-z0-9._-]+$')) { Stop-With "-Distro is the name of a WSL distribution. Got: $Distro" 2 }

$sourceScript = Join-Path $PSScriptRoot 'holon-app.ps1'
$sourceIcon = Join-Path (Join-Path (Split-Path -Parent $PSScriptRoot) 'icons') 'holon.ico'
foreach ($needed in @($sourceScript, $sourceIcon)) {
    if (-not (Test-Path -LiteralPath $needed)) { Stop-With "$needed is missing." }
}

$powershellExe = 'powershell.exe'
if ($env:SystemRoot) {
    $candidate = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    if (Test-Path -LiteralPath $candidate) { $powershellExe = $candidate }
}

# The shortcut starts a hidden PowerShell (window style 7: minimized, so not
# even a flash), which runs holon-app.ps1.
$arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $appScript + '" -HolonPath "' + $HolonPath + '" -Port ' + $Port + ' -Mode ' + $Mode
if ($Distro) { $arguments += ' -Distro "' + $Distro + '"' }

if ($Plan) {
    $desk = 'none'
    if ($deskLink) { $desk = $deskLink }
    Write-Output "PLAN app=install os=windows menu=$menuLink desktop=$desk files=$InstallDir target=$powershellExe"
    Write-Output "ARGS $arguments"
    exit 0
}

$shell = New-Object -ComObject WScript.Shell
foreach ($link in @($menuLink, $deskLink)) {
    if ($link -and (Test-Path -LiteralPath $link) -and -not (Test-OwnShortcut -Path $link -Shell $shell)) {
        Stop-With "$link is already there and was not put there by holon. Move it away first."
    }
}

if (-not (Test-Path -LiteralPath $InstallDir)) { New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null }
Copy-Item -LiteralPath $sourceScript -Destination $appScript -Force
Copy-Item -LiteralPath $sourceIcon -Destination $appIcon -Force

function New-HolonShortcut {
    param([string]$Path)
    $dir = Split-Path -Parent $Path
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $lnk = $shell.CreateShortcut($Path)
    $lnk.TargetPath = $powershellExe
    $lnk.Arguments = $arguments
    $lnk.WorkingDirectory = $InstallDir
    $lnk.IconLocation = "$appIcon,0"
    $lnk.Description = 'Holon - open the deck, or bring its window to the front'
    $lnk.WindowStyle = 7
    $lnk.Save()
}

New-HolonShortcut -Path $menuLink
Say "Holon -> Start menu ($menuLink)"
if ($deskLink) {
    New-HolonShortcut -Path $deskLink
    Say "Holon -> Desktop ($deskLink)"
}
Say 'Right-click Holon in the Start menu to pin it to the taskbar.'
Say ('If the icon does nothing, look in ' + (Join-Path $InstallDir 'logs\app.log') + ' (starting the deck in WSL from the icon is still untried).')
exit 0
