/**
 * Kagami 工程文件（.kagami）：把整个工程打成一个文件，可以导出、再导入接着做。格式说明见 docs/project-format.md。
 *
 * 一个 .kagami 文件就是一个 ZIP：
 *   project.json        工程描述（速度、拍号、节拍器图案、分析结果、Flex、调音台……）
 *   audio/<原文件名>     导入的原始音频，原样保存（不重新编码，不损失音质）
 *   stems/<轨名>.wav     分轨结果（16 位 WAV，可选；不带的话导入后可以重新分轨）
 */
import { strFromU8, strToU8, unzip, zip, type AsyncZippable, type Unzipped } from 'fflate'
import type { AudioClip } from '../audio/clip'
import { bufferToWav, decodeAudioFile } from '../audio/clip'
import type { FlexState } from '../audio/flex'
import { defaultPattern, type Meter, type StepLevel } from '../audio/metronome'
import { STEM_IDS, type Stem, type StemId } from '../audio/stems'
import type { BeatAnalysis } from '../audio/tempo'
import type { TempoModel } from '../audio/tempoModel'
import * as Tone from 'tone'

export const PROJECT_EXT = '.kagami'
export const PROJECT_FORMAT = 'kagami-project'
/** 格式版本：只在不兼容的改动时加 1；新增可选字段不用改版本 */
export const PROJECT_VERSION = 1

/** 用平均速度替代之前的状态，撤销时恢复；applied 是替代时设的项目速度 */
export interface BeforeAverage {
  model: TempoModel
  meter: Meter
  flex: FlexState | null
  flexOn: boolean
  applied: TempoModel
}

/** 工程里需要保存的全部状态 */
export interface ProjectState {
  model: TempoModel
  meter: Meter
  pattern: StepLevel[]
  clip: AudioClip | null
  analysis: BeatAnalysis | null
  flexOn: boolean
  flex: FlexState | null
  beforeAverage: BeforeAverage | null
  stems: Stem[] | null
  trackOn: Record<string, boolean>
  trackDb: Record<string, number>
}

/** project.json 的结构 */
export interface ProjectManifest {
  format: typeof PROJECT_FORMAT
  version: number
  app: string
  savedAt: string
  clip: {
    name: string
    path: string
    type: string
    duration: number
    sampleRate: number
    channels: number
  } | null
  tempo: TempoModel
  meter: Meter
  pattern: StepLevel[]
  analysis: BeatAnalysis | null
  flex: { on: boolean; state: FlexState | null }
  beforeAverage: BeforeAverage | null
  stems: { id: StemId; path: string }[] | null
  mixer: { trackOn: Record<string, boolean>; trackDb: Record<string, number> }
}

// JSON 不能表示 Infinity（手动加的 Flex 标记强度是 Infinity），写成 {"$num": "Infinity"}
const replacer = (_: string, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? { $num: String(v) } : v)
const reviver = (_: string, v: unknown) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const keys = Object.keys(v)
    if (keys.length === 1 && keys[0] === '$num') return Number((v as { $num: string }).$num)
  }
  return v
}

