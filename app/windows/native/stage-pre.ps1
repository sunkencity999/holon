# stage-pre.ps1 - a staged copy of PRE with Holon's protocol, for a deck that
# runs on Windows without Docker.
#
# What the container installer does in its build context, done here in
# %LOCALAPPDATA%\Holon\pre: PRE's web\ at the revision holon pins
# (image\classes\deck-container\PRE_REVISION) is taken from the PRE checkout's
# Git history, its runtime packages are installed from the lockfile, and
# integrate.py adds the Holon protocol (Show me / Step) to that copy. The PRE
# checkout itself is only read. Data (~\.pre) is shared, as before.
#
#   stage-pre.ps1                 stage holon's pinned PRE revision and switch to it
#   stage-pre.ps1 -Ref <commit>   another revision of PRE
#   stage-pre.ps1 -NoRestart      stage and swap, but leave PRE stopped
#
# Env: HOLON_REPO (the checkout this file is in)  PRE_SRC (%USERPROFILE%\pre)
#
# Windows PowerShell 5.1 compatible, ASCII only.

param(
    [string]$Ref = '',
    [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$origins = [Environment]::GetEnvironmentVariable('PRE_ALLOWED_ORIGINS', 'User')
if ($origins) { $env:PRE_ALLOWED_ORIGINS = $origins }

function Say { param([string]$Text) Write-Host ('[holon] ' + $Text) }
function Stop-With { param([string]$Text) [Console]::Error.WriteLine('[holon] ' + $Text); exit 1 }
# Run a native program; its stderr must not end this script.
function Invoke-Quiet {
    param([string]$File, [string[]]$Arguments)
    $before = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $out = & $File @Arguments 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $before }
    return $out
}

$Repo = $env:HOLON_REPO
if (-not $Repo) { $Repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path }
$PreSrc = $env:PRE_SRC
if (-not $PreSrc) { $PreSrc = Join-Path $env:USERPROFILE 'pre' }
$DeckHome = Join-Path $env:LOCALAPPDATA 'Holon'
$Stage = Join-Path $DeckHome 'pre'
$Fresh = Join-Path $DeckHome 'pre.new'
$Old = Join-Path $DeckHome 'pre.old'
$Class = Join-Path $Repo 'image\classes\deck-container'
$Startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\PRE-Server.vbs'

foreach ($tool in @('git', 'node', 'npm.cmd', 'tar')) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Stop-With "$tool was not found on this machine." }
}
# The pinned web reader requires jsdom's Node range. Check before npm or a swap.
$nodeVersion = [version](& node -p 'process.versions.node')
if (-not (($nodeVersion.Major -eq 20 -and $nodeVersion.Minor -ge 19) -or
           ($nodeVersion.Major -eq 22 -and $nodeVersion.Minor -ge 13) -or $nodeVersion.Major -ge 24)) {
    Stop-With "Node.js $nodeVersion cannot run the pinned PRE web reader. Install Windows Node.js 24+ (LTS), then retry. The live PRE is untouched."
}
$python = $null
foreach ($c in @(Get-Command python.exe -All -ErrorAction SilentlyContinue)) { if ((-not $python) -and $c.Source -notmatch '\\WindowsApps\\') { $python = $c.Source } }
if (-not $python -and (Get-Command py.exe -ErrorAction SilentlyContinue)) {
    $python = Invoke-Quiet py.exe @('-3', '-c', 'import sys;print(sys.executable)') | Select-Object -Last 1
    if ($LASTEXITCODE) { $python = $null }
}
if (-not $python) { Stop-With 'Python 3 was not found on this machine.' }
Invoke-Quiet $python @('-I', '-c', 'import sys,dataclasses;sys.exit(sys.version_info<(3,8))') | Out-Null
if ($LASTEXITCODE) { Stop-With 'Python 3.8 or later is required for PRE and Wrench.' }
if (-not (Test-Path -LiteralPath (Join-Path $PreSrc '.git'))) { Stop-With "$PreSrc is not a PRE checkout (PRE_SRC names another place)." }

if (-not $Ref) { $Ref = (Get-Content -LiteralPath (Join-Path $Class 'PRE_REVISION') -TotalCount 1).Trim() }
if ($Ref -notmatch '^[0-9a-f]{7,40}$') { Stop-With "not a commit: $Ref" }

