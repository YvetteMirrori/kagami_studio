/**
 * 工程操作：导入、分轨、速度分析与手动调整、和弦分析、Flex、片段编辑。
 * 都是"读当前状态 → 算出新状态 → dispatch 一步（可撤销）"。
 */
import * as Tone from 'tone'
import { analyzeOnBackend } from '../audio/api'
import { decodeAudioFile } from '../audio/clip'
import { createFlex, detectOnsets, dstToSrc as srcFromDst, settle, srcToDst, type FlexMarker, type FlexState } from '../audio/flex'
import { defaultPattern } from '../audio/metronome'
import { separateStems, mixStems, STEM_LABELS, type SeparationModel, type SeparationPhase } from '../audio/stems'
import { analyzeBeats, type BeatAnalysis } from '../audio/tempo'
import { buildTrack, fixedBeatSeconds, type TempoModel } from '../audio/tempoModel'
import { barAtBeat, barStart, beatOf, timeOf } from './grid'
import { clearRange, copyRange, paste, placement, rippleDelete, splitRegion, type Ctx } from './regions'
import { effectiveFlex, idMaker, STEM_COLORS, TRACK_COLORS } from './store'
import type { Session } from './sessionContext'
import type { ChordSegment, Doc, Group, KeyInfo, MeterChange, Region, Track } from './types'

const say = (s: Session, text: string, opts: { error?: boolean; busy?: boolean } = {}) => s.setStatus({ text, ...opts })

/** 选中第 from–to 小节（从 1 起算，含 to），跨所有轨 */
export function selectBars(s: Session, from: number, to: number): void {
  const a = Math.min(from, to)
  const b = Math.max(from, to)
  s.setUi({ range: { start: barStart(s.doc.meters, a - 1), end: barStart(s.doc.meters, b), trackIds: s.doc.tracks.map((t) => t.id) }, selected: [] })
}

/* ============================== 导入 ============================== */

export async function importAudio(s: Session, file: File): Promise<void> {
  say(s, `正在导入「${file.name}」…`, { busy: true })
  const clip = await decodeAudioFile(file)
  const doc = s.doc
  const ids = idMaker(doc)
  const sourceId = ids.next()
  const groupId = ids.next()
  const trackId = ids.next()
  const region: Region = { id: ids.next(), sourceId, start: beatOf(doc, 0), srcStart: 0, srcEnd: clip.buffer.duration }
  const track: Track = {
    id: trackId,
    name: file.name.replace(/\.[^.]+$/, ''),
    color: TRACK_COLORS[Object.keys(doc.groups).length % TRACK_COLORS.length],
    sourceId,
    regions: [region],
    volume: 0,
    pan: 0,
    mute: false,
    solo: false,
  }
  s.addBuffers([[sourceId, clip.buffer]])
  s.addFile(sourceId, file)
  s.dispatch({
    type: 'patch',
    patch: {
      sources: { ...doc.sources, [sourceId]: { id: sourceId, name: file.name, groupId, stem: null, duration: clip.buffer.duration } },
      groups: {
        ...doc.groups,
        [groupId]: { id: groupId, name: track.name, fileSourceId: sourceId, flexOn: false, flex: null, follow: null, analysis: null },
      },
      tracks: [...doc.tracks, track],
      ...ids.patch(),
    },
  })
  s.setUi({ currentTrack: trackId, selected: [region.id] })
  say(s, `已导入「${file.name}」（${clip.buffer.duration.toFixed(1)} 秒）`)
}

/** 当前轨所在的组（没有当前轨时用第一组） */
export function currentGroup(s: Session): Group | null {
  const t = s.doc.tracks.find((x) => x.id === s.ui.currentTrack) ?? s.doc.tracks[0]
  if (!t) return null
  return s.doc.groups[s.doc.sources[t.sourceId]?.groupId ?? ''] ?? null
}

/** 组里放原始文件的那条轨上、最早的片段：用它把原始音频的时间换算到时间线上 */
function homeRegion(doc: Doc, g: Group): Region | null {
  let best: Region | null = null
  for (const t of doc.tracks) for (const r of t.regions) if (r.sourceId === g.fileSourceId && (!best || r.start < best.start)) best = r
  return best
}

