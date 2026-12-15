/**
 * Kagami 工程文件（.kagami）：整个工程打成一个 ZIP。格式说明见 docs/project-format.md。
 *
 *   project.json                 工程描述（版本 2：多轨、片段、拍号变化、和弦、Flex……）
 *   audio/<sourceId>-<原文件名>    每个导入的原始音频，原样保存
 *   stems/<sourceId>-<轨名>.wav   分轨（16 位 WAV，可选）
 *
 * 也能打开版本 1（单个片段的旧工程），打开时转换成版本 2。
 */
import { strFromU8, strToU8, unzip, zip, type AsyncZippable, type Unzipped } from 'fflate'
import * as Tone from 'tone'
import { bufferToWav, decodeAudioFile } from '../audio/clip'
import type { FlexState } from '../audio/flex'
import { defaultPattern, type StepLevel } from '../audio/metronome'
import { STEM_IDS, STEM_LABELS, type StemId } from '../audio/stems'
import type { BeatAnalysis } from '../audio/tempo'
import type { TempoModel } from '../audio/tempoModel'
import { beatOf } from '../daw/grid'
import type { Session, UiState } from '../daw/sessionContext'
import { emptyDoc, STEM_COLORS, TRACK_COLORS } from '../daw/store'
import type { Doc, Source, Track } from '../daw/types'

export const PROJECT_EXT = '.kagami'
export const PROJECT_FORMAT = 'kagami-project'
export const PROJECT_VERSION = 2

type SavedUi = Pick<UiState, 'cycle' | 'cycleOn' | 'cycleId' | 'snap' | 'zoom'>

