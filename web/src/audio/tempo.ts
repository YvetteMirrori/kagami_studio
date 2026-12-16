import { analyzeOnBackend } from './api'

/** 后端附带的速度证据：librosa 帧级速度估计落在中位速度 / 两倍 / 一半附近的帧数 */
export interface TempoEvidence {
  /** Beat This 拍点的中位速度（BPM） */
  bpm: number
  votes: number
  votesDouble: number
  votesHalf: number
}

/** 后端（Beat This!）返回的拍点分析结果，时间都是秒 */
export interface BeatAnalysis {
  beats: number[]
  /** 小节首拍（downbeat） */
  downbeats: number[]
  duration: number
  device: string
  /** 模型推理用时（秒） */
  elapsed: number
  /** 独立于 Beat This 的速度证据（旧分析结果可能没有；仅用于辅助判断整首半速/倍速） */
  tempoEvidence?: TempoEvidence
}

export interface TempoPoint {
  /** 这一拍开始的时间（秒） */
  time: number
  bpm: number
}

export interface BarTempo {
  bar: number
  start: number
  bpm: number
}

/** 把片段转成单声道发给后端（Beat This!），拿回拍点 */
export async function analyzeBeats(buffer: AudioBuffer, signal?: AbortSignal): Promise<BeatAnalysis> {
  return cleanAnalysis(await analyzeOnBackend<BeatAnalysis>('/api/analyze/beats', buffer, signal))
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** 两拍间隔小于正常间隔的这个比例，就当成重复检测 */
const DUPLICATE_RATIO = 0.4
/** 间隔超出正常间隔的这个范围，就当成漏拍或误检，不计入速度 */
const OUTLIER_RANGE: [number, number] = [0.55, 1.8]

/**
 * 去掉重复检测：模型偶尔会在一拍附近报两个拍点（相距零点几秒），会算出几百 BPM 的尖峰。
 * 两个太近的拍点里，保留和前一拍间隔更接近正常间隔的那个。小节首拍也对齐到保留下来的拍点。
 */
export function cleanAnalysis(a: BeatAnalysis): BeatAnalysis {
  if (a.beats.length < 3) return a
  const typical = median(a.beats.slice(1).map((t, i) => t - a.beats[i]))
  const kept: number[] = []
  for (const t of a.beats) {
    const last = kept[kept.length - 1]
    if (last === undefined || t - last >= typical * DUPLICATE_RATIO) {
      kept.push(t)
      continue
    }
    const prev = kept[kept.length - 2]
    if (prev !== undefined && Math.abs(t - prev - typical) < Math.abs(last - prev - typical)) {
      kept[kept.length - 1] = t
    }
  }
  const downbeats: number[] = []
  for (const d of a.downbeats) {
    // 对齐到最近的保留拍点；离得太远（那一拍被去掉了）就丢弃
    let nearest = kept[0]
    for (const t of kept) if (Math.abs(t - d) < Math.abs(nearest - d)) nearest = t
    if (Math.abs(nearest - d) < typical * DUPLICATE_RATIO && downbeats[downbeats.length - 1] !== nearest) {
      downbeats.push(nearest)
    }
  }
  return { ...a, beats: kept, downbeats }
}

/** 正常拍间隔（中位数）和允许的范围 */
function intervalBounds(beats: number[]): [number, number] {
  const typical = median(beats.slice(1).map((t, i) => t - beats[i]))
  return [typical * OUTLIER_RANGE[0], typical * OUTLIER_RANGE[1]]
}

/**
 * 速度轨道：每两拍之间的间隔换算成 BPM，再用中位数平滑。
 * @param window 平滑窗口（拍数），1 表示不平滑；中位数能去掉个别拍点误差，又保留真实的速度变化
 * @param factor 速度倍数，用于修正模型把速度听成一半或两倍的情况
 */
export function tempoMap(beats: number[], window: number, factor = 1): TempoPoint[] {
  if (beats.length < 2) return []
  const [minGap, maxGap] = intervalBounds(beats)
  const raw: TempoPoint[] = []
  for (let i = 0; i < beats.length - 1; i++) {
    const gap = beats[i + 1] - beats[i]
    if (gap >= minGap && gap <= maxGap) raw.push({ time: beats[i], bpm: (60 / gap) * factor })
  }
  const half = Math.floor(window / 2)
  if (half === 0) return raw
  return raw.map((p, i) => {
    const slice = raw.slice(Math.max(0, i - half), Math.min(raw.length, i + half + 1)).map((q) => q.bpm)
    return { time: p.time, bpm: median(slice) }
  })
}

/** 平均速度：正常拍间隔的总拍数 / 总时长（比对每拍 BPM 求平均更稳），漏拍、误检的间隔不计入 */
export function averageBpm(beats: number[], factor = 1): number | null {
  if (beats.length < 2) return null
  const [minGap, maxGap] = intervalBounds(beats)
  let count = 0
  let total = 0
  for (let i = 0; i < beats.length - 1; i++) {
    const gap = beats[i + 1] - beats[i]
    if (gap >= minGap && gap <= maxGap) {
      count++
      total += gap
    }
  }
  return count > 0 ? ((60 * count) / total) * factor : null
}

/** 每小节的平均速度（按小节首拍切分；和速度曲线一样，不计入异常间隔） */
export function barTempos(beats: number[], downbeats: number[], factor = 1): BarTempo[] {
  if (beats.length < 2) return []
  const [minGap, maxGap] = intervalBounds(beats)
  const bars: BarTempo[] = []
  for (let i = 0; i < downbeats.length - 1; i++) {
    const start = downbeats[i]
    const end = downbeats[i + 1]
    let count = 0
    let total = 0
    for (let j = 0; j < beats.length - 1; j++) {
      if (beats[j] < start - 0.03 || beats[j] >= end - 0.03) continue
      const gap = beats[j + 1] - beats[j]
      if (gap >= minGap && gap <= maxGap) {
        count++
        total += gap
      }
    }
    if (count > 0) bars.push({ bar: i + 1, start, bpm: ((60 * count) / total) * factor })
  }
  return bars
}

/** 时间 t 位于第几小节（按检测到的小节首拍，从 1 开始；第一个小节首拍之前算 0，即弱起） */
export function barAt(t: number, downbeats: number[]): number {
  let lo = 0
  let hi = downbeats.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (downbeats[mid] <= t + 1e-6) lo = mid + 1
    else hi = mid
  }
  return lo
}
