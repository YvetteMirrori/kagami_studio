import { engine } from './engine'
import { median } from './latency'

/**
 * 用麦克风回环测往返延迟（Studio One / Cubase 的 Loopback Test 同思路）：
 * 外放几声测试音，同时用麦克风录，找出每一声在录音里的到达时刻，
 * 「到达时刻 − 排程时刻」就是声音从排程到被耳朵/麦克风听到的时间。
 *
 * 需要麦克风权限、**外放**（戴耳机麦克风听不到）、环境别太吵。
 * 比跟着敲准一个数量级，但多了设备和环境要求，所以和 tap 测量并存。
 */

export interface LoopbackOutcome {
  ok: boolean
  ms: number
  error?: string
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 测 3 次取中位数。读 AnalyserNode 的时域数据找测试音到达的第一个采样，
 * 时间戳 = currentTime − (缓冲区剩余采样数 / 采样率)，所以精度到毫秒级。
 */
export async function measureLoopback(trials = 3): Promise<LoopbackOutcome> {
  const noMic = '无法访问麦克风：未授权或未检测到设备'
  const silent = '未检测到测试音，请确认使用扬声器并提高音量后重试'
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return { ok: false, ms: 0, error: noMic }
  }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
  } catch {
    return { ok: false, ms: 0, error: noMic }
  }
  const ctx = engine.rawContext
  const src = ctx.createMediaStreamSource(stream)
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 4096
  analyser.smoothingTimeConstant = 0
  const sink = ctx.createGain()
  sink.gain.value = 0
  src.connect(analyser)
  analyser.connect(sink)
  sink.connect(ctx.destination)
  const buf = new Float32Array(analyser.fftSize)

  try {
    // 环境底噪：取几次采样的最大峰值，阈值放到它的 2.5 倍
    let floor = 0
    for (let i = 0; i < 5; i++) {
      await sleep(40)
      analyser.getFloatTimeDomainData(buf)
      let p = 0
      for (let j = 0; j < buf.length; j++) {
        const v = Math.abs(buf[j])
        if (v > p) p = v
      }
      if (p > floor) floor = p
    }
    const threshold = Math.max(0.015, floor * 2.5)
    const results: number[] = []
    for (let n = 0; n < trials; n++) {
      await sleep(120)
      const when = ctx.currentTime + 0.15
      engine.clickAt(3, when)
      const deadline = performance.now() + 750
      let hit = -1
      while (hit < 0 && performance.now() < deadline) {
        await sleep(4)
        const now = ctx.currentTime
        if (now < when + 0.02) continue
        analyser.getFloatTimeDomainData(buf)
        for (let i = 0; i < buf.length; i++) {
          if (Math.abs(buf[i]) < threshold) continue
          const sampleTime = now - (buf.length - i) / ctx.sampleRate
          if (sampleTime >= when - 0.02) {
            hit = sampleTime
            break
          }
        }
      }
      if (hit >= 0) results.push((hit - when) * 1000)
    }
    const ok = results.filter((x) => x >= 0 && x < 1000)
    if (ok.length === 0) return { ok: false, ms: 0, error: silent }
    return { ok: true, ms: Math.max(0, Math.round(median(ok))) }
  } finally {
    src.disconnect()
    analyser.disconnect()
    sink.disconnect()
    stream.getTracks().forEach((t) => t.stop())
  }
}
