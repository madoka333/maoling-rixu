param([Parameter(Mandatory=$true)][string]$JsonJar, [string]$OutputDirectory)
$ErrorActionPreference='Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if (-not $OutputDirectory) { $OutputDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ('maolingrixu-widget-test-' + [guid]::NewGuid().ToString('N')) }
$null=New-Item -ItemType Directory -Force -Path $OutputDirectory
$javaBin=if($env:JAVA_HOME){Join-Path $env:JAVA_HOME 'bin'}else{Split-Path (Get-Command javac).Source}
& (Join-Path $javaBin 'javac.exe') -encoding UTF-8 -cp $JsonJar -d $OutputDirectory (Join-Path $repo 'android/app/src/main/java/io/github/madoka333/maolingrixu/WidgetContent.java') (Join-Path $PSScriptRoot 'WidgetContentTest.java')
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
& (Join-Path $javaBin 'java.exe') -cp "$OutputDirectory;$JsonJar" io.github.madoka333.maolingrixu.WidgetContentTest
exit $LASTEXITCODE
