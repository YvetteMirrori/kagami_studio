import { useEffect, useState } from 'react'
import * as Tone from 'tone'
import { CLICK_VELOCITY, defaultPattern, type Meter, type StepLevel } from './metronome'
import { beatAt, beatTime, type TempoModel } from './tempoModel'

const PITCH: Record<1 | 2 | 3, number> = { 1: 880, 2: 1320, 3: 1760 }
/** 每次往前排多少秒的节拍器声音 */
const WINDOW = 0.1

type Listener = () => void

/** 一条要播放的音轨：原始片段（或 Flex 之后的），或者分轨后的某一轨 */
export interface PlayTrack {
  id: string
  buffer: AudioBuffer
}
const LATENCY_KEY = 'kagami.outputLatency'

/**
 * 项目播放引擎：Tone.js 的 Transport 是唯一的时钟，片段和节拍器都挂在上面，所以总是同步。
 *
 * Transport 的 BPM 保持不变，只把它当成"秒"的时钟；真正的项目速度（固定或跟随片段）由 TempoModel 决定，
 * 节拍器每一下的时间都按 TempoModel 算出来再排进去，这样可变速度也能准确对齐。
 */
class ProjectEngine {
  private model: TempoModel = { kind: 'fixed', bpm: 120 }
  private meter: Meter = { beatsPerBar: 4, beatUnit: 4, subdivision: 1 }
  private pattern: StepLevel[] = defaultPattern(this.meter)
  private clickOn = true
  private clickVolume = -6
  private synth: Tone.Synth | null = null
  /** 片段的音轨都接到这条总线上 */
  private clipBus: Tone.Volume | null = null
  private players = new Map<string, Tone.Player>()
  /** 每条音轨的音量（dB，-Infinity 表示静音），换音频时保留 */
  private trackLevels = new Map<string, number>()
  private clipDuration = 0
  private repeatId: number | null = null
  /** 已经排到哪一秒（Transport 时间），避免重复或漏排 */
  private scheduledUntil = 0
  private stepListeners = new Set<(index: number) => void>()
  private stateListeners = new Set<Listener>()
  /**
   * 自己记录是否在播放：Transport 是"稍后 50ms 开始"，刚点播放时它的 state 还是 stopped，
   * 直接读它会让界面以为没在播放（播放线不动）
   */
  private isPlaying = false
  /** 声音从排程到进耳朵的延迟（秒）：默认用浏览器报告的值，可以手动调或跟着敲测量，存在本机 */
  private latency = loadLatency()
  /** 最近排进去的拍头（每拍第一步、有声音）的排程时间，测量延迟用 */
  private beatClicks: number[] = []
  /** 这次播放从音频时钟的哪一刻、项目的哪一秒开始（算"听到的位置"用） */
  private startedAt = 0
  private startedFrom = 0

  get playing(): boolean {
    return this.isPlaying
  }

  /** 当前播放位置（秒）。这是正在排程的位置，比耳朵听到的早一点（Tone 的 lookAhead + 声卡延迟） */
  get seconds(): number {
    return Math.max(0, Tone.getTransport().seconds)
  }

  /** 耳朵此刻听到的位置（秒）：播放线和 小节.拍 用这个，才能和声音对上 */
  get heardSeconds(): number {
    if (!this.isPlaying) return this.seconds
    const heardAt = Tone.getContext().rawContext.currentTime - this.latency
    // 刚开始播放、第一声还没传到耳朵时，停在起点（Transport 对开始之前的时刻会给出上一次播放的旧位置）
    if (heardAt < this.startedAt) return this.startedFrom
    return Math.max(0, Tone.getTransport().getSecondsAtTime(heardAt))
  }

  /** 耳朵此刻听到的是第几拍（小数，0 = 第 1 小节第 1 拍）；没在播放时是 null。背景的小角色跟着拍子跳用 */
  get heardBeat(): number | null {
    return this.isPlaying ? beatAt(this.model, this.meter, this.heardSeconds) : null
  }

  get beatsPerBar(): number {
    return this.meter.beatsPerBar
  }

