import { describe, expect, it } from 'vitest'

import {
  addNode,
  applyNodes,
  averageSpan,
  clearNodes,
  indexOfBeat,
  intervalBpm,
  isLinked,
  MAX_BPM,
  MIN_BPM,
  moveNode,
  nearestIndex,
  rampSpan,
  remapNodes,
  removeNode,
  scaleNodes,
  valueAt,
  type TrackTempo,
} from './tempoNodes'

/** 默认：每拍 0.5 秒（120 BPM，四分音符计），拍点下标 0~5 */
const track = (over: Partial<TrackTempo> = {}): TrackTempo => ({
  kind: 'track',
  beats: [0, 0.5, 1, 1.5, 2, 2.5],
  anchor: 0,
  average: 120,
  source: 'test',
  ...over,
})

/** 拍段速度四舍五入到两位小数，避免浮点尾数影响精确比较 */
const bpms = (t: TrackTempo, ks: number[], beatUnit = 4) =>
  ks.map((k) => Math.round(intervalBpm(t, k, beatUnit) * 100) / 100)

describe('intervalBpm', () => {
  it('按第 k 段拍间隔换算 BPM，越界时夹到首段 / 末段', () => {
    const t = track()
    expect(intervalBpm(t, 0, 4)).toBeCloseTo(120, 9)
    expect(intervalBpm(t, 4, 4)).toBeCloseTo(120, 9)
    expect(intervalBpm(t, -1, 4)).toBeCloseTo(120, 9)
    expect(intervalBpm(t, 99, 4)).toBeCloseTo(120, 9)
  })

  it('拍间隔不同时 BPM 不同：间隔 1 秒是 60 BPM', () => {
    const t = track({ beats: [0, 0.5, 1.5, 2] })
    expect(intervalBpm(t, 0, 4)).toBeCloseTo(120, 9)
    expect(intervalBpm(t, 1, 4)).toBeCloseTo(60, 9)
    expect(intervalBpm(t, 2, 4)).toBeCloseTo(120, 9)
  })

  it('以八分音符为一拍时，BPM 按拍号单位换算', () => {
    expect(intervalBpm(track(), 0, 8)).toBeCloseTo(60, 9)
  })
})

describe('nearestIndex', () => {
  it('返回时间上最近的拍点下标', () => {
    const t = track({ beats: [0, 0.5, 1, 1.5, 2] })
    expect(nearestIndex(t, -3)).toBe(0)
    expect(nearestIndex(t, 0.74)).toBe(1)
    expect(nearestIndex(t, 2)).toBe(4)
    expect(nearestIndex(t, 2.6)).toBe(4)
  })

  it('正好在两个拍点中间时取左边（严格小于才取右边）', () => {
    const t = track({ beats: [0, 0.5, 1, 1.5, 2] })
    expect(nearestIndex(t, 0.75)).toBe(1)
  })

  it('只有一个拍点时返回 0', () => {
    expect(nearestIndex(track({ beats: [0] }), 10)).toBe(0)
  })
})

describe('indexOfBeat', () => {
  it('按 anchor 把拍换算成拍点下标，并夹在数组范围内', () => {
    const t = track()
    expect(indexOfBeat(t, 2)).toBe(2)
    expect(indexOfBeat(t, 2.6)).toBe(3)
    expect(indexOfBeat(t, -1)).toBe(0)
    expect(indexOfBeat(t, 99)).toBe(5)
    expect(indexOfBeat(track({ anchor: 2 }), 0)).toBe(2)
    expect(indexOfBeat(track({ anchor: 2 }), 3)).toBe(5)
    expect(indexOfBeat(track({ anchor: 2 }), 4)).toBe(5)
  })
})

