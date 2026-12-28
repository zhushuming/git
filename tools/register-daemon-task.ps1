#requires -RunAsAdministrator

$ErrorActionPreference = 'Stop'
$taskName = '小茗工作台守护'
$node = (Get-Command node.exe -ErrorAction Stop).Source
$script = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\daemon.mjs'))
$workdir = Split-Path -Parent $script
$launcher = Join-Path $workdir 'tools\run-daemon-hidden.vbs'
$user = "$env:USERDOMAIN\$env:USERNAME"
$xmlPath = Join-Path $env:TEMP 'xiaoming-workbench-daemon-task.xml'

$xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>小茗的工作台守护进程</Description></RegistrationInfo>
  <Triggers><LogonTrigger><UserId>$user</UserId><Enabled>true</Enabled></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>$user</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Hidden>true</Hidden>
    <StartWhenAvailable>true</StartWhenAvailable>
    <AllowHardTerminate>true</AllowHardTerminate>
  </Settings>
  <Actions Context="Author"><Exec><Command>wscript.exe</Command><Arguments>//B //Nologo "$launcher"</Arguments><WorkingDirectory>$workdir</WorkingDirectory></Exec></Actions>
</Task>
"@

[System.IO.File]::WriteAllText($xmlPath, $xml, [System.Text.Encoding]::Unicode)
try {
  & schtasks.exe /Create /TN $taskName /XML $xmlPath /F
  if ($LASTEXITCODE -ne 0) { throw "创建计划任务失败，退出码 $LASTEXITCODE" }
  & schtasks.exe /Run /TN $taskName
  if ($LASTEXITCODE -ne 0) { throw "启动计划任务失败，退出码 $LASTEXITCODE" }
  Write-Output "已注册并启动计划任务：$taskName"
} finally {
  Remove-Item -LiteralPath $xmlPath -Force -ErrorAction SilentlyContinue
}
