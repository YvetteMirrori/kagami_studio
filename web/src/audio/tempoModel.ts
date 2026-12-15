import type { Meter } from './metronome'
import type { BeatAnalysis } from './tempo'

/**
 * 项目速度。两种：
 * - fixed：固定 BPM（四分音符计），第 1 小节从 offset 秒开始（默认 0；用平均速度替代时对齐到片段的第一个小节首拍）
 * - track：跟随片段的速度轨道。beats 就是项目里每一拍的时间（秒），beats[anchor] 是第 1 小节第 1 拍；
 *   这样项目的小节线、节拍器正好落在片段检测到的拍点上（类似 Logic Pro 的"采用片段速度"）
 */
export type TempoModel =
  | { kind: 'fixed'; bpm: number; offset?: number }
  | {
      kind: 'track'
      beats: number[]
      anchor: number
      /** 平均速度，用于显示 */
      average: number
      /** 来源片段名 */
      source: string
      /** 速度自动化点（Logic 速度轨上的点）：两个点之间按直线渐变；点以外每一拍的速度保持不变 */
      nodes?: TempoNode[]
    }

/**
 * 速度点：在第 i 个拍点（beats[i]）上，速度 bpm（四分音符计）。按 i 排序；
 * 同一个 i 可以有两个点（前一个是左边的值、后一个是右边的值），表示速度在这里跳变
 */
export interface TempoNode {
  i: number
  bpm: number
}

/** 一拍（按拍号单位）的秒数 */
export function fixedBeatSeconds(bpm: number, meter: Meter): number {
  return (60 / bpm) * (4 / meter.beatUnit)
}

/**
 * 第 n 拍的时间（秒）。n 从 0 开始，0 = 第 1 小节第 1 拍；可以是负数（弱起）。
 * 跟随速度轨道时，超出检测范围的部分按两端的拍间隔延伸。
 */
export function beatTime(model: TempoModel, meter: Meter, n: number): number {
  if (model.kind === 'fixed') return (model.offset ?? 0) + n * fixedBeatSeconds(model.bpm, meter)
  const { beats, anchor } = model
  const i = n + anchor
  const last = beats.length - 1
  if (i < 0) return beats[0] + i * (beats[1] - beats[0])
  if (i > last) return beats[last] + (i - last) * (beats[last] - beats[last - 1])
  return beats[i]
}

/** 时间 t 对应的拍号（小数，0 = 第 1 小节第 1 拍） */
export function beatAt(model: TempoModel, meter: Meter, t: number): number {
  if (model.kind === 'fixed') return (t - (model.offset ?? 0)) / fixedBeatSeconds(model.bpm, meter)
  const { beats, anchor } = model
  const last = beats.length - 1
  if (t < beats[0]) return (t - beats[0]) / (beats[1] - beats[0]) - anchor
  if (t >= beats[last]) return last + (t - beats[last]) / (beats[last] - beats[last - 1]) - anchor
  let lo = 0
  let hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (beats[mid] <= t) lo = mid
    else hi = mid
  }
  return lo + (t - beats[lo]) / (beats[lo + 1] - beats[lo]) - anchor
}

/** 时间 → "小节.拍"（从 1 开始；弱起部分显示为 0 小节） */
export function formatBarsBeats(model: TempoModel, meter: Meter, t: number): string {
  const n = Math.floor(beatAt(model, meter, t) + 1e-6)
  const bar = Math.floor(n / meter.beatsPerBar) + 1
  const beat = (((n % meter.beatsPerBar) + meter.beatsPerBar) % meter.beatsPerBar) + 1
  return `${bar}.${beat}`
}

/** 某一时刻的瞬时速度（BPM，四分音符计） */
export function tempoAt(model: TempoModel, meter: Meter, t: number): number {
  if (model.kind === 'fixed') return model.bpm
  const n = Math.floor(beatAt(model, meter, t))
  const gap = beatTime(model, meter, n + 1) - beatTime(model, meter, n)
  return (60 / gap) * (4 / meter.beatUnit)
}

/**
 * 从速度分析结果生成速度轨道。
 * - factor = 2：在每两拍中间插一拍；factor = 0.5：隔一拍取一拍（保留小节首拍所在的那一组）
 * - 漏拍（间隔明显比正常大）用均分补齐，保证小节数正确
 */
export function buildTrack(
  analysis: BeatAnalysis,
  factor: number,
  source: string,
): { model: TempoModel; beatsPerBar: number | null } | null {
  let beats = [...analysis.beats]
  if (beats.length < 4) return null
  const firstDown = analysis.downbeats.length ? analysis.downbeats[0] : beats[0]

  // 去掉假拍点。
  //
  // 检测器偶尔会把反拍的踩镲/装饰音当成拍点 —— 实测 96 BPM 的曲子开头会多检出
  // 两三个间隔只有半拍的「拍点」。补漏拍那一步只管少拍不管多拍，留着它们会让
  // 速度轨道开头出现 200 BPM 的一拍，然后才回到 96。
  //
  // 典型间隔取中位数（对少量异常值不敏感），比它 60% 还短的点直接丢掉。
  {
    const g = beats.slice(1).map((t, i) => t - beats[i]).sort((a, b) => a - b)
    const med = g[g.length >> 1]
    const cleaned: number[] = [beats[0]]
    for (let i = 1; i < beats.length; i++) {
      if (beats[i] - cleaned[cleaned.length - 1] < med * 0.6) continue
      cleaned.push(beats[i])
    }
    beats = cleaned
  }

  // 补漏拍
  const gaps = beats.slice(1).map((t, i) => t - beats[i])
  const typical = [...gaps].sort((a, b) => a - b)[gaps.length >> 1]
  const filled: number[] = [beats[0]]
  for (let i = 1; i < beats.length; i++) {
    const gap = beats[i] - beats[i - 1]
    const parts = Math.round(gap / typical)
    if (parts >= 2 && gap > typical * 1.6) {
      for (let k = 1; k < parts; k++) filled.push(beats[i - 1] + (gap * k) / parts)
    }
    filled.push(beats[i])
  }
  beats = filled

  if (factor === 2) {
    const doubled: number[] = []
    beats.forEach((t, i) => {
      doubled.push(t)
      if (i + 1 < beats.length) doubled.push((t + beats[i + 1]) / 2)
    })
    beats = doubled
  } else if (factor === 0.5) {
    const downIndex = nearestIndex(beats, firstDown)
    beats = beats.filter((_, i) => (i - downIndex) % 2 === 0)
  }

  const anchor = nearestIndex(beats, firstDown)
  const average = (60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0])

  // 拍号：按检测到的小节首拍之间有几拍来估计
  const counts = new Map<number, number>()
  for (let i = 0; i < analysis.downbeats.length - 1; i++) {
    const a = nearestIndex(beats, analysis.downbeats[i])
    const b = nearestIndex(beats, analysis.downbeats[i + 1])
    if (b > a) counts.set(b - a, (counts.get(b - a) ?? 0) + 1)
  }
  let beatsPerBar: number | null = null
  let best = 0
  for (const [n, c] of counts) {
    if (c > best && n >= 1 && n <= 12) {
      beatsPerBar = n
      best = c
    }
  }

  return { model: { kind: 'track', beats, anchor, average, source }, beatsPerBar }
}

function nearestIndex(values: number[], t: number): number {
  let best = 0
  for (let i = 1; i < values.length; i++) if (Math.abs(values[i] - t) < Math.abs(values[best] - t)) best = i
  return best
}
