# 產生公開網站：下載頁、網頁版外掛與 Windows 安裝程式。先執行 build.ps1 並打包 skill/onenote-mindmap。
# BaseUrl 填網站網址，例如 https://example.com/mindmap，RepoUrl 填原始碼網址。
param([Parameter(Mandatory)][ValidatePattern('^https://')][string]$BaseUrl, [Parameter(Mandatory)][ValidatePattern('^https://')][string]$RepoUrl)
$ErrorActionPreference = 'Stop'
$BaseUrl = $BaseUrl.TrimEnd('/')
$out = "$PSScriptRoot\dist\web"
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force "$out\site\web", "$out\site\editor" | Out-Null
Copy-Item "$PSScriptRoot\src\editor\*" "$out\site\editor"
Copy-Item "$PSScriptRoot\src\web\taskpane.*" "$out\site\web"

Add-Type -AssemblyName System.Drawing
foreach ($s in 16, 32, 64, 80) {
    $bmp = New-Object Drawing.Bitmap $s, $s
    $g = [Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.ScaleTransform($s / 32, $s / 32)
    $pen = New-Object Drawing.Pen ([Drawing.ColorTranslator]::FromHtml('#5B6B7F')), 2
    foreach ($y in 6, 16, 26) { $g.DrawBezier($pen, 9, 16, 17, 16, 14, $y, 20, $y) }
    $brush = { param($c) New-Object Drawing.SolidBrush ([Drawing.ColorTranslator]::FromHtml($c)) }
    $g.FillEllipse((& $brush '#27364B'), 2, 10, 12, 12)
    $g.FillRectangle((& $brush '#2F6FDE'), 21, 3, 9, 6)
    $g.FillRectangle((& $brush '#D9542B'), 21, 13, 9, 6)
    $g.FillRectangle((& $brush '#2E8B57'), 21, 23, 9, 6)
    $bmp.Save("$out\site\web\icon-$s.png", [Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
}
$xml = [IO.File]::ReadAllText("$PSScriptRoot\src\web\manifest.template.xml")
$xml = $xml.Replace('__BASE__', $BaseUrl).Replace('__ORIGIN__', ([Uri]$BaseUrl).GetLeftPart('Authority'))
[void][xml]$xml
[IO.File]::WriteAllText("$out\manifest.xml", $xml)
$site = "$out\site"
$setup = "$PSScriptRoot\dist\OneNoteMindMap-Setup.exe"
New-Item -ItemType Directory -Force "$site\download" | Out-Null
Copy-Item $setup, "$PSScriptRoot\dist\onenote-mindmap.skill" "$site\download"
Copy-Item "$out\manifest.xml", "$PSScriptRoot\THIRD-PARTY-NOTICES.txt", "$PSScriptRoot\src\site\demo.png" $site
$version = [regex]::Match([IO.File]::ReadAllText("$PSScriptRoot\src\desktop\Setup.cs"), '"DisplayVersion", "([\d.]+)"').Groups[1].Value
$demo = [Drawing.Image]::FromFile("$site\demo.png")
$html = [IO.File]::ReadAllText("$PSScriptRoot\src\site\index.html")
$html = $html.Replace('__VERSION__', $version).Replace('__SHA__', (Get-FileHash $setup -Algorithm SHA256).Hash).Replace('__REPO__', $RepoUrl.TrimEnd('/')).Replace('__W__', $demo.Width).Replace('__H__', $demo.Height)
$demo.Dispose()
[IO.File]::WriteAllText("$site\index.html", $html)
[IO.File]::WriteAllText("$site\.nojekyll", '')
Get-ChildItem $out -Recurse -File | ForEach-Object { $_.FullName.Substring($out.Length + 1) }
