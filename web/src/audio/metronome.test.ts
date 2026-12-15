import { describe, expect, it } from 'vitest'

import { CLICK_SOUND_SPEC, defaultPattern, presetPattern, resamplePattern } from './metronome'

const meter44 = { beatsPerBar: 4, beatUnit: 4, subdivision: 2 }
const meter34 = { beatsPerBar: 3, beatUnit: 4, subdivision: 2 }

describe('defaultPattern', () => {
  it('小节首拍重音、每拍普通、细分弱音', () => {
    const p = defaultPattern(meter44)
    expect(p).toEqual([3, 1, 2, 1, 2, 1, 2, 1])
  })

  it('三拍子按拍号生成', () => {
    expect(defaultPattern(meter34)).toHaveLength(6)
  })
})

describe('resamplePattern', () => {
  it('8→16 每个重复两次；8→4 每两个取一个', () => {
    const p = [3, 1, 2, 1, 2, 1, 2, 1]
    expect(resamplePattern(p, 16)).toEqual([3, 3, 1, 1, 2, 2, 1, 1, 2, 2, 1, 1, 2, 2, 1, 1])
    expect(resamplePattern(p, 4)).toEqual([3, 2, 2, 2])
    expect(resamplePattern(p, 8)).toEqual(p)
  })

  it('长度不变就原样返回拷贝', () => {
    const p = [3, 1, 2, 1]
    const out = resamplePattern(p, 4)
    expect(out).toEqual(p)
    expect(out).not.toBe(p)
  })
})

describe('presetPattern', () => {
  it('只响拍子：细分位置全静音', () => {
    const p = presetPattern(meter44, 'beats')
    expect(p).toEqual([3, 0, 2, 0, 2, 0, 2, 0])
  })

  it('只响细分：拍子位置静音、细分响', () => {
    const p = presetPattern(meter44, 'sub')
    expect(p).toEqual([0, 1, 0, 1, 0, 1, 0, 1])
  })

  it('默认模板 = defaultPattern', () => {
    expect(presetPattern(meter44, 'default')).toEqual(defaultPattern(meter44))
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
