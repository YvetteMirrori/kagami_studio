import { useEffect, useState } from 'react'
import SignalsmithStretch, { type StretchNode } from 'signalsmith-stretch'
import * as Tone from 'tone'
import { dstToSrc, type MapPoint } from './flex'
import { barAtBeat, beatOf, timeOf } from '../daw/grid'
import type { MeterChange } from '../daw/types'
import { CLICK_SOUND_SPEC, CLICK_VELOCITY, defaultPattern, stepOffset, type ClickSound, type StepLevel } from './metronome'
import type { TempoModel } from './tempoModel'

/** 每次往前排多少秒的节拍器声音 */
const WINDOW = 0.1
const LATENCY_KEY = 'kagami.outputLatency'

type Listener = () => void

/**
 * 一段要播放的音频：放在时间线的 time 秒，播 duration 秒。
 * - 没有 points：直接播 buffer 的 [offset, offset + duration)
 * - 有 points（Flex）：buffer 是原始音频，points 是 原始 → 最终 的时间映射，offset 是最终位置；
 *   播放时用实时变速（Signalsmith Stretch，音高不变）按映射读原始音频，改速度马上生效，不用预先渲染
 */
export interface PlayRegion {
  id: string
  buffer: AudioBuffer
  time: number
  offset: number
  duration: number
  points?: MapPoint[] | null
}

export interface PlayTrack {
  id: string
  regions: PlayRegion[]
  /** dB；-Infinity 静音 */
  volume: number
  pan: number
  mute: boolean
  solo: boolean
}

export interface GridSpec {
  tempo: TempoModel
  beatUnit: number
  meters: MeterChange[]
  subdivision: number
  pattern: StepLevel[]
}

interface Channel {
  channel: Tone.Channel
  meter: Tone.Meter
  players: Tone.Player[]
  /** 片段没变就不重建播放器 */
  signature: string
  /** Flex 片段：每份原始音频一个实时变速节点 */
  voices: Map<AudioBuffer, Voice>
}

/** 实时变速的一个变化点：时间线 t 秒开始，从原始音频的 input 秒、以 rate 倍速读（active = false 是停） */
interface StretchEvent {
  t: number
  active: boolean
  input: number
  rate: number
}

interface Voice {
  node: StretchNode | null
  /** 原始音频后面补的一小段静音的位置：节点"停"的时候在这里循环（见 SILENT） */
  silentAt: number
  loading: boolean
  events: StretchEvent[]
  /** 下一个还没排进去的变化点 */
  cursor: number
  /** 最后排进去的变化在音频时钟上的时间：它生效之前不排下一个（见 pumpVoices） */
  pendingAt: number
  key: string
  disposed: boolean
}

/** 节点里原始音频前面补的静音（秒），见 loadVoice */
const PRE_PAD = 1

/** 实时变速马上要变时提前多少秒（节点要补偿自己约 0.12 秒的延迟，提前得不够开头会出错） */
const STRETCH_LEAD = 0.18

/** 下一个变化最多提前多少秒排进节点 */
const STRETCH_LOOKAHEAD = 0.3

/**
 * 项目播放引擎：Tone.js 的 Transport 是唯一的时钟（只当"秒"用，BPM 不变）。
 * - 每条轨一个通道（音量、声像、静音、独奏、电平表），都接到主通道
 * - 每个片段一个播放器，同步到 Transport 上的片段位置
 * - 节拍器每一下的时间按项目速度和拍号算出来再排进去，可变速度、拍号变化都能对齐
 * - 循环（cycle）用 Transport 的 loop
 */
