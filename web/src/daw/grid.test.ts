import { describe, expect, it } from 'vitest'

import type { TempoModel } from '../audio/tempoModel'
import type { MeterChange } from './types'
import {
  barAtBeat,
  barAverageTempo,
  barStart,
  barsInRange,
  beatOf,
  beatsPerBarAt,
  formatBarBeat,
  formatPosition,
  formatTime,
  snapBeat,
  snapCeil,
  snapFloor,
  snapStep,
  tempoAtTime,
  timeOf,
} from './grid'

const fixed = (bpm: number, offset = 0): TempoModel => ({ kind: 'fixed', bpm, offset })
const track = (beats: number[], anchor = 0): TempoModel => ({ kind: 'track', beats, anchor, average: 120, source: 'test' })

/** 默认 120 BPM、4/4、以四分音符为一拍 */
const grid = (over: { tempo?: TempoModel; beatUnit?: number; meters?: MeterChange[] } = {}) => ({
  tempo: over.tempo ?? fixed(120),
  beatUnit: over.beatUnit ?? 4,
  meters: over.meters ?? [{ bar: 0, beatsPerBar: 4 }],
})

/** 4/4 → 3/4（第 3 小节起）→ 5/4（第 5 小节起） */
const meters: MeterChange[] = [
  { bar: 0, beatsPerBar: 4 },
  { bar: 2, beatsPerBar: 3 },
  { bar: 4, beatsPerBar: 5 },
]

describe('timeOf / beatOf', () => {
  it('120 BPM、4/4 下第 3 小节第 2 拍是第 4.5 秒', () => {
    // 第 3 小节第 1 拍 = 第 8 拍 = 4 秒，第 2 拍再 +0.5 秒
    expect(timeOf(grid(), 9)).toBeCloseTo(4.5, 12)
    expect(beatOf(grid(), 4.5)).toBeCloseTo(9, 12)
  })

  it('小数拍按前后两个整拍线性插值：第 2.5 拍 = 1.25 秒', () => {
    expect(timeOf(grid(), 2.5)).toBeCloseTo(1.25, 12)
    expect(beatOf(grid(), 1.25)).toBeCloseTo(2.5, 12)
  })

  it('不同 BPM 下每拍秒数随之变化：90 BPM 时 4 拍是 2.666… 秒', () => {
    expect(timeOf(grid({ tempo: fixed(90) }), 4)).toBeCloseTo((4 * 60) / 90, 12)
    expect(beatOf(grid({ tempo: fixed(90) }), 2)).toBeCloseTo(3, 12)
  })

  it('以八分音符为一拍时，一拍是四分音符拍的一半长（BPM 仍按四分音符计）', () => {
    expect(timeOf(grid({ beatUnit: 8 }), 4)).toBeCloseTo(1, 12)
    expect(beatOf(grid({ beatUnit: 8 }), 1)).toBeCloseTo(4, 12)
  })

  it('固定速度的 offset 会把第 1 小节第 1 拍整体后移', () => {
    const g = grid({ tempo: fixed(120, 0.25) })
    expect(timeOf(g, 0)).toBeCloseTo(0.25, 12)
    expect(timeOf(g, 2)).toBeCloseTo(1.25, 12)
    expect(beatOf(g, 1.25)).toBeCloseTo(2, 12)
  })

  it('timeOf 和 beatOf 在正负小数拍上来回换算不失真', () => {
    const g = grid()
    for (const beat of [-3, -0.5, 0, 1.25, 7]) {
      expect(beatOf(g, timeOf(g, beat))).toBeCloseTo(beat, 10)
    }
  })

  it('速度轨道模型下，超出检测范围的拍按两端拍间隔线性延伸', () => {
    const g = grid({ tempo: track([0, 1, 2]) })
    expect(timeOf(g, 0)).toBeCloseTo(0, 12)
    expect(timeOf(g, 1.5)).toBeCloseTo(1.5, 12)
    expect(timeOf(g, 3.5)).toBeCloseTo(3.5, 12) // 结尾之后按最后一拍间隔延伸
    expect(timeOf(g, -1)).toBeCloseTo(-1, 12) // 开头之前同理
    expect(beatOf(g, 3.5)).toBeCloseTo(3.5, 12)
  })
})

