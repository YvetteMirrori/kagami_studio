import { describe, expect, it } from 'vitest'

import { median, summarizeTaps, TAP_COUNT } from './latency'

describe('median', () => {
  it('奇数取中间、偶数取平均', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(median([])).toBe(0)
  })
})

describe('summarizeTaps', () => {
  // 10 次：前 2 次预热不计；余下 8 次都在 50ms 附近
  const steady = [999, 999, 48, 52, 50, 51, 49, 53, 50, 48]

  it('去掉前 2 次预热，取中位数', () => {
    const s = summarizeTaps(steady)
    expect(s.warmup).toBe(2)
    expect(s.kept).toBe(8)
    expect(s.outliers).toBe(0)
    expect(s.ok).toBe(true)
    expect(s.medianMs).toBe(50)
    expect(TAP_COUNT).toBe(10)
  })

  it('离群（偏离中位数 > 40ms）不参与统计', () => {
    const taps = [999, 999, 50, 52, 48, 51, 49, 53, 200, 50]
    const s = summarizeTaps(taps)
    expect(s.outliers).toBe(1)
    expect(s.kept).toBe(7)
    expect(s.medianMs).toBe(50)
    expect(s.ok).toBe(true)
  })

  it('噪声小（±20ms）也算稳', () => {
    const s = summarizeTaps([0, 0, 40, 60, 55, 45, 50, 50, 42, 58])
    expect(s.ok).toBe(true)
    expect(s.medianMs).toBe(50)
    expect(s.spreadMs).toBe(20)
  })

  it('有效次数不够（<4）或波动太大 → 不稳、不给值', () => {
    const few = summarizeTaps([0, 0, 50])
    expect(few.ok).toBe(false)
    expect(few.kept).toBe(1)

    // 中位数 51.5：20 和 85 都在 ±40 内（会留下），但留下的极差 65ms > 60 → 判不稳
    const wide = summarizeTaps([0, 0, 20, 50, 52, 54, 85, 50, 51, 53])
    expect(wide.ok).toBe(false)
    expect(wide.spreadMs).toBeGreaterThan(60)
  })

  it('空输入 / 只有预热 → 不稳', () => {
    expect(summarizeTaps([]).ok).toBe(false)
    expect(summarizeTaps([50, 60]).ok).toBe(false)
  })
})
