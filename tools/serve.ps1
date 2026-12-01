# Mostabeen local server (Windows PowerShell 5.1+ or PowerShell 7). Listens on 127.0.0.1 only; serves files below -Root.
# Saved as UTF-8 with BOM so Windows PowerShell 5.1 shows the Arabic messages correctly.
param([string]$Root = (Split-Path -Parent $PSScriptRoot), [int]$Port = 8765, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$Root = [System.IO.Path]::GetFullPath($Root).TrimEnd('\', '/')
$types = @{ '.html'='text/html; charset=utf-8'; '.htm'='text/html; charset=utf-8'; '.js'='text/javascript; charset=utf-8'; '.mjs'='text/javascript; charset=utf-8';
  '.css'='text/css; charset=utf-8'; '.json'='application/json'; '.wasm'='application/wasm'; '.svg'='image/svg+xml'; '.png'='image/png'; '.jpg'='image/jpeg';
  '.ico'='image/x-icon'; '.woff2'='font/woff2'; '.woff'='font/woff'; '.txt'='text/plain; charset=utf-8'; '.webmanifest'='application/manifest+json';
  '.gz'='application/gzip'; '.onnx'='application/octet-stream'; '.bin'='application/octet-stream' }
function Get-Mime([string]$p) { $e = [System.IO.Path]::GetExtension($p).ToLowerInvariant(); if ($types.ContainsKey($e)) { $types[$e] } else { 'application/octet-stream' } }
# Map a URL path to a file under $Root; $null if it escapes the folder.
function Resolve-Local([string]$urlPath) {
  $rel = [System.Uri]::UnescapeDataString($urlPath.Split('?')[0]).TrimStart('/')
  if ($rel -eq '') { $rel = 'index.html' }
  $full = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($Root, $rel.Replace('/', [System.IO.Path]::DirectorySeparatorChar)))
  if (-not $full.StartsWith($Root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) { return $null }
  if ([System.IO.Directory]::Exists($full)) { $full = [System.IO.Path]::Combine($full, 'index.html') }
  return $full
}
$listener = $null
for ($p = $Port; $p -lt $Port + 20; $p++) {
  $l = New-Object System.Net.HttpListener; $l.Prefixes.Add("http://127.0.0.1:$p/")
  try { $l.Start(); $listener = $l; $Port = $p; break } catch { $l.Close() }
}
if (-not $listener) { Write-Host 'لم يُعثر على منفذ متاح بين 8765 و8784.'; exit 1 }
$url = "http://127.0.0.1:$Port/app.html"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
Write-Host "مُستبين يعمل على $url"
Write-Host "أغلق هذه النافذة لإيقافه."
if (-not $NoBrowser) { Start-Process $url }
while ($listener.IsListening) {
  $ctx = $listener.GetContext(); $res = $ctx.Response
  try {
    $f = Resolve-Local $ctx.Request.Url.AbsolutePath
    if ($f -and [System.IO.File]::Exists($f)) {
      $res.ContentType = Get-Mime $f; $res.AddHeader('Cache-Control', 'no-cache')
      $fs = [System.IO.File]::OpenRead($f); try { $res.ContentLength64 = $fs.Length; if ($ctx.Request.HttpMethod -ne 'HEAD') { $fs.CopyTo($res.OutputStream) } } finally { $fs.Close() }
    } else { $res.StatusCode = 404; $b = [System.Text.Encoding]::UTF8.GetBytes('Not found'); $res.OutputStream.Write($b, 0, $b.Length) }
  } catch { try { $res.StatusCode = 500 } catch {} } finally { try { $res.Close() } catch {} }
}
