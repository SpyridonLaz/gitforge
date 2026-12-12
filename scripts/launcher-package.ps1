<#
.SYNOPSIS
  Packages a built app folder for App Suite Launcher: <id>-<version>-win-x64.zip + SHA256SUMS.txt
  (+ launcher-entry.json). Works in Windows PowerShell 5.1 and PowerShell 7, locally and in CI.
  Contract: app-suite-launcher/docs/app-contract.md

.EXAMPLE
  ./scripts/launcher-package.ps1 -Id my-app -Version 1.2.0 -SourceDir dist/win-unpacked -Exe MyApp.exe -OutDir dist-launcher
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $Id,
    [Parameter(Mandatory)] [string] $Version,
    [Parameter(Mandatory)] [string] $SourceDir,
    [Parameter(Mandatory)] [string] $Exe,
    [Parameter(Mandatory)] [string] $OutDir,
    [string] $AssetPattern = '{id}-{version}-win-x64.zip',
    [string] $Name,
    [string] $Tagline,
    [string] $Repo,
    [string] $Publisher,
    [string] $Color
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Fail([string] $message) { throw "launcher-package: $message" }

# --- Inputs (same rules as the launcher's catalog check) ---
if ($Id.Length -gt 40 -or $Id -cnotmatch '^[a-z0-9]+(-[a-z0-9]+)*$') { Fail "id '$Id' must be 1-40 lowercase letters, digits and single inner hyphens" }
$Version = $Version -replace '^[vV]', ''
if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$') { Fail "version '$Version' is not SemVer (e.g. 1.2.0)" }
$exeRel = $Exe -replace '\\', '/'
if ($exeRel -notmatch '\.exe$' -or $exeRel.StartsWith('/') -or $exeRel -match '(^|/)\.{1,2}(/|$)' -or $exeRel -match ':') { Fail "exe '$Exe' must be a relative path ending in .exe, without '.' or '..'" }
if ($AssetPattern -notmatch '\{version\}' -or $AssetPattern -notmatch '\.zip$') { Fail "asset pattern must contain {version} and end in .zip" }

$source = (Resolve-Path -LiteralPath $SourceDir -ErrorAction SilentlyContinue)
if (-not $source) { Fail "source folder '$SourceDir' does not exist - build the app first" }
$source = $source.ProviderPath
if (-not (Test-Path -LiteralPath (Join-Path $source $exeRel) -PathType Leaf)) { Fail "'$exeRel' not found in '$source'" }

# --- Package content checks ---
$all = @(Get-ChildItem -LiteralPath $source -Recurse -Force)
$links = @($all | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint })
if ($links.Count -gt 0) { Fail "links/junctions are not allowed in a package: $($links[0].FullName)" }
$secrets = @($all | Where-Object { -not $_.PSIsContainer -and $_.Name -match '^\.env(\..+)?$' -and $_.Name -ne '.env.example' })
if ($secrets.Count -gt 0) { Fail "refusing to package a secrets file: $($secrets[0].FullName)" }
$top = @(Get-ChildItem -LiteralPath $source -Force | ForEach-Object Name)
if ($top.Count -eq 0) { Fail "source folder is empty" }

# --- Zip (Windows' bsdtar writes '/'-separated entries; Compress-Archive in 5.1 does not) ---
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$out = (Resolve-Path -LiteralPath $OutDir).ProviderPath
$asset = $AssetPattern.Replace('{id}', $Id).Replace('{version}', $Version)
$zip = Join-Path $out $asset
if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
if (-not (Test-Path -LiteralPath $tar)) { Fail "Windows tar.exe not found (needs Windows 10 1803+)" }
& $tar -a -c -f $zip -C $source @top
if ($LASTEXITCODE -ne 0) { Fail "tar failed with exit code $LASTEXITCODE" }

# --- Verify the zip the way the launcher will read it ---
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($zip)
try {
    $names = @($archive.Entries | ForEach-Object FullName)
} finally { $archive.Dispose() }
foreach ($n in $names) {
    if ($n.Contains('\') -or $n.StartsWith('/') -or $n -match '(^|/)\.\.(/|$)' -or $n -match '^[A-Za-z]:') { Fail "unsafe zip entry '$n'" }
}
if ($names -notcontains $exeRel) { Fail "zip has no entry '$exeRel' (entries start: $($names | Select-Object -First 5))" }

# --- Checksums: '<lowercase hex>  <name>' + LF, UTF-8 without BOM ---
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
$sumsPath = Join-Path $out 'SHA256SUMS.txt'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($sumsPath, "$hash  $asset`n", $utf8)

# --- Catalog entry (fill the __FILL__ values, then add it to the launcher's catalog/apps.json) ---
function Value([string] $v) { if ([string]::IsNullOrWhiteSpace($v)) { '__FILL__' } else { $v } }
$entry = [ordered]@{
    id        = $Id
    name      = Value $Name
    tagline   = Value $Tagline
    repo      = Value $Repo
    publisher = Value $Publisher
    color     = Value $Color
    exe       = $exeRel
}
if ($AssetPattern -ne '{id}-{version}-win-x64.zip') { $entry.asset_pattern = $AssetPattern }
[IO.File]::WriteAllText((Join-Path $out 'launcher-entry.json'), ($entry | ConvertTo-Json) + "`n", $utf8)

$sizeMb = [math]::Round((Get-Item -LiteralPath $zip).Length / 1MB, 1)
Write-Host "Package:   $zip ($sizeMb MB, $($names.Count) entries)"
Write-Host "Checksums: $sumsPath"
Write-Host "Entry:     $(Join-Path $out 'launcher-entry.json')"
