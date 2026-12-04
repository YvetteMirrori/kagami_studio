import { MIN_GAP, settle, type FlexState } from './flex'
import type { Meter } from './metronome'
import type { BeatAnalysis } from './tempo'
import { buildTrack, fixedBeatSeconds, type TempoModel } from './tempoModel'

export interface AverageAlignment {
  /** 固定速度，第 1 小节从片段的第一个小节首拍开始 */
  model: TempoModel
  /** 估计的拍号（每小节几拍），估不出来是 null */
  beatsPerBar: number | null
  /** 每一拍一个 Flex 标记，挪到固定网格上 */
  flex: FlexState
  /** 实际用的速度（BPM，四分音符计） */
  bpm: number
}

/** 平均速度（BPM，四分音符计），和"用平均速度替代"用同一套拍点 */
export function averageTempo(analysis: BeatAnalysis, factor: number, meter: Meter): number | null {
  const built = buildTrack(analysis, factor, '')
  if (!built || built.model.kind !== 'track') return null
  return (built.model.average * 4) / meter.beatUnit
}

/**
 * 用平均速度替代：项目速度改成固定的平均速度，片段的每一拍用 Flex 挪到这个固定网格上。
 *
 * - 拍点用的是速度分析的结果（和"应用到项目速度"一样会补漏拍、按速度倍数调整）
 * - 第一个小节首拍保持在原位，作为第 1 小节第 1 拍，其他拍按固定间隔排开
 * - analysis 必须是原始音频上的分析结果（Flex 标记的 src 是原始时间）
 */
export function alignToAverage(
  analysis: BeatAnalysis,
  factor: number,
  meter: Meter,
  duration: number,
  round: boolean,
): AverageAlignment | null {
  const built = buildTrack(analysis, factor, '')
  if (!built || built.model.kind !== 'track') return null
  const { beats, anchor, average } = built.model
  // track 的平均速度按"检测到的拍"计；换成四分音符计的 BPM，这样固定网格的一拍正好对应检测到的一拍
  const exact = (average * 4) / meter.beatUnit
  const bpm = round ? Math.round(exact) : Math.round(exact * 10) / 10
  const step = fixedBeatSeconds(bpm, { ...meter, beatsPerBar: built.beatsPerBar ?? meter.beatsPerBar })
  const offset = beats[anchor]

  const targets = beats
    .map((src, i) => ({ id: i, src, dst: offset + (i - anchor) * step, strength: 1 }))
    // 片段开头之前、结尾之后的拍挪不了；目标落到 0 秒以前的（很早的弱起）也跳过
    .filter((m) => m.src > MIN_GAP && m.src < duration - MIN_GAP && m.dst > MIN_GAP)
  return {
    model: { kind: 'fixed', bpm, offset },
    beatsPerBar: built.beatsPerBar,
    flex: { markers: settle(targets), threshold: 0 },
    bpm,
  }
}
