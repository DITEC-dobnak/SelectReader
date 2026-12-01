[CmdletBinding()]
param([string]$IsccPath)

$ErrorActionPreference = 'Stop'
if (-not $IsccPath) {
    $command = Get-Command ISCC.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { $IsccPath = $command.Source }
    else {
        $IsccPath = @(
            foreach ($base in @(${env:ProgramFiles(x86)}, $env:ProgramFiles, "$env:LOCALAPPDATA\Programs")) {
                if ($base) {
                    foreach ($version in 7, 6) { Join-Path $base "Inno Setup $version\ISCC.exe" }
                }
            }
        ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
}
if (-not $IsccPath -or -not (Test-Path -LiteralPath $IsccPath)) {
    throw 'Install Inno Setup 6.3+ or supply -IsccPath pointing to ISCC.exe.'
}
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Installer requires a MAJOR.MINOR.PATCH package version.' }

& (Join-Path $PSScriptRoot 'Build-Portable.ps1') | Out-Host
$stage = Join-Path ([IO.Path]::GetTempPath()) ('SelectReader-Installer-' + [guid]::NewGuid())
$dist = Join-Path $PSScriptRoot 'dist'
try {
    Expand-Archive -LiteralPath (Join-Path $dist 'SelectReader-win-x64.zip') -DestinationPath $stage
    & $IsccPath "/DAppVersion=$version" "/DPayloadDir=$stage\SelectReader" "/DInstallerOutputDir=$dist" (Join-Path $PSScriptRoot 'SelectReader.iss')
    if ($LASTEXITCODE -ne 0) { throw 'Installer compilation failed.' }
    Write-Output (Join-Path $dist "SelectReader-Setup-$version-win-x64.exe")
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
