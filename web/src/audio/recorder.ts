/**
 * 跟着伴奏录音：按录音键从播放头开始放歌，同时收麦克风，边收边算音高（实时画在音高线上）。
 * 停下后得到一条"预备录音"（take），可以删掉，也可以并进编排区的「录音」轨。
 *
 * 对齐：麦克风收到的每一段声音，按"那一刻耳朵听到的是时间线上第几秒"放（扣掉输出延迟和浏览器报告的输入延迟），
 * 所以录下来的和伴奏是对齐的。录音不在可撤销的工程里，并进去之后才算工程的一部分。
 */
import { useSyncExternalStore } from 'react'
import { nativeContext } from './context'
import { engine } from './engine'
import { dropShort, PITCH_HOP, PitchTracker } from './livePitch'

export interface Take {
  buffer: AudioBuffer
  /** 开头在时间线上的秒 */
  start: number
  hop: number
  /** 每 hop 秒一个音高（音分，0 = 没唱） */
  cents: number[]
  /** 每 hop 秒的最大振幅（画小波形用） */
  peaks: number[]
}

export interface RecorderState {
  phase: 'idle' | 'starting' | 'recording'
  /** 正在录的（实时更新）或者录好还没处理的 */
  take: Take | null
  error: string | null
}

let state: RecorderState = { phase: 'idle', take: null, error: null }
const listeners = new Set<() => void>()
const set = (patch: Partial<RecorderState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const recorderState = () => state
export const useRecorder = () => useSyncExternalStore(subscribe, recorderState)

/** 一个块多少采样发回主线程（48 kHz 下约 21 毫秒） */
const BLOCK = 1024

const WORKLET = `
class KagamiCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${BLOCK}); this.n = 0; this.t = 0 }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        if (this.n === 0) this.t = currentTime + i / sampleRate
        this.buf[this.n++] = ch[i]
        if (this.n === ${BLOCK}) { this.port.postMessage({ t: this.t, data: this.buf }); this.buf = new Float32Array(${BLOCK}); this.n = 0 }
      }
    }
    return true
  }
}
registerProcessor('kagami-capture', KagamiCapture)
`

let workletReady: Promise<void> | null = null
function loadWorklet(ctx: AudioContext): Promise<void> {
  if (!workletReady) {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
    workletReady = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
  }
  return workletReady
}

interface Live {
  stream: MediaStream
  source: MediaStreamAudioSourceNode
  node: AudioWorkletNode
  sink: GainNode
  chunks: Float32Array[]
  tracker: PitchTracker
  start: number | null
  /** 已经收的采样数（从 start 算起） */
  frames: number
  inputLatency: number
  peakAcc: number
  peakN: number
  unsubEngine: () => void
}

let live: Live | null = null

/** 开始录：要麦克风权限；没在播放就从播放头开始播 */
export async function startRecording(): Promise<void> {
  if (state.phase !== 'idle') return
  set({ phase: 'starting', error: null })
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      // 唱歌要原声：关掉回声消除、降噪、自动音量（这些会把歌声处理坏、音高也会被影响）
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    })
  } catch (e) {
    const denied = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
    set({ phase: 'idle', error: denied ? '未获得麦克风权限：请在浏览器地址栏左侧允许使用麦克风后重试' : `无法打开麦克风：${String(e)}` })
    return
  }
  const ctx = nativeContext()
  try {
    await ctx.resume()
    await loadWorklet(ctx)
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop())
    set({ phase: 'idle', error: `录音初始化失败：${String(e)}` })
    return
  }
  const source = ctx.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(ctx, 'kagami-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' })
  // 接到一个音量 0 的节点再到输出：不接到输出的话有的浏览器不跑 process；音量 0 不会把麦克风放出来
  const sink = ctx.createGain()
  sink.gain.value = 0
  source.connect(node)
  node.connect(sink)
  sink.connect(ctx.destination)
  const reported = stream.getAudioTracks()[0]?.getSettings() as MediaTrackSettings & { latency?: number }
  const l: Live = {
    stream,
    source,
    node,
    sink,
    chunks: [],
    tracker: new PitchTracker(ctx.sampleRate),
    start: null,
    frames: 0,
    inputLatency: typeof reported?.latency === 'number' ? reported.latency : 0,
    peakAcc: 0,
    peakN: 0,
    // 用户在别处按了停止 / 暂停：录音也停
    unsubEngine: engine.onState(() => {
      if (!engine.playing && live === l && state.phase === 'recording') stopRecording()
    }),
  }
  live = l
  node.port.onmessage = (e: MessageEvent<{ t: number; data: Float32Array }>) => onBlock(l, e.data.t, e.data.data, ctx.sampleRate)
  set({ phase: 'recording', take: { buffer: emptyBuffer(ctx), start: engine.heardSeconds, hop: PITCH_HOP, cents: [], peaks: [] } })
  if (!engine.playing) await engine.play()
}

function onBlock(l: Live, t: number, data: Float32Array, sr: number): void {
  if (live !== l) return
  // 这块声音进麦克风的时刻，唱的人听到的是时间线上第几秒
  const pos = engine.heardAt(t - l.inputLatency)
  if (pos === null) return // 还没开始出声
  if (l.start === null) l.start = pos
  else if (pos < l.start + l.frames / sr - 0.25) {
    // 循环跳回开头了：录到这里为止
    stopRecording()
    return
  }
  l.chunks.push(data)
  l.frames += data.length
  const cents = l.tracker.push(data)
  const take = state.take
  if (!take) return
  const hopN = Math.round(sr * PITCH_HOP)
  const peaks = take.peaks.slice()
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i])
    if (a > l.peakAcc) l.peakAcc = a
    if (++l.peakN === hopN) {
      peaks.push(l.peakAcc)
      l.peakAcc = 0
      l.peakN = 0
    }
  }
  set({ take: { ...take, start: l.start, cents: cents.length ? take.cents.concat(cents) : take.cents, peaks } })
}

/** 停：停播放，收好这一条预备录音 */
export function stopRecording(): void {
  const l = live
  if (!l) {
    if (state.phase === 'starting') set({ phase: 'idle' })
    return
  }
  live = null
  l.unsubEngine()
  l.node.port.onmessage = null
  l.source.disconnect()
  l.node.disconnect()
  l.sink.disconnect()
  l.stream.getTracks().forEach((t) => t.stop())
  if (engine.playing) engine.pause()
  const take = state.take
  if (!l.frames || l.start === null || !take) {
    set({ phase: 'idle', take: null, error: l.frames ? null : '未录到声音（播放尚未开始即已停止）' })
    return
  }
  const ctx = nativeContext()
  const buffer = ctx.createBuffer(1, l.frames, ctx.sampleRate)
  const ch = buffer.getChannelData(0)
  let at = 0
  for (const c of l.chunks) {
    ch.set(c, at)
    at += c.length
  }
  const frames = Math.floor(buffer.duration / PITCH_HOP)
  const cents = dropShort(take.cents.slice(0, frames).concat(new Array(Math.max(0, frames - take.cents.length)).fill(0)))
  set({ phase: 'idle', take: { buffer, start: l.start, hop: PITCH_HOP, cents, peaks: take.peaks } })
}

export async function toggleRecording(): Promise<void> {
  if (state.phase === 'idle') await startRecording()
  else stopRecording()
}

/** 删掉预备录音 */
export function discardTake(): void {
  if (state.phase !== 'idle') return
  set({ take: null })
}

export const clearRecorderError = () => set({ error: null })

const emptyBuffer = (ctx: AudioContext) => ctx.createBuffer(1, 1, ctx.sampleRate)
