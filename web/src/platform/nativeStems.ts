import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import * as Tone from 'tone'

import { encodeWav } from '../audio/clip'
import { STEM_LABELS, type StemId } from '../audio/stems'
import { idMaker, STEM_COLORS } from '../daw/store'
import type { Session } from '../daw/sessionContext'
import type { Group, Track } from '../daw/types'

/**
 * 端侧（平板本机）分轨。
 *
 * 和走网络的 `separate()` 是同一件事的两条实现：这里把混音写成 WAV 丢给
 * 原生 ONNX Runtime 插件，算完再把六个 stem 读回来当轨道。
 *
 * 为什么不经过 PC：实测平板 285 秒的歌约 7 分钟，虽然比 PC 后端（19 秒）慢很多，
 * 但不需要 PC 开机、不需要同一网络。
 */

interface OnnxBenchPlugin {
  separate(options: {
    inputPath: string
    outputDir: string
    modelPath: string
    threads?: number
  }): Promise<{ stems: string[]; totalMs: number }>
  cancel(): Promise<{ cancelled: boolean; reason?: string }>
  addListener(
    eventName: 'progress',
    listener: (data: { done: number; total: number }) => void,
  ): Promise<{ remove: () => void }>
  removeAllListeners(): Promise<void>
}

const OnnxBench = registerPlugin<OnnxBenchPlugin>('OnnxBench')

/** 模型文件名：和推到设备上的那个一致 */
export const NATIVE_MODEL_NAME = 'htdemucs6s_trunk.onnx'

/** 端侧分轨是否可用（需要原生插件 + 已安装的模型） */
export function isNativeSeparationAvailable(): boolean {
  if (!Capacitor.isNativePlatform()) return false
  const plugins = (Capacitor as unknown as { Plugins?: Record<string, unknown> }).Plugins
  return !!plugins?.OnnxBench
}

/** file:///data/user/0/.../x.wav → /data/user/0/.../x.wav（插件要绝对路径） */
function toAbsolutePath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//, ''))
}

/**
 * 外部目录里手动放的模型路径；没有就返回空字符串。
 *
 * 注意 getUri 本身也会在文件不存在时抛异常——不能只守着 stat。
 */
async function externalModelUri(): Promise<string> {
  try {
    const res = await Filesystem.getUri({ path: NATIVE_MODEL_NAME, directory: Directory.External })
    const info = await Filesystem.stat({ path: NATIVE_MODEL_NAME, directory: Directory.External })
    return typeof info.size === 'number' && info.size > 0 ? toAbsolutePath(res.uri) : ''
  } catch {
    return ''
  }
}

