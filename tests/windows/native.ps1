# native.ps1 - the Windows launcher that needs no WSL (app\windows\native).
#
# What a runner can check without a PRE or a mind: that the three scripts are
# what Windows PowerShell 5.1 can read (they parse, and are ASCII, which is the
# only encoding 5.1 reads the same way everywhere), that the launcher explains
# itself and refuses nonsense, and that the installer writes the command and
# the icons where it is told to and takes them away again.
#
# NOT covered: staging PRE, the dashboard, the doctor's repairs. Those have run
# on one machine (see app\windows\native\holon.ps1).
#
# Windows PowerShell 5.1 compatible, ASCII only.

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$Native = Join-Path $Root 'app\windows\native'
$Ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$script:Failed = 0

function Check {
    param([string]$What, [bool]$Ok, [string]$Detail = '')
    if ($Ok) { Write-Host "ok    $What" } else { $script:Failed++; Write-Host "FAIL  $What  $Detail" }
}
# Run a script in a fresh Windows PowerShell; its output as one string, its exit code in $script:Exit.
function Invoke-Script {
    param([string]$File, [string[]]$Words)
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $out = & $Ps -NoProfile -ExecutionPolicy Bypass -File $File @Words 2>&1 | ForEach-Object { "$_" }
    $script:Exit = $LASTEXITCODE
    $ErrorActionPreference = $before
    return ($out -join "`n")
}

foreach ($name in @('holon.ps1', 'stage-pre.ps1', 'install.ps1')) {
    $file = Join-Path $Native $name
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$null, [ref]$errors)
    Check "$name parses" ($errors.Count -eq 0) (($errors | Select-Object -First 3 | ForEach-Object { "line $($_.Extent.StartLineNumber): $($_.Message)" }) -join '; ')
    $high = @([System.IO.File]::ReadAllBytes($file) | Where-Object { $_ -gt 127 })
    Check "$name is ASCII" ($high.Count -eq 0) "$($high.Count) bytes above 127"
}

$launcher = Join-Path $Native 'holon.ps1'
$said = Invoke-Script $launcher @('help')
Check 'holon help lists the commands' ($script:Exit -eq 0 -and $said -match 'holon doctor --fix' -and $said -match 'holon resume' -and $said -match 'holon update') $said
$said = Invoke-Script $launcher @('help', 'doctor')
Check 'holon help doctor says what the doctor checks' ($script:Exit -eq 0 -and $said -match '--quick' -and $said -match 'staged PRE') $said
$same = Invoke-Script $launcher @('doctor', '--help')
Check 'holon doctor --help is the same page' ($same -eq $said)
foreach ($command in @('open', 'start', 'stop', 'restart', 'status', 'talk', 'resume', 'body', 'update', 'stage-pre', 'companion', 'web')) {
    $said = Invoke-Script $launcher @('help', $command)
    Check "holon help $command" ($script:Exit -eq 0 -and $said -match [regex]::Escape("holon"))
}
$said = Invoke-Script $launcher @('frobnicate')
Check 'nonsense is refused' ($script:Exit -eq 2) "exit $($script:Exit)"

