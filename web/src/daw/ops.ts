/**
 * 工程操作：导入、分轨、速度分析与手动调整、和弦分析、Flex、片段编辑。
 * 都是"读当前状态 → 算出新状态 → dispatch 一步（可撤销）"。
 */
import * as Tone from 'tone'
import { analyzeOnBackend } from '../audio/api'
import { getPitchModel } from '../ui/analysisPrefs'
import { decodeAudioFile, encodeWav } from '../audio/clip'
import { createFlex, detectOnsets, dstToSrc as srcFromDst, settle, srcToDst } from '../audio/flex'
import { defaultPattern } from '../audio/metronome'
import { separateStems, mixStems, STEM_LABELS, type SeparationModel, type SeparationPhase } from '../audio/stems'
import { analyzeBeats, type BeatAnalysis } from '../audio/tempo'
import { buildTempo, buildTrack, fitConstantTempo, fixedBeatSeconds, suggestTempoMode, type TempoModel, type TempoMode } from '../audio/tempoModel'
import { barAtBeat, barStart, beatOf, timeOf } from './grid'
import { clearRange, copyRange, paste, placement, rippleDelete, splitRegion, type Ctx } from './regions'
import { beatAtPos, finalOf, followAnchors, groupPoints, homeRegion, localOf, localPos } from './follow'
import { idMaker, RECORDING_COLOR, STEM_COLORS, TRACK_COLORS } from './store'
import { addNode, averageSpan, clearNodes, indexOfBeat, moveNode, nearestIndex, rampSpan, remapNodes, removeNode, scaleNodes, type TrackTempo } from './tempoNodes'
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
  // 自定义解码器（加密格式等）可以通过 report 更新状态栏
  const clip = await decodeAudioFile(file, {
    report: (text) => say(s, text, { busy: true }),
  })
  // 解码器可能把文件换成了另一种格式（例如 NCM → 原始 MP3/FLAC）；
  // 工程里存 clip.file，而不是用户拖进来的加密原文件。
  const sourceFile = clip.file
  const doc = s.doc
  const ids = idMaker(doc)
  const sourceId = ids.next()
  const groupId = ids.next()
  const trackId = ids.next()
  const region: Region = { id: ids.next(), sourceId, start: beatOf(doc, 0), srcStart: 0, srcEnd: clip.buffer.duration }
  const track: Track = {
    id: trackId,
    name: sourceFile.name.replace(/\.[^.]+$/, ''),
    color: TRACK_COLORS[Object.keys(doc.groups).length % TRACK_COLORS.length],
    sourceId,
    regions: [region],
    volume: 0,
    pan: 0,
    mute: false,
    solo: false,
  }
  s.addBuffers([[sourceId, clip.buffer]])
  s.addFile(sourceId, sourceFile)
  s.dispatch({
    type: 'patch',
    patch: {
      sources: { ...doc.sources, [sourceId]: { id: sourceId, name: sourceFile.name, groupId, stem: null, duration: clip.buffer.duration } },
      groups: {
        ...doc.groups,
        [groupId]: { id: groupId, name: track.name, fileSourceId: sourceId, flexOn: false, flex: null, follow: null, analysis: null },
      },
      tracks: [...doc.tracks, track],
      ...ids.patch(),
    },
  })
  s.setUi({ currentTrack: trackId, selected: [region.id] })
  say(s, `已导入「${sourceFile.name}」（${clip.buffer.duration.toFixed(1)} 秒）`)
}

/** 当前轨所在的组（没有当前轨时用第一组） */
export function currentGroup(s: Session): Group | null {
  const t = s.doc.tracks.find((x) => x.id === s.ui.currentTrack) ?? s.doc.tracks[0]
  if (!t) return null
  return s.doc.groups[s.doc.sources[t.sourceId]?.groupId ?? ''] ?? null
}

/** 原始音频的时间 → 时间线上的秒（按这一组的主片段和现在的 Flex / 跟随，不在片段里的部分往两边延伸） */
export function srcToTimeline(s: Session, g: Group, times: number[]): number[] {
  const r = homeRegion(s.doc, g)
  if (!r) return times
  const pts = groupPoints(s.doc, g)
  const p = placement({ doc: s.doc, points: (id) => (id === g.id ? pts : null) }, r)
  return times.map((t) => p.t0 + (pts ? srcToDst(pts, t) : t) - p.o0)
}

/* ============================== 分轨 ============================== */

