# Run from PowerShell, either in the checkout or with -HolonPath /home/me/holon.
[CmdletBinding()]
param([string]$Distro, [string]$HolonPath, [switch]$DryRun,
      [string]$HolonRef, [string]$PreRef, [string]$PreRepo)
$ErrorActionPreference = 'Stop'
$prefix = @()
if ($Distro) { $prefix += @('--distribution', $Distro) }
if (!$HolonPath) {
    if ($PSScriptRoot -match '^\\\\(?:wsl\$|wsl\.localhost)\\([^\\]+)(\\.*)$') {
        if (!$Distro) { $prefix = @('--distribution', $Matches[1]) }
        $HolonPath = $Matches[2].Replace('\','/')
    } else {
        $HolonPath = (& wsl.exe @prefix --exec wslpath -u $PSScriptRoot)
        if ($LASTEXITCODE -ne 0 -or !$HolonPath) { throw 'Supply -Distro and -HolonPath using the Linux checkout path.' }
    }
}
$arguments = @('--exec','bash',($HolonPath.TrimEnd('/') + '/update.sh'))
if ($DryRun) { $arguments += '--dry-run' }
if ($HolonRef) { $arguments += @('--holon-ref', $HolonRef) }
if ($PreRef) { $arguments += @('--pre-ref', $PreRef) }
if ($PreRepo) { $arguments += @('--pre-repo', $PreRepo) }
& wsl.exe @prefix @arguments
exit $LASTEXITCODE
