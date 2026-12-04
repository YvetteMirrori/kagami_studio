import * as Tone from 'tone'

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

const PITCH: Record<1 | 2 | 3, number> = { 1: 880, 2: 1320, 3: 1760 }
const VELOCITY: Record<1 | 2 | 3, number> = { 1: 0.35, 2: 0.7, 3: 1 }

/**
 * 节拍器引擎：用 Tone.js 的 Transport 作为项目时钟。
 * 速度（BPM）以四分音符计，和 Logic Pro 一致；后面的速度分析/速度轨道也会接到同一个 Transport 上。
 */
export class MetronomeEngine {
  private synth: Tone.Synth | null = null
  private repeatId: number | null = null
  private meter: Meter
  private pattern: StepLevel[]
  private volumeDb = -6
  /** 每到一步时回调（和声音同步，用于界面高亮）；停止时传 -1 */
  onStep?: (index: number) => void

  constructor(meter: Meter, pattern: StepLevel[]) {
    this.meter = meter
    this.pattern = pattern
  }

  get isPlaying(): boolean {
    return Tone.getTransport().state === 'started'
  }

  /** 一步对应的 Transport tick 数（PPQ 默认 192，常用拍号和细分都能整除） */
  private get stepTicks(): number {
    const transport = Tone.getTransport()
    return (transport.PPQ * 4) / (this.meter.beatUnit * this.meter.subdivision)
  }

  setTempo(bpm: number): void {
    Tone.getTransport().bpm.value = clampBpm(bpm)
  }

  setVolume(db: number): void {
    this.volumeDb = db
    if (this.synth) this.synth.volume.value = db
  }

  setPattern(pattern: StepLevel[]): void {
    this.pattern = pattern
  }

  /** 改拍号或细分；正在播放时从小节开头重新开始，保证重音对齐 */
  setMeter(meter: Meter, pattern: StepLevel[]): void {
    this.meter = meter
    this.pattern = pattern
    if (this.isPlaying) this.restart()
  }

  async start(): Promise<void> {
    await Tone.start() // 浏览器要求在用户操作后才能开启音频
    this.ensureSynth()
    this.restart()
  }

  stop(): void {
    const transport = Tone.getTransport()
    transport.stop()
    this.unschedule()
    Tone.getDraw().cancel()
    this.onStep?.(-1)
  }

  dispose(): void {
    this.stop()
    this.synth?.dispose()
    this.synth = null
  }

  private restart(): void {
    const transport = Tone.getTransport()
    transport.stop()
    transport.timeSignature = [this.meter.beatsPerBar, this.meter.beatUnit]
    transport.position = 0
    this.schedule()
    transport.start('+0.05')
  }

  private ensureSynth(): Tone.Synth {
    if (!this.synth) {
      this.synth = new Tone.Synth({
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.01 },
      }).toDestination()
      this.synth.volume.value = this.volumeDb
    }
    return this.synth
  }

  private schedule(): void {
    this.unschedule()
    const transport = Tone.getTransport()
    const stepTicks = this.stepTicks
    const synth = this.ensureSynth()

    this.repeatId = transport.scheduleRepeat(
      (time) => {
        const total = this.pattern.length
        if (total === 0) return
        const index = Math.round(transport.getTicksAtTime(time) / stepTicks) % total
        const level = this.pattern[index]
        if (level > 0) {
          synth.triggerAttackRelease(PITCH[level as 1 | 2 | 3], 0.03, time, VELOCITY[level as 1 | 2 | 3])
        }
        Tone.getDraw().schedule(() => this.onStep?.(index), time)
      },
      `${stepTicks}i`,
      0,
    )
  }

  private unschedule(): void {
    if (this.repeatId !== null) {
      Tone.getTransport().clear(this.repeatId)
      this.repeatId = null
    }
  }
}