export async function separate(start: Session, g: Group, model: SeparationModel, signal: AbortSignal, onProgress: (phase: SeparationPhase, value: number) => void) {
  const buffer = start.buffers.get(g.fileSourceId)
  if (!buffer) throw new Error('未找到该音频组的原始音频')
  const stems = await separateStems(buffer, model, onProgress, signal)
  // 分轨要等很久，这期间工程可能改过（比如一键扒歌先应用了速度，片段位置变了），按最新的工程加分轨
  const s = start.latest()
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
  if (!buffer) throw new Error('未找到该音频组的原始音频')
  say(s, '正在识别速度（Beat This!）…', { busy: true })
  const analysis = await analyzeBeats(buffer, signal)
  s.dispatch({ type: 'group', id: g.id, patch: { analysis } })
  say(s, `速度识别完成：${analysis.beats.length} 拍，用时 ${analysis.elapsed.toFixed(1)} 秒`)
  return analysis
}

/** 把识别出的拍点应用为项目速度；factor 修正 ×2 / ÷2；mode 决定恒速拟合（fixed）还是逐拍速度轨道（跟随拍点）；拍号按识别结果 */
export function applyDetectedTempo(
  s: Session,
  g: Group,
  factor: number,
  setMeter = true,
  mode: TempoMode | 'auto' = 'auto',
): boolean {
  if (!g.analysis) return false
  const a = g.analysis
  const mapped: BeatAnalysis = { ...a, beats: srcToTimeline(s, g, a.beats), downbeats: srcToTimeline(s, g, a.downbeats) }
  const built = buildTempo(mapped, factor, g.name, { beatUnit: s.doc.beatUnit, mode })
  if (!built) {
    say(s, '拍点太少，无法生成速度轨道', { error: true })
    return false
  }
  setTempo(s, built.model, { rebase: true, meters: setMeter && built.beatsPerBar ? [{ bar: 0, beatsPerBar: built.beatsPerBar }] : undefined })
  const meterText = built.beatsPerBar ? `，拍号 ${built.beatsPerBar}/${s.doc.beatUnit}` : ''
  if (built.model.kind === 'fixed') {
    say(s, `项目速度已设为恒速 ${built.model.bpm.toFixed(2)} BPM${meterText}。`)
  } else {
    say(s, `项目速度已设为跟随「${g.name}」${meterText}。开启该轨的 Flex 后，修改速度时音频将跟随变速`)
  }
  return true
}

/**
 * 改项目速度。
 * - 默认是"改速度"：打开了 Flex（跟随速度）的音频跟着伸缩，其他音频保持在原来的时间位置
 * - rebase：修网格，所有音频都不动
 */
export function setTempo(
  s: Session,
  tempo: TempoModel,
  opts: { meters?: MeterChange[]; beatUnit?: number; rebase?: boolean; coalesce?: string } = {},
): void {
  const { meters, beatUnit, rebase, coalesce } = opts
  const after = meters
    ? () => ({
        meters,
        pattern: defaultPattern({ beatsPerBar: meters[0].beatsPerBar, beatUnit: beatUnit ?? s.doc.beatUnit, subdivision: s.doc.subdivision }),
      })
    : undefined
  s.dispatch({ type: 'tempo', tempo, beatUnit, rebase, coalesce, after })
}

/** 项目平均速度（BPM，四分音符计） */
export function averageBpm(doc: Doc): number {
  if (doc.tempo.kind === 'fixed') return doc.tempo.bpm
  return (doc.tempo.average * 4) / doc.beatUnit
}

/** 改成固定 BPM（速度轨道时，第 1 小节位置不变）；跟随速度的音频跟着变 */
export function setBpm(s: Session, bpm: number, coalesce?: string): void {
  const t = s.doc.tempo
  setTempo(s, t.kind === 'fixed' ? { ...t, bpm } : { kind: 'fixed', bpm, offset: t.beats[t.anchor] }, { coalesce })
}

/**
 * 把第 [a, b) 拍的速度乘以 factor（Logic 里在速度轨上拖一段）：这一段每拍变短 / 变长，后面的拍整体前移 / 后移。
 * 固定速度时 a、b 不起作用，改整首的 BPM。base 是拖动开始时的速度（拖动过程中按它算，不会越拖越偏）
 */