/** 原始音频的时间 → 时间线上的秒（按这一组的主片段，不在片段里的部分往两边延伸） */
function srcToTimeline(s: Session, g: Group, times: number[]): number[] {
  const r = homeRegion(s.doc, g)
  if (!r) return times
  const p = placement(s.ctx, r)
  const pts = s.pointsOf(g.id)
  return times.map((t) => p.t0 + (pts ? srcToDst(pts, t) : t) - p.o0)
}

/* ============================== 分轨 ============================== */

export async function separate(s: Session, g: Group, model: SeparationModel, signal: AbortSignal, onProgress: (phase: SeparationPhase, value: number) => void) {
  const buffer = s.buffers.get(g.fileSourceId)
  if (!buffer) throw new Error('找不到这一组的原始音频')
  const stems = await separateStems(buffer, model, onProgress, signal)
  const doc = s.doc
  const ids = idMaker(doc)
  // 旧的分轨（重新分轨时）先去掉
  const oldStemSources = new Set(Object.values(doc.sources).filter((x) => x.groupId === g.id && x.stem).map((x) => x.id))
  const sources = Object.fromEntries(Object.entries(doc.sources).filter(([id]) => !oldStemSources.has(id)))
  let tracks = doc.tracks.filter((t) => !oldStemSources.has(t.sourceId))
  const mainTrack = tracks.find((t) => t.sourceId === g.fileSourceId)
  // 分轨的片段照着主轨的片段（主轨剪辑过的话，分轨也是同样的剪辑）
  const template = mainTrack?.regions.filter((r) => r.sourceId === g.fileSourceId) ?? []
  const added: Track[] = []
  const entries: [string, AudioBuffer][] = []
  for (const stem of stems) {
    const sid = ids.next()
    sources[sid] = { id: sid, name: `${g.name} - ${STEM_LABELS[stem.id]}`, groupId: g.id, stem: stem.id, duration: stem.buffer.duration }
    entries.push([sid, stem.buffer])
    added.push({
      id: ids.next(),
      name: STEM_LABELS[stem.id],
      color: STEM_COLORS[stem.id] ?? '#888',
      sourceId: sid,
      regions: template.map((r) => ({ ...r, id: ids.next(), sourceId: sid, srcEnd: Math.min(r.srcEnd, stem.buffer.duration) })),
      volume: 0,
      pan: 0,
      mute: false,
      solo: false,
    })
  }
  s.addBuffers(entries)
  // 分完默认听分轨：主轨静音，分轨放在主轨下面
  const at = mainTrack ? tracks.indexOf(mainTrack) + 1 : tracks.length
  tracks = tracks.map((t) => (t === mainTrack ? { ...t, mute: true } : t))
  tracks.splice(at, 0, ...added)
  s.dispatch({ type: 'patch', patch: { sources, tracks, ...ids.patch() } })
  say(s, `分轨完成：${stems.map((x) => STEM_LABELS[x.id]).join(' / ')}（主轨已静音）`)
}

/* ============================== 速度 ============================== */

export async function analyzeTempo(s: Session, g: Group, signal?: AbortSignal): Promise<BeatAnalysis> {
  const buffer = s.buffers.get(g.fileSourceId)
  if (!buffer) throw new Error('找不到这一组的原始音频')
  say(s, '正在识别速度（Beat This!）…', { busy: true })
  const analysis = await analyzeBeats(buffer, signal)
  s.dispatch({ type: 'group', id: g.id, patch: { analysis } })
  say(s, `速度识别完成：${analysis.beats.length} 拍，用时 ${analysis.elapsed.toFixed(1)} 秒`)
  return analysis
}

/** 把识别出的拍点应用为项目速度（速度轨道）；factor 修正 ×2 / ÷2；拍号按识别结果 */
export function applyDetectedTempo(s: Session, g: Group, factor: number, setMeter = true): void {
  if (!g.analysis) return
  const a = g.analysis
  const mapped: BeatAnalysis = { ...a, beats: srcToTimeline(s, g, a.beats), downbeats: srcToTimeline(s, g, a.downbeats) }
  const built = buildTrack(mapped, factor, g.name)
  if (!built) {
    say(s, '拍点太少，没法生成速度轨道', { error: true })
    return
  }
  setTempo(s, built.model, setMeter && built.beatsPerBar ? [{ bar: 0, beatsPerBar: built.beatsPerBar }] : undefined)
  say(s, `项目速度已跟随「${g.name}」${built.beatsPerBar ? `，拍号 ${built.beatsPerBar}/${s.doc.beatUnit}` : ''}`)
}

