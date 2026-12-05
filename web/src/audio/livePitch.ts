/**
 * 实时音高识别（YIN 算法，de Cheveigné & Kawahara 2002），录音时边收边算。
 * 先降到 16 kHz 左右再算，每 10 毫秒出一个音高（MIDI 音分，6000 = C4；0 = 没唱 / 不是有音高的声音），
 * 和后端识别的人声音高线格式一样。
 */

export const PITCH_HOP = 0.01
const TARGET_SR = 16000
const FMIN = 65 // 男低音最低大约 C2
const FMAX = 1400
const WINDOW = 0.025 // 积分窗 25 毫秒
const THRESHOLD = 0.15 // YIN 的阈值：越小越严（越不容易把噪音当成音高）
const GATE = 0.004 // 窗内 RMS 低于这个（约 -48 dBFS）当没唱

export class PitchTracker {
  readonly sr: number
  private readonly q: number
  private readonly hop: number
  private readonly w: number
  private readonly tauMin: number
  private readonly tauMax: number
  private data = new Float32Array(1 << 16)
  private len = 0
  /** 降采样时没凑满 q 个的余数 */
  private acc = 0
  private accN = 0
  private next = 0
  private readonly d: Float32Array

  constructor(sampleRate: number) {
    this.q = Math.max(1, Math.round(sampleRate / TARGET_SR))
    this.sr = sampleRate / this.q
    this.hop = this.sr * PITCH_HOP
    this.w = Math.round(this.sr * WINDOW)
    this.tauMin = Math.max(2, Math.floor(this.sr / FMAX))
    this.tauMax = Math.ceil(this.sr / FMIN)
    this.d = new Float32Array(this.tauMax + 2)
  }

  /** 收一段原始采样，返回这段让新算出来的帧（音分） */
  push(samples: Float32Array): number[] {
    for (let i = 0; i < samples.length; i++) {
      this.acc += samples[i]
      if (++this.accN === this.q) {
        this.append(this.acc / this.q)
        this.acc = 0
        this.accN = 0
      }
    }
    const out: number[] = []
    const need = this.w + this.tauMax
    // 第 k 帧以 k * hop 为中心
    while (Math.round(this.next * this.hop) + need / 2 <= this.len) {
      const start = Math.round(this.next * this.hop - need / 2)
      out.push(start < 0 ? 0 : this.frame(start))
      this.next++
    }
    return out
  }

  private append(v: number): void {
    if (this.len === this.data.length) {
      const bigger = new Float32Array(this.data.length * 2)
      bigger.set(this.data)
      this.data = bigger
    }
    this.data[this.len++] = v
  }

  private frame(start: number): number {
    const x = this.data
    const w = this.w
    let energy = 0
    for (let j = start; j < start + w; j++) energy += x[j] * x[j]
    if (Math.sqrt(energy / w) < GATE) return 0
    const d = this.d
    // 差函数 + 累积平均归一化（CMND）
    let sum = 0
    d[0] = 1
    for (let tau = 1; tau <= this.tauMax; tau++) {
      let acc = 0
      for (let j = start; j < start + w; j++) {
        const diff = x[j] - x[j + tau]
        acc += diff * diff
      }
      sum += acc
      d[tau] = sum > 0 ? (acc * tau) / sum : 1
    }
    // 第一个低于阈值的谷底；都不低于阈值就当没有音高
    let tau = -1
    for (let t = this.tauMin; t <= this.tauMax; t++) {
      if (d[t] < THRESHOLD) {
        while (t + 1 <= this.tauMax && d[t + 1] < d[t]) t++
        tau = t
        break
      }
    }
    if (tau < 0) return 0
    // 抛物线插值，周期精确到小数
    let period = tau
    if (tau > 1 && tau < this.tauMax) {
      const a = d[tau - 1]
      const b = d[tau]
      const c = d[tau + 1]
      const den = a - 2 * b + c
      if (den > 0) period = tau + (a - c) / (2 * den)
    }
    const f0 = this.sr / period
    if (f0 < FMIN || f0 > FMAX) return 0
    return Math.round((69 + 12 * Math.log2(f0 / 440)) * 100)
  }
}

/** 去掉只有一两帧的零碎（多半是辅音、呼吸），和后端一样 */
export function dropShort(cents: number[], minFrames = 3): number[] {
  const out = cents.slice()
  let i = 0
  while (i < out.length) {
    if (!out[i]) {
      i++
      continue
    }
    let j = i
    while (j < out.length && out[j]) j++
    if (j - i < minFrames) out.fill(0, i, j)
    i = j
  }
  return out
}