describe('applyNodes', () => {
  it('两个点之间按每拍中点的位置线性取速度', () => {
    const t = track()
    const nodes = [
      { i: 0, bpm: 60 },
      { i: 5, bpm: 120 },
    ]
    const out = applyNodes(t, nodes, 4)
    // 第 k 段取 k+0.5 处的值：60 + 60*(k+0.5)/5
    expect(bpms(out, [0, 1, 2, 3, 4])).toEqual([66, 78, 90, 102, 114])
    expect(out.nodes).toEqual(nodes)
    expect(out.average).toBeCloseTo((60 * 5) / out.beats[5], 9)
  })

  it('只重算 from~to 之间那几段，范围外的拍不动', () => {
    const t = track()
    const nodes = [
      { i: 0, bpm: 60 },
      { i: 2, bpm: 120 },
      { i: 5, bpm: 60 },
    ]
    const out = applyNodes(t, nodes, 4, 1, 2)
    expect(intervalBpm(out, 0, 4)).toBeCloseTo(120, 9)
    expect(intervalBpm(out, 1, 4)).toBeCloseTo(120, 9)
    expect(bpms(out, [2, 3, 4])).toEqual([110, 90, 70])
  })

  it('同一拍上的两个点（速度跳变）之间不插值', () => {
    const t = track()
    const nodes = [
      { i: 0, bpm: 60 },
      { i: 2, bpm: 60 },
      { i: 2, bpm: 120 },
      { i: 5, bpm: 120 },
    ]
    const out = applyNodes(t, nodes, 4)
    expect([0, 1, 2, 3, 4].map((k) => intervalBpm(out, k, 4))).toEqual([60, 60, 120, 120, 120])
  })

  it('以八分音符为一拍时 average 按「拍的个数」计，折算成 BPM 交给 averageBpm', () => {
    // average 的单位是「每分钟多少拍（按当前 beatUnit）」，不是四分音符 BPM：
    //   0.25 秒一拍 → 每分钟 240 拍 → average = 240
    //   展示成 BPM 时走 ops.averageBpm()（× 4/beatUnit）→ 120
    //   TempoLane 算「每拍多少像素」用的 60/average = 0.25 秒/拍，也正好对。
    // 所以这里不是 bug：同一个字段被两类调用方按不同单位取用。
    const out = applyNodes(
      track(),
      [
        { i: 0, bpm: 120 },
        { i: 5, bpm: 120 },
      ],
      8,
    )
    expect(intervalBpm(out, 0, 8)).toBeCloseTo(120, 9)
    expect(out.average).toBeCloseTo(240, 9)
    expect(60 / out.average).toBeCloseTo(0.25, 9)
  })
})

describe('valueAt', () => {
  it('两个点之间按直线取值，点在两端时取端点的值', () => {
    const t = track({
      nodes: [
        { i: 0, bpm: 60 },
        { i: 4, bpm: 120 },
      ],
    })
    expect(valueAt(t, 0, 4)).toBeCloseTo(60, 9)
    expect(valueAt(t, 2, 4)).toBeCloseTo(90, 9)
    expect(valueAt(t, 4, 4)).toBeCloseTo(120, 9)
  })

  it('不在任何两个点之间时返回这一拍本身的速度', () => {
    const t = track({ nodes: [{ i: 0, bpm: 60 }, { i: 2, bpm: 90 }] })
    expect(valueAt(t, 5, 4)).toBeCloseTo(120, 9) // 拍点外的值不影响
    expect(valueAt(t, -1, 4)).toBeCloseTo(120, 9)
  })

  it('速度跳变处取左边那个点的值', () => {
    const t = track({
      nodes: [
        { i: 0, bpm: 60 },
        { i: 2, bpm: 60 },
        { i: 2, bpm: 120 },
        { i: 4, bpm: 120 },
      ],
    })
    expect(valueAt(t, 2, 4)).toBeCloseTo(60, 9)
    expect(valueAt(t, 3, 4)).toBeCloseTo(120, 9)
  })
})

describe('addNode', () => {
  it('没有点时加的第一个点，速度等于原来这一拍的速度', () => {
    const t = track()
    const { tempo, index } = addNode(t, 2, 4)
    expect(index).toBe(0)
    expect(tempo.nodes).toEqual([{ i: 2, bpm: 120 }])
    expect(t.nodes).toBeUndefined() // 原对象不变
  })

  it('插到已有的点之间，速度取该处的直线值并按 i 排序', () => {
    const t = track({
      nodes: [
        { i: 0, bpm: 60 },
        { i: 4, bpm: 120 },
      ],
    })
    const { tempo, index } = addNode(t, 2, 4)
    expect(index).toBe(1)
    expect(tempo.nodes).toEqual([
      { i: 0, bpm: 60 },
      { i: 2, bpm: 90 },
      { i: 4, bpm: 120 },
    ])
  })

  it('该拍已经有点时不再加，返回原来的模型和下标', () => {
    const t = track({ nodes: [{ i: 2, bpm: 90 }] })
    const { tempo, index } = addNode(t, 2, 4)
    expect(tempo).toBe(t)
    expect(index).toBe(0)
  })

  it('新点的速度四舍五入到两位小数', () => {
    const t = track({
      nodes: [
        { i: 0, bpm: 60 },
        { i: 3, bpm: 100 },
      ],
    })
    const { tempo } = addNode(t, 1, 4)
    expect(tempo.nodes).toEqual([
      { i: 0, bpm: 60 },
      { i: 1, bpm: 73.33 },
      { i: 3, bpm: 100 },
    ])
  })
})

