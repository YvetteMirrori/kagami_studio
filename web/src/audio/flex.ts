import SignalsmithStretch from 'signalsmith-stretch'
import { analyzeOnBackend } from './api'
import type { Meter } from './metronome'
import { beatAt, beatTime, type TempoModel } from './tempoModel'

/** 后端（librosa）检测到的瞬变 */
export interface Onset {
  /** 起音开始的时间（秒） */
  time: number
  /** 强度 0~1 */
  strength: number
}

/** Flex 标记：把原始音频里 src 秒的位置挪到 dst 秒，两边的音频跟着拉伸或压缩 */
export interface FlexMarker {
  id: number
  /** 在原始音频里的位置（秒） */
  src: number
  /** Flex 之后的位置（秒） */
  dst: number
  /** 瞬变强度 0~1；手动添加的是 Infinity（总是显示），删掉的是 -1（不再显示） */
  strength: number
}

export interface FlexState {
  /** 按 src 排序 */
  markers: FlexMarker[]
  /** 灵敏度阈值：强度低于它的瞬变不显示、不参与 Flex（已经移动过的除外） */
  threshold: number
}

/** 时间映射上的一个点：原始时间 → Flex 之后的时间 */
export interface MapPoint {
  src: number
  dst: number
}

/** 两个标记之间至少隔多少秒 */
export const MIN_GAP = 0.02
/** 一段音频最多拉长或压缩几倍 */
export const MAX_RATIO = 4
export const DEFAULT_THRESHOLD = 0.2

export async function detectOnsets(buffer: AudioBuffer, signal?: AbortSignal): Promise<Onset[]> {
  const result = await analyzeOnBackend<{ onsets: Onset[] }>('/api/analyze/onsets', buffer, signal)
  return result.onsets
}

export function createFlex(onsets: Onset[], duration: number): FlexState {
  const markers = onsets
    .filter((o) => o.time > MIN_GAP && o.time < duration - MIN_GAP)
    .map((o, i) => ({ id: i, src: o.time, dst: o.time, strength: o.strength }))
  return { markers, threshold: DEFAULT_THRESHOLD }
}

export function isMoved(m: FlexMarker): boolean {
  return Math.abs(m.dst - m.src) > 1e-4
}

/** 当前起作用的标记（显示在波形上、参与 Flex） */
export function activeMarkers(state: FlexState): FlexMarker[] {
  return state.markers.filter((m) => m.strength >= 0 && (m.strength >= state.threshold || isMoved(m)))
}

/** 有没有真正改动（没有的话直接播原始音频，不用渲染） */
export function hasChanges(state: FlexState | null): boolean {
  return !!state && activeMarkers(state).some(isMoved)
}

/** 时间映射：开头 (0,0)、每个起作用的标记、结尾（最后一个标记之后保持原速） */
export function timeMap(state: FlexState | null, duration: number): MapPoint[] {
  const points: MapPoint[] = [{ src: 0, dst: 0 }]
  if (state) for (const m of activeMarkers(state)) points.push({ src: m.src, dst: m.dst })
  const last = points[points.length - 1]
  points.push({ src: duration, dst: last.dst + (duration - last.src) })
  return points
}

function interpolate(points: MapPoint[], t: number, from: 'src' | 'dst', to: 'src' | 'dst'): number {
  const n = points.length
  if (t <= points[0][from]) return points[0][to] + (t - points[0][from])
  const last = points[n - 1]
  if (t >= last[from]) return last[to] + (t - last[from])
  // 二分查找所在的段（画波形时每个像素都要换算，点很多时线性查找太慢）
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid][from] <= t) lo = mid
    else hi = mid
  }
  const a = points[lo]
  const b = points[hi]
  const span = b[from] - a[from]
  return span > 0 ? a[to] + ((t - a[from]) / span) * (b[to] - a[to]) : b[to]
}

export const srcToDst = (points: MapPoint[], t: number) => interpolate(points, t, 'src', 'dst')
export const dstToSrc = (points: MapPoint[], t: number) => interpolate(points, t, 'dst', 'src')