Say "PRE source: $PreSrc   revision: $Ref"
Invoke-Quiet git @('-C', $PreSrc, 'fetch', '--quiet') | Out-Null
$full = (Invoke-Quiet git @('-C', $PreSrc, 'rev-parse', '--verify', '--quiet', ($Ref + '^{commit}')) | Select-Object -Last 1)
if ($LASTEXITCODE -ne 0 -or "$full" -notmatch '^[0-9a-f]{40}$') { Stop-With "the PRE checkout does not have revision $Ref (fetched just now)." }

# ---- build the fresh copy beside the live one ----
if (Test-Path -LiteralPath $Fresh) { Remove-Item -LiteralPath $Fresh -Recurse -Force }
New-Item -ItemType Directory -Path $Fresh -Force | Out-Null
$archive = Join-Path $DeckHome 'pre-stage.tar'
Invoke-Quiet git @('-C', $PreSrc, '-c', 'core.autocrlf=false', 'archive', '--format=tar', '-o', $archive, $full, 'web', 'VERSION', 'PRE CLI.cmd') | Out-Null
if ($LASTEXITCODE -ne 0) { Stop-With 'git archive did not go through.' }
Invoke-Quiet tar @('-xf', $archive, '-C', $Fresh) | Out-Null
if ($LASTEXITCODE -ne 0) { Stop-With 'the archive could not be unpacked.' }
Remove-Item -LiteralPath $archive -Force
$web = Join-Path $Fresh 'web'
if (-not (Test-Path -LiteralPath (Join-Path $web 'server.js'))) { Stop-With 'the staged copy has no web\server.js.' }

# Edits made in the checkout but not committed (a fix written on this machine)
# come along, when the checkout stands at the revision being staged. Without
# this a re-stage would quietly run PRE without them.
$carried = ''
$head = (Invoke-Quiet git @('-C', $PreSrc, 'rev-parse', 'HEAD') | Select-Object -Last 1)
if ("$head" -eq "$full") {
    $local = Join-Path $DeckHome 'pre-local-edits.patch'
    if (Test-Path -LiteralPath $local) { Remove-Item -LiteralPath $local -Force }
    Invoke-Quiet git @('-C', $PreSrc, 'diff', 'HEAD', ('--output=' + $local), '--', 'web') | Out-Null
    if ((Test-Path -LiteralPath $local) -and (Get-Item -LiteralPath $local).Length -gt 0) {
        Push-Location $Fresh
        try { $applied = Invoke-Quiet git @('apply', '--whitespace=nowarn', $local); $applyExit = $LASTEXITCODE } finally { Pop-Location }
        if ($applyExit -ne 0) { $applied | Select-Object -Last 8 | ForEach-Object { Write-Host "    $_" }; Stop-With "the checkout's uncommitted edits ($local) do not apply to the staged copy; the live PRE is untouched." }
        $carried = @(Invoke-Quiet git @('-C', $PreSrc, 'diff', 'HEAD', '--name-only', '--', 'web')) -join ', '
        Say "carried the checkout's uncommitted edits: $carried"
    }
} else {
    $dirty = @(Invoke-Quiet git @('-C', $PreSrc, 'status', '--porcelain', '--', 'web'))
    if ($dirty.Count -gt 0) { Say "note: the checkout has uncommitted edits but stands at another revision ($("$head".Substring(0,7))); they are NOT in the staged copy." }
}