describe('moveNode', () => {
  it('拖动一个点，只重算它和左右邻居之间的那几段', () => {
    const t = track({
      nodes: [
        { i: 0, bpm: 60 },
        { i: 5, bpm: 120 },
      ],
    })
    const out = moveNode(t, 1, 90, 4)!
    expect(out.nodes![1]).toEqual({ i: 5, bpm: 90 })
    // 第 k 段：60 + 30*(k+0.5)/5
    expect(bpms(out, [0, 1, 2, 3, 4])).toEqual([63, 69, 75, 81, 87])
  })

  it('拖左边的点同样生效', () => {
    const t = track({
      nodes: [
        { i: 0, bpm: 60 },
        { i: 5, bpm: 120 },
      ],
    })
    const out = moveNode(t, 0, 30, 4)!
    expect(out.nodes![0]).toEqual({ i: 0, bpm: 30 })
    expect(intervalBpm(out, 0, 4)).toBeCloseTo(39, 9) // 30 + 90*0.5/5
  })

  it('速度被夹在 MIN_BPM~MAX_BPM 之间', () => {
    const t = track({
      nodes: [
        { i: 0, bpm: 60 },
        { i: 5, bpm: 120 },
      ],
    })
    expect(moveNode(t, 1, 1000, 4)!.nodes![1].bpm).toBe(MAX_BPM)
    expect(moveNode(t, 1, -10, 4)!.nodes![1].bpm).toBe(MIN_BPM)
  })

  it('只有一个点时返回 null（一个点改不了速度）', () => {
    expect(moveNode(track({ nodes: [{ i: 2, bpm: 120 }] }), 0, 90, 4)).toBeNull()
    expect(moveNode(track(), 0, 90, 4)).toBeNull()
    expect(moveNode(track({ nodes: [{ i: 2, bpm: 120 }] }), 5, 90, 4)).toBeNull()
  })

  it('只有同一拍上的两个点时也返回 null（没有相邻的拍段）', () => {
    const t = track({
      nodes: [
        { i: 2, bpm: 60 },
        { i: 2, bpm: 120 },
      ],
    })
    expect(moveNode(t, 0, 90, 4)).toBeNull()
  })
})

describe('removeNode / clearNodes', () => {
  const nodes = [
    { i: 0, bpm: 60 },
    { i: 2, bpm: 90 },
    { i: 4, bpm: 120 },
  ]

  it('removeNode 按数组下标删点，原模型不变', () => {
    const t = track({ nodes })
    const out = removeNode(t, 1)
    expect(out.nodes).toEqual([
      { i: 0, bpm: 60 },
      { i: 4, bpm: 120 },
    ])
    expect(t.nodes).toEqual(nodes)
  })

  it('clearNodes 删掉 [i0, i1] 闭区间里的点', () => {
    const t = track({
      nodes: [
        { i: 0, bpm: 60 },
        { i: 2, bpm: 90 },
        { i: 4, bpm: 120 },
        { i: 6, bpm: 100 },
      ],
    })
    expect(clearNodes(t, 2, 4).nodes!.map((n) => n.i)).toEqual([0, 6])
    expect(clearNodes(t, 2, 2).nodes!.map((n) => n.i)).toEqual([0, 4, 6])
  })

  it('不传范围时清掉所有点', () => {
    expect(clearNodes(track({ nodes })).nodes).toEqual([])
  })
})

describe('averageSpan', () => {
  it('把一段取平均速度，这一段总时长不变、后面的拍不动', () => {
    const t = track({ beats: [0, 0.5, 1, 1.5, 2, 3] })
    const out = averageSpan(t, 0, 5, 4)!
    expect(out.beats[5]).toBeCloseTo(3, 9)
    expect(bpms(out, [0, 1, 2, 3, 4])).toEqual([100, 100, 100, 100, 100])
    expect(out.nodes!.map((n) => [n.i, n.bpm])).toEqual([
      [0, 100],
      [5, 100],
    ])
  })

  it('区间不足一拍时返回 null', () => {
    const t = track()
    expect(averageSpan(t, 2, 2, 4)).toBeNull()
    expect(averageSpan(t, 3, 2, 4)).toBeNull()
  })

  it('区间外面还有点时，在两端补点保留原来的速度', () => {
    const t = track({
      nodes: [
        { i: 0, bpm: 120 },
        { i: 5, bpm: 120 },
      ],
    })
    const out = averageSpan(t, 1, 4, 4)!
    const is = out.nodes!.map((n) => n.i)
    expect(is).toContain(0) // 区间左边的点还在
    expect(is).toContain(5) // 区间右边的点还在
    expect(is).toContain(1) // 区间左端补了保留原速的点
    expect(is).toContain(4) // 右端同理
  })
})

