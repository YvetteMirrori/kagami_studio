import { describe, expect, it } from 'vitest'

import {
  CLICK_SOUND_SPEC,
  defaultPattern,
  defaultPatternFor,
  patternBars,
  patternWithBars,
  presetPattern,
  resamplePattern,
  stepOffset,
  swingRatio,
} from './metronome'

const meter44 = { beatsPerBar: 4, beatUnit: 4, subdivision: 2 }
const meter34 = { beatsPerBar: 3, beatUnit: 4, subdivision: 2 }

describe('defaultPattern', () => {
  it('小节首拍重音、每拍普通、细分弱音', () => {
    const p = defaultPattern(meter44)
    expect(p).toEqual([3, 1, 2, 1, 2, 1, 2, 1])
  })
})

describe('stepOffset / swing', () => {
  it('swing=0 就是 k/sub（平直）', () => {
    expect(stepOffset(1, 2, 0)).toBeCloseTo(0.5)
    expect(stepOffset(3, 4, 0)).toBeCloseTo(0.75)
  })

  it('swing 只推奇数步，偶数步不动', () => {
    expect(stepOffset(0, 2, 1)).toBe(0)
    expect(stepOffset(1, 2, 1)).toBeCloseTo(0.75)
    expect(stepOffset(0, 4, 1)).toBe(0)
    expect(stepOffset(2, 4, 1)).toBeCloseTo(0.5)
    expect(stepOffset(1, 4, 1)).toBeCloseTo(0.375)
    expect(stepOffset(3, 4, 1)).toBeCloseTo(0.875)
  })

  it('0.5 时是 5/8 比例，在平直和最大之间', () => {
    expect(swingRatio(0.5)).toBeCloseTo(0.625)
    expect(stepOffset(1, 2, 0.5)).toBeCloseTo(0.625)
  })

  it('三连音（sub=3）和单细分不摇摆', () => {
    expect(stepOffset(1, 3, 1)).toBeCloseTo(1 / 3)
    expect(stepOffset(2, 3, 1)).toBeCloseTo(2 / 3)
    expect(stepOffset(1, 1, 1)).toBe(1)
  })
})

describe('多小节图案', () => {
  it('patternBars：长度除以每小节步数', () => {
    expect(patternBars(defaultPattern(meter44), meter44)).toBe(1)
    expect(patternBars(defaultPatternFor(meter44, 4), meter44)).toBe(4)
  })

  it('resamplePattern：8→16 每个重复两次；8→4 每两个取一个', () => {
    const p = [3, 1, 2, 1, 2, 1, 2, 1]
    expect(resamplePattern(p, 16)).toEqual([3, 3, 1, 1, 2, 2, 1, 1, 2, 2, 1, 1, 2, 2, 1, 1])
    expect(resamplePattern(p, 4)).toEqual([3, 2, 2, 2])
    expect(resamplePattern(p, 8)).toEqual(p)
  })

  it('patternWithBars：变多重复整段、变少裁掉尾巴', () => {
    const one = defaultPattern(meter44)
    const two = patternWithBars(one, meter44, 2)
    expect(two).toHaveLength(one.length * 2)
    expect(two.slice(0, one.length)).toEqual(one)
    expect(two.slice(one.length)).toEqual(one)
    expect(patternWithBars(two, meter44, 1)).toEqual(one)
    expect(patternWithBars(patternWithBars(one, meter44, 4), meter44, 2)).toEqual(two)
  })

  it('patternWithBars 支持不同拍号', () => {
    const one = defaultPattern(meter34) // 6 步
    expect(patternWithBars(one, meter34, 2)).toHaveLength(12)
  })
})

describe('presetPattern', () => {
  it('只响拍子：细分位置全静音', () => {
    const p = presetPattern(meter44, 1, 'beats')
    expect(p).toEqual([3, 0, 2, 0, 2, 0, 2, 0])
  })

  it('只响细分：拍子位置静音、细分响', () => {
    const p = presetPattern(meter44, 1, 'sub')
    expect(p).toEqual([0, 1, 0, 1, 0, 1, 0, 1])
  })

  it('默认模板 = defaultPatternFor', () => {
    expect(presetPattern(meter44, 2, 'default')).toEqual(defaultPatternFor(meter44, 2))
  })
})

describe('CLICK_SOUND_SPEC', () => {
  it('每种音色都有三档音高、按弱→重音递增', () => {
    for (const spec of Object.values(CLICK_SOUND_SPEC)) {
      expect(spec.pitch).toHaveLength(3)
      expect(spec.pitch[2]).toBeGreaterThan(spec.pitch[0])
    }
  })
})
