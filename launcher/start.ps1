# 一键启动 kagami_studio：后端、前端没开就在后台打开（不弹黑窗口），等网页能打开了就用浏览器打开。
# 已经开着的不会重复开。桌面图标点的是 start.vbs，它再悄悄运行这个脚本。
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$logs = Join-Path $PSScriptRoot 'logs'
New-Item -ItemType Directory -Force $logs | Out-Null
$url = 'http://localhost:5173'

function Show-Error([string]$msg) {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.MessageBox]::Show($msg, 'kagami_studio', 'OK', 'Error') | Out-Null
  exit 1
}

function Test-Port([int]$port) {
  $c = New-Object Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $port); return $true } catch { return $false } finally { $c.Close() }
}

# —— 后端（8000 端口）——
if (-not (Test-Port 8000)) {
  $py = Join-Path $root 'server\.venv\Scripts\python.exe'
  if (-not (Test-Path $py)) { Show-Error "找不到后端的 Python 环境：`n$py`n`n请先按 README「本地运行 → 后端」安装一次。" }
  Start-Process -FilePath $py -WorkingDirectory $root -WindowStyle Hidden `
    -ArgumentList '-m', 'uvicorn', 'app.main:app', '--app-dir', 'server', '--host', '127.0.0.1', '--port', '8000' `
    -RedirectStandardOutput (Join-Path $logs 'server.log') -RedirectStandardError (Join-Path $logs 'server-error.log')
}

# —— 前端（5173 端口）——
if (-not (Test-Port 5173)) {
  $npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
  if (-not $npm) { $npm = Join-Path $env:ProgramFiles 'nodejs\npm.cmd' }
  if (-not (Test-Path $npm)) { Show-Error "找不到 Node.js（npm）。`n`n请先安装 Node.js LTS：https://nodejs.org" }
  $web = Join-Path $root 'web'
  if (-not (Test-Path (Join-Path $web 'node_modules'))) {
    # 第一次用：先装前端依赖
    Start-Process -FilePath $npm -WorkingDirectory $web -WindowStyle Hidden -Wait -ArgumentList 'install' `
      -RedirectStandardOutput (Join-Path $logs 'npm-install.log') -RedirectStandardError (Join-Path $logs 'npm-install-error.log')
  }
  Start-Process -FilePath $npm -WorkingDirectory $web -WindowStyle Hidden `
    -ArgumentList 'run', 'dev', '--', '--port', '5173', '--strictPort' `
    -RedirectStandardOutput (Join-Path $logs 'web.log') -RedirectStandardError (Join-Path $logs 'web-error.log')
}

# —— 等网页能打开（最多 60 秒），然后用浏览器打开 ——
$deadline = (Get-Date).AddSeconds(60)
while (-not (Test-Port 5173)) {
  if ((Get-Date) -gt $deadline) { Show-Error "网页 60 秒内没有启动起来。`n`n可以看看这个文件夹里的日志：`n$logs" }
  Start-Sleep -Milliseconds 500
}
Start-Process $url
