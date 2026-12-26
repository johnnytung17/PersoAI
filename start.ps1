# PersoAI v2 — open the 3 services, each in its own PowerShell window.
# Run: powershell -ExecutionPolicy Bypass -File .\start.ps1
# (Run "npm install" in frontend/backend and "pip install -r requirements.txt" in ai-service first.)

$root = Split-Path -Parent $MyInvocation.MyCommand.Path

# 0) PostgreSQL via Docker (skip if PostgreSQL is already installed locally)
if (Get-Command docker -ErrorAction SilentlyContinue) { docker compose -f (Join-Path $root 'docker-compose.yml') up -d }

# 1) Python ai-service — port 5000
$py = Join-Path $root 'ai-service'
$venvPython = Join-Path $py '.venv\Scripts\python.exe'
$pyCmd = if (Test-Path $venvPython) { "& '$venvPython'" } else { 'python' }
# Both models already downloaded: load them from disk without contacting Hugging Face.
# Set HF_HUB_OFFLINE=0 to go online again (e.g. to finish an interrupted download).
$models = Join-Path $root 'data\models'
if (-not $env:HF_HUB_OFFLINE -and (Test-Path "$models\models--BAAI--bge-m3") -and (Test-Path "$models\models--BAAI--bge-reranker-v2-m3")) { $env:HF_HUB_OFFLINE = '1' }
Start-Process powershell -WorkingDirectory $py -ArgumentList @(
  '-NoExit', '-Command',
  "`$host.UI.RawUI.WindowTitle = 'ai-service :5000'; $pyCmd -m uvicorn main:app --port 5000 --loop loop:new_event_loop"
)

# 2) NestJS backend — port 4000
$be = Join-Path $root 'backend'
Start-Process powershell -WorkingDirectory $be -ArgumentList @(
  '-NoExit', '-Command',
  "`$host.UI.RawUI.WindowTitle = 'backend :4000'; `$env:PORT='4000'; `$env:PY_URL='http://localhost:5000'; npm run start:dev"
)

# 3) Next.js frontend — port 3000
$fe = Join-Path $root 'frontend'
Start-Process powershell -WorkingDirectory $fe -ArgumentList @(
  '-NoExit', '-Command',
  "`$host.UI.RawUI.WindowTitle = 'frontend :3000'; `$env:NEXT_PUBLIC_API_URL='http://localhost:4000'; npm run dev"
)

Write-Host 'Đã mở 3 cửa sổ:'
Write-Host '  Frontend : http://localhost:3000'
Write-Host '  Backend  : http://localhost:4000/api/health'
Write-Host '  AI (Py)  : http://localhost:5000/health'
Write-Host '  Postgres : localhost:5432 (user persoai, mật khẩu trong .env)'