export function scaleTempoRange(s: Session, base: TempoModel, a: number, b: number, factor: number, coalesce?: string): void {
  if (base.kind === 'fixed') {
    setTempo(s, { ...base, bpm: Math.min(300, Math.max(20, Math.round(base.bpm * factor * 10) / 10)) }, { coalesce })
    return
  }
  const i0 = Math.max(0, Math.min(base.beats.length - 1, Math.round(a) + base.anchor))
  const i1 = Math.max(0, Math.min(base.beats.length - 1, Math.round(b) + base.anchor))
  const beats = base.beats.slice()
  for (let i = i0 + 1; i < beats.length; i++) {
    const gap = base.beats[i] - base.beats[i - 1]
    beats[i] = beats[i - 1] + (i <= i1 ? gap / factor : gap)
  }
  const average = (60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0])
  setTempo(s, { ...base, beats, average, nodes: scaleNodes(base.nodes, i0, i1, factor) }, { coalesce })
}

/** 速度 ×2 / ÷2（修网格：每拍拆成两拍 / 两拍并成一拍，音频不动） */
export function scaleTempo(s: Session, factor: 2 | 0.5): void {
  const t = s.doc.tempo
  if (t.kind === 'fixed') {
    setTempo(s, { ...t, bpm: Math.round(t.bpm * factor * 100) / 100 }, { rebase: true })
    return
  }
  let beats: number[]
  let anchor = t.anchor
  let nodes = t.nodes
  if (factor === 2) {
    beats = t.beats.flatMap((b, i) => (i + 1 < t.beats.length ? [b, (b + t.beats[i + 1]) / 2] : [b]))
    anchor *= 2
    nodes = remapNodes(nodes, (n) => ({ i: n.i * 2, bpm: n.bpm * 2 }))
  } else {
    const kept = t.beats.map((_, i) => i).filter((i) => (i - t.anchor) % 2 === 0)
    beats = kept.map((i) => t.beats[i])
    anchor = Math.floor(t.anchor / 2)
    nodes = remapNodes(nodes, (n) => {
      const k = kept.findIndex((i) => i >= n.i)
      return { i: k < 0 ? kept.length - 1 : k, bpm: n.bpm / 2 }
    })
  }
  if (beats.length < 2) return
  setTempo(s, { ...t, beats, anchor, average: t.average * factor, nodes }, { rebase: true })
}

