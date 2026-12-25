param([Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'Codex连接助手/source'
$output = New-Item -ItemType Directory -Force -Path $OutputDirectory
$framework = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
$references = @('WindowsBase','PresentationCore','PresentationFramework','UIAutomationClient','UIAutomationTypes') | ForEach-Object { "/r:$framework\WPF\$_.dll" }

Push-Location -LiteralPath $source
try {
    & $compiler /nologo /platform:x64 /t:exe /define:TEST /codepage:65001 "/out:$($output.FullName)\Tests.exe" @references Tests.cs Faults.cs Controller.cs Routes.cs Rescue.cs Monitor.cs
    if ($LASTEXITCODE -ne 0) { throw '测试编译失败' }
    & (Join-Path $output.FullName 'Tests.exe') --offline
    if ($LASTEXITCODE -ne 0) { throw '离线测试失败' }

    & $compiler /nologo /platform:x64 /optimize+ /codepage:65001 /t:winexe /win32icon:pulse.ico /r:System.Xaml.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /resource:Monitor.xaml,layout.xaml "/out:$($output.FullName)\Codex 连接助手.exe" @references App.cs Modes.cs Monitor.cs Catalog.cs Routes.cs Rescue.cs Controller.cs
    if ($LASTEXITCODE -ne 0) { throw '正式程序编译失败' }
} finally {
    Pop-Location
}
