/**
 * 网格：拍 ↔ 秒（按项目速度）、拍 ↔ 小节（按拍号变化）、吸附。
 * 拍从 0 起算，0 = 第 1 小节第 1 拍；显示给人看的小节号从 1 起算。
 */
import type { Meter } from '../audio/metronome'
import { beatAt, beatTime } from '../audio/tempoModel'
import type { Doc, MeterChange, Snap } from './types'

type Grid = Pick<Doc, 'tempo' | 'beatUnit' | 'meters'>

const asMeter = (g: Grid): Meter => ({ beatsPerBar: g.meters[0]?.beatsPerBar ?? 4, beatUnit: g.beatUnit, subdivision: 1 })

/** 第 beat 拍（可以是小数）的时间（秒） */
export function timeOf(g: Grid, beat: number): number {
  const m = asMeter(g)
  const n = Math.floor(beat)
  const t0 = beatTime(g.tempo, m, n)
  return beat === n ? t0 : t0 + (beatTime(g.tempo, m, n + 1) - t0) * (beat - n)
}

/** 时间（秒）→ 第几拍（小数） */
export function beatOf(g: Grid, t: number): number {
  return beatAt(g.tempo, asMeter(g), t)
}

/** 第 bar 小节（0 起算）从第几拍开始；第 1 小节之前（弱起）按第一个拍号往前推 */
export function barStart(meters: MeterChange[], bar: number): number {
  const first = meters[0]?.beatsPerBar ?? 4
  if (bar <= 0) return bar * first
  let beat = 0
  for (let i = 0; i < meters.length; i++) {
    const m = meters[i]
    const next = meters[i + 1]?.bar ?? Infinity
    if (bar <= next) return beat + (bar - m.bar) * m.beatsPerBar
    beat += (next - m.bar) * m.beatsPerBar
  }
  return beat
}

/** 某一拍在第几小节（0 起算）、小节里的第几拍（小数，0 起算）、这一小节几拍 */
export function barAtBeat(meters: MeterChange[], beat: number): { bar: number; inBar: number; beatsPerBar: number } {
  const first = meters[0]?.beatsPerBar ?? 4
  if (beat < 0) {
    const bar = Math.floor(beat / first)
    return { bar, inBar: beat - bar * first, beatsPerBar: first }
  }
  let start = 0
  for (let i = 0; i < meters.length; i++) {
    const m = meters[i]
    const nextBar = meters[i + 1]?.bar ?? Infinity
    const span = (nextBar - m.bar) * m.beatsPerBar
    if (beat < start + span) {
      const k = Math.floor((beat - start) / m.beatsPerBar)
      return { bar: m.bar + k, inBar: beat - start - k * m.beatsPerBar, beatsPerBar: m.beatsPerBar }
    }
    start += span
  }
  // meters 为空时（工程刚建、还没设过拍号）按 4/4 兜底，
  // 和这个文件里 barStart / beatsPerBarAt 的处理保持一致
  const last = meters[meters.length - 1]
  if (!last) return { bar: 0, inBar: beat, beatsPerBar: 4 }
  return { bar: last.bar, inBar: beat - start, beatsPerBar: last.beatsPerBar }
}

/** 某一小节的拍号（每小节几拍） */
export const beatsPerBarAt = (meters: MeterChange[], bar: number) =>
  [...meters].reverse().find((m) => m.bar <= bar)?.beatsPerBar ?? meters[0]?.beatsPerBar ?? 4

/** 每个吸附单位是几拍；bar 按所在小节算 */
const SNAP_STEP: Record<Exclude<Snap, 'bar' | 'off'>, number> = {
  beat: 1,
  half: 0.5,
  quarter: 0.25,
  /** 1/8 拍 */
  eighth: 0.125,
  /** 1/16 拍 */
  sixteenth: 0.0625,
  /** 三连音：1/8 拍三等分 */
  eighthT: 1 / 3,
  /** 1/16 拍三等分 */
  sixteenthT: 1 / 6,
}

/**
 * 吸附单位换算成拍数。
 * - bar：按第一小节的拍数（微移时没有"所在小节"的概念，用这个最稳）
 * - off：返回一个很小的值，这样「不吸附」时 ⌥←/→ 仍然能细调
 */
export function snapStep(snap: Snap, meters: MeterChange[]): number {
  if (snap === 'bar') return meters[0]?.beatsPerBar ?? 4
  if (snap === 'off') return 0.0625
  return SNAP_STEP[snap]
}

