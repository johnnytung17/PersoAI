# Stops what start-prod.ps1 started: its windows, and anything of this project still listening on ports 3000, 4000, 5000.
# PostgreSQL (Docker) keeps running. Run: npm run stop      List only, stop nothing: npm run stop -- -DryRun
param([switch]$DryRun)

$root = Split-Path -Parent $PSScriptRoot
$titles = "WindowTitle = '(ai-service :5000|backend :4000|frontend :3000|cloudflare tunnel|tailscale funnel)'"

$targets = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match $titles })

# Left over after a window was closed. Other programs on these ports are left alone.
$listeners = Get-NetTCPConnection -State Listen -LocalPort 3000, 4000, 5000 -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique
foreach ($id in $listeners) {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
  if ($p.CommandLine -like "*$root*" -or $p.CommandLine -match 'dist[\\/]main') { $targets += $p }
  else { Write-Host "Not a PersoAI process, left running: PID $id" }
}
$targets += @(Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" | Where-Object { $_.CommandLine -match '\spersoai\s*$' })

if (-not $targets) { Write-Host 'Nothing to stop.'; exit 0 }
foreach ($t in $targets) {
  Write-Host "$(if ($DryRun) { 'Would stop' } else { 'Stopping' }) PID $($t.ProcessId) ($($t.Name))"
  # /T also ends the programs started inside a window; a child may already be gone by the time its turn comes.
  if (-not $DryRun) { taskkill /F /T /PID $t.ProcessId 2>$null | Out-Null }
}
exit 0