describe('barStart / barAtBeat / beatsPerBarAt', () => {
  it('拍号不变时，每小节 4 拍，第 3 小节从第 8 拍开始', () => {
    expect(barStart(meters, 0)).toBe(0)
    expect(barStart(meters, 1)).toBe(4)
    expect(barStart(meters, 2)).toBe(8)
    expect(barStart(meters, 3)).toBe(11) // 第 3 小节起是 3/4
    expect(barStart(meters, 4)).toBe(14) // 第 5 小节起是 5/4
    expect(barStart(meters, 5)).toBe(19)
    expect(barStart(meters, 6)).toBe(24)
  })

  it('拍号变化后 barAtBeat 给出正确的小节内拍位置', () => {
    expect(barAtBeat(meters, 8)).toEqual({ bar: 2, inBar: 0, beatsPerBar: 3 })
    expect(barAtBeat(meters, 10.5)).toEqual({ bar: 2, inBar: 2.5, beatsPerBar: 3 })
    expect(barAtBeat(meters, 11)).toEqual({ bar: 3, inBar: 0, beatsPerBar: 3 })
    expect(barAtBeat(meters, 13.5)).toEqual({ bar: 3, inBar: 2.5, beatsPerBar: 3 })
    expect(barAtBeat(meters, 14)).toEqual({ bar: 4, inBar: 0, beatsPerBar: 5 })
    expect(barAtBeat(meters, 18.5)).toEqual({ bar: 4, inBar: 4.5, beatsPerBar: 5 })
    expect(barAtBeat(meters, 19)).toEqual({ bar: 5, inBar: 0, beatsPerBar: 5 })
  })

  it('barStart 和 barAtBeat 对第 0~6 小节互为逆运算', () => {
    for (let bar = 0; bar <= 6; bar++) {
      expect(barAtBeat(meters, barStart(meters, bar))).toEqual({ bar, inBar: 0, beatsPerBar: beatsPerBarAt(meters, bar) })
    }
  })

  it('负拍（弱起）按第一个拍号往前推：第 -1 小节从第 -4 拍开始', () => {
    expect(barStart(meters, -1)).toBe(-4)
    expect(barStart(meters, -2)).toBe(-8)
    expect(barAtBeat(meters, -1)).toEqual({ bar: -1, inBar: 3, beatsPerBar: 4 })
    expect(barAtBeat(meters, -0.5)).toEqual({ bar: -1, inBar: 3.5, beatsPerBar: 4 })
    expect(barAtBeat(meters, -4)).toEqual({ bar: -1, inBar: 0, beatsPerBar: 4 })
  })

  it('弱起按第一个拍号算：第一个拍号是 3/4 时第 -1 小节从第 -3 拍开始', () => {
    const threeFour: MeterChange[] = [{ bar: 0, beatsPerBar: 3 }]
    expect(barStart(threeFour, -1)).toBe(-3)
    expect(barAtBeat(threeFour, -1)).toEqual({ bar: -1, inBar: 2, beatsPerBar: 3 })
  })

  it('beatsPerBarAt 取该小节生效的拍号；第 1 小节之前沿用第一个拍号', () => {
    expect(beatsPerBarAt(meters, 0)).toBe(4)
    expect(beatsPerBarAt(meters, 1)).toBe(4)
    expect(beatsPerBarAt(meters, 2)).toBe(3)
    expect(beatsPerBarAt(meters, 3)).toBe(3)
    expect(beatsPerBarAt(meters, 4)).toBe(5)
    expect(beatsPerBarAt(meters, 99)).toBe(5)
    expect(beatsPerBarAt(meters, -1)).toBe(4)
    expect(beatsPerBarAt([], 3)).toBe(4)
  })

  it('meters 为空时三个函数都按 4/4 兜底（新建工程还没设过拍号时不能崩）', () => {
    expect(barStart([], 3)).toBe(0)
    expect(beatsPerBarAt([], 0)).toBe(4)
    expect(barAtBeat([], 2.5)).toEqual({ bar: 0, inBar: 2.5, beatsPerBar: 4 })
    expect(barAtBeat([], 0)).toEqual({ bar: 0, inBar: 0, beatsPerBar: 4 })
  })
})

