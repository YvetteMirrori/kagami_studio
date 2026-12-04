/** 一条音轨在波形上显示的数据：采样值（只用来画图）和时长 */
export interface LaneData {
  peaks: Float32Array
  duration: number
}

/**
 * 显示用的采样率。每一段存一对（最大值, 最小值），所以每秒 1000 段；
 * 最大缩放是每秒 400 像素，足够画出准确的轮廓，又比原始音频小几十倍
 */
const RATE = 2000

const cache = new WeakMap<AudioBuffer, LaneData>()

/** 音频 → 显示用的轮廓（左右声道取平均），同一个 AudioBuffer 只算一次 */
export function envelopeOf(buffer: AudioBuffer): LaneData {
  const cached = cache.get(buffer)
  if (cached) return cached
  const pairs = Math.max(1, Math.ceil((buffer.duration * RATE) / 2))
  const peaks = new Float32Array(pairs * 2)
  const left = buffer.getChannelData(0)
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left
  const per = buffer.length / pairs
  for (let i = 0; i < pairs; i++) {
    const a = Math.floor(i * per)
    const b = Math.min(buffer.length, Math.max(a + 1, Math.floor((i + 1) * per)))
    let hi = 0
    let lo = 0
    for (let j = a; j < b; j++) {
      const v = (left[j] + right[j]) * 0.5
      if (v > hi) hi = v
      else if (v < lo) lo = v
    }
    peaks[2 * i] = hi
    peaks[2 * i + 1] = lo
  }
  const data = { peaks, duration: buffer.duration }
  cache.set(buffer, data)
  return data
}
