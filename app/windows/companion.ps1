# Run Electron on Windows, not in WSLg. Keep native node_modules off the UNC share.
param([switch]$Web, [int]$Port = 7750, [int]$PrePort = 7749)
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
    if (!(Test-Path $stamp) -or (Get-FileHash $stamp).Hash -ne (Get-FileHash 'package-lock.json').Hash) {
        & npm.cmd ci --no-audit --no-fund
        if ($LASTEXITCODE) { throw 'Companion setup needs Node.js and npm for Windows.' }
        Copy-Item 'package-lock.json' $stamp
    }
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
