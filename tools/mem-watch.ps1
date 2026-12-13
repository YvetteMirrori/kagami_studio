# 内存采样器：定期把系统可用内存和各进程占用写进日志，供事后分析。
#
# 用法：
#   .\mem-watch.ps1 -LogPath D:\...\mem.log -StopFile D:\...\stop -IntervalSec 2
#
# 另外会写一个 <LogPath>.free 文件，只放当前可用 GB，方便别的脚本读来做保护。

param(
  [Parameter(Mandatory = $true)][string]$LogPath,
  [string]$StopFile = '',
  [int]$IntervalSec = 2,
  [int]$MaxMinutes = 30
)

$ErrorActionPreference = 'Continue'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$freeFile = "$LogPath.free"

function Stamp { (Get-Date).ToString('HH:mm:ss.fff') }

function Line($text) {
  [System.IO.File]::AppendAllText($LogPath, $text + "`n", $utf8)
}

Line "# 内存采样开始 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  间隔 ${IntervalSec}s"

$deadline = (Get-Date).AddMinutes($MaxMinutes)
$tick = 0
while ((Get-Date) -lt $deadline) {
  if ($StopFile -and (Test-Path $StopFile)) {
    Line "# 收到停止信号 $(Stamp)"
    break
  }

  $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
  $total = $os.TotalVisibleMemorySize / 1MB
  $free = $os.FreePhysicalMemory / 1MB
  $used = $total - $free

  $procs = @{}
  foreach ($n in @('python', 'node', 'msedge')) {
    $ps = Get-Process $n -ErrorAction SilentlyContinue
    if ($ps) {
      $procs[$n] = [pscustomobject]@{
        Count = @($ps).Count
        Ws = (($ps | Measure-Object WorkingSet64 -Sum).Sum) / 1MB
        Pvt = (($ps | Measure-Object PrivateMemorySize64 -Sum).Sum) / 1MB
      }
    }
  }

  $parts = @()
  foreach ($k in $procs.Keys) {
    $parts += ('{0}={1}/{2}' -f $k, [int]$procs[$k].Ws, [int]$procs[$k].Pvt)
  }

  Line ('{0} free={1:N2}GB used={2:N2}GB  {3}' -f (Stamp), $free, $used, ($parts -join ' '))
  [System.IO.File]::WriteAllText($freeFile, ('{0:N2}' -f $free), $utf8)

  # 每 15 秒打一条分隔，方便看趋势
  $tick++
  if ($tick % 15 -eq 0) { Line "# --- ${tick} 次采样 ---" }

  Start-Sleep -Seconds $IntervalSec
}

Line "# 内存采样结束 $(Stamp)"