/** 整个网格挪 n 拍（让小节线对上真正的强拍；音频不动） */
export function shiftGrid(s: Session, n: number): void {
  const t = s.doc.tempo
  if (t.kind === 'fixed') {
    const step = fixedBeatSeconds(t.bpm, { beatsPerBar: 4, beatUnit: s.doc.beatUnit, subdivision: 1 })
    setTempo(s, { ...t, offset: (t.offset ?? 0) + n * step }, { rebase: true })
  } else {
    const anchor = Math.min(t.beats.length - 1, Math.max(0, t.anchor + n))
    setTempo(s, { ...t, anchor }, { rebase: true })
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

/** 固定速度 → 速度轨道（覆盖整个工程），之后可以一段一段、一拍一拍地调 */
export function toTempoTrack(s: Session): void {
  if (s.doc.tempo.kind === 'track') return
  setTempo(s, trackFromFixed(s), { rebase: true })
}

/** 固定速度换成等价的速度轨道（每一拍一个拍点，覆盖整个工程再多 16 拍） */
function trackFromFixed(s: Session): TrackTempo {
  const doc = s.doc
  if (doc.tempo.kind === 'track') return doc.tempo
  const end = Math.max(30, ...doc.tracks.flatMap((t) => t.regions.map((r) => placement(s.ctx, r).t1))) + 4
  const first = Math.floor(beatOf(doc, 0)) - 1
  const last = Math.ceil(beatOf(doc, end)) + 16
  const beats: number[] = []
  for (let n = first; n <= last; n++) beats.push(timeOf(doc, n))
  return { kind: 'track', beats, anchor: -first, average: (60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0]), source: '手动' }
}

/** 速度轨道 → 固定速度（平均速度，第 1 小节位置不变；修网格，音频不动） */
export function toFixedTempo(s: Session, round = false): void {
  const t = s.doc.tempo
  if (t.kind === 'fixed') return
  const bpm = averageBpm(s.doc)
  setTempo(s, { kind: 'fixed', bpm: round ? Math.round(bpm) : Math.round(bpm * 100) / 100, offset: t.beats[t.anchor] }, { rebase: true })
}

/** 速度轨上拖一个拍点（修正网格，音频不动）；夹在相邻两拍之间 */
export function moveBeat(s: Session, index: number, time: number, coalesce?: string): void {
  const t = s.doc.tempo
  if (t.kind !== 'track') return
  const lo = index > 0 ? t.beats[index - 1] + 0.05 : -Infinity
  const hi = index < t.beats.length - 1 ? t.beats[index + 1] - 0.05 : Infinity
  const beats = t.beats.slice()
  beats[index] = Math.min(hi, Math.max(lo, time))
  setTempo(s, { ...t, beats }, { rebase: true, coalesce })
}

export function deleteBeat(s: Session, index: number): void {
  const t = s.doc.tempo
  if (t.kind !== 'track' || t.beats.length <= 3) return
  const beats = t.beats.filter((_, i) => i !== index)
  const nodes = remapNodes(t.nodes, (n) => (n.i > index ? { ...n, i: n.i - 1 } : n))
  setTempo(s, { ...t, beats, nodes, anchor: index < t.anchor ? t.anchor - 1 : t.anchor }, { rebase: true })
}

export function insertBeat(s: Session, time: number): void {
  const t = s.doc.tempo
  if (t.kind !== 'track') return
  const i = t.beats.findIndex((b) => b > time)
  if (i <= 0) return
  if (time - t.beats[i - 1] < 0.08 || t.beats[i] - time < 0.08) return
  const beats = [...t.beats.slice(0, i), time, ...t.beats.slice(i)]
  const nodes = remapNodes(t.nodes, (n) => (n.i >= i ? { ...n, i: n.i + 1 } : n))
  setTempo(s, { ...t, beats, nodes, anchor: i <= t.anchor ? t.anchor + 1 : t.anchor }, { rebase: true })
}

/* —— 速度自动化点（Logic 速度轨上的点）—— */

/** 在时间 t 最近的拍点上加一个速度点（速度不变；固定速度先转成速度轨道）。返回点在数组里的位置 */
export function addTempoNode(s: Session, t: number): number {
  const track = trackFromFixed(s)
  const { tempo, index } = addNode(track, nearestIndex(track, t), s.doc.beatUnit)
  if (tempo !== s.doc.tempo) setTempo(s, tempo, { rebase: true })
  return index
}

/** 拖第 j 个点（base 是开始拖时的速度）。只有一个点时改不了，返回 false */
export function moveTempoNode(s: Session, base: TrackTempo, j: number, bpm: number, coalesce?: string): boolean {
  const next = moveNode(base, j, bpm, s.doc.beatUnit)
  if (!next) return false
  setTempo(s, next, { coalesce })
  return true
}

export function deleteTempoNode(s: Session, j: number): void {
  if (s.doc.tempo.kind === 'track') setTempo(s, removeNode(s.doc.tempo, j), { rebase: true })
}

/** 第 [a, b) 拍之间的点删掉（不传就是全部）；速度不变 */
export function clearTempoNodes(s: Session, a?: number, b?: number): void {
  const t = s.doc.tempo
  if (t.kind !== 'track' || !t.nodes?.length) return
  setTempo(s, a === undefined || b === undefined ? clearNodes(t) : clearNodes(t, indexOfBeat(t, a), indexOfBeat(t, b)), { rebase: true })
}

/** 第 [a, b) 拍取平均速度（Logic：在速度轨上选一段再拉平）。总时长不变，后面不动；跟随速度的音频在这一段里变得稳定 */
export function averageTempoRange(s: Session, a: number, b: number): void {
  const t = trackFromFixed(s)
  const next = averageSpan(t, indexOfBeat(t, a), indexOfBeat(t, b), s.doc.beatUnit)
  if (!next) return say(s, '选区过短：至少需要一拍')
  setTempo(s, next)
  const i0 = indexOfBeat(t, a)
  say(s, `选区速度已统一为 ${((60 / (next.beats[i0 + 1] - next.beats[i0])) * (4 / s.doc.beatUnit)).toFixed(1)} BPM`)
}

/** 第 [a, b) 拍从第一拍的速度直线渐变到最后一拍的速度 */
export function rampTempoRange(s: Session, a: number, b: number): void {
  const t = trackFromFixed(s)
  const next = rampSpan(t, indexOfBeat(t, a), indexOfBeat(t, b), s.doc.beatUnit)
  if (!next) return say(s, '选区过短：至少需要两拍')
  setTempo(s, next)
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
 * 用平均速度对齐：项目速度改成固定的平均速度，这一组识别出的每一拍绑定到网格上的对应拍（打开 Flex 和跟随），
 * 所以整首歌被拉成稳定的速度；之后改速度，音频跟着变。第一个小节首拍留在原来的时间位置。
 */
export function alignToGrid(
  s: Session,
  g: Group,
  factor: number,
  round: boolean,
  mode: TempoMode | 'auto' = 'auto',
): void {
  if (!g.analysis) return
  const built = buildTrack(g.analysis, factor, g.name)
  if (!built || built.model.kind !== 'track') return
  const { beats, anchor, average } = built.model
  const resolved = mode === 'auto' ? suggestTempoMode(g.analysis, factor) : mode
  const fit = resolved === 'constant' ? fitConstantTempo(g.analysis, factor, s.doc.beatUnit) : null
  const exact = fit ? fit.bpm : (average * 4) / s.doc.beatUnit
  const bpm = round ? Math.round(exact) : Math.round(exact * 10) / 10
  const offset = fit ? srcToTimeline(s, g, [fit.offset])[0] : srcToTimeline(s, g, [beats[anchor]])[0]
  const tempo: TempoModel = { kind: 'fixed', bpm, offset }
  const anchors = beats.map((src, i) => ({ pos: localPos(s.doc, g, src), beat: i - anchor }))
  const next: Group = { ...g, flexOn: true, flex: g.flex ?? { markers: [], threshold: 0.2 }, follow: { anchors } }
  const meters = built.beatsPerBar ? [{ bar: 0, beatsPerBar: built.beatsPerBar }] : s.doc.meters
  s.dispatch({
    type: 'tempo',
    tempo,
    groups: { ...s.doc.groups, [g.id]: next },
    after: (d) => ({
      meters,
      pattern: built.beatsPerBar ? defaultPattern({ beatsPerBar: built.beatsPerBar, beatUnit: d.beatUnit, subdivision: d.subdivision }) : d.pattern,
      // 这一组的片段放到绑定后的位置：原始音频的每一段落在它对应的拍上
      tracks: d.tracks.map((t) => ({
        ...t,
        regions: t.regions.map((r) => (d.sources[r.sourceId]?.groupId === g.id ? { ...r, start: beatAtPos(anchors, localPos(d, next, r.srcStart)) } : r)),
      })),
    }),
  })
  say(s, `已按平均速度 ${bpm} BPM 对齐「${g.name}」：每一拍已对齐到网格，之后修改速度时音频将跟随变速`)
}

/* ============================== Flex ============================== */

/**
 * 打开 / 关掉一组的 Flex（Logic 轨道头上的 Flex 按钮）。打开时默认「Flex 和跟随」：音频按拍绑定到当前网格，
 * 之后改速度轨里的速度，片段跟着变快变慢；还没检测过瞬变的话在后台检测（用来手动微调）
 */
export function setFlexOn(s: Session, g: Group, on: boolean): void {
  if (!on) {
    s.dispatch({ type: 'group', id: g.id, patch: { flexOn: false, follow: null } })
    say(s, `「${g.name}」Flex 关：播放原始音频`)
    return
  }
  const off = { ...g, flexOn: false, follow: null }
  const anchors = followAnchors(s.doc, s.doc, off)
  s.dispatch({ type: 'group', id: g.id, patch: { flexOn: true, flex: g.flex ?? { markers: [], threshold: 0.2 }, follow: anchors.length >= 2 ? { anchors } : null } })
  say(s, `「${g.name}」Flex 已开，跟随速度：修改速度轨后，这首歌将随之变速（音高不变）`)
  if (!g.flex) void detectFlex(s, g, true)
}

/** 「Flex 和跟随」开关（Logic 片段检查器里的选项）：关掉时 Flex 只做手动微调，不跟随速度 */
export function setFollow(s: Session, g: Group, on: boolean): void {
  if (!on) {
    s.dispatch({ type: 'group', id: g.id, patch: { follow: null } })
    return
  }
  const anchors = followAnchors(s.doc, s.doc, { ...g, follow: null })
  s.dispatch({ type: 'group', id: g.id, patch: { flexOn: true, flex: g.flex ?? { markers: [], threshold: 0.2 }, follow: { anchors } } })
}

/** 检测瞬变（手动微调用的标记）；quiet = true 时不打开 Flex 编辑器 */
export async function detectFlex(s: Session, g: Group, quiet = false): Promise<void> {
  const buffer = s.buffers.get(g.fileSourceId)
  if (!buffer) return
  if (!quiet) say(s, '正在检测瞬变…', { busy: true })
  const onsets = await detectOnsets(buffer)
  const markers = createFlex(onsets, buffer.duration).markers
  s.dispatch({
    type: 'update',
    fn: (doc) => {
      const cur = doc.groups[g.id]
      if (!cur) return null
      const flex = { markers, threshold: cur.flex?.threshold ?? 0.2 }
      return { groups: { ...doc.groups, [g.id]: { ...cur, flex, flexOn: quiet ? cur.flexOn : true } } }
    },
  })
  say(s, `检测到 ${markers.length} 个瞬变`)
}

/** 量化：把起作用的瞬变标记往最近的网格点（按时间线位置）挪 */
export function quantizeFlex(s: Session, g: Group, perBeat: number, amount: number): void {
  if (!g.flex) return
  const r = homeRegion(s.doc, g)
  if (!r) return
  const doc = s.doc
  const t0 = timeOf(doc, r.start)
  const f0 = finalOf(doc, g, localPos(doc, g, r.srcStart))
  // 本地位置 P 在时间线上的时间，以及反过来（跟随速度时经过锚点换算）
  const timeOfPos = (P: number) => t0 + finalOf(doc, g, P) - f0
  const posOfTime = (T: number) => localOf(doc, g, T - t0 + f0)
  const active = g.flex.markers.filter((m) => m.strength >= 0 && (m.strength >= g.flex!.threshold || Math.abs(m.dst - m.src) > 1e-4))
  const taken = new Map<number, number>()
  const target = new Map<number, number>()
  for (const m of active) {
    const beat = beatOf(doc, timeOfPos(m.src))
    const slot = Math.round(beat * perBeat)
    const goal = posOfTime(timeOf(doc, slot / perBeat))
    const d = Math.abs(goal - m.src)
    const prev = taken.get(slot)
    if (prev !== undefined && Math.abs(target.get(prev)! - m.src) <= d) continue
    if (prev !== undefined) target.delete(prev)
    taken.set(slot, m.id)
    target.set(m.id, m.src + (goal - m.src) * amount)
  }
  const markers = settle(g.flex.markers.map((m) => (target.has(m.id) ? { ...m, dst: target.get(m.id)! } : m)))
  s.dispatch({ type: 'group', id: g.id, patch: { flex: { ...g.flex, markers }, flexOn: true } })
}

/* ============================== 和弦 ============================== */

export async function analyzeChords(s: Session, g: Group): Promise<void> {
  const stems = Object.values(s.doc.sources).filter((x) => x.groupId === g.id && x.stem && x.stem !== 'vocals' && x.stem !== 'drums')
  const parts = stems.map((x) => s.buffers.get(x.id)).filter((b): b is AudioBuffer => !!b)
  const buffer = parts.length ? mixStems(parts) : s.buffers.get(g.fileSourceId)
  if (!buffer) return
  say(s, parts.length ? '正在识别和弦（用去掉人声和鼓的分轨）…' : '正在识别和弦…（先分轨可提高准确度）', { busy: true })
  const result = await analyzeOnBackend<{ chords: ChordSegment[]; key: KeyInfo & { score: number }; elapsed: number }>('/api/analyze/chords', buffer)
  const starts = srcToTimeline(s, g, result.chords.map((c) => c.start))
  const ends = srcToTimeline(s, g, result.chords.map((c) => c.end))
  const chords = result.chords.map((c, i) => ({ ...c, start: starts[i], end: ends[i] }))
  s.dispatch({ type: 'patch', patch: { chords, key: { root: result.key.root, mode: result.key.mode, name: result.key.name } } })
  say(s, `和弦识别完成：${chords.filter((c) => c.label !== 'N').length} 个和弦，调性 ${result.key.name}（用时 ${result.elapsed.toFixed(1)} 秒）`)
}

/* ============================== 人声音高线 ============================== */

/** 识别音高用哪一份音频：人声分轨 > 原始音频（伴奏会干扰） */
export function pitchSource(s: Pick<Session, 'doc'>, g: Group) {
  const own = Object.values(s.doc.sources).filter((x) => x.groupId === g.id)
  return own.find((x) => x.stem === 'vocals') ?? s.doc.sources[g.fileSourceId] ?? null
}

/** 识别人声音高线（torchcrepe，后端）。CREPE 用 16 kHz，直接按这个采样率上传 */
export async function analyzePitch(start: Session, g: Group, signal?: AbortSignal): Promise<void> {
  const src = pitchSource(start, g)
  const buffer = src && start.buffers.get(src.id)
  if (!src || !buffer) throw new Error('未找到该音频组的音频')
  const which = src.stem === 'vocals' ? '人声分轨' : '原始音频（未分轨，伴奏会干扰，建议先分轨）'
  const wanted = getPitchModel()
  say(start, `正在识别人声音高（用${which}）…`, { busy: true })
  const result = await analyzeOnBackend<{ hop: number; cents: number[]; elapsed: number; model: string }>(
    '/api/analyze/pitch',
    buffer,
    signal,
    16000,
    // auto / tiny / full —— full 和 tiny 参数量差 45 倍，让用户自己选
    wanted === 'auto' ? undefined : { model: wanted },
  )
  const s = start.latest()
  s.dispatch({ type: 'patch', patch: { pitch: { sourceId: src.id, hop: result.hop, cents: result.cents } } })
  const voiced = result.cents.filter((c) => c > 0).length
  const modelName = result.model === 'full' ? '完整模型' : '小模型'
  say(
    s,
    `音高线识别完成（用${which.replace(/（.*/, '')}，${modelName}，${(voiced * result.hop).toFixed(0)} 秒有人声，用时 ${result.elapsed.toFixed(1)} 秒）`,
  )
}

/* ============================== 录音 ============================== */

export const RECORDING_TRACK_NAME = '录音'

/** 这一组是不是自己录的音（「录音」轨的组） */
export const isRecordingGroup = (doc: Doc, groupId: string) =>
  Object.keys(doc.recordings).some((id) => doc.sources[id]?.groupId === groupId)

/** 「录音」轨：放自己录的音，在人声轨下面 */
export function recordingTrack(doc: Doc): Track | null {
  return doc.tracks.find((t) => t.sourceId in doc.recordings) ?? null
}

/** 音高线、识别之类按"歌"来的功能用哪一组：当前组，但选着「录音」轨时用歌那一组 */
export function songGroup(s: Session): Group | null {
  const g = currentGroup(s)
  if (g && !isRecordingGroup(s.doc, g.id)) return g
  return Object.values(s.doc.groups).find((x) => !isRecordingGroup(s.doc, x.id)) ?? null
}

/**
 * 把一条录音并进编排区：放进「录音」轨（没有就在人声轨下面新建一条），
 * 和轨上已有的录音重叠的部分被新录的盖掉。录音的音高一起存进工程（音高线里显示）
 */
export function addRecording(s: Session, take: { buffer: AudioBuffer; start: number; hop: number; cents: number[] }): void {
  const doc = s.doc
  const ids = idMaker(doc)
  const sourceId = ids.next()
  const existing = recordingTrack(doc)
  const groupId = existing ? doc.sources[existing.sourceId].groupId : ids.next()
  const name = `录音 ${Object.keys(doc.recordings).length + 1}`
  const duration = take.buffer.duration
  const b0 = beatOf(doc, take.start)
  const region: Region = { id: ids.next(), sourceId, start: b0, srcStart: 0, srcEnd: duration }
  let tracks: Track[]
  let trackId: string
  if (existing) {
    trackId = existing.id
    const cleared = clearRange(s.ctx, { start: b0, end: beatOf(doc, take.start + duration), trackIds: [trackId] }, ids.next)
    tracks = cleared.map((t) => (t.id === trackId ? { ...t, regions: [...t.regions, region].sort((a, b) => a.start - b.start) } : t))
  } else {
    trackId = ids.next()
    const track: Track = {
      id: trackId,
      name: RECORDING_TRACK_NAME,
      color: RECORDING_COLOR,
      sourceId,
      regions: [region],
      volume: 0,
      pan: 0,
      mute: false,
      solo: false,
    }
    const g = songGroup(s)
    const isVocals = (t: Track, any: boolean) => {
      const src = doc.sources[t.sourceId]
      return src?.stem === 'vocals' && (any || src.groupId === g?.id)
    }
    let at = doc.tracks.findIndex((t) => isVocals(t, false))
    if (at < 0) at = doc.tracks.findIndex((t) => isVocals(t, true))
    if (at < 0 && g) at = doc.tracks.findIndex((t) => t.sourceId === g.fileSourceId)
    at = at < 0 ? doc.tracks.length : at + 1
    tracks = [...doc.tracks.slice(0, at), track, ...doc.tracks.slice(at)]
  }
  s.addBuffers([[sourceId, take.buffer]])
  const wav = encodeWav([take.buffer.getChannelData(0)], take.buffer.sampleRate)
  s.addFile(sourceId, new File([wav], `${name}.wav`, { type: 'audio/wav' }))
  s.dispatch({
    type: 'patch',
    patch: {
      sources: { ...doc.sources, [sourceId]: { id: sourceId, name, groupId, stem: null, duration } },
      groups: existing
        ? doc.groups
        : {
            ...doc.groups,
            [groupId]: { id: groupId, name: RECORDING_TRACK_NAME, fileSourceId: sourceId, flexOn: false, flex: null, follow: null, analysis: null },
          },
      tracks,
      recordings: { ...doc.recordings, [sourceId]: { hop: take.hop, cents: take.cents } },
      ...ids.patch(),
    },
  })
  say(s, `已将${name}（${duration.toFixed(1)} 秒）放入「${RECORDING_TRACK_NAME}」轨`)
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

/** 合并（Ctrl+J / 胶水）：同一条轨上首尾相接、用的是同一段音频的相邻片段合成一个 */
export function joinRegions(s: Session, ids: string[]): void {
  const sel = new Set(ids)
  let joined = 0
  const tracks = s.doc.tracks.map((t) => {
    const sorted = [...t.regions].sort((a, b) => a.start - b.start)
    const out: Region[] = []
    for (const r of sorted) {
      const prev = out[out.length - 1]
      if (
        prev &&
        sel.has(prev.id) &&
        sel.has(r.id) &&
        prev.sourceId === r.sourceId &&
        Math.abs(prev.srcEnd - r.srcStart) < 0.01 &&
        Math.abs(placement(s.ctx, prev).b1 - r.start) < 0.01
      ) {
        out[out.length - 1] = { ...prev, srcEnd: r.srcEnd }
        joined++
        continue
      }
      out.push(r)
    }
    return { ...t, regions: out }
  })
  if (!joined) {
    say(s, '没有可合并的片段：需要选中同一轨上首尾相接、来自同一段音频的片段', { error: true })
    return
  }
  s.dispatch({ type: 'tracks', tracks })
  say(s, `合并了 ${joined + 1} 个片段`)
}

/** 微移选中的片段 delta 拍（⌥←/→） */
export function nudgeRegions(s: Session, delta: number): void {
  if (!s.ui.selected.length) return
  moveRegions(s, s.ui.selected, delta, 0, false)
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


/**
 * 用数值设定片段「用原始音频的哪一段」（源内起止，单位秒）。
 *
 * 和拖边缘的 trimRegion 区别：这里**不动时间线位置**（start 不变），
 * 改的只是片段里播放的是哪一段音频。扒歌时靠它精确切出主歌、副歌。
 *
 * 夹紧规则：两段都限制在 [0, 源时长]，并保证至少 MIN_LEN 秒，
 * 所以把起点拖过终点时会把终点往后推，而不是变成负数长度。
 */
const MIN_SRC_LEN = 0.05

export function setRegionSource(
  s: Session,
  id: string,
  next: { srcStart?: number; srcEnd?: number },
  coalesce?: string,
): void {
  const tracks = s.doc.tracks.map((t) => ({
    ...t,
    regions: t.regions.map((r) => {
      if (r.id !== id) return r
      const dur = s.doc.sources[r.sourceId]?.duration ?? r.srcEnd
      let a = next.srcStart ?? r.srcStart
      let b = next.srcEnd ?? r.srcEnd
      a = Math.max(0, Math.min(dur - MIN_SRC_LEN, a))
      b = Math.max(a + MIN_SRC_LEN, Math.min(dur, b))
      if (Math.abs(a - r.srcStart) < 1e-6 && Math.abs(b - r.srcEnd) < 1e-6) return r
      return { ...r, srcStart: a, srcEnd: b }
    }),
  }))
  s.dispatch({ type: 'patch', patch: { tracks }, coalesce })
}


/** 小节号（从 1 起算）→ 拍 */
export const beatOfBar = (doc: Doc, bar1: number) => barStart(doc.meters, bar1 - 1)
/** 当前播放位置：编辑用 */
export const playheadBeat = (doc: Doc) => beatOf(doc, Tone.getTransport().seconds)

/** 移调范围（半音） */
export const TRANSPOSE_RANGE = 12

/** 设移调（半音）：播放和导出的音高都变，节拍器不变。连续点 +/− 合成一步撤销 */
export function setTranspose(s: Session, semitones: number): void {
  const v = Math.max(-TRANSPOSE_RANGE, Math.min(TRANSPOSE_RANGE, Math.round(semitones)))
  if (v === s.doc.transpose) return
  s.dispatch({ type: 'patch', patch: { transpose: v }, coalesce: 'transpose' })
}