describe('snapStep', () => {
  it('每种吸附单位对应的拍数', () => {
    expect(snapStep('beat', meters)).toBe(1)
    expect(snapStep('half', meters)).toBe(0.5)
    expect(snapStep('quarter', meters)).toBe(0.25)
    expect(snapStep('eighth', meters)).toBe(0.125)
    expect(snapStep('sixteenth', meters)).toBe(0.0625)
    expect(snapStep('eighthT', meters)).toBeCloseTo(1 / 3, 12)
    expect(snapStep('sixteenthT', meters)).toBeCloseTo(1 / 6, 12)
  })

  it('不吸附时仍返回一个很小的步长（⌥ 微调用），而不是 0', () => {
    expect(snapStep('off', meters)).toBe(0.0625)
  })

  it('小节吸附按第一小节的拍数算（注释里写明是故意的）', () => {
    // 第 3 小节起是 3/4，但 snapStep('bar') 仍返回第一小节的 4 —— 这是现状
    expect(snapStep('bar', meters)).toBe(4)
    expect(snapStep('bar', [{ bar: 0, beatsPerBar: 7 }])).toBe(7)
    expect(snapStep('bar', [])).toBe(4)
  })
})

describe('snapBeat / snapFloor / snapCeil', () => {
  it('按拍吸附取最近的整拍，负数同样处理', () => {
    expect(snapBeat(meters, 1.4, 'beat')).toBe(1)
    expect(snapBeat(meters, 1.6, 'beat')).toBe(2)
    expect(snapBeat(meters, -1.4, 'beat')).toBe(-1)
    expect(snapBeat(meters, -1.6, 'beat')).toBe(-2)
  })

  it('按十六分音符吸附到 0.25 拍的网格上', () => {
    expect(snapBeat(meters, 0.3, 'quarter')).toBe(0.25)
    expect(snapBeat(meters, 0.4, 'quarter')).toBe(0.5)
    expect(snapBeat(meters, 1.13, 'quarter')).toBeCloseTo(1.25, 12)
  })

  it('按小节吸附时以所在小节的中点分界', () => {
    expect(snapBeat(meters, 1.9, 'bar')).toBe(0)
    expect(snapBeat(meters, 2, 'bar')).toBe(4) // 正好半小节，吸到下一个小节
    expect(snapBeat(meters, 2.1, 'bar')).toBe(4)
    expect(snapBeat(meters, 6.1, 'bar')).toBe(8) // 第 2 小节（4 拍）的后半段
  })

  it('按小节吸附时跨拍号变化按所在小节的实际长度算', () => {
    // 第 3 小节（bar 2）是 3 拍，中点 1.5 拍
    expect(snapBeat(meters, 8.9, 'bar')).toBe(8)
    expect(snapBeat(meters, 9.6, 'bar')).toBe(11)
  })

  it('不吸附时原样返回', () => {
    expect(snapBeat(meters, 1.234567, 'off')).toBe(1.234567)
    expect(snapFloor(meters, 1.234567, 'off')).toBe(1.234567)
    expect(snapCeil(meters, 1.234567, 'off')).toBe(1.234567)
  })

  it('floor / ceil 向下 / 向上吸附，正好在网格点上时不动', () => {
    expect(snapFloor(meters, 1.9, 'beat')).toBe(1)
    expect(snapCeil(meters, 1.1, 'beat')).toBe(2)
    expect(snapFloor(meters, 2, 'beat')).toBe(2)
    expect(snapCeil(meters, 2, 'beat')).toBe(2)
    expect(snapFloor(meters, -1.4, 'beat')).toBe(-2)
    expect(snapCeil(meters, -1.4, 'beat')).toBe(-1)
    expect(snapFloor(meters, -1, 'beat')).toBe(-1)
    expect(snapCeil(meters, -1, 'beat')).toBe(-1)
  })

  it('小节级 floor / ceil 落在小节线上，跨拍号变化也正确', () => {
    expect(snapFloor(meters, 6.1, 'bar')).toBe(4)
    expect(snapCeil(meters, 6.1, 'bar')).toBe(8)
    expect(snapFloor(meters, 10, 'bar')).toBe(8) // 第 3 小节 3 拍
    expect(snapCeil(meters, 10, 'bar')).toBe(11)
    expect(snapFloor(meters, 11, 'bar')).toBe(11)
    expect(snapCeil(meters, 11, 'bar')).toBe(11)
    expect(snapCeil(meters, 11.0001, 'bar')).toBe(14) // 下一小节是 5/4
  })
})

