param([string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path ([IO.Path]::GetTempPath()) ('rixu-key-test-' + [guid]::NewGuid().ToString('N'))
}
$null = New-Item -ItemType Directory -Path $OutputDirectory -Force
$source = Join-Path $PSScriptRoot '../../android/app/src/main/java/io/github/madoka333/maolingrixu/CredentialEnvelope.java'
$javaBin = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin' } else { Split-Path (Get-Command javac).Source }
& (Join-Path $javaBin 'javac.exe') -encoding UTF-8 -d $OutputDirectory $source (Join-Path $PSScriptRoot 'CredentialEnvelopeTest.java')
if ($LASTEXITCODE) { exit $LASTEXITCODE }
& (Join-Path $javaBin 'java.exe') -cp $OutputDirectory io.github.madoka333.maolingrixu.CredentialEnvelopeTest
exit $LASTEXITCODE