  /** 声音延迟（秒） */
  get outputLatency(): number {
    return this.latency
  }

  setOutputLatency(seconds: number): void {
    this.latency = Math.max(0, seconds)
    localStorage.setItem(LATENCY_KEY, String(this.latency))
  }

  /** 浏览器自己报告的延迟（秒），通常比蓝牙耳机的实际延迟小 */
  get reportedLatency(): number {
    return reportedLatency()
  }

  /** 把一个事件的时间戳（performance.now 的毫秒）换算成音频时钟的秒 */
  contextTimeAt(perfMs: number): number {
    return Tone.getContext().rawContext.currentTime + (perfMs - performance.now()) / 1000
  }

  /** 某一时刻之前最近的一个拍头的排程时间（音频时钟） */
  lastBeatClickBefore(contextTime: number): number | null {
    for (let i = this.beatClicks.length - 1; i >= 0; i--) if (this.beatClicks[i] <= contextTime) return this.beatClicks[i]
    return null
  }

  setModel(model: TempoModel): void {
    this.model = model
    this.reschedule()
  }

  setMeter(meter: Meter, pattern: StepLevel[]): void {
    this.meter = meter
    this.pattern = pattern
    this.reschedule()
  }

  setPattern(pattern: StepLevel[]): void {
    this.pattern = pattern
  }

  setClickEnabled(on: boolean): void {
    this.clickOn = on
  }

  setClickVolume(db: number): void {
    this.clickVolume = db
    if (this.synth) this.synth.volume.value = db
  }

  /**
   * 换要播放的音轨（片段、Flex 之后的音频、或分轨）：都从项目的 0 秒开始播放；
   * 正在播放的话从当前位置接着播
   */
  setTracks(tracks: PlayTrack[]): void {
    const wasPlaying = this.isPlaying
    if (wasPlaying) this.pause()
    this.players.forEach((p) => p.unsync().dispose())
    this.players.clear()
    this.clipDuration = 0
    if (tracks.length && !this.clipBus) {
      this.clipBus = new Tone.Volume(0).toDestination()
    }
    for (const track of tracks) {
      const player = new Tone.Player(new Tone.ToneAudioBuffer(track.buffer)).connect(this.clipBus!)
      player.volume.value = this.trackLevels.get(track.id) ?? 0
      player.sync().start(0)
      this.players.set(track.id, player)
      this.clipDuration = Math.max(this.clipDuration, track.buffer.duration)
    }
    if (wasPlaying) void this.play()
  }

  /** 某条音轨的音量（dB）；-Infinity 表示静音 */
  setTrackLevel(id: string, db: number): void {
    this.trackLevels.set(id, db)
    const player = this.players.get(id)
    if (player) player.volume.value = db
  }

  get clipLength(): number {
    return this.clipDuration
  }

  async play(): Promise<void> {
    if (this.isPlaying) return
    this.isPlaying = true
    // 等音频开启期间，播放线停在起点
    this.startedAt = Infinity
    this.startedFrom = this.seconds
    await Tone.start() // 浏览器要求在用户操作后才能开启音频
    if (!this.isPlaying) return // 等待期间又被暂停了
    this.ensureSynth()
    const transport = Tone.getTransport()
    const startAt = Tone.now() + 0.05
    const from = this.seconds
    transport.start(startAt)
    this.startedAt = startAt
    this.startedFrom = from
    this.scheduledUntil = from
    this.beatClicks = []
    this.scheduleWindow(from, startAt)
    this.repeatId = transport.scheduleRepeat((time) => this.scheduleWindow(transport.getSecondsAtTime(time), time), WINDOW)
    this.emitState()
  }

  pause(): void {
    this.isPlaying = false
    Tone.getTransport().pause()
    this.clearSchedule()
    this.emitStep(-1)
    this.emitState()
  }

  async toggle(): Promise<void> {
    if (this.playing) this.pause()
    else await this.play()
  }

  seek(seconds: number): void {
    const wasPlaying = this.playing
    if (wasPlaying) this.pause()
    Tone.getTransport().seconds = Math.max(0, seconds)
    this.emitState()
    if (wasPlaying) void this.play()
  }

