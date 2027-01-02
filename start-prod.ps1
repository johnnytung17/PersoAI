# PersoAI — build and run the production version on this computer (demo / defence). Development: npm run dev.
# Run:               powershell -ExecutionPolicy Bypass -File .\start-prod.ps1
# Pin the demo date: powershell -ExecutionPolicy Bypass -File .\start-prod.ps1 -DemoToday 2026-11-05
# Run again without building (code unchanged): add -SkipBuild
# Invite-only beta on the Internet: add -Beta. Invites: backend\scripts\beta-invite.mjs
# Address: BETA_DOMAIN in backend\.env served by the Cloudflare tunnel "persoai" (create it once: cloudflared tunnel login,
# tunnel create persoai, tunnel route dns persoai <domain>); without BETA_DOMAIN, Tailscale Funnel (signed in).
# Stop: close the windows it opens. Closing the tunnel or funnel window takes the app off the Internet.
# With -Beta the computer does not go to sleep while that window is open, and the database is copied once a day to data\backup.
param(
  [ValidatePattern('^(\d{4}-\d{2}-\d{2})?$')][string]$DemoToday = '',
  [switch]$SkipBuild,
  [switch]$Beta,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$be = Join-Path $root 'backend'
$fe = Join-Path $root 'frontend'
$ai = Join-Path $root 'ai-service'

function Stop-WithMessage([string]$text) { Write-Host $text -ForegroundColor Red; exit 1 }

function Wait-Url([string]$name, [string]$url, [int]$seconds, [scriptblock]$ready) {
  Write-Host "Chờ $name..."
  $end = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $end) {
    try { if (& $ready (Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5)) { return } } catch {}
    Start-Sleep -Seconds 2
  }
  Stop-WithMessage "$name không trả lời sau $seconds giây. Xem lỗi trong cửa sổ của nó."
}

# 1) Check before building, so a problem shows up now and not in the middle of a demo
$busy = Get-NetTCPConnection -State Listen -LocalPort 3000, 4000, 5000 -ErrorAction SilentlyContinue
if ($busy) { Stop-WithMessage "Cổng $(($busy.LocalPort | Sort-Object -Unique) -join ', ') đang được dùng. Đóng các cửa sổ PersoAI đang chạy rồi thử lại." }
foreach ($p in @((Join-Path $be 'node_modules'), (Join-Path $fe 'node_modules'))) {
  if (-not (Test-Path $p)) { Stop-WithMessage "Thiếu $p. Chạy npm install trong thư mục đó trước." }
}
$venvPython = Join-Path $ai '.venv\Scripts\python.exe'
$python = if (Test-Path $venvPython) { $venvPython } else { 'python' }

# The public address: your own domain (BETA_DOMAIN) or, without one, https://<this computer>.<tailnet>.ts.net from Tailscale
$publicUrl = ''
$domain = ''
$tailscale = $null
$cloudflared = $null
if ($Beta) {
  $envFile = Join-Path $be '.env'
  if (Test-Path $envFile) {
    $line = Select-String -LiteralPath $envFile -Pattern '^\s*BETA_DOMAIN\s*=\s*(.+?)\s*$' | Select-Object -First 1
    if ($line) { $domain = $line.Matches[0].Groups[1].Value }
  }
}
if ($domain) {
  if ($domain -notmatch '^[a-z0-9.-]+\.[a-z]{2,}$') { Stop-WithMessage "BETA_DOMAIN phải là tên miền trần, ví dụ persoai.app (đang là '$domain')." }
  $cloudflared = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
  if (-not $cloudflared) { $cloudflared = Join-Path ${env:ProgramFiles(x86)} 'cloudflared\cloudflared.exe' }
  if (-not (Test-Path $cloudflared)) { Stop-WithMessage 'Chưa cài cloudflared (winget install Cloudflare.cloudflared).' }
  & $cloudflared tunnel info persoai | Out-Null
  if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'Chưa có tunnel "persoai". Xem hướng dẫn ở đầu file.' }
  $publicUrl = "https://$domain"
}
elseif ($Beta) {
  $tailscale = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
  if (-not $tailscale) { $tailscale = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe' }
  if (-not (Test-Path $tailscale)) { Stop-WithMessage 'Chưa cài Tailscale (winget install Tailscale.Tailscale).' }
  $name = (& $tailscale status --json | ConvertFrom-Json).Self.DNSName
  if (-not $name) { Stop-WithMessage 'Tailscale chưa đăng nhập. Mở Tailscale, đăng nhập rồi thử lại.' }
  $publicUrl = 'https://' + $name.TrimEnd('.')
}

# 2) PostgreSQL
docker compose -f (Join-Path $root 'docker-compose.yml') up -d
if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'Không khởi động được PostgreSQL. Mở Docker Desktop rồi thử lại.' }
$dbReady = $false
foreach ($i in 1..30) {
  docker compose -f (Join-Path $root 'docker-compose.yml') exec -T db pg_isready -q -U persoai
  if ($LASTEXITCODE -eq 0) { $dbReady = $true; break }
  Start-Sleep -Seconds 2
}
if (-not $dbReady) { Stop-WithMessage 'PostgreSQL chưa sẵn sàng sau 60 giây.' }