/** 改项目速度（片段保持在原来的时间位置）；meters 给了就同时改拍号 */
export function setTempo(s: Session, tempo: TempoModel, meters?: MeterChange[], beatUnit?: number): void {
  if (meters) {
    const pattern = defaultPattern({ beatsPerBar: meters[0].beatsPerBar, beatUnit: beatUnit ?? s.doc.beatUnit, subdivision: s.doc.subdivision })
    s.dispatch({ type: 'tempo', tempo, beatUnit, after: () => ({ meters, pattern }) })
  } else {
    s.dispatch({ type: 'tempo', tempo, beatUnit })
  }
}

/** 项目平均速度（BPM，四分音符计） */
export function averageBpm(doc: Doc): number {
  if (doc.tempo.kind === 'fixed') return doc.tempo.bpm
  return (doc.tempo.average * 4) / doc.beatUnit
}

/** 速度 ×2 / ÷2（固定速度改 BPM；速度轨道插中点 / 隔拍取） */
export function scaleTempo(s: Session, factor: 2 | 0.5): void {
  const t = s.doc.tempo
  if (t.kind === 'fixed') {
    setTempo(s, { ...t, bpm: Math.round(t.bpm * factor * 100) / 100 })
    return
  }
  let beats: number[]
  let anchor = t.anchor
  if (factor === 2) {
    beats = t.beats.flatMap((b, i) => (i + 1 < t.beats.length ? [b, (b + t.beats[i + 1]) / 2] : [b]))
    anchor *= 2
  } else {
    beats = t.beats.filter((_, i) => (i - t.anchor) % 2 === 0)
    anchor = Math.floor(t.anchor / 2)
  }
  if (beats.length < 2) return
  setTempo(s, { ...t, beats, anchor, average: t.average * factor })
}

/** 整个网格挪 n 拍（让小节线对上真正的强拍） */
export function shiftGrid(s: Session, n: number): void {
  const t = s.doc.tempo
  if (t.kind === 'fixed') {
    const step = fixedBeatSeconds(t.bpm, { beatsPerBar: 4, beatUnit: s.doc.beatUnit, subdivision: 1 })
    setTempo(s, { ...t, offset: (t.offset ?? 0) + n * step })
  } else {
    const anchor = Math.min(t.beats.length - 1, Math.max(0, t.anchor + n))
    setTempo(s, { ...t, anchor })
  }
}

/** 把时间 t 附近的那一拍设为小节首拍（网格挪最少的拍数） */
export function setDownbeatAt(s: Session, t: number): void {
  const beat = Math.round(beatOf(s.doc, t))
  const { inBar, beatsPerBar } = barAtBeat(s.doc.meters, beat)
  const k = Math.round(inBar)
  if (k === 0) return
  shiftGrid(s, k <= beatsPerBar / 2 ? k : k - beatsPerBar)
}

/** 固定速度 → 速度轨道（覆盖整个工程），之后可以一拍一拍地调 */
export function toTempoTrack(s: Session): void {
  const doc = s.doc
  if (doc.tempo.kind === 'track') return
  const end = Math.max(30, ...doc.tracks.flatMap((t) => t.regions.map((r) => placement(s.ctx, r).t1))) + 4
  const first = Math.floor(beatOf(doc, 0)) - 1
  const last = Math.ceil(beatOf(doc, end))
  const beats: number[] = []
  for (let n = first; n <= last; n++) beats.push(timeOf(doc, n))
  setTempo(s, { kind: 'track', beats, anchor: -first, average: (60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0]), source: '手动' })
}

/** 速度轨道 → 固定速度（用平均速度，第 1 小节位置不变） */
export function toFixedTempo(s: Session, round = false): void {
  const t = s.doc.tempo
  if (t.kind === 'fixed') return
  const bpm = averageBpm(s.doc)
  setTempo(s, { kind: 'fixed', bpm: round ? Math.round(bpm) : Math.round(bpm * 100) / 100, offset: t.beats[t.anchor] })
}

/** 速度轨道上拖一拍（第 index 个拍点）到时间 time；夹在相邻两拍之间 */
export function moveBeat(s: Session, index: number, time: number, coalesce?: string): void {
  const t = s.doc.tempo
  if (t.kind !== 'track') return
  const lo = index > 0 ? t.beats[index - 1] + 0.05 : -Infinity
  const hi = index < t.beats.length - 1 ? t.beats[index + 1] - 0.05 : Infinity
  const beats = t.beats.slice()
  beats[index] = Math.min(hi, Math.max(lo, time))
  s.dispatch({ type: 'tempo', tempo: { ...t, beats }, coalesce })
}