/** 吸附到最近的网格点 */
export function snapBeat(meters: MeterChange[], beat: number, snap: Snap): number {
  if (snap === 'off') return beat
  if (snap === 'bar') {
    const { bar, inBar, beatsPerBar } = barAtBeat(meters, beat)
    return inBar < beatsPerBar / 2 ? barStart(meters, bar) : barStart(meters, bar + 1)
  }
  const step = SNAP_STEP[snap]
  return Math.round(beat / step) * step
}

/** 向下吸附（选区开头） */
export function snapFloor(meters: MeterChange[], beat: number, snap: Snap): number {
  if (snap === 'off') return beat
  if (snap === 'bar') return barStart(meters, barAtBeat(meters, beat + 1e-9).bar)
  const step = SNAP_STEP[snap]
  return Math.floor(beat / step + 1e-9) * step
}

/** 向上吸附（选区结尾） */
export function snapCeil(meters: MeterChange[], beat: number, snap: Snap): number {
  if (snap === 'off') return beat
  if (snap === 'bar') {
    const { bar, inBar } = barAtBeat(meters, beat - 1e-9)
    return inBar < 1e-9 ? barStart(meters, bar) : barStart(meters, bar + 1)
  }
  const step = SNAP_STEP[snap]
  return Math.ceil(beat / step - 1e-9) * step
}

/** 拍 → "小节.拍.细分"（从 1 起算），细分是十六分之几拍 */
export function formatPosition(meters: MeterChange[], beat: number): string {
  const { bar, inBar } = barAtBeat(meters, beat + 1e-6)
  const b = Math.floor(inBar)
  const sixteenth = Math.floor((inBar - b) * 4)
  return `${bar + 1}.${b + 1}.${sixteenth + 1}`
}

/** 拍 → "小节.拍"（标尺、表格用） */
export function formatBarBeat(meters: MeterChange[], beat: number): string {
  const { bar, inBar } = barAtBeat(meters, beat + 1e-6)
  return `${bar + 1}.${Math.floor(inBar) + 1}`
}

/** 秒 → "分:秒.毫秒" */
export function formatTime(seconds: number): string {
  const sign = seconds < 0 ? '-' : ''
  // 先取整到毫秒再拆分钟和秒。
  // 原来的写法是「先算分钟，再把余下的秒 toFixed(3)」，59.9996 会先落在 59 秒上、
  // 再被四舍五入成 "60.000"，显示成 "0:60.000" 而不是 "1:00.000"。
  const totalMs = Math.round(Math.abs(seconds) * 1000)
  const m = Math.floor(totalMs / 60000)
  const restMs = totalMs - m * 60000
  const sec = Math.floor(restMs / 1000)
  const ms = restMs - sec * 1000
  return `${sign}${m}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`
}

/** 某一刻的瞬时速度（BPM，四分音符计） */
export function tempoAtTime(g: Grid, t: number): number {
  if (g.tempo.kind === 'fixed') return g.tempo.bpm
  const n = Math.floor(beatOf(g, t))
  const gap = timeOf(g, n + 1) - timeOf(g, n)
  return (60 / gap) * (4 / g.beatUnit)
}

/**
 * 当前小节（t 所在小节）的稳健平均 BPM：至少 3 拍时去掉最高/最低各一拍再平均。
 * 用于 LCD 等展示，避免相邻拍间隔的瞬时抖动静止跳动；固定速度直接返回 bpm。
 */
export function barAverageTempo(g: Grid, t: number): number {
  if (g.tempo.kind === 'fixed') return g.tempo.bpm
  const b = beatOf(g, t)
  const { bar, beatsPerBar } = barAtBeat(g.meters, b)
  const start = barStart(g.meters, bar)
  const values: number[] = []
  for (let k = 0; k < beatsPerBar; k++) {
    const gap = timeOf(g, start + k + 1) - timeOf(g, start + k)
    if (gap > 0) values.push((60 / gap) * (4 / g.beatUnit))
  }
  if (!values.length) return tempoAtTime(g, t)
  values.sort((a, b) => a - b)
  const trimmed = values.length >= 3 ? values.slice(1, -1) : values
  return trimmed.reduce((a, b) => a + b, 0) / trimmed.length
}

/** 时间区间 [t0, t1] 里的每个小节开头：{bar（0 起算）, beat, time} */
export function barsInRange(g: Grid, t0: number, t1: number): { bar: number; beat: number; time: number }[] {
  const out: { bar: number; beat: number; time: number }[] = []
  let bar = barAtBeat(g.meters, beatOf(g, t0)).bar
  for (let guard = 0; guard < 5000; guard++, bar++) {
    const beat = barStart(g.meters, bar)
    const time = timeOf(g, beat)
    if (time > t1) break
    if (time >= t0 - 1e-6) out.push({ bar, beat, time })
  }
  return out
}