# 3) Build. The API address is written into the frontend at build time.
$apiUrl = if ($Beta) { 'same-origin' } else { 'http://localhost:4000' }
$env:NEXT_PUBLIC_API_URL = $apiUrl
$marker = Join-Path $fe '.next\persoai-api.txt'
if (-not $SkipBuild) {
  npm --prefix $be run build
  if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'Build backend lỗi.' }
  npm --prefix $fe run build
  if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'Build frontend lỗi.' }
  Set-Content -LiteralPath $marker -Value $apiUrl -Encoding ascii
}
if (-not (Test-Path (Join-Path $be 'dist\main.js')) -or -not (Test-Path (Join-Path $fe '.next\BUILD_ID'))) {
  Stop-WithMessage 'Chưa có bản build. Chạy lại không có -SkipBuild.'
}

$built = if (Test-Path $marker) { (Get-Content -LiteralPath $marker -TotalCount 1).Trim() } else { 'http://localhost:4000' }
if ($built -ne $apiUrl) { Stop-WithMessage 'Bản build này dành cho chế độ khác. Chạy lại không có -SkipBuild.' }

# 4) Environment of the three services. The date is the real one unless -DemoToday is given.
$env:PORT = '4000'
$env:PY_URL = 'http://localhost:5000'
if ($DemoToday) { $env:DEMO_TODAY = $DemoToday } else { Remove-Item Env:DEMO_TODAY -ErrorAction SilentlyContinue }
# Published only with -Beta; otherwise these are cleared so that an earlier beta run in this window leaves nothing behind.
$betaEnv = @{ PUBLIC_URL = $publicUrl; BETA_INVITE = 'on'; APP_URL = $publicUrl; MAIL_ACTION_URL = $publicUrl; NODE_ENV = 'production'
  BACKUP_DIR = (Join-Path $root 'data\backup')
  GOOGLE_REDIRECT_URI = "$publicUrl/api/auth/google/callback" }
foreach ($k in $betaEnv.Keys) {
  if ($Beta) { Set-Item "Env:$k" $betaEnv[$k] } elseif ($env:PUBLIC_URL) { Remove-Item "Env:$k" -ErrorAction SilentlyContinue }
}
$models = Join-Path $root 'data\models'
if (-not $env:HF_HUB_OFFLINE -and (Test-Path "$models\models--BAAI--bge-m3") -and (Test-Path "$models\models--BAAI--bge-reranker-v2-m3")) { $env:HF_HUB_OFFLINE = '1' }

function Open-Service([string]$title, [string]$dir, [string]$command) {
  $p = Start-Process powershell -WorkingDirectory $dir -PassThru -ArgumentList @('-NoExit', '-Command', "`$host.UI.RawUI.WindowTitle = '$title'; $command")
  Write-Host "Mở cửa sổ $title (PID $($p.Id))"
}

Open-Service 'ai-service :5000' $ai "& '$python' -m uvicorn main:app --port 5000 --loop loop:new_event_loop"
Wait-Url 'ai-service' 'http://localhost:5000/health' 300 { param($r) $r.StatusCode -eq 200 }
Open-Service 'backend :4000' $be 'npm run start:prod'
Wait-Url 'backend' 'http://localhost:4000/api/health' 120 { param($r) ($r.Content | ConvertFrom-Json).status -eq 'ok' }
Open-Service 'frontend :3000' $fe 'npm run start'
Wait-Url 'frontend' 'http://localhost:3000' 60 { param($r) $r.StatusCode -eq 200 }

# In its own window, not in the background: closing it takes the app off the Internet.
$awake = ". '$(Join-Path $root 'scripts\keep-awake.ps1')'"
if ($domain) { Open-Service 'cloudflare tunnel' $root "$awake; & '$cloudflared' tunnel --no-autoupdate run --url http://127.0.0.1:3000 persoai" }
elseif ($Beta) { Open-Service 'tailscale funnel' $root "$awake; & '$tailscale' funnel 3000" }

Write-Host ''
if ($Beta) { Write-Host "Địa chỉ beta (chỉ người được mời tạo được tài khoản): $publicUrl" -ForegroundColor Green }
Write-Host 'PersoAI (production) đã sẵn sàng: http://localhost:3000' -ForegroundColor Green
if ($DemoToday) { Write-Host "Ngày đang ghim: $DemoToday" -ForegroundColor Yellow }
if (-not $NoBrowser) { Start-Process 'http://localhost:3000' }
