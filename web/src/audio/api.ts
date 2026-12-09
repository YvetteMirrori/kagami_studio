import { apiUrl } from '../apiBase'

/** 发给后端分析用的采样率：单声道 22.05 kHz，传输量小，模型也够用 */
export const ANALYSIS_SR = 22050
const BACKEND_DOWN = '连不上分析后端，请确认后端已经启动（见 README）'

/** 把片段混成单声道并重采样 */
export async function toMono(buffer: AudioBuffer, sampleRate = ANALYSIS_SR): Promise<Float32Array> {
  const length = Math.ceil(buffer.duration * sampleRate)
  const offline = new OfflineAudioContext(1, length, sampleRate) // 单声道输出会自动把立体声混成单声道
  const source = offline.createBufferSource()
  source.buffer = buffer
  source.connect(offline.destination)
  source.start()
  return (await offline.startRendering()).getChannelData(0)
}

/** 把片段发给后端的某个分析接口（例如 /api/analyze/beats），返回 JSON */
export async function analyzeOnBackend<T>(
  path: string,
  buffer: AudioBuffer,
  signal?: AbortSignal,
  sampleRate = ANALYSIS_SR,
  /** 额外的查询参数，例如音高识别要指定 model=tiny|full */
  params?: Record<string, string>,
): Promise<T> {
  const mono = await toMono(buffer, sampleRate)
  const query = new URLSearchParams({ sr: String(sampleRate), ...params })
  let res: Response
  try {
    res = await fetch(apiUrl(`${path}?${query}`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: mono as Float32Array<ArrayBuffer>,
      signal,
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new Error(BACKEND_DOWN)
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const body = await res.json()
      if (typeof body.detail === 'string') detail = body.detail
    } catch {
      /* 不是 JSON（例如后端没启动时 Vite 代理返回的错误页） */
    }
    // 后端没启动时，Vite 代理返回 5xx 且没有 JSON 说明
    if (res.status >= 500 && detail.startsWith('HTTP')) detail = BACKEND_DOWN
    throw new Error(detail)
  }
  return (await res.json()) as T
}