export function deleteBeat(s: Session, index: number): void {
  const t = s.doc.tempo
  if (t.kind !== 'track' || t.beats.length <= 3) return
  const beats = t.beats.filter((_, i) => i !== index)
  setTempo(s, { ...t, beats, anchor: index < t.anchor ? t.anchor - 1 : t.anchor })
}

export function insertBeat(s: Session, time: number): void {
  const t = s.doc.tempo
  if (t.kind !== 'track') return
  const i = t.beats.findIndex((b) => b > time)
  if (i <= 0) return
  if (time - t.beats[i - 1] < 0.08 || t.beats[i] - time < 0.08) return
  const beats = [...t.beats.slice(0, i), time, ...t.beats.slice(i)]
  setTempo(s, { ...t, beats, anchor: i <= t.anchor ? t.anchor + 1 : t.anchor })
}

/** 拍号变化：在第 bar 小节（0 起算）设成每小节 beatsPerBar 拍；和前一段一样就删掉这个变化点 */
export function setMeterAt(s: Session, bar: number, beatsPerBar: number): void {
  const meters = s.doc.meters.filter((m) => m.bar !== bar)
  meters.push({ bar, beatsPerBar })
  meters.sort((a, b) => a.bar - b.bar)
  const cleaned = meters.filter((m, i) => i === 0 || m.beatsPerBar !== meters[i - 1].beatsPerBar)
  cleaned[0] = { ...cleaned[0], bar: 0 }
  const patch: Partial<Doc> = { meters: cleaned }
  if (cleaned[0].beatsPerBar !== s.doc.meters[0].beatsPerBar)
    patch.pattern = defaultPattern({ beatsPerBar: cleaned[0].beatsPerBar, beatUnit: s.doc.beatUnit, subdivision: s.doc.subdivision })
  s.dispatch({ type: 'patch', patch })
}

export function removeMeterAt(s: Session, bar: number): void {
  if (bar === 0) return
  s.dispatch({ type: 'patch', patch: { meters: s.doc.meters.filter((m) => m.bar !== bar) } })
}

/**
 * 用平均速度替代：项目速度改成固定的平均速度，这一组的每一拍用 Flex 拉到这个网格上，
 * 并且打开"跟随速度"：之后改 BPM，音频跟着变速（不变调）。片段回到原始音频的自然位置。
 */
export function alignToGrid(s: Session, g: Group, factor: number, round: boolean): void {
  if (!g.analysis) return
  const built = buildTrack(g.analysis, factor, g.name)
  if (!built || built.model.kind !== 'track') return
  const { beats, anchor, average } = built.model
  const bpm = round ? Math.round((average * 4) / s.doc.beatUnit) : Math.round(((average * 4) / s.doc.beatUnit) * 10) / 10
  // 第一个小节首拍留在原位（原始音频的时间），之后每拍按固定间隔
  const offset = beats[anchor]
  const step = fixedBeatSeconds(bpm, { beatsPerBar: 4, beatUnit: s.doc.beatUnit, subdivision: 1 })
  const duration = s.doc.sources[g.fileSourceId]?.duration ?? 0
  const markers: FlexMarker[] = []
  const follow: Record<number, number> = {}
  beats.forEach((src, i) => {
    const dst = offset + (i - anchor) * step
    if (src <= 0.02 || src >= duration - 0.02 || dst <= 0.02) return
    markers.push({ id: i, src, dst, strength: 1 })
    follow[i] = i - anchor
  })
  const flex: FlexState = { markers: settle(markers), threshold: 0 }
  const tempo: TempoModel = { kind: 'fixed', bpm, offset }
  const originBeat = beatOf({ ...s.doc, tempo }, 0)
  const groups = { ...s.doc.groups, [g.id]: { ...g, flex, flexOn: true, follow: { originBeat, beats: follow } } }
  // 这一组的片段：按原始音频的自然位置放（原始 0 秒 = originBeat）
  const meters = built.beatsPerBar ? [{ bar: 0, beatsPerBar: built.beatsPerBar }] : s.doc.meters
  const last = flex.markers.at(-1)
  const map = [{ src: 0, dst: 0 }, ...flex.markers, { src: duration, dst: (last?.dst ?? 0) + duration - (last?.src ?? 0) }]
  s.dispatch({
    type: 'tempo',
    tempo,
    groups,
    after: (d) => ({
      meters,
      pattern: built.beatsPerBar
        ? defaultPattern({ beatsPerBar: built.beatsPerBar, beatUnit: d.beatUnit, subdivision: d.subdivision })
        : d.pattern,
      tracks: d.tracks.map((t) => ({
        ...t,
        regions: t.regions.map((r) => (d.sources[r.sourceId]?.groupId === g.id ? { ...r, start: beatOf(d, srcToDst(map, r.srcStart)) } : r)),
      })),
    }),
  })
  say(s, `已用平均速度 ${bpm} BPM 对齐：「${g.name}」的每一拍拉到网格上，之后改速度音频会跟着变速`)
}