/** 标记 i 能放的范围：在相邻标记之间，并且两边的段拉伸不超过 MAX_RATIO 倍 */
function dstRange(active: FlexMarker[], i: number): [number, number] {
  const m = active[i]
  const prev = i > 0 ? active[i - 1] : { src: 0, dst: 0 }
  const next = active[i + 1]
  const before = m.src - prev.src
  let lo = prev.dst + Math.max(MIN_GAP, before / MAX_RATIO)
  let hi = prev.dst + before * MAX_RATIO
  if (next) {
    const after = next.src - m.src
    lo = Math.max(lo, next.dst - after * MAX_RATIO)
    hi = Math.min(hi, next.dst - Math.max(MIN_GAP, after / MAX_RATIO))
  }
  return [lo, Math.max(lo, hi)]
}

const clamp = (x: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, x))

function withMarkers(state: FlexState, change: (m: FlexMarker) => FlexMarker): FlexState {
  return { ...state, markers: state.markers.map(change) }
}

/** 拖动标记：返回限制过范围的新状态 */
export function moveMarker(state: FlexState, id: number, dst: number): FlexState {
  const active = activeMarkers(state)
  const i = active.findIndex((m) => m.id === id)
  if (i < 0) return state
  const next = clamp(dst, dstRange(active, i))
  return withMarkers(state, (m) => (m.id === id ? { ...m, dst: next } : m))
}

/** 在 Flex 之后的时间 t 处加一个标记（离已有标记太近就不加） */
export function addMarker(state: FlexState, t: number, duration: number): FlexState {
  const points = timeMap(state, duration)
  const src = dstToSrc(points, t)
  if (src <= MIN_GAP || src >= duration - MIN_GAP) return state
  if (activeMarkers(state).some((m) => Math.abs(m.dst - t) < MIN_GAP || Math.abs(m.src - src) < MIN_GAP)) return state
  const id = state.markers.reduce((max, m) => Math.max(max, m.id), -1) + 1
  const markers = [...state.markers, { id, src, dst: t, strength: Infinity }].sort((a, b) => a.src - b.src)
  return { ...state, markers }
}

/** 删掉标记：手动加的直接删；检测到的标成"不再显示" */
export function removeMarker(state: FlexState, id: number): FlexState {
  const markers = state.markers
    .filter((m) => !(m.id === id && m.strength === Infinity))
    .map((m) => (m.id === id ? { ...m, dst: m.src, strength: -1 } : m))
  return { ...state, markers }
}

/** 全部复原：标记回到原位，删掉的检测标记重新显示 */
export function resetFlex(state: FlexState): FlexState {
  return withMarkers(state, (m) => ({ ...m, dst: m.src, strength: m.strength < 0 ? 1 : m.strength }))
}

/** 节拍网格上第 x 拍（可以是小数）的时间 */
function gridTime(model: TempoModel, meter: Meter, x: number): number {
  const n = Math.floor(x)
  const t0 = beatTime(model, meter, n)
  return t0 + (beatTime(model, meter, n + 1) - t0) * (x - n)
}

/**
 * 量化：把起作用的标记往最近的网格点挪。perBeat 是每拍几个网格点（1 = 拍，2 = 半拍…），amount 是强度 0~1。
 * 两个标记抢同一个网格点时，只挪离得近的那个。
 */
export function quantize(state: FlexState, model: TempoModel, meter: Meter, perBeat: number, amount: number): FlexState {
  const active = activeMarkers(state)
  const target = new Map<number, number>()
  const owner = new Map<number, { id: number; distance: number }>()
  for (const m of active) {
    const slot = Math.round(beatAt(model, meter, m.src) * perBeat)
    const g = gridTime(model, meter, slot / perBeat)
    const distance = Math.abs(g - m.src)
    const current = owner.get(slot)
    if (!current || distance < current.distance) {
      if (current) target.set(current.id, active.find((a) => a.id === current.id)!.src)
      owner.set(slot, { id: m.id, distance })
      target.set(m.id, m.src + (g - m.src) * amount)
    } else {
      target.set(m.id, m.src)
    }
  }
  const placed = settle(active.map((m) => ({ ...m, dst: target.get(m.id) ?? m.dst })))
  const byId = new Map(placed.map((m) => [m.id, m.dst]))
  return withMarkers(state, (m) => (byId.has(m.id) ? { ...m, dst: byId.get(m.id)! } : m))
}