Say 'installing PRE''s runtime packages from its lockfile (a minute or two) ...'
Push-Location $web
try {
    if (Test-Path -LiteralPath 'package-lock.json') { $npmArgs = @('ci', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error') }
    else { $npmArgs = @('install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error') }
    $npmOut = Invoke-Quiet npm.cmd $npmArgs
    if ($LASTEXITCODE -ne 0) { $npmOut | Select-Object -Last 15 | ForEach-Object { Write-Host "    $_" }; Stop-With 'npm could not install PRE''s packages; the live PRE is untouched.' }
} finally { Pop-Location }

# Reject a partial engine before stopping or replacing the running copy.
$env:PYTHONUTF8 = '1'
$said = Invoke-Quiet $python @((Join-Path $Class 'integrate.py'), $web)
if ($LASTEXITCODE -ne 0) {
    $said | Select-Object -Last 8 | ForEach-Object { Write-Host "    $_" }
    Stop-With 'Holon could not integrate this PRE revision. The live PRE is untouched.'
}
foreach ($file in @('holon-jobs.cjs','holon-gate.cjs','holon-mail.ps1','wrench-trend.py','holon-sources.json')) {
    if (-not (Test-Path -LiteralPath (Join-Path $web $file) -PathType Leaf)) { Stop-With "Missing $file. The live PRE is untouched." }
}
$integrated = $true
$check = Invoke-Quiet node @('-e', 'if(!require(process.argv[1]).intact())process.exit(1)', (Join-Path $web 'holon-wrench.cjs'))
if ($LASTEXITCODE -ne 0) { Stop-With 'Wrench forecast verification failed. The live PRE is untouched.' }
$vision = Join-Path $web 'holon-vision'
$npmOut = Invoke-Quiet npm.cmd @('ci', '--prefix', $vision, '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund')
if ($LASTEXITCODE -ne 0) { Stop-With 'Cannot install the locked image decoder. The live PRE is untouched.' }
$check = Invoke-Quiet node @('-e', 'require(process.argv[1])', (Join-Path $vision 'node_modules\sharp'))
if ($LASTEXITCODE -ne 0) { Stop-With 'Cannot load the image decoder. The live PRE is untouched.' }
foreach ($f in @('server.js', 'src\context.js', 'src\ollama.js', 'src\tools.js', 'src\host-bridge-agent.js', 'src\tools\computer.js', 'src\tools\desktop-local.js', 'holon-jobs.cjs', 'holon-studio.cjs', 'holon-life.cjs', 'holon-cycle.cjs', 'holon-inbox.cjs', 'src\recollection.js', 'holon-mind.cjs', 'holon-cognition.cjs', 'src\inference.js', 'holon-drive.cjs', 'holon-heartbeat.cjs', 'holon-reflection.cjs', 'holon-checkpoints.cjs', 'src\skills.js', 'holon-senses.cjs', 'holon-self.cjs', 'holon-gate.cjs', 'holon-presence.cjs', 'holon-native.cjs', 'holon-host.cjs', 'holon-wrench.cjs', 'holon-thunderbird.cjs')) {
    $check = Invoke-Quiet node @('--check', (Join-Path $web $f))
    if ($LASTEXITCODE -ne 0) { $check | Select-Object -Last 6 | ForEach-Object { Write-Host "    $_" }; Stop-With "the integrated $f does not parse; the live PRE is untouched." }
}
Say 'Holon protocol integrated (Show me, Step, PRE, Native Mail and Wrench).'
$holonRef = (Invoke-Quiet git @('-C', $Repo, 'rev-parse', 'HEAD') | Select-Object -Last 1)
$stamp = '{"pre_ref": "' + $full + '", "holon_ref": "' + $holonRef + '", "integrated": ' + "$integrated".ToLower() + ', "local_edits": "' + $carried + '", "staged_at": "' + (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') + '"}'
[System.IO.File]::WriteAllText((Join-Path $Fresh 'holon-stage.json'), $stamp + "`n", (New-Object System.Text.UTF8Encoding($false)))

# ---- swap: stop PRE wherever it runs from, move the copies, start it again ----
Say 'stopping PRE ...'
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'pre-tray\.ps1|pre-server\.ps1' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
foreach ($c in @(Get-NetTCPConnection -LocalPort 7749 -State Listen -ErrorAction SilentlyContinue)) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
    if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -match 'server\.js') { Stop-Process -Id $p.ProcessId -Force }
}
Start-Sleep -Seconds 2
if (Test-Path -LiteralPath $Old) { Remove-Item -LiteralPath $Old -Recurse -Force }
if (Test-Path -LiteralPath $Stage) { Rename-Item -LiteralPath $Stage -NewName 'pre.old' }
Rename-Item -LiteralPath $Fresh -NewName 'pre'
Say "staged PRE is in $Stage"

if ($NoRestart) { Say 'PRE is stopped (-NoRestart).'; exit 0 }
if (Test-Path -LiteralPath $Startup) {
    Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $Startup + '"') | Out-Null
} else {
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -WorkingDirectory (Join-Path $Stage 'web') `
        -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $Stage 'web\pre-server.ps1') + '"'), '-quiet') | Out-Null
}
for ($i = 0; $i -lt 45; $i++) {
    Start-Sleep -Seconds 2
    try { if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri 'http://127.0.0.1:7749/api/health').StatusCode -eq 200) { Say 'PRE answers on 127.0.0.1:7749.'; exit 0 } } catch { }
}
Stop-With "PRE did not answer within 90 seconds. Look in $env:USERPROFILE\.pre\logs\server-start.log. The previous copy is in $Old."