class ProjectEngine {
  private grid: GridSpec = {
    tempo: { kind: 'fixed', bpm: 120 },
    beatUnit: 4,
    meters: [{ bar: 0, beatsPerBar: 4 }],
    subdivision: 1,
    pattern: defaultPattern({ beatsPerBar: 4, beatUnit: 4, subdivision: 1 }),
  }
  private clickOn = true
  private clickVolume = -6
  /** 音色（beep 电子音默认） */
  private clickSound: ClickSound = 'beep'
  /** Swing 0..1（0 平直） */
  private clickSwing = 0
  private synth: Tone.Synth | null = null
  private master: Tone.Channel | null = null
  private masterMeter: Tone.Meter | null = null
  private channels = new Map<string, Channel>()
  private length = 0
  private repeatId: number | null = null
  private scheduledUntil = 0
  private stepListeners = new Set<(index: number) => void>()
  private stateListeners = new Set<Listener>()
  private isPlaying = false
  private latency = loadLatency()
  private beatClicks: number[] = []
  private startedAt = 0
  private startedFrom = 0
  private cycle: { start: number; end: number } | null = null
  /** 移调（半音）：只作用在实时变速节点上（移调时所有片段都走实时变速，见 Session 的 playTracks） */
  private semitones = 0
  private pump = () => this.pumpVoices()

  get playing(): boolean {
    return this.isPlaying
  }

  /** 当前排程位置（秒），比耳朵听到的早一点 */
  get seconds(): number {
    return Math.max(0, Tone.getTransport().seconds)
  }

  /** 耳朵此刻听到的位置（秒）：播放线和 小节.拍 用这个 */
  get heardSeconds(): number {
    if (!this.isPlaying) return this.seconds
    const heardAt = Tone.getContext().rawContext.currentTime - this.latency
    if (heardAt < this.startedAt) return this.startedFrom
    return Math.max(0, Tone.getTransport().getSecondsAtTime(heardAt))
  }

  /**
   * context 时刻 contextTime 耳朵听到的是时间线上的第几秒（录音对齐用：跟着唱的人在那一刻听到的位置）。
   * 没在播放、或者那一刻还没开始出声时是 null
   */
  heardAt(contextTime: number): number | null {
    if (!this.isPlaying) return null
    const t = contextTime - this.latency
    if (t < this.startedAt) return null
    return Math.max(0, Tone.getTransport().getSecondsAtTime(t))
  }

  /** 耳朵此刻听到的是第几拍；没在播放时是 null */
  get heardBeat(): number | null {
    return this.isPlaying ? beatOf(this.grid, this.heardSeconds) : null
  }

  /** 第一个拍号的每小节拍数（背景小角色跳小节首拍用） */
  get beatsPerBar(): number {
    return this.grid.meters[0]?.beatsPerBar ?? 4
  }

  /** 某一拍是不是小节首拍 */
  isDownbeat(beat: number): boolean {
    return barAtBeat(this.grid.meters, beat).inBar < 1e-6
  }

  get outputLatency(): number {
    return this.latency
  }

  setOutputLatency(seconds: number): void {
    this.latency = Math.max(0, seconds)
    try {
      localStorage.setItem(LATENCY_KEY, String(this.latency))
    } catch {
      /* 存不了就只在这次生效 */
    }
  }

  get reportedLatency(): number {
    return reportedLatency()
  }

  /** 底层 AudioContext（延迟回环测量这类需要直接操作音频图的地方用） */
  get rawContext(): AudioContext {
    return Tone.getContext().rawContext as AudioContext
  }

  /** 设备指纹：采样率 + 浏览器报告的两段延迟。换输出设备/改缓冲会变，延迟 profile 按它分 */
  get deviceLatencyKey(): string {
    const raw = Tone.getContext().rawContext as AudioContext
    return `${raw.sampleRate}|${Math.round((raw.baseLatency || 0) * 1000)}|${Math.round((raw.outputLatency || 0) * 1000)}`
  }

  contextTimeAt(perfMs: number): number {
    return Tone.getContext().rawContext.currentTime + (perfMs - performance.now()) / 1000
  }

  lastBeatClickBefore(contextTime: number): number | null {
    for (let i = this.beatClicks.length - 1; i >= 0; i--) if (this.beatClicks[i] <= contextTime) return this.beatClicks[i]
    return null
  }