describe('formatPosition / formatBarBeat', () => {
  it('显示用的位置从 1 起算：0 拍是 1.1.1，1.25 拍是 1.2.2', () => {
    expect(formatPosition(meters, 0)).toBe('1.1.1')
    expect(formatPosition(meters, 0.25)).toBe('1.1.2')
    expect(formatPosition(meters, 0.5)).toBe('1.1.3')
    expect(formatPosition(meters, 1)).toBe('1.2.1')
    expect(formatPosition(meters, 1.25)).toBe('1.2.2')
  })

  it('拍号变化后按实际小节显示', () => {
    expect(formatPosition(meters, 8)).toBe('3.1.1')
    expect(formatPosition(meters, 9.5)).toBe('3.2.3')
    expect(formatPosition(meters, 14)).toBe('5.1.1')
    expect(formatBarBeat(meters, 11)).toBe('4.1')
    expect(formatBarBeat(meters, 13.5)).toBe('4.3')
    expect(formatBarBeat(meters, 0)).toBe('1.1')
    expect(formatBarBeat(meters, 3.9)).toBe('1.4')
    expect(formatBarBeat(meters, 4)).toBe('2.1')
  })

  it('弱起显示成第 0 小节', () => {
    expect(formatBarBeat(meters, -1)).toBe('0.4')
    expect(formatPosition(meters, -0.5)).toBe('0.4.3')
  })

  it('差一点点就到小节线时按小节线算（实现里留了 1e-6 容差）', () => {
    expect(formatPosition(meters, 3.9999999)).toBe('2.1.1')
    expect(formatBarBeat(meters, 3.9999999)).toBe('2.1')
    expect(formatPosition(meters, 3.999)).toBe('1.4.4')
  })
})

describe('formatTime', () => {
  it('秒 → 分:秒.毫秒', () => {
    expect(formatTime(0)).toBe('0:00.000')
    expect(formatTime(5.25)).toBe('0:05.250')
    expect(formatTime(61.5)).toBe('1:01.500')
    expect(formatTime(3600)).toBe('60:00.000')
  })

  it('负时间带负号', () => {
    expect(formatTime(-1.25)).toBe('-0:01.250')
    expect(formatTime(-61.5)).toBe('-1:01.500')
  })

  it('毫秒进位到 60 秒时要进位成整分钟，不能显示 0:60.000', () => {
    // 先取整到毫秒再拆分钟/秒：59.9996 秒 = 60000 毫秒 = 1:00.000
    expect(formatTime(59.9996)).toBe('1:00.000')
    expect(formatTime(59.9994)).toBe('0:59.999')
    expect(formatTime(60)).toBe('1:00.000')
    expect(formatTime(-59.9996)).toBe('-1:00.000')
  })
})

