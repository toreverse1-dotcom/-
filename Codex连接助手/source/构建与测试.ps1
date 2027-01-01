$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
$fx="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$refs=@('WindowsBase','PresentationCore','PresentationFramework','UIAutomationClient','UIAutomationTypes') | ForEach-Object{"/r:$fx\WPF\$_.dll"}
$csc=Join-Path $fx 'csc.exe'
$ErrorActionPreference='Stop'
$all=@('/nologo','/platform:x64','/optimize+','/codepage:65001','/t:winexe','/win32icon:pulse.ico','/r:System.Xaml.dll','/r:System.Web.Extensions.dll','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/resource:Monitor.xaml,layout.xaml','App.cs','Modes.cs','Monitor.cs','Catalog.cs','Routes.cs','Rescue.cs','Controller.cs')
& $csc @refs /define:PREVIEW /out:preview.exe @all
if($LASTEXITCODE -ne 0){throw '编译失败'}
$proc=Start-Process -FilePath '.\preview.exe' -WindowStyle Hidden -ArgumentList '--preview' -Wait -PassThru
if($proc.ExitCode -ne 0){if(Test-Path -LiteralPath .\gui-error.txt){Get-Content .\gui-error.txt -TotalCount 15};throw '界面测试失败'}
& $csc @refs /out:CodexGuardian.exe @all
if($LASTEXITCODE -ne 0){throw '发布失败'}
Get-Date -Format o
$fx="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$refs=@('WindowsBase','PresentationCore','PresentationFramework','UIAutomationClient','UIAutomationTypes') | ForEach-Object{"/r:$fx\WPF\$_.dll"}
$csc=Join-Path $fx 'csc.exe'
& $csc /nologo /t:exe /platform:x64 /define:TEST /out:Tests.exe /codepage:65001 @refs Tests.cs Faults.cs Controller.cs Routes.cs Rescue.cs Monitor.cs
if($LASTEXITCODE -ne 0){throw '测试编译失败'}
.\Tests.exe --offline
if($LASTEXITCODE -ne 0){throw '离线测试失败'}
.\Tests.exe
if($LASTEXITCODE -ne 0){throw '测试失败'}
Get-Date -Format o
}finally{Pop-Location}