/** ZIP 里的文件名不能有路径分隔符等奇怪字符 */
const safeName = (name: string) =>
  [...name.replace(/[/\\:*?"<>|]/g, '_')]
    .filter((c) => c.charCodeAt(0) >= 0x20)
    .join('')
    .slice(0, 180) || 'audio'

const zipAsync = (files: AsyncZippable) =>
  new Promise<Uint8Array>((resolve, reject) => zip(files, (err, data) => (err ? reject(err) : resolve(data))))
const unzipAsync = (data: Uint8Array) =>
  new Promise<Unzipped>((resolve, reject) => unzip(data, (err, files) => (err ? reject(err) : resolve(files))))

/** 工程 → .kagami 文件（Blob）。withStems = false 时不带分轨，文件小很多 */
export async function exportProject(state: ProjectState, withStems = true): Promise<Blob> {
  const files: AsyncZippable = {}
  let clip: ProjectManifest['clip'] = null
  if (state.clip) {
    const path = `audio/${safeName(state.clip.name)}`
    // 音频本身已经压缩过（或是 WAV），不再压缩，打包更快
    files[path] = [new Uint8Array(await state.clip.file.arrayBuffer()), { level: 0 }]
    const b = state.clip.buffer
    clip = {
      name: state.clip.name,
      path,
      type: state.clip.file.type,
      duration: b.duration,
      sampleRate: b.sampleRate,
      channels: b.numberOfChannels,
    }
  }
  let stems: ProjectManifest['stems'] = null
  if (withStems && state.stems?.length) {
    stems = []
    for (const s of state.stems) {
      const path = `stems/${s.id}.wav`
      files[path] = [new Uint8Array(await bufferToWav(s.buffer).arrayBuffer()), { level: 0 }]
      stems.push({ id: s.id, path })
    }
  }
  const manifest: ProjectManifest = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    app: 'Kagami Studio',
    savedAt: new Date().toISOString(),
    clip,
    tempo: state.model,
    meter: state.meter,
    pattern: state.pattern,
    analysis: state.analysis,
    flex: { on: state.flexOn, state: state.flex },
    beforeAverage: state.beforeAverage,
    stems,
    // 没带分轨时，调音台里分轨的开关和音量也不用存
    mixer: stems
      ? { trackOn: state.trackOn, trackDb: state.trackDb }
      : {
          trackOn: pick(state.trackOn, ['click', 'mix']),
          trackDb: pick(state.trackDb, ['click', 'mix']),
        },
  }
  if (!stems) manifest.mixer.trackOn.mix = true
  files['project.json'] = [strToU8(JSON.stringify(manifest, replacer, 2)), { level: 6 }]
  const data = await zipAsync(files)
  return new Blob([data as Uint8Array<ArrayBuffer>], {
    type: 'application/zip',
  })
}

const pick = <T>(obj: Record<string, T>, keys: string[]) => Object.fromEntries(Object.entries(obj).filter(([k]) => keys.includes(k)))

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** 检查 project.json，不对就抛出能直接给用户看的错误 */
function checkManifest(m: unknown): asserts m is ProjectManifest {
  if (!isObj(m) || m.format !== PROJECT_FORMAT) throw new Error('这不是 Kagami 工程文件')
  if (typeof m.version !== 'number' || m.version > PROJECT_VERSION)
    throw new Error(`这个工程文件是更新版本的 Kagami Studio 保存的（格式版本 ${String(m.version)}），请先更新`)
  const meter = m.meter
  if (!isObj(meter) || ![meter.beatsPerBar, meter.beatUnit, meter.subdivision].every((n) => typeof n === 'number' && n > 0))
    throw new Error('工程文件损坏：拍号不对')
  const tempo = m.tempo
  if (!isObj(tempo) || (tempo.kind !== 'fixed' && tempo.kind !== 'track')) throw new Error('工程文件损坏：项目速度不对')
  if (tempo.kind === 'track' && (!Array.isArray(tempo.beats) || tempo.beats.length < 2)) throw new Error('工程文件损坏：速度轨道不对')
}

/** .kagami 文件 → 工程状态 */
export async function importProject(file: Blob): Promise<ProjectState> {
  let files: Unzipped
  try {
    files = await unzipAsync(new Uint8Array(await file.arrayBuffer()))
  } catch {
    throw new Error('打不开这个文件：它不是有效的 Kagami 工程文件（.kagami）')
  }
  const raw = files['project.json']
  if (!raw) throw new Error('这不是 Kagami 工程文件：里面没有 project.json')
  let manifest: unknown
  try {
    manifest = JSON.parse(strFromU8(raw), reviver)
  } catch {
    throw new Error('工程文件损坏：project.json 不是有效的 JSON')
  }
  checkManifest(manifest)
  const m = manifest

  const need = (path: string) => {
    const data = files[path]
    if (!data) throw new Error(`工程文件不完整：缺少 ${path}`)
    return data
  }

  let clip: AudioClip | null = null
  if (m.clip) {
    const data = need(m.clip.path)
    try {
      clip = await decodeAudioFile(
        new File([data as Uint8Array<ArrayBuffer>], m.clip.name, {
          type: m.clip.type,
        }),
      )
    } catch {
      throw new Error(`工程里的音频「${m.clip.name}」解码失败`)
    }
  }

  let stems: Stem[] | null = null
  if (clip && m.stems?.length) {
    const ctx = Tone.getContext().rawContext
    stems = await Promise.all(
      m.stems
        .filter((s) => (STEM_IDS as readonly string[]).includes(s.id))
        .sort((a, b) => STEM_IDS.indexOf(a.id) - STEM_IDS.indexOf(b.id))
        .map(async (s) => {
          const data = need(s.path)
          // decodeAudioData 会占用传进去的 ArrayBuffer，复制一份
          return {
            id: s.id,
            buffer: await ctx.decodeAudioData(data.slice().buffer),
          }
        }),
    )
  }

  const pattern =
    Array.isArray(m.pattern) && m.pattern.length === m.meter.beatsPerBar * m.meter.subdivision
      ? (m.pattern.map((v) => (v === 0 || v === 1 || v === 2 || v === 3 ? v : 2)) as StepLevel[])
      : defaultPattern(m.meter)

  // 撤销「用平均速度替代」靠的是同一个对象：如果保存时项目速度就是替代后的速度，导入后也让它们是同一个对象
  let beforeAverage = clip ? (m.beforeAverage ?? null) : null
  if (beforeAverage && JSON.stringify(beforeAverage.applied) === JSON.stringify(m.tempo))
    beforeAverage = { ...beforeAverage, applied: m.tempo }

  const trackOn = {
    click: true,
    mix: true,
    ...(isObj(m.mixer) && isObj(m.mixer.trackOn) ? m.mixer.trackOn : {}),
  }
  const trackDb = isObj(m.mixer) && isObj(m.mixer.trackDb) ? m.mixer.trackDb : {}

  return {
    model: m.tempo,
    meter: m.meter,
    pattern,
    clip,
    analysis: clip ? (m.analysis ?? null) : null,
    flexOn: !!clip && !!m.flex?.on,
    flex: clip ? (m.flex?.state ?? null) : null,
    beforeAverage,
    stems,
    trackOn: stems ? trackOn : { ...pick(trackOn, ['click', 'mix']), mix: true },
    trackDb: stems ? trackDb : pick(trackDb, ['click', 'mix']),
  }
}

/** 默认文件名：用音频的名字（去掉扩展名） */
export function projectFileName(clip: AudioClip | null): string {
  const base = clip ? clip.name.replace(/\.[^.]+$/, '') : 'Kagami 工程'
  return `${base}${PROJECT_EXT}`
}

export const isProjectFile = (file: File) => file.name.toLowerCase().endsWith(PROJECT_EXT)