describe('tempoAtTime', () => {
  it('固定速度直接返回 BPM，不随 beatUnit 改变', () => {
    expect(tempoAtTime(grid(), 0)).toBe(120)
    expect(tempoAtTime(grid(), 100)).toBe(120)
    expect(tempoAtTime(grid({ beatUnit: 8 }), 3)).toBe(120)
    expect(tempoAtTime(grid({ tempo: fixed(90, 5) }), 0)).toBe(90)
  })

  it('速度轨道按当前拍间隔换算瞬时速度', () => {
    const uniform = grid({ tempo: track([0, 0.5, 1, 1.5, 2]) })
    expect(tempoAtTime(uniform, 0.7)).toBeCloseTo(120, 9)
    expect(tempoAtTime(uniform, 2.5)).toBeCloseTo(120, 9) // 超出末尾按最后间隔延伸
  })

  it('速度轨道有变速时，按所在拍的间隔算', () => {
    // 第 2 拍（下标 1→2）的间隔是 1 秒 = 60 BPM
    const g = grid({ tempo: track([0, 0.5, 1.5]) })
    expect(tempoAtTime(g, 0.6)).toBeCloseTo(60, 9)
    expect(tempoAtTime(g, 0.2)).toBeCloseTo(120, 9)
  })

  it('以八分音符为一拍时，瞬时 BPM 按拍号单位换算', () => {
    const g = grid({ tempo: track([0, 0.5, 1, 1.5]), beatUnit: 8 })
    expect(tempoAtTime(g, 0.2)).toBeCloseTo(60, 9)
  })
})

describe('barAverageTempo', () => {
  it('固定速度直接返回 BPM', () => {
    expect(barAverageTempo(grid(), 0)).toBe(120)
    expect(barAverageTempo(grid({ tempo: fixed(90, 5) }), 0)).toBe(90)
    expect(barAverageTempo(grid({ beatUnit: 8 }), 3)).toBe(120)
  })

  it('速度轨道按当前小节平均，并去掉最高/最低各一拍', () => {
    // 拍间隔 0.52 / 0.48 交替，瞬时 BPM 在 115.38 和 125 之间跳；
    // 4/4 一小节去掉最高、最低后平均 ≈ 120.19，而不是跟着每拍抖动
    const g = grid({ tempo: track([0, 0.52, 1.0, 1.52, 2.0]) })
    expect(barAverageTempo(g, 0.5)).toBeCloseTo(120.19, 1)
  })

  it('以八分音符为一拍时按拍号单位换算', () => {
    const g = grid({ tempo: track([0, 0.5, 1, 1.5, 2]), beatUnit: 8 })
    expect(barAverageTempo(g, 0.2)).toBeCloseTo(60, 9)
  })

  it('进入下一小节后按新小节的拍间隔平均', () => {
    const g = grid({ tempo: track([0, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0, 6.0]) })
    expect(barAverageTempo(g, 0.5)).toBeCloseTo(120, 9)
    expect(barAverageTempo(g, 2.5)).toBeCloseTo(60, 9)
  })
})

describe('barsInRange', () => {
  it('列出时间区间里每个小节的开头（拍与秒）', () => {
    const bars = barsInRange(grid(), 0, 4)
    expect(bars.map((b) => b.bar)).toEqual([0, 1, 2])
    expect(bars.map((b) => b.beat)).toEqual([0, 4, 8])
    expect(bars.map((b) => b.time)).toEqual([0, 2, 4])
  })

  it('区间从半空开始时不包含开头在区间之前的小节', () => {
    expect(barsInRange(grid(), 0.5, 3.9)).toEqual([{ bar: 1, beat: 4, time: 2 }])
  })

  it('区间终点正好在小节开头时包含这一小节', () => {
    expect(barsInRange(grid(), 2, 2)).toEqual([{ bar: 1, beat: 4, time: 2 }])
  })

  it('跨拍号变化时按实际小节长度排', () => {
    // 4/4 两小节 → 3/4：第 3 小节 4 秒、第 4 小节 5.5 秒、第 5 小节 7 秒
    const bars = barsInRange(grid({ meters }), 4, 6)
    expect(bars.map((b) => b.bar)).toEqual([2, 3])
    expect(bars.map((b) => b.beat)).toEqual([8, 11])
    expect(bars.map((b) => b.time)).toEqual([4, 5.5])
  })

  it('从弱起开始时不把第 0 小节之前的小节算进来', () => {
    expect(barsInRange(grid(), -1, 1)).toEqual([{ bar: 0, beat: 0, time: 0 }])
  })

  it('区间里没有小节开头时返回空数组', () => {
    expect(barsInRange(grid(), 0.2, 1.8)).toEqual([])
  })
})