  /**
   * 速度、拍号、节拍器图案。keepBeat：改速度时播放头保持在同一拍（Logic 的做法，
   * 跟随速度的音频不会跳到歌里别的地方）；否则保持在同一秒
   */
  setGrid(grid: GridSpec, keepBeat = false): void {
    const old = this.grid
    const tempoChanged = !sameTiming(grid.tempo, old.tempo) || grid.beatUnit !== old.beatUnit
    const timingChanged = tempoChanged || grid.meters !== old.meters || grid.subdivision !== old.subdivision
    this.grid = grid
    if (!timingChanged) return
    if (tempoChanged && keepBeat) {
      const transport = Tone.getTransport()
      const wasPlaying = this.playing
      if (wasPlaying) this.pause()
      transport.seconds = Math.max(0, timeOf(grid, beatOf(old, transport.seconds)))
      if (this.cycle) this.setCycle(this.cycle)
      this.emitState()
      if (wasPlaying) void this.play()
      return
    }
    this.reschedule()
  }

  /**
   * 节拍器开关 / 音量 / 音色 / Swing。
   * swing 0..1：0 平直；越大，每一对细分里的第二步越往后推（三连音感）。
   */
  setClick(on: boolean, db: number, sound: ClickSound = this.clickSound, swing = this.clickSwing): void {
    this.clickOn = on
    this.clickVolume = db
    this.clickSound = sound
    this.clickSwing = Math.min(1, Math.max(0, swing))
    if (this.synth) {
      this.applyClickSound()
      this.synth.volume.value = db
    }
  }

  /** 播放一小节试听音（步进图案试听用）；level 0 不响 */
  previewClick(level: StepLevel): void {
    if (level <= 0) return
    void Tone.start()
    this.ensureSynth()
    if (!this.synth) return
    const s = CLICK_SOUND_SPEC[this.clickSound]
    this.synth.triggerAttackRelease(s.pitch[level - 1], s.dur, Tone.now(), CLICK_VELOCITY[level as 1 | 2 | 3])
  }

  /** 在给定的 AudioContext 时间播一声（回环延迟测量用） */
  clickAt(level: 1 | 2 | 3, when: number): void {
    this.ensureSynth()
    if (!this.synth) return
    const s = CLICK_SOUND_SPEC[this.clickSound]
    this.synth.triggerAttackRelease(s.pitch[level - 1], s.dur, when, CLICK_VELOCITY[level])
  }

  setMasterVolume(db: number): void {
    this.ensureMaster()
    this.master!.volume.value = db
  }

  /** 移调（半音，节拍器不变）。正在播放就从现在的位置用新的音高接着播 */
  setTranspose(semitones: number): void {
    if (semitones === this.semitones) return
    this.semitones = semitones
    if (!this.isPlaying) {
      this.forEachVoice((v) => void v.node?.schedule(silence(v, semitones)))
      return
    }
    const when = Tone.now() + STRETCH_LEAD
    const from = Tone.getTransport().getSecondsAtTime(when)
    this.forEachVoice((v) => this.syncVoice(v, from, when))
  }

  get transpose(): number {
    return this.semitones
  }

  /** 循环播放的范围（秒）；null 关掉循环 */
  setCycle(cycle: { start: number; end: number } | null): void {
    this.cycle = cycle && cycle.end - cycle.start > 0.05 ? cycle : null
    const transport = Tone.getTransport()
    if (this.cycle) {
      transport.setLoopPoints(this.cycle.start, this.cycle.end)
      transport.loop = true
    } else {
      transport.loop = false
    }
  }

