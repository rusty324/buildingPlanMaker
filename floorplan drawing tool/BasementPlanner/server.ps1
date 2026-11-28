<#
  Basement Planner - tiny local web server (Windows PowerShell 5.1 or PowerShell 7+)

  - Serves the editor in .\app to your browser at http://localhost:<port>/
  - Saves/loads project files in .\projects (JSON)
  - Listens on localhost ONLY (no admin rights needed, not reachable from other PCs)
  - Stop it with Ctrl+C or by closing this window
#>
param(
    [int]$Port = 8765,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$Root    = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppDir  = [IO.Path]::GetFullPath((Join-Path $Root 'app'))
$ProjDir = [IO.Path]::GetFullPath((Join-Path $Root 'projects'))

if (-not (Test-Path -LiteralPath (Join-Path $AppDir 'index.html'))) {
    Write-Host "Cannot find app\index.html next to this script. Did you extract the whole zip?" -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}
if (-not (Test-Path -LiteralPath $ProjDir)) { New-Item -ItemType Directory -Path $ProjDir | Out-Null }

# ---- start listener (try a few ports in case 8765 is taken) ----
$listener = $null
$chosen = 0
for ($p = $Port; $p -le $Port + 9; $p++) {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$p/")
    try {
        $l.Start()
        $listener = $l
        $chosen = $p
        break
    } catch {
        try { $l.Close() } catch {}
    }
}
if ($null -eq $listener) {
    Write-Host "Could not open a local port in the range $Port-$($Port + 9)." -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}
$Port = $chosen
$Origin = "http://localhost:$Port"

$Mime = @{
    '.html' = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'application/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.jpg'  = 'image/jpeg'
    '.jpeg' = 'image/jpeg'
    '.png'  = 'image/png'
    '.svg'  = 'image/svg+xml'
    '.ico'  = 'image/x-icon'
}

function Send-Bytes($ctx, [byte[]]$bytes, [string]$type, [int]$status = 200) {
    $r = $ctx.Response
    $r.StatusCode = $status
    $r.ContentType = $type
    $r.Headers.Add('Cache-Control', 'no-store')
    $r.Headers.Add('X-Content-Type-Options', 'nosniff')
    $r.ContentLength64 = $bytes.Length
    if ($ctx.Request.HttpMethod -ne 'HEAD') {
        $r.OutputStream.Write($bytes, 0, $bytes.Length)
    }
    $r.OutputStream.Close()
}

function Send-Text($ctx, [string]$text, [int]$status = 200, [string]$type = 'text/plain; charset=utf-8') {
    Send-Bytes $ctx ([Text.Encoding]::UTF8.GetBytes($text)) $type $status
}

function Test-ProjectName([string]$name) {
    return ($name -match '^[A-Za-z0-9][A-Za-z0-9 _\-\.]{0,63}$')
}

function Handle-Request($ctx) {
    $req = $ctx.Request
    $method = $req.HttpMethod
    $path = [Uri]::UnescapeDataString($req.Url.AbsolutePath)

    # Reject anything that is not addressed to localhost (blocks DNS-rebinding tricks)
    $hostHdr = [string]$req.Headers['Host']
    if ($hostHdr -ne "localhost:$Port") {
        Send-Text $ctx 'Bad host' 400
        return
    }

    # ------------- API -------------
    if ($path.StartsWith('/api/')) {
        # Writes must come from our own page (custom header forces a CORS preflight for other sites)
        if ($method -ne 'GET' -and $method -ne 'HEAD') {
            $origin = [string]$req.Headers['Origin']
            if (($origin -ne '' -and $origin -ne $Origin) -or ([string]$req.Headers['X-Planner'] -ne '1')) {
                Send-Text $ctx 'Forbidden' 403
                return
            }
        }

        if ($path -eq '/api/ping') {
            Send-Text $ctx '{"ok":true}' 200 'application/json; charset=utf-8'
            return
        }

        if ($path -eq '/api/projects' -and $method -eq 'GET') {
            $items = @()
            foreach ($f in (Get-ChildItem -LiteralPath $ProjDir -Filter '*.json' -File | Sort-Object LastWriteTime -Descending)) {
                if (Test-ProjectName $f.BaseName) {
                    $items += ('{"name":"' + $f.BaseName + '","modified":"' + $f.LastWriteTimeUtc.ToString('o') + '","size":' + $f.Length + '}')
                }
            }
            Send-Text $ctx ('[' + ($items -join ',') + ']') 200 'application/json; charset=utf-8'
            return
        }

        if ($path -match '^/api/projects/([^/]+)$') {
            $name = $Matches[1]
            if (-not (Test-ProjectName $name)) { Send-Text $ctx 'Bad project name' 400; return }
            $file = Join-Path $ProjDir ($name + '.json')

            if ($method -eq 'GET') {
                if (-not (Test-Path -LiteralPath $file)) { Send-Text $ctx 'Not found' 404; return }
                $bytes = [IO.File]::ReadAllBytes($file)
                Send-Bytes $ctx $bytes 'application/json; charset=utf-8'
                return
            }
            if ($method -eq 'PUT') {
                if ($req.ContentLength64 -gt 200MB) { Send-Text $ctx 'Too large' 413; return }
                $sr = New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8)
                $body = $sr.ReadToEnd()
                $sr.Close()
                if ([string]::IsNullOrWhiteSpace($body) -or -not $body.TrimStart().StartsWith('{')) {
                    Send-Text $ctx 'Body must be a JSON object' 400
                    return
                }
                # keep one previous copy as a safety net
                if (Test-Path -LiteralPath $file) {
                    Copy-Item -LiteralPath $file -Destination ($file + '.bak') -Force
                }
                [IO.File]::WriteAllText($file, $body, (New-Object Text.UTF8Encoding($false)))
                Send-Text $ctx '{"ok":true}' 200 'application/json; charset=utf-8'
                return
            }
            Send-Text $ctx 'Method not allowed' 405
            return
        }

        Send-Text $ctx 'Not found' 404
        return
    }

    # ------------- static files from .\app -------------
    if ($method -ne 'GET' -and $method -ne 'HEAD') { Send-Text $ctx 'Method not allowed' 405; return }
    $rel = $path.TrimStart('/')
    if ($rel -eq '') { $rel = 'index.html' }
    $rel = $rel.Replace('/', [string][IO.Path]::DirectorySeparatorChar)
    try { $full = [IO.Path]::GetFullPath((Join-Path $AppDir $rel)) } catch { Send-Text $ctx 'Bad path' 400; return }
    $prefix = $AppDir.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { Send-Text $ctx 'Forbidden' 403; return }
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { Send-Text $ctx 'Not found' 404; return }
    $ext = [IO.Path]::GetExtension($full).ToLowerInvariant()
    $type = $Mime[$ext]
    if (-not $type) { $type = 'application/octet-stream' }
    Send-Bytes $ctx ([IO.File]::ReadAllBytes($full)) $type
}

$url = "$Origin/"
Write-Host ""
Write-Host "  Basement Planner is running at $url" -ForegroundColor Green
Write-Host "  Projects are saved in: $ProjDir"
Write-Host "  Leave this window open while you work. Press Ctrl+C to stop."
Write-Host ""
if (-not $NoBrowser) { Start-Process $url }

try {
    while ($listener.IsListening) {
        $async = $listener.BeginGetContext($null, $null)
        while (-not $async.AsyncWaitHandle.WaitOne(250)) { }   # short waits so Ctrl+C works
        $ctx = $listener.EndGetContext($async)
        try {
            Handle-Request $ctx
        } catch {
            Write-Host ("Request error: " + $_.Exception.Message) -ForegroundColor Yellow
            try { Send-Text $ctx 'Server error' 500 } catch {}
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
