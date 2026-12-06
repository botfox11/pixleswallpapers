# Builds app\pixleswallpapers.exe and copies the scenes into app\web.
# Settings and the private Edge profile live in app\data and are never touched here.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$src  = Join-Path $root 'src'
$app  = Join-Path $root 'app'
$csc  = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

New-Item -ItemType Directory -Force (Join-Path $app 'web') | Out-Null
$ico = Join-Path $src 'pxw.ico'
python (Join-Path $src 'make_icon.py') $ico
if ($LASTEXITCODE -ne 0) { throw 'icon failed' }

# Stop a running copy (old or new name) so the exe can be replaced.
Get-Process pixleswallpapers, PixelWallpaper -ErrorAction SilentlyContinue | ForEach-Object { $_.Kill(); $_.WaitForExit(3000) | Out-Null }

& $csc /nologo /target:winexe /optimize+ /codepage:65001 `
    "/out:$app\pixleswallpapers.exe" "/win32icon:$ico" "/resource:$ico,pxw.ico" `
    /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Management.dll /r:System.Web.Extensions.dll `
    (Join-Path $src 'pixleswallpapers.cs')
if ($LASTEXITCODE -ne 0) { throw 'compile failed' }

Remove-Item (Join-Path $app 'PixelWallpaper.exe') -ErrorAction SilentlyContinue
Copy-Item (Join-Path $root 'web\*') (Join-Path $app 'web') -Force
Write-Output "built: $app\pixleswallpapers.exe"
