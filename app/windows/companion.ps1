# Run Electron on Windows, not in WSLg. Keep native node_modules off the UNC share.
param([switch]$Web, [switch]$InstallOnly, [int]$Port = 7750, [int]$PrePort = 7749)
$ErrorActionPreference = 'Stop'
$source = Join-Path (Split-Path $PSScriptRoot -Parent) 'companion'
$dest = Join-Path $env:LOCALAPPDATA 'Holon\companion'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Get-ChildItem -LiteralPath $source -File | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
}
Push-Location $dest
try {
    $stamp = 'node_modules\.holon-lock'
    $exe = 'node_modules\electron\dist\electron.exe'
    if (!(Test-Path $exe) -or !(Test-Path $stamp) -or (Get-FileHash $stamp).Hash -ne (Get-FileHash 'package-lock.json').Hash) {
        if ([version](& node -p 'process.versions.node') -lt [version]'22.12.0') { throw 'Companion setup needs Windows Node.js 22.12+ and npm.' }
        & npm.cmd ci --no-audit --no-fund
        if ($LASTEXITCODE -or !(Test-Path $exe)) { throw 'Companion setup needs Node.js 22.12+ and npm for Windows with Electron downloads enabled.' }
        Copy-Item 'package-lock.json' $stamp
    }
    if ($InstallOnly) { Write-Host 'Holon Web and companion installed.'; exit 0 }
    if ($Web) {
        $env:HOLON_WEB_PORT = "$Port"
        $env:HOLON_PRE_PORT = "$PrePort"
        & '.\node_modules\electron\dist\electron.exe' web-host.cjs
    } else {
        & '.\node_modules\electron\dist\electron.exe' .
    }
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
