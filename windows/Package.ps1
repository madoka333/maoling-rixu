#requires -Version 7.0
[CmdletBinding()]
param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot 'out'),
    [string]$Dotnet = (Get-Command dotnet).Source,
    [string]$Packages = $env:NUGET_PACKAGES,
    [string]$RestoreSource,
    [switch]$Lite
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$cli = (Resolve-Path -LiteralPath $Dotnet).Path
$sdk = Split-Path $cli -Parent
if (-not $Packages) {
    $Packages = ((& $cli nuget locals global-packages --list --force-english-output) -replace '^global-packages:\s*','').Trim()
}
$OutputDirectory = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
$stage = Join-Path $OutputDirectory ('staging-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $stage -Force
$project = Join-Path $PSScriptRoot 'src/Planner.Windows/Planner.Windows.csproj'
$extra = @()
if ($RestoreSource) { $extra += @('--source', $RestoreSource) }
$includeRuntime = if ($Lite) { 'false' } else { 'true' }
& $cli publish $project --configuration Release --runtime win-x64 --self-contained $includeRuntime -o $stage @extra `
    "-p:RestorePackagesPath=$Packages" '-p:CopyOutputSymbolsToPublishDirectory=false' '-p:DebugType=None' `
    '-p:DebugSymbols=false' '-p:ContinuousIntegrationBuild=true' "-p:PathMap=$root=/_/"
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed.' }

$deps = Get-Content -LiteralPath "$stage/MaolingRixu.deps.json" -Raw | ConvertFrom-Json -AsHashtable
$licenseDir = Join-Path $stage 'licenses'
$null = New-Item -ItemType Directory -Path $licenseDir
$names = @('Microsoft.NETCore.App.Runtime.win-x64','Microsoft.WindowsDesktop.App.Runtime.win-x64','System.Security.Cryptography.ProtectedData')
if ($Lite) { $names = @('System.Security.Cryptography.ProtectedData') }
$inventory = foreach ($name in $names) {
    $pattern = '^(?:runtimepack\.)?' + [regex]::Escape($name) + '/(.+)$'
    $package = @($deps.libraries.Keys | Where-Object { $_ -match $pattern })
    if ($package.Count -ne 1) { throw "Could not establish the published version of $name" }
    $version = $package[0].Split('/')[1]
    $directory = Join-Path $Packages ($name.ToLowerInvariant() + '/' + $version)
    $texts = @(Get-ChildItem -LiteralPath $directory -File | Where-Object { $_.Name -match '^(LICENSE(\.txt)?|THIRD-PARTY-NOTICES\.txt)$' })
    if (-not ($texts.Name -match '^LICENSE')) { throw "Missing license for $name" }
    if ($name -ne 'Microsoft.WindowsDesktop.App.Runtime.win-x64' -and -not ($texts.Name -match '^THIRD-PARTY')) { throw "Missing notices for $name" }
    foreach ($text in $texts) {
        Copy-Item -LiteralPath $text.FullName -Destination (Join-Path $licenseDir "$name-$version-$($text.Name)")
    }
    "$name $version"
}
$inventory | Set-Content "$licenseDir/versions.txt" -Encoding utf8
Copy-Item -LiteralPath "$sdk/LICENSE.txt" -Destination "$licenseDir/Microsoft-NET-Library-License.txt"
Copy-Item -LiteralPath "$sdk/ThirdPartyNotices.txt" -Destination "$licenseDir/Microsoft-ThirdPartyNotices.txt"
foreach ($notice in @('LICENSE','BRAND.md','PRIVACY.md')) { Copy-Item -LiteralPath "$root/$notice" -Destination $stage }
Copy-Item -LiteralPath "$PSScriptRoot/THIRD_PARTY_NOTICES.md" -Destination $stage
$readme = Get-Content -LiteralPath "$PSScriptRoot/START-HERE.txt" -Raw
if ($Lite) {
    if (Test-Path -LiteralPath "$stage/coreclr.dll") { throw 'Unexpected runtime in Lite package.' }
    $readme = "轻量版需要 .NET 8 桌面运行时（x64）。未安装时可改用独立版。" + [Environment]::NewLine + $readme
} else {
    if (!(Test-Path -LiteralPath "$stage/coreclr.dll")) { throw 'Missing Windows runtime.' }
    $readme = "独立版自带 .NET 桌面运行时。" + [Environment]::NewLine + $readme
}
Set-Content -LiteralPath "$stage/START-HERE.txt" -Value $readme -Encoding utf8BOM
$version = ($deps.libraries.Keys | Where-Object { $_ -match '^MaolingRixu/' }).Split('/')[1]
$runtimeConfig = Get-Content -LiteralPath "$stage/MaolingRixu.runtimeconfig.json" -Raw | ConvertFrom-Json
if ($runtimeConfig.runtimeOptions.configProperties.'System.Runtime.Serialization.EnableUnsafeBinaryFormatterSerialization' -ne $false) {
    throw 'Check binary serialization configuration.'
}
$suffix = if ($Lite) { '-lite' } else { '' }
$archive = Join-Path $OutputDirectory "MaolingRixu-$version-win-x64$suffix.zip"
if (Test-Path -LiteralPath $archive) { throw "Output exists. Choose another -OutputDirectory. $archive" }
$zip = [IO.Compression.ZipFile]::Open($archive, [IO.Compression.ZipArchiveMode]::Create)
try {
    $files = Get-ChildItem -LiteralPath $stage -File -Recurse | Sort-Object FullName
    foreach ($file in $files) {
        if ($file.Extension -eq '.pdb') { continue }
        if ($file.Extension -match '^\.(pfx|p12|jks|keystore|pem|key|dpapi|log|tmp|bak|dmp|db|sqlite3?)$' -or
            $file.Name -match '^(state\.json(\..*)?|ai-key\.bin|\.env(\..*)?|local\.properties|signing\.properties)$') {
            throw 'Unexpected private material in staging.'
        }
        $path = [IO.Path]::GetRelativePath($stage, $file.FullName).Replace('\','/')
        $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $path)
    }
} finally { $zip.Dispose() }
Get-FileHash -LiteralPath $archive -Algorithm SHA256