/* ============================== Flex ============================== */

export async function detectFlex(s: Session, g: Group): Promise<void> {
  const buffer = s.buffers.get(g.fileSourceId)
  if (!buffer) return
  say(s, '正在检测瞬变…', { busy: true })
  const onsets = await detectOnsets(buffer)
  const flex = createFlex(onsets, buffer.duration)
  s.dispatch({ type: 'group', id: g.id, patch: { flex, flexOn: true, follow: null } })
  say(s, `检测到 ${flex.markers.length} 个瞬变`)
}

/** 量化：把起作用的标记往最近的网格点（按时间线位置）挪 */
export function quantizeFlex(s: Session, g: Group, perBeat: number, amount: number): void {
  if (!g.flex) return
  const r = homeRegion(s.doc, g)
  if (!r) return
  const p = placement({ ...s.ctx, points: () => null }, r)
  const home = p.t0 - r.srcStart // 原始音频 0 秒在时间线上的位置（不带 Flex）
  const active = g.flex.markers.filter((m) => m.strength >= 0 && (m.strength >= g.flex!.threshold || Math.abs(m.dst - m.src) > 1e-4))
  const taken = new Map<number, number>()
  const target = new Map<number, number>()
  for (const m of active) {
    const beat = beatOf(s.doc, home + m.src)
    const slot = Math.round(beat * perBeat)
    const gt = timeOf(s.doc, slot / perBeat) - home
    const d = Math.abs(gt - m.src)
    const prev = taken.get(slot)
    if (prev !== undefined && Math.abs(target.get(prev)! - m.src) <= d) continue
    if (prev !== undefined) target.delete(prev)
    taken.set(slot, m.id)
    target.set(m.id, m.src + (gt - m.src) * amount)
  }
  const markers = settle(g.flex.markers.map((m) => (target.has(m.id) ? { ...m, dst: target.get(m.id)! } : m)))
  s.dispatch({ type: 'group', id: g.id, patch: { flex: { ...g.flex, markers }, flexOn: true, follow: null } })
}

/** Flex 跟随项目速度：打开时把每个起作用的标记绑定到它现在所在的拍上；关掉时保持现在的位置 */
export function setFollow(s: Session, g: Group, on: boolean): void {
  if (!g.flex) return
  if (!on) {
    const flex = effectiveFlexOf(s, g) ?? g.flex
    s.dispatch({ type: 'group', id: g.id, patch: { flex, follow: null } })
    return
  }
  const r = homeRegion(s.doc, g)
  if (!r) return
  const p = placement(s.ctx, r)
  const home = p.t0 - p.o0 // Flex 之后的 0 秒在时间线上的位置
  const beats: Record<number, number> = {}
  for (const m of g.flex.markers) if (m.strength >= 0 && (m.strength >= g.flex.threshold || Math.abs(m.dst - m.src) > 1e-4)) beats[m.id] = beatOf(s.doc, home + m.dst)
  s.dispatch({ type: 'group', id: g.id, patch: { follow: { originBeat: beatOf(s.doc, home), beats }, flexOn: true } })
  say(s, `「${g.name}」的 Flex 已跟随项目速度：改速度时音频会跟着变速（不变调）`)
}

const effectiveFlexOf = (s: Session, g: Group) => effectiveFlex(s.doc, g)

/* ============================== 和弦 ============================== */