export interface ProjectManifestV2 {
  format: typeof PROJECT_FORMAT
  version: 2
  app: string
  savedAt: string
  doc: Doc
  /** 每个音频（source id）在 ZIP 里的路径：原始文件或分轨 WAV */
  audio: Record<string, string>
  ui: SavedUi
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

const safeName = (name: string) =>
  [...name.replace(/[/\\:*?"<>|]/g, '_')]
    .filter((c) => c.charCodeAt(0) >= 0x20)
    .join('')
    .slice(0, 160) || 'audio'

const zipAsync = (files: AsyncZippable) =>
  new Promise<Uint8Array>((resolve, reject) => zip(files, (err, data) => (err ? reject(err) : resolve(data))))
const unzipAsync = (data: Uint8Array) =>
  new Promise<Unzipped>((resolve, reject) => unzip(data, (err, files) => (err ? reject(err) : resolve(files))))

export const isProjectFile = (file: File) => file.name.toLowerCase().endsWith(PROJECT_EXT)

export function projectFileName(s: Session): string {
  const custom = s.doc.name?.trim()
  const g = Object.values(s.doc.groups)[0]
  const base = custom ? safeName(custom) : g ? safeName(g.name) : 'Kagami 工程'
  return `${base}${PROJECT_EXT}`
}

/** 一份音频在工程文件里的路径：原始文件原样保存，分轨存 16 位 WAV */
export function sourcePath(src: Source): string {
  return src.stem ? `stems/${src.id}-${src.stem}.wav` : `audio/${src.id}-${safeName(src.name)}`
}

/** 一份音频的内容；还没有数据（比如分轨还没算完）时是 null */
export function sourceBlob(s: Pick<Session, 'buffers' | 'files'>, src: Source): Blob | null {
  if (src.stem) {
    const buffer = s.buffers.get(src.id)
    return buffer ? bufferToWav(buffer) : null
  }
  return s.files.get(src.id) ?? null
}

export function projectManifest(s: Pick<Session, 'ui'>, doc: Doc, audio: Record<string, string>): ProjectManifestV2 {
  return {
    format: PROJECT_FORMAT,
    version: 2,
    app: 'Kagami Studio',
    savedAt: new Date().toISOString(),
    doc,
    audio,
    ui: { cycle: s.ui.cycle, cycleOn: s.ui.cycleOn, cycleId: s.ui.cycleId, snap: s.ui.snap, zoom: s.ui.zoom },
  }
}

export const stringifyManifest = (m: ProjectManifestV2) => JSON.stringify(m, replacer)

/** 保存：withStems = false 时去掉分轨（文件小很多，打开后可以重新分轨） */
export async function saveProject(s: Session, withStems = true): Promise<Blob> {
  let doc = s.doc
  if (!withStems) {
    const stemIds = new Set(Object.values(doc.sources).filter((x) => x.stem).map((x) => x.id))
    const hadStems = new Set(Object.values(doc.sources).filter((x) => x.stem).map((x) => x.groupId))
    doc = {
      ...doc,
      sources: Object.fromEntries(Object.entries(doc.sources).filter(([id]) => !stemIds.has(id))),
      tracks: doc.tracks
        .filter((t) => !stemIds.has(t.sourceId))
        // 分轨时主轨被静音了；不带分轨就把它打开
        .map((t) => (hadStems.has(doc.sources[t.sourceId]?.groupId ?? '') ? { ...t, mute: false } : t)),
    }
  }
  const files: AsyncZippable = {}
  const audio: Record<string, string> = {}
  for (const src of Object.values(doc.sources)) {
    const blob = sourceBlob(s, src)
    if (!blob) continue
    const path = sourcePath(src)
    files[path] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }]
    audio[src.id] = path
  }
  files['project.json'] = [strToU8(stringifyManifest(projectManifest(s, doc, audio))), { level: 6 }]
  const data = await zipAsync(files)
  return new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** 打开工程：整个替换当前工程（可以从版本 1 转换）。返回打开后的工程 */
export async function openProjectFile(s: Session, file: Blob & { name?: string }): Promise<Doc> {
  s.setStatus({ text: `正在打开${file.name ? `「${file.name}」` : '工程'}…`, busy: true })
  let files: Unzipped
  try {
    files = await unzipAsync(new Uint8Array(await file.arrayBuffer()))
  } catch {
    throw new Error('无法打开此文件：它不是有效的 Kagami 工程文件（.kagami）')
  }
  const raw = files['project.json']
  if (!raw) throw new Error('这不是 Kagami 工程文件：其中没有 project.json')
  const { doc, converted } = await applyProject(s, strFromU8(raw), files)
  s.setStatus({ text: `已打开${file.name ? `「${file.name}」` : '工程'}${converted ? '（旧版工程，已转换）' : ''}` })
  return doc
}

/** 把工程描述（project.json 的文字）和音频（按路径）装进会话，整个替换当前工程。全部解码成功才替换 */
export async function applyProject(s: Session, json: string, files: Unzipped): Promise<{ doc: Doc; converted: boolean }> {
  let m: unknown
  try {
    m = JSON.parse(json, reviver)
  } catch {
    throw new Error('工程文件损坏：project.json 不是有效的 JSON')
  }
  if (!isObj(m) || m.format !== PROJECT_FORMAT) throw new Error('这不是 Kagami 工程文件')
  if (typeof m.version !== 'number' || m.version > PROJECT_VERSION)
    throw new Error(`这个工程文件是更新版本的 Kagami Studio 保存的（格式版本 ${String(m.version)}），请先更新`)

  const loaded = m.version === 1 ? await fromV1(m, files) : await fromV2(m as unknown as ProjectManifestV2, files)
  s.addBuffers([...loaded.buffers])
  for (const [id, f] of loaded.files) s.addFile(id, f)
  s.dispatch({ type: 'load', doc: loaded.doc })
  s.setUi({ ...loaded.ui, selected: [], range: null, currentTrack: loaded.doc.tracks[0]?.id ?? null })
  return { doc: loaded.doc, converted: m.version === 1 }
}

interface Loaded {
  doc: Doc
  buffers: Map<string, AudioBuffer>
  files: Map<string, File>
  ui: Partial<SavedUi>
}

/**
 * 校验存下来的节拍器图案：一小节 = beatsPerBar × subdivision 步，每个值必须是 0..3。
 * 旧版本存过多小节图案（长度是整小节的整数倍），这里只取第一小节。
 * 返回 null 表示不合规，调用方用默认图案兜底。
 */
function cleanPattern(p: unknown, meter: { beatsPerBar: number; subdivision: number }): StepLevel[] | null {
  const barLen = Math.max(1, meter.beatsPerBar * meter.subdivision)
  if (!Array.isArray(p) || p.length < barLen || p.length % barLen !== 0) return null
  if (p.some((x) => x !== 0 && x !== 1 && x !== 2 && x !== 3)) return null
  return (p as StepLevel[]).slice(0, barLen)
}

/** 功能包参数：只收 { 功能id: { 参数名: 有限数字 } }，坏数据丢掉 */
function cleanFeatures(v: unknown): Record<string, Record<string, number>> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, Record<string, number>> = {}
  for (const [id, params] of Object.entries(v as Record<string, unknown>)) {
    if (!params || typeof params !== 'object' || Array.isArray(params)) continue
    const clean: Record<string, number> = {}
    for (const [k, val] of Object.entries(params as Record<string, unknown>)) {
      if (typeof val === 'number' && Number.isFinite(val)) clean[k] = val
    }
    out[id] = clean
  }
  return out
}

const need = (files: Unzipped, path: string) => {
  const data = files[path]
  if (!data) throw new Error(`工程文件不完整：缺少 ${path}`)
  return data
}

async function decodeWav(data: Uint8Array): Promise<AudioBuffer> {
  return Tone.getContext().rawContext.decodeAudioData(data.slice().buffer)
}

async function fromV2(m: ProjectManifestV2, files: Unzipped): Promise<Loaded> {
  const doc = m.doc
  if (!isObj(doc) || !Array.isArray(doc.tracks) || !isObj(doc.sources) || !isObj(doc.tempo)) throw new Error('工程文件损坏：工程描述不完整')
  const buffers = new Map<string, AudioBuffer>()
  const out = new Map<string, File>()
  for (const src of Object.values(doc.sources)) {
    const path = m.audio?.[src.id]
    if (!path) continue
    const data = need(files, path)
    if (src.stem) {
      buffers.set(src.id, await decodeWav(data))
    } else {
      const f = new File([data as Uint8Array<ArrayBuffer>], src.name)
      try {
        buffers.set(src.id, (await decodeAudioFile(f)).buffer)
      } catch {
        throw new Error(`工程里的音频「${src.name}」解码失败`)
      }
      out.set(src.id, f)
    }
  }
  // 早期版本 2 的「跟随」存的是标记绑定（没有 anchors），打开时去掉，重新打开 Flex 就会按新的方式绑定
  const groups = Object.fromEntries(
    Object.entries(doc.groups ?? {}).map(([id, g]) => [id, { ...g, follow: g.follow && Array.isArray(g.follow.anchors) ? g.follow : null }]),
  )
  const base = emptyDoc()
  const firstMeter = doc.meters?.[0] ?? base.meters[0]
  const pattern =
    cleanPattern(doc.pattern, { beatsPerBar: firstMeter.beatsPerBar, subdivision: doc.subdivision ?? base.subdivision }) ??
    defaultPattern({ beatsPerBar: firstMeter.beatsPerBar, beatUnit: doc.beatUnit ?? base.beatUnit, subdivision: doc.subdivision ?? base.subdivision })
  return {
    doc: {
      ...base,
      ...doc,
      name: doc.name ?? null,
      groups,
      tempo: cleanTempo(doc.tempo),
      // 早期工程没有 sound，用默认补上
      click: { ...base.click, ...(doc.click ?? {}) },
      features: cleanFeatures(doc.features),
      pattern,
    },
    buffers,
    files: out,
    ui: m.ui ?? {},
  }
}

/** 版本 1：一个片段 + 可选分轨，单一拍号 */
async function fromV1(m: Record<string, unknown>, files: Unzipped): Promise<Loaded> {
  const clip = m.clip as { name: string; path: string; type: string } | null
  const meter = m.meter as { beatsPerBar: number; beatUnit: number; subdivision: number }
  const tempo = m.tempo as TempoModel
  if (!isObj(meter) || !isObj(tempo)) throw new Error('工程文件损坏：缺少速度或拍号')
  const doc: Doc = {
    ...emptyDoc(),
    tempo,
    beatUnit: meter.beatUnit,
    meters: [{ bar: 0, beatsPerBar: meter.beatsPerBar }],
    subdivision: meter.subdivision,
    pattern:
      cleanPattern(m.pattern, meter) ??
      defaultPattern(meter),
  }
  const mixer = (isObj(m.mixer) ? m.mixer : {}) as { trackOn?: Record<string, boolean>; trackDb?: Record<string, number> }
  const on = mixer.trackOn ?? {}
  const db = mixer.trackDb ?? {}
  doc.click = { ...emptyDoc().click, volume: db.click ?? -6, mute: on.click === false }
  const buffers = new Map<string, AudioBuffer>()
  const out = new Map<string, File>()
  if (clip) {
    const f = new File([need(files, clip.path) as Uint8Array<ArrayBuffer>], clip.name, { type: clip.type })
    const decoded = await decodeAudioFile(f)
    const sid = 'n1'
    const gid = 'n2'
    buffers.set(sid, decoded.buffer)
    out.set(sid, f)
    const flex = m.flex as { on: boolean; state: FlexState | null } | undefined
    doc.sources[sid] = { id: sid, name: clip.name, groupId: gid, stem: null, duration: decoded.buffer.duration }
    const name = clip.name.replace(/\.[^.]+$/, '')
    doc.groups[gid] = {
      id: gid,
      name,
      fileSourceId: sid,
      flexOn: !!flex?.on,
      flex: flex?.state ?? null,
      follow: null,
      analysis: (m.analysis as BeatAnalysis | null) ?? null,
    }
    const start = beatOf(doc, 0)
    const tracks: Track[] = [
      {
        id: 'n3',
        name,
        color: TRACK_COLORS[0],
        sourceId: sid,
        regions: [{ id: 'n4', sourceId: sid, start, srcStart: 0, srcEnd: decoded.buffer.duration }],
        volume: db.mix ?? 0,
        pan: 0,
        mute: on.mix === false,
        solo: false,
      },
    ]
    let n = 5
    const stems = (m.stems as { id: StemId; path: string }[] | null) ?? []
    for (const st of stems.filter((x) => STEM_IDS.includes(x.id))) {
      const buffer = await decodeWav(need(files, st.path))
      const id = `n${n++}`
      buffers.set(id, buffer)
      doc.sources[id] = { id, name: `${name} - ${STEM_LABELS[st.id]}`, groupId: gid, stem: st.id, duration: buffer.duration }
      tracks.push({
        id: `n${n++}`,
        name: STEM_LABELS[st.id],
        color: STEM_COLORS[st.id],
        sourceId: id,
        regions: [{ id: `n${n++}`, sourceId: id, start, srcStart: 0, srcEnd: buffer.duration }],
        volume: db[st.id] ?? 0,
        pan: 0,
        mute: on[st.id] === false,
        solo: false,
      })
    }
    doc.tracks = tracks
    doc.nextId = n
  }
  return { doc, buffers, files: out, ui: {} }
}

/** 速度点坏了（不是数字、超出拍点范围、没排好序）就丢掉，速度本身不受影响 */
function cleanTempo(t: TempoModel): TempoModel {
  if (t.kind !== 'track' || t.nodes === undefined) return t
  const ok =
    Array.isArray(t.nodes) &&
    t.nodes.every((n, j, a) => isObj(n) && Number.isInteger(n.i) && n.i >= 0 && n.i < t.beats.length && Number.isFinite(n.bpm) && n.bpm > 0 && (j === 0 || a[j - 1].i <= n.i))
  return ok ? t : { ...t, nodes: undefined }
}
