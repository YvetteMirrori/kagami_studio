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

/**
 * 自动选择速度倍数，纠正 Beat This 常见的倍频误判。
 *
 * 模型在不少歌上会把八分音符脉冲当拍点（例如实际约 117 BPM 的歌，原始拍点在
 * 0.26 秒附近，偶尔跳到 0.5 秒）。这时原始中位 BPM 会超过 180，而且明显混着一批
 * 约等于两倍中位间隔的"长间隔"。对这类结果默认按半速（÷2）解释；如果实际是干净的
 * 高速歌曲（间隔很规整，没有成批的两倍间隔），保持原速。用户仍可在「速度与拍子」里
 * 手动选原速 / ÷2 / ×2 覆盖这里的选择。
 */
export function suggestTempoFactor(a: BeatAnalysis): 0.5 | 1 {
  if (a.beats.length < 4) return 1
  const gaps = a.beats
    .slice(1)
    .map((t, i) => t - a.beats[i])
    .filter((g) => Number.isFinite(g) && g > 1e-6)
    .sort((x, y) => x - y)
  if (gaps.length < 3) return 1
  const typical = gaps[gaps.length >> 1]
  const bpm = 60 / typical
  if (bpm <= 180) return 1
  // 模型在四分拍与八分拍之间摇摆时，会冒出一批 ~2 倍中位间隔的长间隔；
  // 真正的高速歌曲通常间隔一致，不会成批出现这种两倍间隔。
  const long = gaps.filter((g) => g >= typical * 1.7 && g <= typical * 2.35).length
  return long / gaps.length >= 0.08 ? 0.5 : 1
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

  // 拍号：按检测到的小节首拍之间有几拍来估计（用平滑前的拍点，保留检测到的小节分组）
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

  // 检测器逐拍有几十毫秒抖动（50fps 量化 + 前后摇摆）；直接拿单拍间隔画速度轨，
  // 会让一首恒速歌在 LCD / 速度轨上反复横跳。这里对拍间隔做 ±4 拍滑动平均，
  // 保持首拍、总时长与拍序号不变，只把高频抖动压下去，慢速的真实速度变化仍保留。
  const smoothed = smoothBeatIntervals(beats)
  const average = (60 * (smoothed.length - 1)) / (smoothed[smoothed.length - 1] - smoothed[0])
  return { model: { kind: 'track', beats: smoothed, anchor, average, source }, beatsPerBar }
}

/** 对拍间隔做对称滑动平均（窗口 9 拍），并按比例保持总时长不变 */
function smoothBeatIntervals(beats: number[]): number[] {
  const n = beats.length
  const half = 4
  const gaps = beats.slice(1).map((t, i) => t - beats[i])
  if (gaps.length < 5) return beats
  const smoothed = gaps.map((_, i) => {
    let sum = 0
    let count = 0
    for (let j = Math.max(0, i - half); j <= Math.min(gaps.length - 1, i + half); j++) {
      sum += gaps[j]
      count++
    }
    return sum / count
  })
  const before = gaps.reduce((a, b) => a + b, 0)
  const after = smoothed.reduce((a, b) => a + b, 0)
  if (!(before > 0) || !(after > 0)) return beats
  const k = before / after
  const out = [beats[0]]
  for (const g of smoothed) out.push(out[out.length - 1] + g * k)
  // 浮点累计误差之外不应漂移：末拍严格回到原始位置
  out[out.length - 1] = beats[n - 1]
  return out
}

function nearestIndex(values: number[], t: number): number {
  let best = 0
  for (let i = 1; i < values.length; i++) if (Math.abs(values[i] - t) < Math.abs(values[best] - t)) best = i
  return best
}