# The installer, in folders of its own: nothing of this machine's is touched.
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('holon-native-' + [guid]::NewGuid().ToString('N'))
$bin = Join-Path $tmp 'bin'; $menu = Join-Path $tmp 'menu'; $startup = Join-Path $tmp 'startup'
$folders = @('-BinDir', $bin, '-StartMenuDir', $menu, '-StartupDir', $startup)
$installer = Join-Path $Native 'install.ps1'
try {
    $said = Invoke-Script $installer (@('-Plan') + $folders)
    Check 'install -Plan says what it would write' ($script:Exit -eq 0 -and $said -match 'PLAN command=' -and $said -match 'PLAN shortcut=') $said
    Check 'install -Plan writes nothing' (-not (Test-Path -LiteralPath $tmp))
Check 'install -Plan sets up no ears unless asked' ($said -match 'PLAN ears=no') $said
$said = Invoke-Script $installer (@('-Plan', '-Ears', '-EarsModel', 'small.en') + $folders)
Check 'install -Plan -Ears names the model' ($script:Exit -eq 0 -and $said -match 'PLAN ears=small\.en') $said
$said = Invoke-Script $launcher @('help', 'ears')
Check 'holon help ears says what it installs and how to take it away' ($script:Exit -eq 0 -and $said -match 'faster-whisper' -and $said -match 'off') $said
Check 'install -Plan sets up no mouth unless asked' ($said -notmatch 'PLAN mouth=en') $said
$said = Invoke-Script $launcher @('help', 'mouth')
Check 'holon help mouth says what it installs and that the words stay here' ($script:Exit -eq 0 -and $said -match 'piper-tts' -and $said -match 'off' -and $said -match 'never leave this machine') $said
$said = Invoke-Script $launcher @('mouth', 'not a voice')
Check 'holon mouth refuses what is not a voice name' ($script:Exit -ne 0 -and $said -match 'not a Piper voice name') $said
$said = Invoke-Script $launcher @('body', '--flash')
Check 'holon body refuses a word it does not know' ($script:Exit -ne 0 -and $said -match 'does not know') $said
$env:HOLON_STACKCHAN = 'off'
$said = Invoke-Script $installer (@('-Plan') + $folders)
Remove-Item Env:HOLON_STACKCHAN
Check 'HOLON_STACKCHAN=off registers no StackChan listener' ($script:Exit -eq 0 -and $said -match 'PLAN stackchan=no') $said
$voice = Join-Path (Split-Path -Parent $launcher) 'voice'
Check 'the speech server and its requirements are in the checkout' ((Test-Path -LiteralPath (Join-Path $voice 'stt_server.py')) -and (Test-Path -LiteralPath (Join-Path $voice 'requirements.txt')))

    # A PRE checkout to point at: the installer only asks that there is one.
    $pre = Join-Path $tmp 'pre'
    New-Item -ItemType Directory -Force -Path (Join-Path $pre '.git') | Out-Null
    $env:PRE_SRC = $pre
    $said = Invoke-Script $installer (@('-Plan', '-Companion') + $folders)
    Check 'install -Plan -Companion says so' ($script:Exit -eq 0 -and $said -match 'PLAN companion=yes' -and $said -match 'Holon Companion\.lnk') $said
    $said = Invoke-Script $installer (@('-NoDoctor', '-Companion') + $folders)
    Check 'install -NoDoctor goes through' ($script:Exit -eq 0) $said
    $cmd = Join-Path $bin 'holon.cmd'
    Check 'the holon command names the launcher' ((Test-Path -LiteralPath $cmd) -and ([System.IO.File]::ReadAllText($cmd)).Contains($launcher))
    if (Test-Path -LiteralPath $cmd) {
        $before = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        $said = (& cmd.exe /c "`"$cmd`" help" 2>&1 | ForEach-Object { "$_" }) -join "`n"
        $ErrorActionPreference = $before
        Check 'and runs it' ($LASTEXITCODE -eq 0 -and $said -match 'holon doctor') $said
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($name in @('Holon', 'Holon Companion')) {
        $file = Join-Path $menu ($name + '.lnk')
        $ok = Test-Path -LiteralPath $file
        if ($ok) { $lnk = $shell.CreateShortcut($file); $ok = $lnk.Arguments.Contains($launcher) -and (Test-Path -LiteralPath (($lnk.IconLocation -split ',')[0])) }
        Check "Start menu > $name runs the launcher and has an icon" $ok
    }
    $login = Join-Path $startup 'PRE-Server.vbs'
    Check 'PRE starts at login from the staged copy' ((Test-Path -LiteralPath $login) -and ([System.IO.File]::ReadAllText($login)).Contains('Holon\pre\web\pre-server.ps1'))
    Set-Content -LiteralPath $login -Value 'kept' -Encoding ASCII
    $said = Invoke-Script $installer (@('-NoDoctor') + $folders)
    Check 'a login entry that is already there is left alone' ((Get-Content -LiteralPath $login -Raw).Trim() -eq 'kept') $said
    # Without -Companion the companion's icon is not placed, and one from an
    # earlier install goes - unless this machine has the companion installed.
    if (-not (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'Holon\companion\main.cjs'))) {
        $said = Invoke-Script $installer (@('-NoDoctor') + $folders)
        Check 'without -Companion its icon is taken away and the deck''s stays' ((Test-Path -LiteralPath (Join-Path $menu 'Holon.lnk')) -and -not (Test-Path -LiteralPath (Join-Path $menu 'Holon Companion.lnk'))) $said
        $said = Invoke-Script $installer (@('-NoDoctor', '-Companion') + $folders)
    }
    $said = Invoke-Script $installer (@('-Remove') + $folders)
    Check 'install -Remove takes the command and the icons away' ($script:Exit -eq 0 -and -not (Test-Path -LiteralPath $cmd) -and @(Get-ChildItem -LiteralPath $menu -Filter '*.lnk').Count -eq 0) $said
    Check 'and leaves a login entry that is not its own' (Test-Path -LiteralPath $login)
} finally {
    Remove-Item Env:PRE_SRC -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force }
}

Write-Host ''
if ($script:Failed) { Write-Host "$($script:Failed) failed"; exit 1 }
Write-Host 'all passed'
exit 0
