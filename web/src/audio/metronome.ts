/** 每一步的强度：0 静音，1 弱（细分），2 普通（拍），3 重音（小节首拍） */
export type StepLevel = 0 | 1 | 2 | 3

export interface Meter {
  /** 每小节几拍，例如 4/4 里的 4 */
  beatsPerBar: number
  /** 以几分音符为一拍，例如 4/4 里下面的 4 */
  beatUnit: number
  /** 每拍分成几步（1 = 只响拍子，2 = 八分，3 = 三连音，4 = 十六分） */
  subdivision: number
}

/** 每种强度的节拍器音量（0~1），播放和节拍器轨道的波形都用它 */
export const CLICK_VELOCITY: Record<1 | 2 | 3, number> = { 1: 0.35, 2: 0.7, 3: 1 }

export const MIN_BPM = 20
export const MAX_BPM = 300

export function clampBpm(bpm: number): number {
  return Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm * 10) / 10))
}

/** 默认图案：小节首拍重音，每拍普通，细分弱音 */
export function defaultPattern(meter: Meter): StepLevel[] {
  const total = meter.beatsPerBar * meter.subdivision
  return Array.from({ length: total }, (_, i): StepLevel => {
    if (i === 0) return 3
    return i % meter.subdivision === 0 ? 2 : 1
  })
}
