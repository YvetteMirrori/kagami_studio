# 在桌面上建「kagami_studio」图标（点一下启动并打开网页）和「关闭 kagami_studio」图标。
# 用法：右键这个文件 →「使用 PowerShell 运行」。项目文件夹挪了位置就重新运行一次。
$desktop = [Environment]::GetFolderPath('Desktop')
$shell = New-Object -ComObject WScript.Shell
$items = @(
  @{ Name = 'kagami_studio'; Script = 'start.vbs'; Desc = '启动 kagami_studio 并打开网页' },
  @{ Name = '关闭 kagami_studio'; Script = 'stop.vbs'; Desc = '关闭 kagami_studio 的后台程序' }
)
foreach ($it in $items) {
  $lnk = $shell.CreateShortcut((Join-Path $desktop ($it.Name + '.lnk')))
  $lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
  $lnk.Arguments = '"' + (Join-Path $PSScriptRoot $it.Script) + '"'
  $lnk.WorkingDirectory = Split-Path -Parent $PSScriptRoot
  $lnk.IconLocation = (Join-Path $PSScriptRoot 'kagami.ico') + ',0'
  $lnk.Description = $it.Desc
  $lnk.Save()
}
Write-Host "已在桌面建好图标：$desktop"
