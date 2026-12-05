import * as Tone from 'tone'

/**
 * 分出来的轨，按显示顺序。Demucs：人声、鼓、贝斯、其他（六轨模型多吉他、钢琴）；
 * 人声再分（卡拉 OK 模型）：主唱、和声
 */
export const STEM_IDS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'lead', 'backing'] as const
export type StemId = (typeof STEM_IDS)[number]

export const STEM_LABELS: Record<StemId, string> = {
  vocals: '人声',
  drums: '鼓',
  bass: '贝斯',
  guitar: '吉他',
  piano: '钢琴',
  other: '其他',
  lead: '主唱',
  backing: '和声',
}

export interface Stem {
  id: StemId
  buffer: AudioBuffer
}

export const SEPARATION_MODELS = [
  { id: 'htdemucs', label: '标准（快）' },
  { id: 'htdemucs_ft', label: '高质量（慢约 4 倍）' },
  { id: 'htdemucs_6s', label: '六轨（多吉他、钢琴）' },
] as const

export const isSeparationModel = (id: string | null): id is SeparationModel => SEPARATION_MODELS.some((m) => m.id === id)
export type SeparationModel = (typeof SEPARATION_MODELS)[number]['id']

/** 人声分成主唱 / 和声用的后端模型（只接受人声分轨） */
export const VOCAL_SPLIT_MODEL = 'karaoke'
type BackendModel = SeparationModel | typeof VOCAL_SPLIT_MODEL

export type SeparationPhase = 'uploading' | 'queued' | 'loading' | 'running' | 'downloading'

interface JobStatus {
  id: string
  state: 'queued' | 'loading' | 'running' | 'done' | 'error' | 'cancelled'
  progress: number
  error: string | null
  stems: string[]
}

/** Demucs 模型的采样率 */
const SEPARATION_SR = 44100
const POLL_MS = 500
const BACKEND_DOWN = '连不上分析后端，请确认后端已经启动（见 README）'

/** 片段 → 44.1 kHz 立体声，按声道依次排列（先左声道全部，再右声道全部） */
async function toStereoPlanar(buffer: AudioBuffer): Promise<Float32Array> {
  const length = Math.ceil(buffer.duration * SEPARATION_SR)
  const offline = new OfflineAudioContext(2, length, SEPARATION_SR) // 单声道会自动复制到左右声道
  const source = offline.createBufferSource()
  source.buffer = buffer
  source.connect(offline.destination)
  source.start()
  const out = await offline.startRendering()
  const planar = new Float32Array(length * 2)
  planar.set(out.getChannelData(0), 0)
  planar.set(out.getChannelData(1), length)
  return planar
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, init)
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
      /* 不是 JSON */
    }
    if (res.status >= 500 && detail.startsWith('HTTP')) detail = BACKEND_DOWN
    throw new Error(detail)
  }
  return (await res.json()) as T
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new DOMException('aborted', 'AbortError'))
    })
  })

/**
 * 用后端的 Demucs 把片段分成 人声 / 鼓 / 贝斯 / 其他；model 是 karaoke 时把人声分成主唱 / 和声。
 * onProgress 报告当前阶段和进度（0~1）；signal 取消时会通知后端停止。
 */
export async function separateStems(
  buffer: AudioBuffer,
  model: BackendModel,
  onProgress: (phase: SeparationPhase, progress: number) => void,
  signal: AbortSignal,
): Promise<Stem[]> {
  onProgress('uploading', 0)
  const pcm = await toStereoPlanar(buffer)
  signal.throwIfAborted()
  let job = await request<JobStatus>(`/api/separate?model=${model}&channels=2`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: pcm as Float32Array<ArrayBuffer>,
    signal,
  })
  try {
    while (job.state !== 'done') {
      if (job.state === 'error') throw new Error(job.error ?? '分轨失败')
      if (job.state === 'cancelled') throw new DOMException('cancelled', 'AbortError')
      onProgress(job.state, job.progress)
      await sleep(POLL_MS, signal)
      job = await request<JobStatus>(`/api/separate/${job.id}`, { signal })
    }
    onProgress('downloading', 1)
    const ctx = Tone.getContext().rawContext
    const stems = await Promise.all(
      STEM_IDS.filter((id) => job.stems.includes(id)).map(async (id) => {
        const res = await fetch(`/api/separate/${job.id}/${id}`, { signal })
        if (!res.ok) throw new Error(`下载「${STEM_LABELS[id]}」失败（HTTP ${res.status}）`)
        // 用播放端同一个 AudioContext 解码，采样率和播放端一致
        return { id, buffer: await ctx.decodeAudioData(await res.arrayBuffer()) }
      }),
    )
    return stems
  } finally {
    // 取消时通知后端停下；完成后结果已经在前端了，让后端释放内存
    void fetch(`/api/separate/${job.id}`, { method: 'DELETE' }).catch(() => {})
  }
}

/** 把几轨混成一轨（例如 鼓 + 贝斯 + 其他 = 伴奏） */
export function mixStems(buffers: AudioBuffer[]): AudioBuffer {
  const channels = Math.max(...buffers.map((b) => b.numberOfChannels))
  const length = Math.max(...buffers.map((b) => b.length))
  const out = new AudioBuffer({ numberOfChannels: channels, length, sampleRate: buffers[0].sampleRate })
  for (let c = 0; c < channels; c++) {
    const dst = out.getChannelData(c)
    for (const b of buffers) {
      const src = b.getChannelData(Math.min(c, b.numberOfChannels - 1))
      for (let i = 0; i < src.length; i++) dst[i] += src[i]
    }
  }
  return out
}
