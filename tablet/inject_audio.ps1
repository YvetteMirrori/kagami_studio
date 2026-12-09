# Inject a real audio clip into the Kagami app on the tablet, as if it were dropped.
#
# Why the chunking: the Windows command line caps at 32767 chars, and the base64 of
# a 10 second clip is ~430k chars. So the payload is pushed in small pieces into a
# page-global array, then assembled into a File and dispatched as a synthetic drop
# event (the app's onDrop handler is what imports audio).
#
# NOTE: keep this file ASCII-only. PowerShell 5.1 reads .ps1 as ANSI without a BOM,
# so any non-ASCII byte breaks string parsing.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File inject_audio.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File inject_audio.ps1 -Song "x.flac" -Seconds 20

param(
    [string]$Song = "Doroga sna - Melnitsa.flac",
    [double]$Seconds = 10.0,
    [double]$Offset = 20.0,
    [int]$SampleRate = 16000,
    [string]$Device = '7349dcb9',
    [int]$Port = 9222,
    [int]$ChunkSize = 24000
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not (Test-Path $Song)) {
    $p = Join-Path 'F:\MP3' $Song
    if (-not (Test-Path $p)) { throw "audio not found: $Song" }
    $Song = $p
}

$py = Join-Path $here '..\server\.venv\Scripts\python.exe'
$wav = Join-Path $env:TEMP 'kagami_demo.wav'
$pyScript = Join-Path $env:TEMP 'kagami_cut.py'

$code = @"
import os
import soundfile as sf, soxr, numpy as np
src = os.environ["KAGAMI_SRC"]
dst = os.environ["KAGAMI_DST"]
sec = float(os.environ["KAGAMI_SEC"])
off = float(os.environ["KAGAMI_OFF"])
rate = int(os.environ["KAGAMI_RATE"])
info_ = sf.info(src)
sr = info_.samplerate
data, sr = sf.read(src, dtype="float32", start=int(off*sr), frames=int(sec*sr))
mono = data.mean(axis=1)
out = soxr.resample(mono, in_rate=sr, out_rate=rate)
sf.write(dst, out.astype(np.float32), rate, subtype="PCM_16")
print('%d samples @ %d Hz' % (len(out), rate))
"@
$code | Out-File -FilePath $pyScript -Encoding UTF8
$env:KAGAMI_SRC = $Song
$env:KAGAMI_DST = $wav
$env:KAGAMI_SEC = $Seconds
$env:KAGAMI_OFF = $Offset
$env:KAGAMI_RATE = $SampleRate
$env:PYTHONUTF8 = '1'
$info = & $py $pyScript 2>&1 | Select-Object -Last 1
Write-Output "  cut: $info"

$bytes = [System.IO.File]::ReadAllBytes($wav)
$b64 = [Convert]::ToBase64String($bytes)
Write-Output "  wav $([math]::Round($bytes.Length/1KB)) KB, base64 $([math]::Round($b64.Length/1KB)) KB"

$total = [math]::Ceiling($b64.Length / $ChunkSize)
Write-Output "  split into $total chunks of $ChunkSize chars"

function Eval([string]$expr) {
    $r = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'cdp.ps1') -Expr $expr -Port $Port 2>&1
    return ($r | Select-Object -Last 1)
}

# Command-line transfer is ANSI-ish: keep the demo filename ASCII.
$demoName = "Melnitsa - Doroga sna.wav"
Eval "window.__wav = []; window.__wavName = '$demoName'; 'init=' + window.__wav.length" | Out-Null

for ($i = 0; $i -lt $total; $i++) {
    $start = $i * $ChunkSize
    $len = [Math]::Min($ChunkSize, $b64.Length - $start)
    $piece = $b64.Substring($start, $len)
    $r = Eval "window.__wav = window.__wav || []; window.__wav.push('$piece'); window.__wav.length"
    if ($i % 8 -eq 0 -or $i -eq $total - 1) {
        Write-Output "    chunk $($i+1)/$total -> received=$r"
    }
}
Write-Output "  all chunks delivered"

$drop = @'
(() => {
  const b64 = window.__wav.join('');
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const file = new File([arr], window.__wavName, { type: 'audio/wav' });
  const dt = new DataTransfer();
  dt.items.add(file);
  const shell = document.querySelector('.shell');
  const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
  shell.dispatchEvent(ev);
  window.__wav = null;
  return JSON.stringify({ injected: file.name, bytes: arr.length });
})()
'@
$res = Eval $drop
Write-Output "  drop -> $res"

Remove-Item $wav, $pyScript -Force -ErrorAction SilentlyContinue