export async function analyzeChords(s: Session, g: Group): Promise<void> {
  const stems = Object.values(s.doc.sources).filter((x) => x.groupId === g.id && x.stem && x.stem !== 'vocals' && x.stem !== 'drums')
  const parts = stems.map((x) => s.buffers.get(x.id)).filter((b): b is AudioBuffer => !!b)
  const buffer = parts.length ? mixStems(parts) : s.buffers.get(g.fileSourceId)
  if (!buffer) return
  say(s, parts.length ? '正在识别和弦（用去掉人声和鼓的分轨）…' : '正在识别和弦…（先分轨再识别会更准）', { busy: true })
  const result = await analyzeOnBackend<{ chords: ChordSegment[]; key: KeyInfo & { score: number }; elapsed: number }>('/api/analyze/chords', buffer)
  const starts = srcToTimeline(s, g, result.chords.map((c) => c.start))
  const ends = srcToTimeline(s, g, result.chords.map((c) => c.end))
  const chords = result.chords.map((c, i) => ({ ...c, start: starts[i], end: ends[i] }))
  s.dispatch({ type: 'patch', patch: { chords, key: { root: result.key.root, mode: result.key.mode, name: result.key.name } } })
  say(s, `和弦识别完成：${chords.filter((c) => c.label !== 'N').length} 个和弦，调性 ${result.key.name}（用时 ${result.elapsed.toFixed(1)} 秒）`)
}

/* ============================== 片段编辑 ============================== */

function withIds(s: Session, fn: (next: () => string) => Track[]): void {
  const ids = idMaker(s.doc)
  const tracks = fn(ids.next)
  s.dispatch({ type: 'patch', patch: { tracks, ...ids.patch() } })
}

const ctxWith = (s: Session, tracks: Track[]): Ctx => ({ ...s.ctx, doc: { ...s.doc, tracks } })

/** 在第 beat 拍切开：有选中的片段就只切这些，否则切选区里的轨（再没有就切所有轨） */
export function splitAt(s: Session, beat: number): void {
  const sel = new Set(s.ui.selected)
  const trackIds = s.ui.range?.trackIds ?? s.doc.tracks.map((t) => t.id)
  withIds(s, (next) =>
    s.doc.tracks.map((t) => ({
      ...t,
      regions: t.regions.flatMap((r) => {
        if (sel.size ? !sel.has(r.id) : !trackIds.includes(t.id)) return [r]
        return splitRegion(s.ctx, r, beat, next) ?? [r]
      }),
    })),
  )
}

/** 剪刀：在第 beat 拍切开这一个片段 */
export function splitRegionAt(s: Session, regionId: string, beat: number): void {
  withIds(s, (next) =>
    s.doc.tracks.map((t) => ({ ...t, regions: t.regions.flatMap((r) => (r.id === regionId ? (splitRegion(s.ctx, r, beat, next) ?? [r]) : [r])) })),
  )
}

/** 按选区的两端切开（不删） */
export function splitRange(s: Session): void {
  const range = s.ui.range
  if (!range) return
  withIds(s, (next) => {
    let tracks = s.doc.tracks
    for (const b of [range.start, range.end]) {
      const c = ctxWith(s, tracks)
      tracks = tracks.map((t) => (range.trackIds.includes(t.id) ? { ...t, regions: t.regions.flatMap((r) => splitRegion(c, r, b, next) ?? [r]) } : t))
    }
    return tracks
  })
}

export function deleteSelection(s: Session, ripple = false): void {
  const range = s.ui.range
  if (range && range.end > range.start) {
    withIds(s, (next) => (ripple ? rippleDelete(s.ctx, range, next) : clearRange(s.ctx, range, next)))
    if (ripple) s.setUi({ range: { ...range, end: range.start } })
    return
  }
  if (!s.ui.selected.length) return
  const sel = new Set(s.ui.selected)
  s.dispatch({ type: 'tracks', tracks: s.doc.tracks.map((t) => ({ ...t, regions: t.regions.filter((r) => !sel.has(r.id)) })) })
  s.setUi({ selected: [] })
}

/** 复制：有选区按选区，没有就按选中的片段（从最早的片段开始算） */
export function copySelection(s: Session): boolean {
  const range = selectionRange(s)
  if (!range) return false
  const ids = idMaker(s.doc)
  s.setClipboard(copyRange(s.ctx, range, ids.next))
  return true
}

export function cutSelection(s: Session): void {
  if (!copySelection(s)) return
  const range = selectionRange(s)!
  withIds(s, (next) => clearRange(s.ctx, range, next))
}

