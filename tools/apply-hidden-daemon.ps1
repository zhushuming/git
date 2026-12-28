#requires -RunAsAdministrator

$ErrorActionPreference = 'Stop'
$log = Join-Path $PSScriptRoot 'apply-hidden-daemon.log'
Start-Transcript -Path $log -Force | Out-Null
try {
  $taskName = '小茗工作台守护'
  $schtasks = Join-Path $env:SystemRoot 'System32\schtasks.exe'
  try {
    & $schtasks /End /TN $taskName 2>$null | Out-Null
  } catch {}
  Start-Sleep -Seconds 3
  & (Join-Path $PSScriptRoot 'register-daemon-task.ps1')
  Write-Output 'switched-to-hidden-daemon'
} catch {
  Write-Output "ERROR: $($_.Exception.Message)"
  exit 1
} finally {
  Stop-Transcript | Out-Null
}