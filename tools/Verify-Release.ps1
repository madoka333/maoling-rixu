#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath $Directory -Force)
if (!$root.PSIsContainer -or $root.LinkType) { throw 'Use a regular release directory.' }
$base = "MaolingRixu-$Version"
$packages = @("$base-android.apk", "$base-win-x64-lite.zip", "$base-win-x64.zip")
$allowed = $packages + @('SHA256SUMS.txt', "$base-source.zip")
# Only the first four files are uploaded. Source archives are provided by GitHub.
foreach ($item in Get-ChildItem -LiteralPath $root.FullName -Force) {
    if ($item.PSIsContainer -or $item.LinkType -or $item.Name -cnotin $allowed) {
        throw 'Unexpected file, directory or link in the release folder.'
    }
}

$hashes = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $root.FullName 'SHA256SUMS.txt')) {
    if ($line -cnotmatch '^([0-9a-fA-F]{64})  ([A-Za-z0-9.-]+)$' -or $Matches[2] -cnotin $packages -or
        $hashes.ContainsKey($Matches[2])) { throw 'Invalid or repeated checksum entry.' }
    $hashes.Add($Matches[2], $Matches[1])
}
if ($hashes.Count -ne $packages.Count) { throw 'Missing package checksum.' }

function Test-DistributionArchive {
    param([System.IO.FileInfo]$File, [string[]]$Required)
    $archive = [System.IO.Compression.ZipFile]::OpenRead($File.FullName)
    try {
        # Android resources are case-sensitive. Windows paths are not.
        $comparer = if ($File.Extension -eq '.apk') { [StringComparer]::Ordinal } else { [StringComparer]::OrdinalIgnoreCase }
        $names = [System.Collections.Generic.HashSet[string]]::new($comparer)
        foreach ($entry in $archive.Entries) {
            $path = $entry.FullName
            $unsafe = $path -match '(^/|\\|:|(^|/)\.\.(/|$)|[\x00-\x1f])'
            $local = $path -match '(^|/)(\.git|\.env(\..*)?|\.npmrc|\.netrc|local\.properties|signing\.properties|google-services\.json|id_(rsa|ed25519)|state\.json(\..*)?|ai-key\.bin|secrets?)(/|$)'
            $private = $path -match '\.(keystore|jks|p12|pfx|dpapi|pem|key|ppk|pdb|log|dmp|bak|sqlite3?|db|tmp|zip|7z|tar|gz|aab|apk)$'
            $link = (($entry.ExternalAttributes -shr 16) -band 0xf000) -eq 0xa000
            if ($unsafe -or $local -or $private -or $link -or !$names.Add($path)) {
                throw 'Blocked an unsafe, duplicate or local-only archive entry.'
            }
        }
        foreach ($path in $Required) {
            if (!$archive.GetEntry($path)) { throw 'Required distribution entry is missing.' }
        }
        if ($File.Name.EndsWith('-lite.zip') -and $names.Contains('coreclr.dll')) {
            throw 'The Lite package must not include the .NET runtime.'
        }
    } finally { $archive.Dispose() }
}

foreach ($name in $packages) {
    $file = Get-Item -LiteralPath (Join-Path $root.FullName $name)
    if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne $hashes[$name]) {
        throw "Checksum mismatch for $name."
    }
    if ($name -ne $packages[2] -and $file.Length -ge 1MB) { throw "$name reached the 1 MiB size budget." }
    if ($name -eq $packages[0]) {
        $required = @('AndroidManifest.xml', 'classes.dex', 'assets/www/app.js', 'assets/www/index.html')
    } else {
        $required = @('MaolingRixu.exe', 'MaolingRixu.dll', 'Planner.Core.dll', 'Planner.Infrastructure.dll',
            'PRIVACY.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'licenses/versions.txt', 'START-HERE.txt')
        if ($name -eq $packages[2]) { $required += @('coreclr.dll', 'PresentationFramework.dll') }
    }
    Test-DistributionArchive -File $file -Required $required
    [pscustomobject]@{ File = $name; Bytes = $file.Length; SHA256 = $hashes[$name] }
}