  /**
   * 换整个混音：通道按轨的 id 复用。普通片段变了才重建播放器（会停一下再接着播）；
   * Flex 片段只更新变速计划，正在播放就从当前位置接着排，不打断
   */
  setTracks(tracks: PlayTrack[]): void {
    this.ensureMaster()
    const anySolo = tracks.some((t) => t.solo)
    const needRebuild =
      tracks.some((t) => this.channels.get(t.id)?.signature !== signature(t)) || [...this.channels.keys()].some((id) => !tracks.some((t) => t.id === id))
    const wasPlaying = this.isPlaying && needRebuild
    if (wasPlaying) this.pause()

    for (const [id, ch] of this.channels) {
      if (!tracks.some((t) => t.id === id)) {
        ch.players.forEach((p) => p.unsync().dispose())
        ch.voices.forEach((v) => disposeVoice(v))
        ch.channel.dispose()
        ch.meter.dispose()
        this.channels.delete(id)
      }
    }
    this.length = 0
    for (const t of tracks) {
      let ch = this.channels.get(t.id)
      if (!ch) {
        const channel = new Tone.Channel().connect(this.master!)
        const meter = new Tone.Meter({ channelCount: 2, smoothing: 0.7 })
        channel.connect(meter)
        ch = { channel, meter, players: [], signature: '', voices: new Map() }
        this.channels.set(t.id, ch)
      }
      ch.channel.volume.value = t.volume
      ch.channel.pan.value = t.pan
      const muted = t.mute || (anySolo && !t.solo)
      ch.channel.mute = muted
      const sig = signature(t)
      if (ch.signature !== sig) {
        ch.players.forEach((p) => p.unsync().dispose())
        ch.players = t.regions
          .filter((r) => !r.points)
          .map((r) => {
            const player = new Tone.Player(new Tone.ToneAudioBuffer(r.buffer)).connect(ch!.channel)
            let { time, offset, duration } = r
            if (time < 0) {
              offset -= time
              duration += time
              time = 0
            }
            if (duration > 0.001) player.sync().start(time, offset, duration)
            return player
          })
        ch.signature = sig
      }
      this.updateVoices(ch, t.regions.filter((r) => r.points), muted)
      for (const r of t.regions) this.length = Math.max(this.length, r.time + r.duration)
    }
    if (wasPlaying) void this.play()
  }

  /** Flex 片段的变速计划：每份原始音频一个节点；静音的轨不建新节点（省内存），打开时再建 */
  private updateVoices(ch: Channel, regions: PlayRegion[], muted: boolean): void {
    const byBuffer = new Map<AudioBuffer, PlayRegion[]>()
    for (const r of regions) byBuffer.set(r.buffer, [...(byBuffer.get(r.buffer) ?? []), r])
    for (const [buffer, v] of ch.voices) {
      if (!byBuffer.has(buffer)) {
        disposeVoice(v)
        ch.voices.delete(buffer)
      }
    }
    for (const [buffer, list] of byBuffer) {
      const events = stretchEvents(list)
      const key = JSON.stringify(events)
      let v = ch.voices.get(buffer)
      if (!v) {
        if (muted) continue
        v = { node: null, silentAt: PRE_PAD + buffer.duration + 0.2, loading: true, events, cursor: 0, pendingAt: 0, key, disposed: false }
        ch.voices.set(buffer, v)
        void this.loadVoice(v, buffer, ch)
        continue
      }
      if (v.key === key) continue
      v.events = events
      v.key = key
      // 正在播放：从现在的位置按新的计划接着播（改速度马上听到）
      if (this.isPlaying && v.node) {
        const when = Tone.now() + STRETCH_LEAD
        this.syncVoice(v, Tone.getTransport().getSecondsAtTime(when), when)
      }
    }
  }

