# Opens a free Cloudflare quick tunnel to the backend and writes its address to MAIL_ACTION_URL in backend\.env,
# so the buttons in the daily email open on a phone. Requests that come through the tunnel only reach /api/q/.
# Needs cloudflared (winget install Cloudflare.cloudflared). Stop with Ctrl+C: the address is then removed from .env.
# Run: powershell -ExecutionPolicy Bypass -File .\scripts\tunnel.ps1
param([int]$Port = 4000)

$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root 'backend\.env'
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  Write-Host 'cloudflared is not installed. Install it with: winget install Cloudflare.cloudflared'
  exit 1
}

function Set-ActionUrl([string]$value) {
  $lines = @()
  if (Test-Path $envFile) { $lines = @(Get-Content -LiteralPath $envFile -Encoding UTF8) }
  $found = $false
  $out = foreach ($l in $lines) {
    if ($l -match '^\s*MAIL_ACTION_URL\s*=') { $found = $true; "MAIL_ACTION_URL=$value" } else { $l }
  }
  if (-not $found) { $out = @($out) + "MAIL_ACTION_URL=$value" }
  [System.IO.File]::WriteAllLines($envFile, [string[]]@($out), (New-Object System.Text.UTF8Encoding $false))
}

Write-Host "Starting tunnel to http://localhost:$Port (Ctrl+C to stop)"
try {
  cmd /c "cloudflared tunnel --url http://localhost:$Port --no-autoupdate 2>&1" | ForEach-Object {
    $line = "$_"
    if ($line -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
      Set-ActionUrl $Matches[0]
      Write-Host "Tunnel address: $($Matches[0])  (written to backend\.env as MAIL_ACTION_URL)"
    } elseif ($line -match 'ERR|error') {
      Write-Host $line
    }
  }
} finally {
  Set-ActionUrl ''
  Write-Host 'Tunnel closed; MAIL_ACTION_URL cleared.'
}