/** 输出目录里的 1_drums.wav → drums */
function stemIdOf(path: string): StemId | null {
  const name = path.split('/').pop() ?? ''
  const key = name.replace(/^\d+_/, '').replace(/\.wav$/, '')
  const order: StemId[] = ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano']
  return order.includes(key as StemId) ? (key as StemId) : null
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  // 分块转，避免 apply 的实参数量上限
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < buf.length; i += CHUNK) {
    binary += String.fromCharCode(...buf.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/** 把 file:// 的音频读成 AudioBuffer（走 Capacitor 的本地服务，避开 base64） */
async function readWav(uri: string): Promise<AudioBuffer> {
  const url = Capacitor.convertFileSrc(uri)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`读取分轨失败（HTTP ${res.status}）`)
  const data = await res.arrayBuffer()
  // 和 decodeAudioFile 一样用 Tone 的 AudioContext，保证采样率和播放端一致
  return await Tone.getContext().rawContext.decodeAudioData(data)
}

/**
 * 把音频统一到 44.1 kHz 立体声。
 *
 * htdemucs 是按 44.1 kHz 训练的，而 Android 的 AudioContext 通常是 48 kHz，
 * 直接送进去会被插件拒掉（「需要 44.1kHz」）。这里用 OfflineAudioContext
 * 重采样，顺便把单声道上混成双声道——分轨模型对立体声更稳。
 */
async function toModelRate(buffer: AudioBuffer): Promise<AudioBuffer> {
  if (buffer.sampleRate === 44100 && buffer.numberOfChannels >= 2) return buffer
  const frames = Math.max(1, Math.ceil(buffer.duration * 44100))
  const off = new OfflineAudioContext(2, frames, 44100)
  const src = off.createBufferSource()
  src.buffer = buffer
  src.connect(off.destination)   // 单声道会被 Web Audio 自动上混到左右
  src.start()
  return await off.startRendering()
}

/**
 * 用设备本机算力分轨，结果直接加成轨道。
 *
 * @returns 加进去的轨道数
 */
export async function separateNative(
  start: Session,
  g: Group,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<number> {
  const found = start.buffers.get(g.fileSourceId)
  if (!found) throw new Error('找不到这一组的原始音频')
  const buffer = await toModelRate(found)

  // —— 1. 混音写成 WAV ——
  const channels: Float32Array[] = []
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c))
  const wav = encodeWav(channels, buffer.sampleRate)
  const base64 = await blobToBase64(wav)

  const dir = 'native-stems'
  await Filesystem.writeFile({
    path: `${dir}/input.wav`,
    data: base64,
    directory: Directory.Data,
    recursive: true,
  })
  const inputUri = (
    await Filesystem.getUri({ path: `${dir}/input.wav`, directory: Directory.Data })
  ).uri

  // —— 2. 模型 ——
  // 模型已经打进 APK 的 assets 里，原生侧第一次运行会自动解到私有目录。
  // 外部目录若有一份（老版本手动 push 的）就优先用它，方便换模型调试。
  const externalModel = await externalModelUri()

  // —— 3. 调原生插件 ——
  const listener = await OnnxBench.addListener('progress', (d) => onProgress(d.done, d.total))
  const onAbort = () => void OnnxBench.cancel()
  signal.addEventListener('abort', onAbort, { once: true })

  let stems: string[]
  try {
    const res = await OnnxBench.separate({
      inputPath: toAbsolutePath(inputUri),
      outputDir: toAbsolutePath(`${inputUri.replace(/\/input\.wav$/, '/out')}`),
      // 空字符串表示「用内置的」，原生侧会从 assets 解出来
      modelPath: externalModel,
      threads: 4,
    })
    stems = res.stems
  } finally {
    signal.removeEventListener('abort', onAbort)
    await listener.remove()
  }

  if (signal.aborted) throw new DOMException('已取消', 'AbortError')

  // —— 4. 读回六个 stem ——
  const decoded: { id: StemId; buffer: AudioBuffer }[] = []
  for (const path of stems) {
    const id = stemIdOf(path)
    if (!id) continue
    const uri = `file://${path}`
    decoded.push({ id, buffer: await readWav(uri) })
  }
  if (decoded.length === 0) throw new Error('本机分轨没有产出任何轨道')

  // —— 5. 加成轨道（和走网络的分轨保持一致的工程结构）——
  const s = start.latest()
  const doc = s.doc
  const ids = idMaker(doc)
  const oldStemSources = new Set(
    Object.values(doc.sources)
      .filter((x) => x.groupId === g.id && x.stem)
      .map((x) => x.id),
  )
  const sources = Object.fromEntries(
    Object.entries(doc.sources).filter(([id]) => !oldStemSources.has(id)),
  )
  let tracks: Track[] = doc.tracks.filter((t) => !oldStemSources.has(t.sourceId))
  const mainTrack = tracks.find((t) => t.sourceId === g.fileSourceId)
  const template = mainTrack?.regions.filter((r) => r.sourceId === g.fileSourceId) ?? []

  const added: Track[] = []
  const entries: [string, AudioBuffer][] = []
  for (const stem of decoded) {
    const sid = ids.next()
    sources[sid] = {
      id: sid,
      name: `${g.name} - ${STEM_LABELS[stem.id]}`,
      groupId: g.id,
      stem: stem.id,
      duration: stem.buffer.duration,
    }
    entries.push([sid, stem.buffer])
    added.push({
      id: ids.next(),
      name: STEM_LABELS[stem.id],
      color: STEM_COLORS[stem.id] ?? '#888',
      sourceId: sid,
      regions: template.map((r) => ({
        ...r,
        id: ids.next(),
        sourceId: sid,
        srcEnd: Math.min(r.srcEnd, stem.buffer.duration),
      })),
      volume: 0,
      pan: 0,
      mute: false,
      solo: false,
    } as Track)
  }
  s.addBuffers(entries)
  const at = mainTrack ? tracks.indexOf(mainTrack) + 1 : tracks.length
  tracks = tracks.map((t) => (t === mainTrack ? { ...t, mute: true } : t))
  tracks.splice(at, 0, ...added)
  s.dispatch({ type: 'patch', patch: { sources, tracks, ...ids.patch() } })
  s.setStatus({
    text: `本机分轨完成：${decoded.map((x) => STEM_LABELS[x.id]).join(' / ')}（主轨已静音）`,
  })
  return added.length
}