  onStep(fn: (index: number) => void): () => void {
    this.stepListeners.add(fn)
    return () => this.stepListeners.delete(fn)
  }

  onState(fn: Listener): () => void {
    this.stateListeners.add(fn)
    return () => this.stateListeners.delete(fn)
  }

  /** 速度或拍号变了：正在播放的话，从当前位置重新排节拍器 */
  private reschedule(): void {
    if (!this.playing) return
    this.pause()
    void this.play()
  }

  /** 把 Transport 时间 [from, from + WINDOW) 里的节拍器声音排进去；from 对应音频时钟的 contextTime */
  private scheduleWindow(from: number, contextTime: number): void {
    const start = Math.max(from, this.scheduledUntil)
    const end = from + WINDOW
    if (end <= start) return
    this.scheduledUntil = end
    const sub = this.meter.subdivision
    const perBar = this.meter.beatsPerBar
    const first = Math.floor(beatAt(this.model, this.meter, start))
    const last = Math.ceil(beatAt(this.model, this.meter, end))
    for (let n = first; n <= last; n++) {
      const t0 = beatTime(this.model, this.meter, n)
      const t1 = beatTime(this.model, this.meter, n + 1)
      for (let k = 0; k < sub; k++) {
        const t = t0 + ((t1 - t0) * k) / sub
        if (t < start || t >= end) continue
        const when = contextTime + (t - from)
        const index = (((n % perBar) + perBar) % perBar) * sub + k
        const level = this.pattern[index] ?? 0
        if (this.clickOn && level > 0 && this.synth) {
          this.synth.triggerAttackRelease(PITCH[level as 1 | 2 | 3], 0.03, when, CLICK_VELOCITY[level as 1 | 2 | 3])
          if (k === 0) this.beatClicks = [...this.beatClicks.slice(-63), when]
        }
        // 在"听到"这一下的时候才通知界面：排程时间再加上声音延迟
        Tone.getDraw().schedule(() => this.emitStep(index), when + this.latency)
      }
    }
  }

  private clearSchedule(): void {
    if (this.repeatId !== null) {
      Tone.getTransport().clear(this.repeatId)
      this.repeatId = null
    }
    Tone.getDraw().cancel()
  }

  private ensureSynth(): void {
    if (this.synth) return
    this.synth = new Tone.Synth({
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.01 },
    }).toDestination()
    this.synth.volume.value = this.clickVolume
  }

  private emitStep(index: number): void {
    this.stepListeners.forEach((fn) => fn(index))
  }

  private emitState(): void {
    this.stateListeners.forEach((fn) => fn())
  }
}

/** 浏览器报告的延迟（秒）：音频缓冲 + 声卡输出延迟。蓝牙耳机的实际延迟常常大得多（0.1~0.3 秒） */
function reportedLatency(): number {
  const raw = Tone.getContext().rawContext as AudioContext
  return (raw.baseLatency || 0) + (raw.outputLatency || 0)
}

function loadLatency(): number {
  const saved = Number(localStorage.getItem(LATENCY_KEY))
  return localStorage.getItem(LATENCY_KEY) !== null && Number.isFinite(saved) ? saved : reportedLatency()
}

/** 整个页面共用一个引擎 */
export const engine = new ProjectEngine()

/** 是否正在播放（React 用） */
export function usePlaying(): boolean {
  const [playing, setPlaying] = useState(engine.playing)
  useEffect(() => engine.onState(() => setPlaying(engine.playing)), [])
  return playing
}

/** 播放位置（秒），播放时每帧更新（React 用） */
export function usePlayhead(): number {
  const [seconds, setSeconds] = useState(engine.heardSeconds)
  const playing = usePlaying()
  useEffect(() => {
    const unsub = engine.onState(() => setSeconds(engine.heardSeconds))
    if (!playing) return unsub
    let raf = 0
    const tick = () => {
      setSeconds(engine.heardSeconds)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      unsub()
    }
  }, [playing])
  return seconds
}