  private async loadVoice(v: Voice, buffer: AudioBuffer, ch: Channel): Promise<void> {
    const ctx = Tone.getContext().rawContext as AudioContext
    // numberOfInputs 要是 1（不接任何东西）：Signalsmith 1.3.2 在 numberOfInputs 为 0 时，节点处于"停"的状态处理一块音频
    // 就会抛异常（读 inputs[c % inputs.length]，inputs 是 undefined），之后永远没声音。会不会碰上看加载时机，所以是随机的
    const node = await SignalsmithStretch(ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [buffer.numberOfChannels] })
    // 前后各补静音，拼成一整段一次加进去：
    // - 读到音频最开头时 Signalsmith 会坏掉（之后一直没声音），所以所有位置都往后挪 PRE_PAD
    // - 分几次 addBuffers 时，读到两段的接缝处也会出问题
    // - 节点从"停止"状态开始时，排在将来的开始不会生效，所以节点一直开着，"停"就是在后面的静音里循环
    const pre = Math.ceil(PRE_PAD * buffer.sampleRate)
    const post = Math.ceil(buffer.sampleRate)
    await node.addBuffers(
      Array.from({ length: buffer.numberOfChannels }, (_, c) => {
        const out = new Float32Array(pre + buffer.length + post)
        out.set(buffer.getChannelData(c), pre)
        return out
      }),
    )
    void node.schedule(silence(v, this.semitones))
    if (v.disposed) {
      void node.dropBuffers()
      node.disconnect()
      return
    }
    node.setUpdateInterval(0.1)
    node.addEventListener('processorerror', (e) => console.error('实时变速出错', e))
    node.connect(nativeInput(ch.channel))
    v.node = node
    v.loading = false
    if (this.isPlaying) {
      const when = Tone.now() + STRETCH_LEAD
      this.syncVoice(v, Tone.getTransport().getSecondsAtTime(when), when)
    }
  }

  /** 让节点在音频时钟 when（对应时间线 from 秒）处于正确的状态，后面的变化由 pumpVoices 接着排 */
  private syncVoice(v: Voice, from: number, when: number): void {
    if (!v.node) return
    const e = stateAt(v.events, from)
    void v.node.schedule(e ? sound(when, e.input, e.rate, rawNow(), this.semitones) : { ...silence(v, this.semitones), output: when, outputTime: rawNow() })
    v.pendingAt = when
    v.cursor = v.events.findIndex((x) => x.t > from + 1e-6)
    if (v.cursor < 0) v.cursor = v.events.length
  }

  /**
   * 把下一个变速变化排进节点（Tone 的时钟每 ~50 毫秒调一次，后台标签页也不节流）。
   * Signalsmith 一次只能记住"现在的"和"下一个"变化：再排一个会把还没生效的那个删掉（或者让它提前生效），
   * 所以上一个生效了才排下一个。来晚了也没关系：排在过去的变化，节点会从正确的位置接着读，不会错位
   */
  private pumpVoices(): void {
    if (!this.isPlaying || this.startedAt === Infinity) return
    const now = rawNow()
    const transport = Tone.getTransport()
    const pos = now < this.startedAt ? this.startedFrom - (this.startedAt - now) : transport.getSecondsAtTime(now)
    const end = this.cycle ? this.cycle.end : Infinity
    this.forEachVoice((v) => {
      if (!v.node) return
      while (v.pendingAt <= now && v.cursor < v.events.length) {
        const e = v.events[v.cursor]
        if (e.t >= end) return
        const when = now + (e.t - pos)
        if (when - now > STRETCH_LOOKAHEAD) return
        void v.node.schedule(e.active ? sound(when, e.input, e.rate, now, this.semitones) : { ...silence(v, this.semitones), output: when, outputTime: now })
        v.pendingAt = when
        v.cursor++
      }
    })
  }

  /** 每个实时变速节点现在读到原始音频的哪一秒（调试 / 测试用） */
  voicePositions(): number[] {
    const out: number[] = []
    this.forEachVoice((v) => v.node && out.push(v.node.inputTime - PRE_PAD))
    return out
  }

  private forEachVoice(fn: (v: Voice) => void): void {
    for (const ch of this.channels.values()) ch.voices.forEach(fn)
  }

  /** 每条轨（和主通道 'master'）此刻的电平（dB，左右取大的） */
  levels(): Record<string, number> {
    const out: Record<string, number> = {}
    const read = (m: Tone.Meter) => {
      const v = m.getValue()
      return Array.isArray(v) ? Math.max(...v) : v
    }
    for (const [id, ch] of this.channels) out[id] = read(ch.meter)
    if (this.masterMeter) out.master = read(this.masterMeter)
    return out
  }

  get projectLength(): number {
    return this.length
  }

  async play(): Promise<void> {
    if (this.isPlaying) return
    this.isPlaying = true
    this.startedAt = Infinity
    this.startedFrom = this.seconds
    await Tone.start()
    if (!this.isPlaying) return
    this.ensureSynth()
    const transport = Tone.getTransport()
    // 循环打开、播放头在循环外面时，从循环开头播
    if (this.cycle && (this.seconds < this.cycle.start || this.seconds >= this.cycle.end)) transport.seconds = this.cycle.start
    // 有实时变速时多留一点时间，节点能补偿自己的延迟，开头不会糊
    let hasVoices = false
    this.forEachVoice(() => (hasVoices = true))
    const startAt = Tone.now() + (hasVoices ? STRETCH_LEAD : 0.05)
    const from = this.seconds
    transport.start(startAt)
    this.forEachVoice((v) => this.syncVoice(v, from, startAt))
    this.startedAt = startAt
    this.startedFrom = from
    this.scheduledUntil = from
    this.beatClicks = []
    this.scheduleWindow(from, startAt)
    this.repeatId = transport.scheduleRepeat((time) => this.scheduleWindow(transport.getSecondsAtTime(time), time), WINDOW)
    Tone.getContext().on('tick', this.pump)
    this.pumpVoices()
    this.emitState()
  }

  pause(): void {
    this.isPlaying = false
    Tone.getTransport().pause()
    Tone.getContext().off('tick', this.pump)
    this.forEachVoice((v) => {
      void v.node?.schedule(silence(v, this.semitones))
      v.pendingAt = 0
    })
    this.clearSchedule()
    this.emitStep(-1)
    this.emitState()
  }

  /** 停止：停下并回到开头（或循环开头） */
  stop(): void {
    const wasStopped = !this.isPlaying
    this.pause()
    // 已经停着再按一次停止：回到 0
    Tone.getTransport().seconds = wasStopped || !this.cycle ? 0 : this.cycle.start
    this.emitState()
  }

  async toggle(): Promise<void> {
    if (this.playing) this.pause()
    else await this.play()
  }

  /**
   * 预备拍：不启动走带，只单独响 N 小节的节拍器，响完 resolve。
   *
   * 录音前必须有这个 —— 否则按下录音键的瞬间就开始录，
   * 第一句必然被吞掉（人还没准备好，手指还压在按键上）。
   *
   * 音高 / 力度 / 速度都用和走带里同一套，听起来才是同一件事。
   */
  async countIn(bars: number, beatsPerBar: number, bpm: number): Promise<void> {
    if (bars <= 0 || !this.clickOn || !this.synth) return
    const perBar = Math.max(1, Math.round(beatsPerBar))
    const spb = 60 / Math.max(20, bpm)
    const beats = Math.round(bars) * perBar
    const now = Tone.now() + 0.12
    const spec = CLICK_SOUND_SPEC[this.clickSound]
    for (let i = 0; i < beats; i++) {
      const level = i % perBar === 0 ? 3 : 2
      this.synth.triggerAttackRelease(spec.pitch[level - 1], spec.dur, now + i * spb, CLICK_VELOCITY[level as 1 | 2 | 3])
    }
    // 最后一拍要响完再交还，所以多等一点
    await new Promise((r) => setTimeout(r, ((beats - 1) * spb + 0.3) * 1000))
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

  private reschedule(): void {
    if (!this.playing) return
    this.pause()
    void this.play()
  }

  /** 把 Transport 时间 [from, from + WINDOW) 里的节拍器声音排进去 */
  private scheduleWindow(from: number, contextTime: number): void {
    // 循环跳回开头了：重新从这里排
    if (from < this.scheduledUntil - WINDOW * 2) {
      this.scheduledUntil = from
      this.forEachVoice((v) => this.syncVoice(v, from, contextTime))
    }
    const start = Math.max(from, this.scheduledUntil)
    let end = from + WINDOW
    if (this.cycle && end > this.cycle.end) end = this.cycle.end
    if (end <= start) return
    this.scheduledUntil = end
    const { subdivision: sub, meters, pattern } = this.grid
    const base = meters[0]?.beatsPerBar ?? 4
    const barSteps = Math.max(1, base * sub)
    // 图案可以占多小节（长度 = bars × 每小节步数）
    const bars = Math.max(1, Math.round(pattern.length / barSteps))
    const swing = this.clickSwing
    const spec = CLICK_SOUND_SPEC[this.clickSound]
    // 窗口边界是 0.1 秒的整数倍，拍点（120 BPM 的 0.5 秒）也落在边界上。
    // from / scheduledUntil 的浮点误差会让边界上的那一拍同时不满足前后两个窗口，
    // 于是被跳过（实测 0.5 秒那拍经常不响）。所有比较都留 1e-6 的容差。
    const EPS = 1e-6
    const first = Math.floor(beatOf(this.grid, start - EPS))
    const last = Math.ceil(beatOf(this.grid, end - EPS))
    for (let n = first; n <= last; n++) {
      const t0 = timeOf(this.grid, n)
      const t1 = timeOf(this.grid, n + 1)
      const { bar, inBar, beatsPerBar } = barAtBeat(meters, n)
      const beatInBar = Math.round(inBar)
      // 换了拍号的小节用默认图案（重音、拍、弱）；同拍号的小节按小节号在图案里循环（多小节）
      const mismatch = beatsPerBar !== base
      const pat = mismatch ? defaultPattern({ beatsPerBar, beatUnit: this.grid.beatUnit, subdivision: sub }) : pattern
      const barOffset = mismatch ? 0 : (((bar % bars) + bars) % bars) * barSteps
      for (let k = 0; k < sub; k++) {
        // stepOffset 处理 swing：平直时就是 k/sub
        const t = t0 + (t1 - t0) * stepOffset(k, sub, swing)
        if (t < start - EPS || t >= end - EPS) continue
        const when = contextTime + (t - from)
        const index = beatInBar * sub + k
        const level = pat[barOffset + index] ?? 0
        if (this.clickOn && level > 0 && this.synth) {
          this.synth.triggerAttackRelease(spec.pitch[level - 1], spec.dur, when, CLICK_VELOCITY[level as 1 | 2 | 3])
          if (k === 0) this.beatClicks = [...this.beatClicks.slice(-63), when]
        }
        Tone.getDraw().schedule(() => this.emitStep(barOffset + index), when + this.latency)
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

  private ensureMaster(): void {
    if (this.master) return
    this.master = new Tone.Channel().toDestination()
    this.masterMeter = new Tone.Meter({ channelCount: 2, smoothing: 0.7 })
    this.master.connect(this.masterMeter)
  }

  private ensureSynth(): void {
    if (this.synth) return
    this.synth = new Tone.Synth({
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.001, decay: 0.04, sustain: 0, release: 0.01 },
    }).toDestination()
    this.synth.volume.value = this.clickVolume
    this.applyClickSound()
  }

  /** 把当前音色的振荡器 / 包络套到 synth 上（切换音色时调用） */
  private applyClickSound(): void {
    if (!this.synth) return
    const s = CLICK_SOUND_SPEC[this.clickSound]
    this.synth.oscillator.type = s.osc
    this.synth.envelope.attack = s.attack
    this.synth.envelope.decay = s.decay
    this.synth.envelope.release = s.release
  }

  private emitStep(index: number): void {
    this.stepListeners.forEach((fn) => fn(index))
  }

  private emitState(): void {
    this.stateListeners.forEach((fn) => fn())
  }
}

/** 拍点一样（只是加 / 删了速度点）就不用重新排 */
function sameTiming(a: TempoModel, b: TempoModel): boolean {
  if (a === b) return true
  if (a.kind === 'track' && b.kind === 'track') return a.beats === b.beats && a.anchor === b.anchor
  return false
}

/** 片段（缓冲区 + 位置）没变就不用重建播放器 */
const bufferIds = new WeakMap<AudioBuffer, number>()
let nextBufferId = 1
function bufferId(b: AudioBuffer): number {
  let id = bufferIds.get(b)
  if (!id) {
    id = nextBufferId++
    bufferIds.set(b, id)
  }
  return id
}
function signature(t: PlayTrack): string {
  return t.regions.filter((r) => !r.points).map((r) => `${bufferId(r.buffer)}@${r.time.toFixed(4)}+${r.offset.toFixed(4)}/${r.duration.toFixed(4)}`).join('|')
}

/** Flex 片段 → 变速变化点（按时间排好；相邻片段首尾相接时不停） */
function stretchEvents(regions: PlayRegion[]): StretchEvent[] {
  const out: StretchEvent[] = []
  for (const r of [...regions].sort((a, b) => a.time - b.time)) {
    const pts = r.points!
    const o0 = r.offset
    const o1 = r.offset + r.duration
    if (o1 - o0 < 0.001) continue
    const ds = [o0, ...pts.filter((p) => p.dst > o0 + 1e-6 && p.dst < o1 - 1e-6).map((p) => p.dst), o1]
    const last = out[out.length - 1]
    if (last && !last.active && Math.abs(last.t - r.time) < 1e-4) out.pop()
    for (let k = 0; k < ds.length - 1; k++) {
      const sa = dstToSrc(pts, ds[k])
      const sb = dstToSrc(pts, ds[k + 1])
      const rate = (sb - sa) / (ds[k + 1] - ds[k])
      const prev = out[out.length - 1]
      if (prev && prev.active && k > 0 && Math.abs(prev.rate - rate) < 1e-5) continue
      out.push({ t: r.time + ds[k] - o0, active: true, input: sa, rate })
    }
    out.push({ t: r.time + r.duration, active: false, input: 0, rate: 1 })
  }
  return out
}

/** 时间线 x 秒时节点应该在哪里：最后一个已开始的变化点往后推；停着时是 null */
function stateAt(events: StretchEvent[], x: number): StretchEvent | null {
  let e: StretchEvent | null = null
  for (const ev of events) {
    if (ev.t > x + 1e-6) break
    e = ev
  }
  if (!e || !e.active) return null
  return { ...e, input: e.input + (x - e.t) * e.rate }
}

/**
 * Tone 节点最里面的原生输入：原生的 AudioWorkletNode 要直接接到它上面
 * （Tone.connect 碰到原生节点时找不到正确的输入，接不通，节点没人拉就会停）
 */
function nativeInput(n: unknown): AudioNode {
  let x = n as { input?: unknown }
  for (let i = 0; i < 10 && !(x instanceof AudioNode); i++) x = x.input as { input?: unknown }
  if (!(x instanceof AudioNode)) throw new Error('找不到通道的原生输入')
  return x
}

/**
 * 从音频时钟 output 起播原始音频的 input 秒起、rate 倍速（关掉循环）。
 * outputTime 是"现在"：Signalsmith 会删掉它之后排好的变化，保留它之前已经开始的那个
 */
const sound = (output: number, input: number, rate: number, outputTime: number, semitones: number) => ({
  output,
  outputTime,
  active: true,
  input: input + PRE_PAD,
  rate,
  semitones,
  loopStart: 0,
  loopEnd: 0,
})
/** "停"：在补的静音里循环（音高也带上，接着播时不会先用旧的音高响一下） */
const silence = (v: Voice, semitones: number) => ({ active: true, input: v.silentAt, rate: 1, semitones, loopStart: v.silentAt - 0.1, loopEnd: v.silentAt + 0.6 })

const rawNow = () => Tone.getContext().rawContext.currentTime

function disposeVoice(v: Voice): void {
  v.disposed = true
  if (!v.node) return
  void v.node.schedule({ active: false })
  void v.node.dropBuffers()
  v.node.disconnect()
}

function reportedLatency(): number {
  const raw = Tone.getContext().rawContext as AudioContext
  return (raw.baseLatency || 0) + (raw.outputLatency || 0)
}

function loadLatency(): number {
  try {
    const raw = localStorage.getItem(LATENCY_KEY)
    const saved = Number(raw)
    if (raw !== null && Number.isFinite(saved)) return saved
  } catch {
    /* 读不到就用浏览器报告的值 */
  }
  return reportedLatency()
}

export const engine = new ProjectEngine()

export function usePlaying(): boolean {
  const [playing, setPlaying] = useState(engine.playing)
  useEffect(() => engine.onState(() => setPlaying(engine.playing)), [])
  return playing
}

/** 播放位置（秒），播放时每帧更新 */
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
