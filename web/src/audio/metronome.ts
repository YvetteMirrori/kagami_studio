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

/** 节拍器音色（内置几种，够区分拍子/细分） */
export type ClickSound = 'beep' | 'wood' | 'tick' | 'rim'

export const CLICK_SOUNDS: { id: ClickSound; label: string }[] = [
  { id: 'beep', label: '电子音' },
  { id: 'wood', label: '木鱼' },
  { id: 'tick', label: '滴答' },
  { id: 'rim', label: '鼓边' },
]

export interface ClickSoundSpec {
  osc: 'triangle' | 'square' | 'sine' | 'sawtooth'
  /** 弱 / 拍 / 重音 三档的音高（Hz） */
  pitch: [number, number, number]
  attack: number
  decay: number
  release: number
  /** 触发后保持多久（秒） */
  dur: number
}

/** 每种音色的合成参数。弱/拍/重音靠音高 + 力度区分，和三档强度对应 */
export const CLICK_SOUND_SPEC: Record<ClickSound, ClickSoundSpec> = {
  beep: { osc: 'triangle', pitch: [880, 1320, 1760], attack: 0.001, decay: 0.04, release: 0.01, dur: 0.03 },
  wood: { osc: 'square', pitch: [330, 495, 660], attack: 0.001, decay: 0.02, release: 0.005, dur: 0.02 },
  tick: { osc: 'sine', pitch: [1200, 1800, 2400], attack: 0.001, decay: 0.012, release: 0.004, dur: 0.015 },
  rim: { osc: 'sawtooth', pitch: [520, 780, 1040], attack: 0.001, decay: 0.015, release: 0.004, dur: 0.02 },
}

/** 按比例重采样到新长度（改细分时保留自定义图案：16 步→8 步丢掉一半、8→16 每个重复两次） */
export function resamplePattern(pattern: StepLevel[], length: number): StepLevel[] {
  if (length <= 0) return []
  if (pattern.length === length) return pattern.slice()
  const out: StepLevel[] = []
  for (let i = 0; i < length; i++) out.push(pattern[Math.floor((i * pattern.length) / length)] ?? 0)
  return out
}

export type PatternPreset = 'default' | 'beats' | 'sub'

export const PATTERN_PRESETS: { id: PatternPreset; label: string }[] = [
  { id: 'default', label: '默认' },
  { id: 'beats', label: '只响拍子' },
  { id: 'sub', label: '只响细分' },
]

/** 预设图案（一小节）：默认 / 只响拍子（细分静音）/ 只响细分（拍子静音） */
export function presetPattern(meter: Meter, preset: PatternPreset): StepLevel[] {
  const one = defaultPattern(meter)
  if (preset === 'default') return one
  if (preset === 'beats') return one.map((l, i) => (i % meter.subdivision === 0 ? l : 0))
  return one.map((l, i) => (i % meter.subdivision === 0 ? 0 : l || 1))
}