describe('rampSpan', () => {
  it('把一段从第一拍的速度直线渐变到最后一拍的速度', () => {
    const t = track({ beats: [0, 1, 2, 3, 3.5] }) // 前三段 60 BPM，最后一段 120 BPM
    const out = rampSpan(t, 0, 4, 4)!
    // 60 → 120，第 k 段取 k+0.5 处：60 + 60*(k+0.5)/4
    expect(bpms(out, [0, 1, 2, 3])).toEqual([67.5, 82.5, 97.5, 112.5])
  })

  it('以八分音符为一拍时首尾速度同样按拍号单位换算', () => {
    const t = track({ beats: [0, 1, 2, 3, 3.5] })
    const out = rampSpan(t, 0, 4, 8)!
    expect(bpms(out, [0, 1, 2, 3], 8)).toEqual([33.75, 41.25, 48.75, 56.25])
  })

  it('区间不足两拍时返回 null', () => {
    const t = track()
    expect(rampSpan(t, 0, 1, 4)).toBeNull()
    expect(rampSpan(t, 2, 2, 4)).toBeNull()
  })
})

describe('scaleNodes', () => {
  it('区间内部的点都乘 factor，区间两端只乘朝里的那个点', () => {
    const nodes = [
      { i: 0, bpm: 100 },
      { i: 2, bpm: 100 },
      { i: 2, bpm: 200 },
      { i: 4, bpm: 100 },
      { i: 4, bpm: 300 },
      { i: 6, bpm: 100 },
    ]
    expect(scaleNodes(nodes, 0, 4, 2)).toEqual([
      { i: 0, bpm: 200 },
      { i: 2, bpm: 200 },
      { i: 2, bpm: 400 },
      { i: 4, bpm: 200 }, // 跳变处朝里的（前一个）点
      { i: 4, bpm: 300 },
      { i: 6, bpm: 100 },
    ])
  })

  it('只乘区间内部的点，区间外的点不动', () => {
    const nodes = [
      { i: 0, bpm: 100 },
      { i: 2, bpm: 100 },
      { i: 4, bpm: 100 },
    ]
    expect(scaleNodes(nodes, 1, 3, 2)).toEqual([
      { i: 0, bpm: 100 },
      { i: 2, bpm: 200 },
      { i: 4, bpm: 100 },
    ])
  })

  it('没有点时原样返回 undefined', () => {
    expect(scaleNodes(undefined, 0, 4, 2)).toBeUndefined()
  })
})

describe('remapNodes', () => {
  it('按 map 挪动 / 删除点，全被删掉时返回 undefined', () => {
    const nodes = [
      { i: 1, bpm: 60 },
      { i: 3, bpm: 120 },
    ]
    expect(remapNodes(nodes, (n) => (n.i === 3 ? null : { ...n, i: n.i + 1 }))).toEqual([{ i: 2, bpm: 60 }])
    expect(remapNodes(nodes, () => null)).toBeUndefined()
    expect(remapNodes(undefined, (n) => n)).toBeUndefined()
  })
})

describe('isLinked', () => {
  it('没有点或只有一个点时不算连线', () => {
    expect(isLinked(track(), 0, 4)).toBe(false)
    expect(isLinked(track({ nodes: [{ i: 2, bpm: 120 }] }), 0, 4)).toBe(false)
  })

  it('两个点之间真的按直线变时返回 true，拍间隔被改过就返回 false', () => {
    const t = applyNodes(
      track(),
      [
        { i: 0, bpm: 60 },
        { i: 5, bpm: 120 },
      ],
      4,
    )
    expect(isLinked(t, 0, 4)).toBe(true)
    const broken = { ...t, beats: t.beats.slice() }
    broken.beats[3] += 0.1
    expect(isLinked(broken, 0, 4)).toBe(false)
  })

  it('同一拍上的两个点（跳变）返回 true', () => {
    const t = track({
      nodes: [
        { i: 2, bpm: 60 },
        { i: 2, bpm: 120 },
      ],
    })
    expect(isLinked(t, 0, 4)).toBe(true)
    expect(isLinked(t, 1, 4)).toBe(false)
  })
})
