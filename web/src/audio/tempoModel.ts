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
export function suggestTempoFactor(a: BeatAnalysis): 0.5 | 1 | 2 {
  if (a.beats.length < 4) return 1
  const gaps = a.beats
    .slice(1)
    .map((t, i) => t - a.beats[i])
    .filter((g) => Number.isFinite(g) && g > 1e-6)
    .sort((x, y) => x - y)
  if (gaps.length < 3) return 1
  const typical = gaps[gaps.length >> 1]
  const bpm = 60 / typical
  const meter = prepareBeatGrid(a, 1)?.beatsPerBar ?? null

  // 干净的 6 拍分组 + 偏快的速度（实测 150–180 之间也会出现）：常见于慢速 3/4
  // 歌被模型按八分脉冲报成 6/4（例如《Позови меня тихо по имени》原始 176.5 拍/分，
  // 实际约为 88 拍/分的 3/4），或者快 6/8 被按 6/4 跟踪。按半速解释更合理；
  // 4/4 的真正高速歌（如 185 拍/分）分组是 4 拍，不会走到这里。
  if (bpm > 150 && meter === 6) return 0.5
  if (bpm <= 180) {
    // 整首半速误判：Beat This 只报出约 65–81 BPM，但 librosa 的帧级速度估计绝大多数
    // 落在两倍速度附近且与 Beat This 的中位速度一致。没有独立证据时不动（避免把真的
    // 慢歌翻倍）；2/4 且 76 BPM 以上不动（进行曲/慢歌常见，例如《Конь》约 81 BPM）；
    // 1 拍分组不可靠，也不动。4/4 的慢速歌曲只有在证据明显偏向两倍速度时才 ×2。
    const ev = a.tempoEvidence
    if (
      bpm < 100 &&
      ev &&
      Math.abs(ev.bpm - bpm) <= bpm * 0.1 &&
      ev.votesDouble >= 50 &&
      ev.votesDouble >= ev.votes * 2 &&
      (meter === 4 || (meter === 2 && bpm < 76))
    ) {
      return 2
    }
    return 1
  }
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

interface PreparedBeatGrid {
  /** 清理、补漏拍、倍频换算后的拍点时间（秒，未平滑） */
  beats: number[]
  /** 第 1 小节第 1 拍在 beats 里的下标 */
  anchor: number
  beatsPerBar: number | null
  firstDown: number
}

/**
 * 清理 + 补漏拍 + 倍频换算。buildTrack（跟随拍点）和恒速拟合共用这一份拍点整理。
 * - factor = 2：在每两拍中间插一拍；factor = 0.5：隔一拍取一拍（保留小节首拍所在的那一组）
 * - 漏拍（间隔明显比正常大）用均分补齐，保证小节数正确
 */
function prepareBeatGrid(analysis: BeatAnalysis, factor: number): PreparedBeatGrid | null {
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

  // 补漏拍：大多数“长间隔”是检测器漏拍，按全曲中位间隔均分补齐。但真实变速歌
  // 也可能出现成段的半速/倍速段落（例如 72↔144 BPM 的段落切换）：这类慢段的
  // 每个拍间隔约 2 倍中位间隔，不能一律当成漏拍补掉，否则整首歌会被抹平成快段
  // 速度，最后误判为恒速。
  //
  // 用“慢段的小节首拍间距是否跟着一起变长”来区分两者：
  //   · 真慢段：4/4 慢段的小节首拍间距约是快段的 2 倍（≥1.7 倍），保留；
  //   · 漏拍：拍间隔变长，但小节首拍间距基本还在快段小节长度附近，补齐。
  // 没有足够的小节首拍证据时按漏拍处理，避免把检测器的半速漂移保留成假变速。
  const gaps = beats.slice(1).map((t, i) => t - beats[i])
  const globalTypical = [...gaps].sort((a, b) => a - b)[gaps.length >> 1]
  const downbeatSpacing = (times: number[]): number => {
    const spacing: number[] = []
    for (let i = 1; i < times.length; i++) spacing.push(times[i] - times[i - 1])
    spacing.sort((a, b) => a - b)
    return spacing.length ? spacing[spacing.length >> 1] : 0
  }
  // 候选慢段：把相邻的长间隔合并；中间最多隔两个正常间隔的仍算同一段。
  const longGap = gaps.map((g) => g > globalTypical * 1.6)
  const regions: { first: number; last: number }[] = []
  for (let i = 0; i < longGap.length; i++) {
    if (!longGap[i]) continue
    const prev = regions[regions.length - 1]
    if (prev && i - prev.last <= 3) prev.last = i
    else regions.push({ first: i, last: i })
  }
  const preservedGap = new Set<number>()
  // 只有整首未做倍频换算（factor === 1）时才保留真实慢段。整首 ÷2/×2 时局部慢段
  // 会被同一把倍率再翻一次（例如本来是 187 BPM 的段落被先按半速再除 2），
  // 需要另外的逐段倍频逻辑，这里仍按漏拍补齐，避免把局部段落的八度弄错。
  if (factor === 1) {
    const downbeatIdx = analysis.downbeats.map((t) => nearestIndex(beats, t))
    for (const region of regions) {
      const longInRegion: number[] = []
      for (let i = region.first; i <= region.last; i++) if (longGap[i]) longInRegion.push(gaps[i])
      // 至少连续出现几次长间隔才算一段速度变化；孤立的大空洞是检测/静音问题。
      if (longInRegion.length < 3) continue
      longInRegion.sort((a, b) => a - b)
      if (longInRegion[longInRegion.length >> 1] > globalTypical * 3) continue
      const inRegion = (i: number) => downbeatIdx[i] >= region.first && downbeatIdx[i] <= region.last + 1
      const inside = analysis.downbeats.filter((_, i) => inRegion(i))
      const outsideGaps: number[] = []
      for (let i = 0; i + 1 < analysis.downbeats.length; i++) {
        if (!inRegion(i) && !inRegion(i + 1)) outsideGaps.push(analysis.downbeats[i + 1] - analysis.downbeats[i])
      }
      if (inside.length < 2 || outsideGaps.length < 2) continue
      outsideGaps.sort((a, b) => a - b)
      const outside = outsideGaps[outsideGaps.length >> 1]
      if (!(outside > 0) || downbeatSpacing(inside) < outside * 1.7) continue
      for (let i = region.first; i <= region.last; i++) if (longGap[i]) preservedGap.add(i)
    }
  }
  const filled: number[] = [beats[0]]
  for (let i = 1; i < beats.length; i++) {
    const gap = beats[i] - beats[i - 1]
    const parts = Math.round(gap / globalTypical)
    if (!preservedGap.has(i - 1) && parts >= 2 && gap > globalTypical * 1.6) {
      for (let k = 1; k < parts; k++) filled.push(beats[i - 1] + (gap * k) / parts)
    }
    filled.push(beats[i])
  }
  beats = filled

  // ×2 通常用于纠正“半速识别”：拍号也要从半小节回推。先记录变换前的拍号，
  // 避免把 4/4 慢歌的 2/4（半小节首拍）直接翻成 8/4。
  const meterBeforeFactor = factor === 2 ? estimateBeatsPerBar(beats, analysis.downbeats) : null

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
  let beatsPerBar = estimateBeatsPerBar(beats, analysis.downbeats)
  if (factor === 2 && meterBeforeFactor !== null) {
    // 半速纠正：2/4 的半小节首拍回推为 4/4；其他拍号保持不变（避免 4/4 变成 8/4）
    beatsPerBar = meterBeforeFactor === 2 ? 4 : meterBeforeFactor
  }

  return { beats, anchor, beatsPerBar, firstDown }
}

/** 按检测到的拍点估算每小节拍数（忽略 1–12 之外的分组） */
function estimateBeatsPerBar(beats: number[], downbeats: number[]): number | null {
  const counts = new Map<number, number>()
  for (let i = 0; i < downbeats.length - 1; i++) {
    const a = nearestIndex(beats, downbeats[i])
    const b = nearestIndex(beats, downbeats[i + 1])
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
  // 1/4 很罕见；live 录音里 downbeat 抖动时，1 拍与 2 拍的分组计数往往很接近。
  // 2 拍分组至少有 1 拍的 80% 时按 2/4 处理（实测现场版《Конь》原为 1/4）。
  if (beatsPerBar === 1 && (counts.get(2) ?? 0) >= best * 0.8) beatsPerBar = 2
  return beatsPerBar
}

/** 恒速拟合结果 */
export interface ConstantTempoFit {
  /** 四分音符计的 BPM */
  bpm: number
  /** 固定速度网格第 0 拍（第 1 小节第 1 拍）的时间（秒） */
  offset: number
  /** 落在恒速网格容差内的拍点比例（0–1） */
  inlierRatio: number
}

/** 速度识别的默认模式：恒速拟合优先；证据不够就保留逐拍速度轨道 */
export type TempoMode = 'constant' | 'follow'

/** 恒速拟合时，拍间隔与中位间隔相差不超过这个比例就算正常拍（检测抖动在 ±10% 内） */
const CONSTANT_INTERVAL_TOLERANCE = 0.12
/** 至少这么多拍间隔落在正常范围内，才把这首歌当作恒速 */
const CONSTANT_MIN_INLIER_RATIO = 0.85

/**
 * 恒速拟合：看拍间隔是否集中在同一个周期附近，而不是拿一条直线去对拍点的累计相位。
 *
 * Beat This 在中后段偶尔会连续几十拍把拍点报偏（或漏拍 / 多拍），这些误差会累计成
 * 相位漂移，让整首恒速歌对直线回归的残差很大；但除了这几段，绝大多数拍间隔仍落在
 * 中位周期附近。所以用「正常间隔占比 + 正常间隔平均周期」判断恒速、算 BPM；
 * 首拍位置直接取检测到的第一个小节首拍。这样不会被局部误检带偏，也能把真正
 * 渐快 / 渐慢 / 分段变速（大量拍间隔持续偏离中位周期）判成跟随拍点。
 */
function fitConstantFromGrid(grid: PreparedBeatGrid, beatUnit: number): ConstantTempoFit | null {
  const beats = grid.beats
  if (beats.length < 4) return null
  const gaps = beats.slice(1).map((t, i) => t - beats[i]).filter((g) => Number.isFinite(g) && g > 1e-6)
  if (gaps.length < 3) return null
  const sorted = [...gaps].sort((a, b) => a - b)
  const median = sorted[sorted.length >> 1]
  if (!(median > 0)) return null
  const lo = median * (1 - CONSTANT_INTERVAL_TOLERANCE)
  const hi = median * (1 + CONSTANT_INTERVAL_TOLERANCE)
  const normal = gaps.filter((g) => g >= lo && g <= hi)
  if (!normal.length) return null
  const period = normal.reduce((a, b) => a + b, 0) / normal.length
  if (!(period > 0)) return null
  return {
    bpm: (60 / period) * (4 / beatUnit),
    offset: Math.max(0, beats[grid.anchor]),
    inlierRatio: normal.length / gaps.length,
  }
}

/**
 * 对识别结果做恒速拟合。适合大多数有节拍器的录音室歌曲；拍点局部误检会被当作
 * 离群点剔除，结果是一个稳定的 BPM、首拍 offset，以及能落在网格上的拍点比例。
 */
export function fitConstantTempo(analysis: BeatAnalysis, factor: number, beatUnit = 4): ConstantTempoFit | null {
  const grid = prepareBeatGrid(analysis, factor)
  if (!grid) return null
  return fitConstantFromGrid(grid, beatUnit)
}

/** 局部速度趋势：用于发现「整体虽然都在 ±12% 容差内，但一路渐快 / 渐慢或明显分段变速」的歌 */
export interface TempoTrend {
  /** p10–p90 局部速度的跨度（相对局部速度中位数的比例，例如 0.09 = 9%） */
  spread: number
  /** 线性趋势在整首上的变化比例（正数 = 越来越快，如 0.08 = 加快 8%） */
  slope: number
  /** 参与统计的局部窗口数（每 20 秒一个窗口） */
  windows: number
}

const TREND_WINDOW_SECONDS = 20
const TREND_MIN_GAPS = 6
const TREND_MIN_WINDOWS = 3
/** 只看中位速度 0.75–1.33 倍范围内的局部窗口，忽略局部八度误判（70↔140） */
const TREND_OCTAVE_LOW = 0.75
const TREND_OCTAVE_HIGH = 1.33
/** 有明显速度趋势：局部跨度 ≥5% 且整首趋势 ≥4%；或局部跨度本身 ≥15%（如 A→B→A） */
const TREND_SPREAD_WITH_SLOPE = 0.05
const TREND_SLOPE_MIN = 0.04
const TREND_SPREAD_STEP = 0.15

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** 从已经平滑/倍频换算好的拍点里算局部速度趋势（返回 null 表示窗口太少，无法判断） */
function trendFromBeats(beats: number[]): TempoTrend | null {
  const gaps: number[] = []
  for (let i = 1; i < beats.length; i++) {
    const g = beats[i] - beats[i - 1]
    if (Number.isFinite(g) && g > 1e-6) gaps.push(g)
  }
  if (gaps.length < TREND_MIN_GAPS * TREND_MIN_WINDOWS) return null
  const global = 60 / medianOf(gaps)
  if (!(global > 0)) return null
  const bins = new Map<number, number[]>()
  for (let i = 0; i < gaps.length; i++) {
    const mid = (beats[i] + beats[i + 1]) / 2
    const k = Math.floor(mid / TREND_WINDOW_SECONDS)
    const list = bins.get(k)
    if (list) list.push(60 / gaps[i])
    else bins.set(k, [60 / gaps[i]])
  }
  let local: { t: number; bpm: number }[] = []
  for (const [k, values] of bins) {
    if (values.length < TREND_MIN_GAPS) continue
    const bpm = medianOf(values)
    if (bpm >= global * TREND_OCTAVE_LOW && bpm <= global * TREND_OCTAVE_HIGH) {
      local.push({ t: k * TREND_WINDOW_SECONDS, bpm })
    }
  }
  if (local.length < TREND_MIN_WINDOWS) return null
  local.sort((a, b) => a.t - b.t)
  const vals = local.map((x) => x.bpm).sort((a, b) => a - b)
  const m = medianOf(vals)
  if (!(m > 0)) return null
  const p10 = vals[Math.floor((vals.length - 1) * 0.1)]
  const p90 = vals[Math.floor((vals.length - 1) * 0.9)]
  let mt = 0
  let mb = 0
  for (const x of local) {
    mt += x.t
    mb += x.bpm
  }
  mt /= local.length
  mb /= local.length
  let num = 0
  let den = 0
  for (const x of local) {
    num += (x.t - mt) * (x.bpm - mb)
    den += (x.t - mt) ** 2
  }
  const slopeBpmPerSec = den > 0 ? num / den : 0
  const span = Math.max(1, local[local.length - 1].t - local[0].t)
  return {
    spread: (p90 - p10) / m,
    slope: (slopeBpmPerSec * span) / m,
    windows: local.length,
  }
}

/**
 * 这首歌的局部速度趋势（用和跟随拍点相同的平滑后拍点计算）。
 * 返回 null 表示歌太短，窗口数不够。
 */
export function tempoTrend(analysis: BeatAnalysis, factor: number): TempoTrend | null {
  const grid = prepareBeatGrid(analysis, factor)
  if (!grid) return null
  return trendFromBeats(smoothBeatIntervals(grid.beats))
}

function isVariableTrend(trend: TempoTrend | null): boolean {
  if (!trend) return false
  return (
    (trend.spread >= TREND_SPREAD_WITH_SLOPE && Math.abs(trend.slope) >= TREND_SLOPE_MIN) ||
    trend.spread >= TREND_SPREAD_STEP
  )
}

/** 在已经算好的拍点与恒速拟合上判断模式：间隔在容差内、但一路渐快/渐慢也算变速 */
function decideTempoMode(grid: PreparedBeatGrid, fit: ConstantTempoFit | null): TempoMode {
  if (!fit || fit.inlierRatio < CONSTANT_MIN_INLIER_RATIO) return 'follow'
  const trend = trendFromBeats(smoothBeatIntervals(grid.beats))
  return isVariableTrend(trend) ? 'follow' : 'constant'
}

/**
 * 自动判断这首歌该用恒速还是跟随拍点：
 * - 恒速拟合覆盖不到 85% 拍点 → 跟随拍点；
 * - 间隔都在容差内、但局部速度一路渐快/渐慢（≥5% 跨度且 ≥4% 趋势），或明显分段变化（≥15% 跨度）→ 跟随拍点；
 * - 其余选恒速。
 */
export function suggestTempoMode(analysis: BeatAnalysis, factor: number): TempoMode {
  const grid = prepareBeatGrid(analysis, factor)
  if (!grid) return 'follow'
  const fit = fitConstantFromGrid(grid, 4)
  return decideTempoMode(grid, fit)
}

/**
 * 生成要应用到工程里的速度：
 * - mode = 'constant'：{ kind: 'fixed', bpm, offset }，网格是匀速的（恒速歌曲推荐）
 * - mode = 'follow'：逐拍速度轨道（现场 / rubato / 确认变速时用）
 * - mode = 'auto'（默认）：按 suggestTempoMode 的结论选
 */
export function buildTempo(
  analysis: BeatAnalysis,
  factor: number,
  source: string,
  opts: { beatUnit?: number; mode?: TempoMode | 'auto' } = {},
): { model: TempoModel; beatsPerBar: number | null; mode: TempoMode } | null {
  const beatUnit = opts.beatUnit ?? 4
  const grid = prepareBeatGrid(analysis, factor)
  if (!grid) return null
  const requested = opts.mode ?? 'auto'
  const fit = fitConstantFromGrid(grid, beatUnit)
  const mode: TempoMode = requested === 'auto' ? decideTempoMode(grid, fit) : requested
  if (mode === 'constant' && fit) {
    return { model: { kind: 'fixed', bpm: fit.bpm, offset: fit.offset }, beatsPerBar: grid.beatsPerBar, mode }
  }
  const smoothed = smoothBeatIntervals(grid.beats, TRACK_SMOOTH_OPTIONS)
  const average = (60 * (smoothed.length - 1)) / (smoothed[smoothed.length - 1] - smoothed[0])
  return { model: { kind: 'track', beats: smoothed, anchor: grid.anchor, average, source }, beatsPerBar: grid.beatsPerBar, mode: 'follow' }
}

/**
 * 从速度分析结果生成逐拍速度轨道（跟随拍点）。
 * - factor = 2 / 0.5：倍频换算（见 prepareBeatGrid）
 * - 对拍间隔做平滑（见 smoothBeatIntervals），不把单拍抖动直接做成速度跳变
 */
export function buildTrack(
  analysis: BeatAnalysis,
  factor: number,
  source: string,
): { model: TempoModel; beatsPerBar: number | null } | null {
  const grid = prepareBeatGrid(analysis, factor)
  if (!grid) return null
  const smoothed = smoothBeatIntervals(grid.beats, TRACK_SMOOTH_OPTIONS)
  const average = (60 * (smoothed.length - 1)) / (smoothed[smoothed.length - 1] - smoothed[0])
  return { model: { kind: 'track', beats: smoothed, anchor: grid.anchor, average, source }, beatsPerBar: grid.beatsPerBar }
}

interface SmoothBeatOptions {
  /** 对称窗口的半宽（拍）：默认 4，即 9 拍窗口（趋势检测沿用旧口径） */
  half?: number
  /** 单个拍点相对原始时间允许的最大修正量（秒）；不填则不封顶 */
  maxShiftSeconds?: number
  /** 先剔除孤立的单拍异常间隔（两端相邻间隔都正常时才替换） */
  cleanIsolated?: boolean
}

/** 正式跟随速度轨的平滑参数：13 拍窗口 + 孤立毛刺清理 + 拍点最多修正 0.4 秒 */
const TRACK_SMOOTH_OPTIONS: SmoothBeatOptions = { half: 6, maxShiftSeconds: 0.4, cleanIsolated: true }

/**
 * 对拍间隔做对称滑动平均，并按比例保持总时长不变。
 * - 默认 9 拍窗口供趋势/模式检测使用；
 * - 正式速度轨用 13 拍更稳的窗口（TRACK_SMOOTH_OPTIONS），并限制单个拍点
 *   相对原始位置的修正量，避免长窗口在速度切换处把网格拖得太远。
 */
function smoothBeatIntervals(beats: number[], opts: SmoothBeatOptions = {}): number[] {
  const n = beats.length
  const half = opts.half ?? 4
  const gaps = beats.slice(1).map((t, i) => t - beats[i])
  if (gaps.length < 5) return beats
  let source = gaps
  if (opts.cleanIsolated) {
    // 只处理孤立的单拍毛刺：前后相邻拍都在正常范围、只有这一拍突然偏离才替换。
    // 真正的变速段通常连续多拍都偏离，不会走到这里，避免把段切换抹平。
    source = gaps.map((g, i) => {
      if (i === 0 || i === gaps.length - 1) return g
      const near: number[] = []
      for (let j = Math.max(0, i - 2); j <= Math.min(gaps.length - 1, i + 2); j++) if (j !== i) near.push(gaps[j])
      near.sort((a, b) => a - b)
      const med = near[near.length >> 1]
      const dev = near.map((v) => Math.abs(v - med)).sort((a, b) => a - b)
      const limit = Math.max(med * 0.25, dev[dev.length >> 1] * 1.4826 * 4)
      if (Math.abs(g - med) <= limit) return g
      const prevNormal = Math.abs(gaps[i - 1] - med) <= limit
      const nextNormal = Math.abs(gaps[i + 1] - med) <= limit
      return prevNormal && nextNormal ? med : g
    })
  }
  const smoothed = source.map((_, i) => {
    let sum = 0
    let count = 0
    for (let j = Math.max(0, i - half); j <= Math.min(gaps.length - 1, i + half); j++) {
      sum += source[j]
      count++
    }
    return sum / count
  })
  const before = gaps.reduce((a, b) => a + b, 0)
  const after = smoothed.reduce((a, b) => a + b, 0)
  if (!(before > 0) || !(after > 0)) return beats
  const k = before / after
  const out = [beats[0]]
  const maxShift = opts.maxShiftSeconds
  for (let i = 1; i < n; i++) {
    // 浮点累计误差之外不应漂移：末拍严格回到原始位置
    if (i === n - 1) {
      out.push(beats[n - 1])
      break
    }
    const target = out[out.length - 1] + smoothed[i - 1] * k
    if (maxShift === undefined) out.push(target)
    else out.push(beats[i] + Math.max(-maxShift, Math.min(maxShift, target - beats[i])))
  }
  return out
}

function nearestIndex(values: number[], t: number): number {
  let best = 0
  for (let i = 1; i < values.length; i++) if (Math.abs(values[i] - t) < Math.abs(values[best] - t)) best = i
  return best
}
