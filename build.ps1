# 建置電腦版外掛與安裝程式。需要 Visual Studio 2022 與 OneNote 桌面版。
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -version '[17,18)' -products * -property installationPath | Select-Object -First 1
$csc = "$vs\MSBuild\Current\Bin\Roslyn\csc.exe"
$ide = "$vs\Common7\IDE"
$core = "$ide\PrivateAssemblies\Microsoft.Web.WebView2.Core.dll"
$native = "$ide\CommonExtensions\Microsoft\Markdown\runtimes"
$app = "$root\build\app"
if (Test-Path "$root\build") { Remove-Item "$root\build" -Recurse -Force }
New-Item -ItemType Directory -Force $app, "$app\x64", "$app\x86", "$app\editor", "$root\dist" | Out-Null

$common = '/nologo', '/optimize+', '/codepage:65001', '/platform:anycpu', '/warnaserror+', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll'
function Invoke-Build { & $csc @common @args; if ($LASTEXITCODE) { throw '編譯失敗' } }

Invoke-Build /target:library "/out:$app\OneNoteMindMap.dll" /r:System.Xml.Linq.dll /r:System.Web.Extensions.dll "$root\src\desktop\Addin.cs" "$root\src\desktop\DoubleClickWatcher.cs" "$root\src\desktop\OneNotePage.cs"
Invoke-Build /target:winexe "/out:$app\MindMapEditor.exe" "/r:$core" /r:System.Web.Extensions.dll /r:System.Xml.Linq.dll "$root\src\desktop\Editor.cs" "$root\src\desktop\OneNotePage.cs"
Copy-Item $core, "$root\THIRD-PARTY-NOTICES.txt" $app
Copy-Item "$native\win-x64\native\WebView2Loader.dll" "$app\x64"
Copy-Item "$native\win-x86\native\WebView2Loader.dll" "$app\x86"
Copy-Item "$root\src\editor\*" "$app\editor"

Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($app, "$root\build\payload.zip")
Invoke-Build /target:winexe "/out:$root\dist\OneNoteMindMap-Setup.exe" "/res:$root\build\payload.zip,payload.zip" /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll "$root\src\desktop\Setup.cs"
# AI 用的 Skill 共用同一份核心程式，打包前先同步。
Copy-Item "$root\src\editor\core.js" "$root\skill\onenote-mindmap\assets\core.js"
$skill = "$root\dist\onenote-mindmap.skill"
if (Test-Path $skill) { Remove-Item $skill }
Add-Type -AssemblyName System.IO.Compression
$zip = [IO.Compression.ZipFile]::Open($skill, 'Create')
foreach ($f in 'SKILL.md', 'assets/core.js', 'references/data-format.md', 'scripts/mindmap.py') {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$root\skill\onenote-mindmap\$f", "onenote-mindmap/$f")
}
$zip.Dispose()
Get-Item "$root\dist\OneNoteMindMap-Setup.exe" | Select-Object Name, Length
