/**
 * 有音高的「咪」：不用录音文件，用 Web Audio 现场合成，所以每个音都准，也没有版权问题。
 * 萌的做法：短（约 0.3 秒）、元音一直是明亮的 i（共振峰按小孩的嗓子放高）、
 * 以基音的正弦为主（圆润），只混一点经过共振峰的锯齿波（像人声），开头闭嘴的 m 很短，结尾音高轻轻往上翘。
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
export function mi(freq: number, volume = 0.5, ctx: BaseAudioContext = Tone.getContext().rawContext as AudioContext): void {
  if (ctx.state === 'suspended' && !(ctx instanceof OfflineAudioContext)) void (ctx as AudioContext).resume()
  const t = ctx.currentTime + 0.01
  const dur = 0.3
  const end = t + dur

  // 音高：从略低处很快滑到音上，唱住，最后轻轻往上翘（萌）
  const pitch = (p: AudioParam) => {
    p.setValueAtTime(freq * 0.93, t)
    p.exponentialRampToValueAtTime(freq * 1.01, t + 0.05)
    p.exponentialRampToValueAtTime(freq, t + 0.09)
    p.setValueAtTime(freq, t + dur * 0.6)
    p.exponentialRampToValueAtTime(freq * 1.06, end)
  }
  const sine = ctx.createOscillator()
  sine.type = 'sine'
  pitch(sine.frequency)
  const saw = ctx.createOscillator()
  saw.type = 'sawtooth'
  pitch(saw.frequency)

  // 「i」的共振峰（小孩的嗓子：比大人高），只给锯齿波用，让它有一点人声的味道
  const voice = ctx.createGain()
  voice.gain.value = 0.5
  for (const [f, q, g] of [
    [450, 5, 1],
    [3000, 10, 0.7],
    [4000, 12, 0.3],
  ]) {
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = f
    bp.Q.value = q
    const gain = ctx.createGain()
    gain.gain.value = g
    saw.connect(bp).connect(gain).connect(voice)
  }
  const body = ctx.createGain()
  body.gain.value = 0.7
  sine.connect(body)

  // 「m」：开头 40 毫秒闷着（低通），然后张嘴变亮
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.setValueAtTime(600, t)
  lp.frequency.exponentialRampToValueAtTime(9000, t + 0.04)
  body.connect(lp)
  voice.connect(lp)

  // 音量：m 的时候小声，张嘴时最大，然后很快收掉
  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.exponentialRampToValueAtTime(volume * 0.3, t + 0.015)
  env.gain.exponentialRampToValueAtTime(volume, t + 0.05)
  env.gain.setValueAtTime(volume, t + dur * 0.45)
  env.gain.exponentialRampToValueAtTime(0.0001, end)
  lp.connect(env).connect(ctx.destination)

  for (const o of [sine, saw]) {
    o.start(t)
    o.stop(end + 0.02)
  }
  sine.onended = () => env.disconnect()
}