/**
 * 按顺序把标记放到目标位置附近：保证相邻标记至少隔 MIN_GAP，每段拉伸不超过 MAX_RATIO 倍。
 * markers 要按 src 排好序；返回新数组。
 */
export function settle(markers: FlexMarker[]): FlexMarker[] {
  const placed = markers.map((m) => ({ ...m }))
  for (let i = 0; i < placed.length; i++) {
    const prev = i > 0 ? placed[i - 1] : { src: 0, dst: 0 }
    const before = placed[i].src - prev.src
    placed[i].dst = clamp(placed[i].dst, [prev.dst + Math.max(MIN_GAP, before / MAX_RATIO), prev.dst + before * MAX_RATIO])
  }
  return placed
}

/**
 * 按时间映射渲染 Flex 之后的音频（Signalsmith Stretch，MIT：保持音高不变的变速）。
 *
 * Stretch 节点本来是给实时播放用的，一次只记得一个"下一次变速"。所以在离线渲染里，
 * 每到一段的开头前先暂停，告诉它这一段从原始音频的哪里开始、用什么速度，再继续渲染。
 */
export async function renderFlex(buffer: AudioBuffer, points: MapPoint[], semitones = 0): Promise<AudioBuffer> {
  const sampleRate = buffer.sampleRate
  const channels = buffer.numberOfChannels
  const duration = points[points.length - 1].dst
  const ctx = new OfflineAudioContext(channels, Math.max(1, Math.ceil(duration * sampleRate)), sampleRate)
  // numberOfInputs 是 1：为 0 时节点处于"停"会抛异常（见 engine.ts 的 loadVoice）
  const node = await SignalsmithStretch(ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [channels] })
  node.connect(ctx.destination)
  await node.addBuffers(Array.from({ length: channels }, (_, c) => buffer.getChannelData(c)))

  // 每一段：从 output 秒开始，从原始音频的 input 秒读，速度 rate；速度一样的相邻段合并
  const segments: { output: number; input: number; rate: number }[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    if (b.dst - a.dst <= 0) continue
    const rate = (b.src - a.src) / (b.dst - a.dst)
    const last = segments[segments.length - 1]
    if (last && Math.abs(last.rate - rate) < 1e-6) continue
    segments.push({ output: a.dst, input: a.src, rate })
  }

  await node.schedule({ active: true, output: 0, input: 0, rate: segments[0]?.rate ?? 1, semitones })
  // 节点算的是"现在 + 输出延迟"那一刻的音频，所以要提前这么多告诉它下一段。
  // 输出延迟约为总延迟的一半（用 440/880Hz 测试音测过：这样切换误差在 2 毫秒以内）
  const lead = (await node.latency()) / 2
  const quantum = 128 / sampleRate
  const byStop = new Map<number, typeof segments>()
  for (const seg of segments.slice(1)) {
    const stop = Math.max(quantum, Math.floor((seg.output - lead) / quantum)) * quantum
    if (stop >= duration) continue
    byStop.set(stop, [...(byStop.get(stop) ?? []), seg])
  }
  for (const [stop, segs] of byStop) {
    void ctx.suspend(stop).then(async () => {
      for (const seg of segs) await node.schedule({ active: true, ...seg, semitones })
      await ctx.resume()
    })
  }
  return ctx.startRendering()
}

/** 不变速的映射（只移调时用：整段音频原样走变速节点） */
export const identityPoints = (duration: number): MapPoint[] => [
  { src: 0, dst: 0 },
  { src: duration, dst: duration },
]

/** 把分析出来的拍点按 Flex 的时间映射挪到 Flex 之后的位置（显示、应用速度时用） */
export function mapTimes(times: number[], points: MapPoint[]): number[] {
  return times.map((t) => srcToDst(points, t))
}
