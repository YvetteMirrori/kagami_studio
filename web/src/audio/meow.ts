/**
 * 有音高的「喵」：不用录音文件，用 Web Audio 现场合成（锯齿波 + 三个共振峰滤波器，
 * 元音从 i 滑到 a 再到 u，音高先往上勾一下、最后往下掉），所以每个音都准，也没有版权问题。
 * 小剧场里点角色时用：从左到右依次是 do re mi fa sol la si do …
 */
import * as Tone from 'tone'

/** C 大调音阶：从 C5 开始往上数第 i 个音（C5 D5 E5 F5 G5 A5 B5 C6 D6 …）的频率 */
export function scaleFreq(i: number): number {
  const steps = [0, 2, 4, 5, 7, 9, 11]
  const semis = steps[i % 7] + 12 * Math.floor(i / 7)
  return 523.25 * 2 ** (semis / 12)
}

export const SOLFEGE = ['do', 're', 'mi', 'fa', 'sol', 'la', 'si']

/** ctx 不给就用播放引擎的 AudioContext（测试时可以传 OfflineAudioContext） */
export function meow(freq: number, volume = 0.6, ctx: BaseAudioContext = Tone.getContext().rawContext as AudioContext): void {
  if (ctx.state === 'suspended' && !(ctx instanceof OfflineAudioContext)) void (ctx as AudioContext).resume()
  const t = ctx.currentTime + 0.01
  const dur = 0.5

  // 声带：锯齿波；音高「喵～」：从低一点滑上来，唱住，结尾往下掉
  const osc = ctx.createOscillator()
  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(freq * 0.88, t)
  osc.frequency.exponentialRampToValueAtTime(freq * 1.03, t + 0.09)
  osc.frequency.exponentialRampToValueAtTime(freq, t + 0.16)
  osc.frequency.setValueAtTime(freq, t + dur * 0.6)
  osc.frequency.exponentialRampToValueAtTime(freq * 0.78, t + dur)
  // 一点颤音
  const vib = ctx.createOscillator()
  vib.frequency.value = 6
  const vibGain = ctx.createGain()
  vibGain.gain.value = freq * 0.012
  vib.connect(vibGain).connect(osc.frequency)

  // 嘴型：三个共振峰（i → a → u），和音高无关，所以高音低音听起来都是同一只猫
  const out = ctx.createGain()
  out.gain.value = 0
  const formants: [number, number, number, number, number][] = [
    // [i 时的频率, a 时的频率, u 时的频率, Q, 音量]
    [500, 1000, 600, 6, 1],
    [2300, 1500, 1000, 9, 0.6],
    [3200, 2800, 2600, 12, 0.25],
  ]
  for (const [fi, fa, fu, q, g] of formants) {
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = q
    bp.frequency.setValueAtTime(fi, t)
    bp.frequency.linearRampToValueAtTime(fa, t + dur * 0.35)
    bp.frequency.linearRampToValueAtTime(fu, t + dur)
    const gain = ctx.createGain()
    gain.gain.value = g
    osc.connect(bp).connect(gain).connect(out)
  }

  // 「m」的闭嘴开头：先闷后亮
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.setValueAtTime(700, t)
  lp.frequency.exponentialRampToValueAtTime(8000, t + 0.08)
  lp.frequency.exponentialRampToValueAtTime(2500, t + dur)

  const env = ctx.createGain()
  env.gain.setValueAtTime(0, t)
  env.gain.linearRampToValueAtTime(volume, t + 0.05)
  env.gain.setValueAtTime(volume, t + dur * 0.55)
  env.gain.exponentialRampToValueAtTime(0.001, t + dur)
  out.gain.value = 1
  out.connect(lp).connect(env).connect(ctx.destination)

  osc.start(t)
  vib.start(t)
  osc.stop(t + dur + 0.05)
  vib.stop(t + dur + 0.05)
  osc.onended = () => env.disconnect()
}