export function pasteAt(s: Session, beat: number, insert = false): void {
  const clip = s.clipboard
  if (!clip) return
  withIds(s, (next) => paste(s.ctx, clip, beat, insert, next))
  s.setUi({ range: { start: beat, end: beat + clip.length, trackIds: [...new Set(clip.items.map((i) => i.trackId))] } })
}

/** 重复：把选区复制一份，紧接在后面（覆盖） */
export function duplicateSelection(s: Session): void {
  const range = selectionRange(s)
  if (!range) return
  const ids = idMaker(s.doc)
  const clip = copyRange(s.ctx, range, ids.next)
  const tracks = paste(s.ctx, clip, range.end, false, ids.next)
  s.dispatch({ type: 'patch', patch: { tracks, ...ids.patch() } })
  s.setUi({ range: { ...range, start: range.end, end: range.end + clip.length } })
}

/** 选中片段的范围（作为选区） */
function selectionRange(s: Session) {
  if (s.ui.range && s.ui.range.end > s.ui.range.start) return s.ui.range
  if (!s.ui.selected.length) return null
  const sel = new Set(s.ui.selected)
  let start = Infinity
  let end = -Infinity
  const trackIds: string[] = []
  for (const t of s.doc.tracks)
    for (const r of t.regions)
      if (sel.has(r.id)) {
        const p = placement(s.ctx, r)
        start = Math.min(start, p.b0)
        end = Math.max(end, p.b1)
        if (!trackIds.includes(t.id)) trackIds.push(t.id)
      }
  return { start, end, trackIds }
}

/** 移动（或复制）选中的片段 delta 拍，可以换到 trackDelta 条轨之后的轨上 */
export function moveRegions(s: Session, ids: string[], delta: number, trackDelta: number, copy: boolean): void {
  const sel = new Set(ids)
  const maker = idMaker(s.doc)
  const moved: { to: number; r: Region }[] = []
  let tracks = s.doc.tracks.map((t, ti) => {
    const keep: Region[] = []
    for (const r of t.regions) {
      if (!sel.has(r.id)) {
        keep.push(r)
        continue
      }
      if (copy) keep.push(r)
      const to = Math.min(s.doc.tracks.length - 1, Math.max(0, ti + trackDelta))
      moved.push({ to, r: { ...r, id: copy ? maker.next() : r.id, start: r.start + delta } })
    }
    return { ...t, regions: keep }
  })
  tracks = tracks.map((t, ti) => {
    const add = moved.filter((m) => m.to === ti).map((m) => m.r)
    return add.length ? { ...t, regions: [...t.regions, ...add].sort((a, b) => a.start - b.start) } : t
  })
  s.dispatch({ type: 'patch', patch: { tracks, ...maker.patch() } })
  if (copy) s.setUi({ selected: moved.map((m) => m.r.id) })
}

/** 拖片段的左 / 右边缘：改片段用到的原始音频范围（左边缘同时改位置） */
export function trimRegion(s: Session, id: string, side: 'left' | 'right', beat: number, coalesce?: string): void {
  const tracks = s.doc.tracks.map((t) => ({
    ...t,
    regions: t.regions.map((r) => {
      if (r.id !== id) return r
      const p = placement(s.ctx, r)
      const pts = s.pointsOf(s.doc.sources[r.sourceId]?.groupId ?? '')
      const toSrc = (b: number) => {
        const o = p.o0 + (timeOf(s.doc, b) - p.t0)
        return pts ? Math.max(0, srcFromDst(pts, o)) : Math.max(0, o)
      }
      const dur = s.doc.sources[r.sourceId]?.duration ?? r.srcEnd
      if (side === 'left') {
        const src = Math.min(r.srcEnd - 0.05, Math.max(0, toSrc(beat)))
        // 左边缘不能拖到原始音频开头之前
        const realBeat = src === 0 ? beatOf(s.doc, p.t0 - p.o0) : beat
        return { ...r, start: realBeat, srcStart: src }
      }
      return { ...r, srcEnd: Math.max(r.srcStart + 0.05, Math.min(dur, toSrc(beat))) }
    }),
  }))
  s.dispatch({ type: 'patch', patch: { tracks }, coalesce })
}


/** 小节号（从 1 起算）→ 拍 */
export const beatOfBar = (doc: Doc, bar1: number) => barStart(doc.meters, bar1 - 1)

/** 当前播放位置：编辑用 */
export const playheadBeat = (doc: Doc) => beatOf(doc, Tone.getTransport().seconds)
