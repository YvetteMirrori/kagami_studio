import { describe, expect, it, vi } from 'vitest'

import type { MapPoint } from '../audio/flex'
import {
  clearRange,
  copyRange,
  paste,
  placement,
  projectEnd,
  rippleDelete,
  shiftFrom,
  splitRegion,
  type Ctx,
} from './regions'
import type { Clipboard, Doc, RangeSelection, Region, Track } from './types'

// regions.ts 从 audio/flex 里取 srcToDst / dstToSrc 做时间映射。flex.ts 还会 import
// signalsmith-stretch 和 api.ts（后者在模块加载时读 window），在 node 环境里跑不起来；
// 这里只替换成同一份「分段线性映射」的实现，测的是 regions.ts 对映射的使用。
vi.mock('../audio/flex', () => {
  const interp = (points: { src: number; dst: number }[], t: number, from: 'src' | 'dst', to: 'src' | 'dst') => {
    const n = points.length
    if (t <= points[0][from]) return points[0][to] + (t - points[0][from])
    const last = points[n - 1]
    if (t >= last[from]) return last[to] + (t - last[from])
    let lo = 0
    let hi = n - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (points[mid][from] <= t) lo = mid
      else hi = mid
    }
    const a = points[lo]
    const b = points[hi]
    const span = b[from] - a[from]
    return span > 0 ? a[to] + ((t - a[from]) / span) * (b[to] - a[to]) : b[to]
  }
  return {
    srcToDst: (points: { src: number; dst: number }[], t: number) => interp(points, t, 'src', 'dst'),
    dstToSrc: (points: { src: number; dst: number }[], t: number) => interp(points, t, 'dst', 'src'),
  }
})

/** 默认 120 BPM、4/4：1 拍 = 0.5 秒 */
const makeDoc = (over: Partial<Doc> = {}): Doc => ({
  name: null,
  tempo: { kind: 'fixed', bpm: 120 },
  beatUnit: 4,
  meters: [{ bar: 0, beatsPerBar: 4 }],
  subdivision: 4,
  pattern: [],
  sources: { s1: { id: 's1', name: 'a.wav', groupId: 'g1', stem: null, duration: 60 } },
  groups: {},
  tracks: [],
  chords: [],
  key: null,
  transpose: 0,
  pitch: null,
  recordings: {},
  lyrics: [],
  markers: [],
  loops: [],
  click: { volume: 1, mute: false },
  master: { volume: 1 },
  nextId: 1,
  ...over,
})

const makeTrack = (id: string, regions: Region[], over: Partial<Track> = {}): Track => ({
  id,
  name: id,
  color: '#888888',
  sourceId: 's1',
  regions,
  volume: 0,
  pan: 0,
  mute: false,
  solo: false,
  ...over,
})

/** 默认原始音频 0→2 秒（4 拍）、放在第 0 拍 */
const makeRegion = (over: Partial<Region> & { id: string }): Region => ({
  sourceId: 's1',
  start: 0,
  srcStart: 0,
  srcEnd: 2,
  ...over,
})

const ctx = (doc: Doc, points: (groupId: string) => MapPoint[] | null = () => null): Ctx => ({ doc, points })

/** 可预测的 id 生成器：new-1、new-2… */
const ids = () => {
  let n = 0
  return () => `new-${++n}`
}

const sel = (start: number, end: number, trackIds = ['t1']): RangeSelection => ({ start, end, trackIds })

const shape = (regions: Region[]) =>
  regions.map((r) => ({ start: r.start, srcStart: r.srcStart, srcEnd: r.srcEnd }))

describe('placement', () => {
  it('120 BPM 下 start=2、原始音频 1→3 秒的片段落在 1→3 秒、第 2→6 拍', () => {
    const doc = makeDoc()
    const r = makeRegion({ id: 'r1', start: 2, srcStart: 1, srcEnd: 3 })
    expect(placement(ctx(doc), r)).toEqual({ t0: 1, t1: 3, o0: 1, o1: 3, b0: 2, b1: 6 })
  })

  it('srcEnd 小于 srcStart 时片段长度为 0，b1 等于 b0', () => {
    const doc = makeDoc()
    const r = makeRegion({ id: 'r1', start: 2, srcStart: 3, srcEnd: 1 })
    expect(placement(ctx(doc), r)).toMatchObject({ t0: 1, t1: 1, o0: 3, o1: 1, b0: 2, b1: 2 })
  })

  it('Flex 映射会改变片段在时间线上的长度：4 秒音频压成 2 秒', () => {
    const doc = makeDoc()
    const points: MapPoint[] = [
      { src: 0, dst: 0 },
      { src: 4, dst: 2 },
    ]
    const seen: string[] = []
    const c = ctx(doc, (groupId) => {
      seen.push(groupId)
      return points
    })
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 })
    const p = placement(c, r)
    expect(p).toMatchObject({ t0: 0, t1: 2, o0: 0, o1: 2, b0: 0, b1: 4 })
    expect(seen).toEqual(['g1']) // 按片段所属音频组的 id 取映射
  })
})

describe('splitRegion', () => {
  it('在片段中间切开会按时间映射算出原始音频的切点', () => {
    const doc = makeDoc()
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 1, srcEnd: 3 })
    const parts = splitRegion(ctx(doc), r, 2, ids())
    expect(parts).not.toBeNull()
    const [left, right] = parts!
    expect(left).toMatchObject({ id: 'r1', start: 0, srcStart: 1, srcEnd: 2 })
    expect(right).toMatchObject({ id: 'new-1', start: 2, srcStart: 2, srcEnd: 3 })
  })

  it('切点正好在片段起点 / 终点时返回 null（边界不算切分）', () => {
    const c = ctx(makeDoc())
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 1, srcEnd: 3 }) // 第 0~4 拍
    expect(splitRegion(c, r, 0, ids())).toBeNull()
    expect(splitRegion(c, r, 4, ids())).toBeNull()
    expect(splitRegion(c, r, -1, ids())).toBeNull()
    expect(splitRegion(c, r, 5, ids())).toBeNull()
  })

  it('切点离原始音频两端太近（1e-4 秒内）时返回 null', () => {
    const c = ctx(makeDoc())
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 2 })
    // 第 0.0001 拍 = 0.00005 秒，距 srcStart 不到 1e-4
    expect(splitRegion(c, r, 0.0001, ids())).toBeNull()
    expect(splitRegion(c, r, 0.001, ids())).not.toBeNull()
  })

  it('Flex 映射下切点按时间线上的拍换算回原始音频', () => {
    const doc = makeDoc()
    const points: MapPoint[] = [
      { src: 0, dst: 0 },
      { src: 4, dst: 2 },
    ]
    const c = ctx(doc, () => points)
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 })
    const [left, right] = splitRegion(c, r, 2, ids())!
    // 第 2 拍 = 1 秒，Flex 后 1 秒对应原始音频 2 秒
    expect(left.srcEnd).toBeCloseTo(2, 9)
    expect(right).toMatchObject({ start: 2, srcStart: 2 })
  })
})

describe('clearRange', () => {
  it('清掉片段中间一段，留下左右两段（原始音频范围对应切分）', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 }) // 第 0~8 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = clearRange(ctx(doc), sel(2, 6), ids())
    expect(shape(tracks[0].regions)).toEqual([
      { start: 0, srcStart: 0, srcEnd: 1 },
      { start: 6, srcStart: 3, srcEnd: 4 },
    ])
  })

  it('片段完全在选区里时整段删掉', () => {
    const r = makeRegion({ id: 'r1', start: 2, srcStart: 0, srcEnd: 1 }) // 1 秒 = 第 2~4 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = clearRange(ctx(doc), sel(2, 4), ids())
    expect(tracks[0].regions).toEqual([])
  })

  it('片段完全在选区外时原样保留（同一个对象）', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 2 }) // 第 0~4 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = clearRange(ctx(doc), sel(5, 6), ids())
    expect(tracks[0].regions).toHaveLength(1)
    expect(tracks[0].regions[0]).toBe(r)
  })

  it('只清选中轨，别的轨对象原样返回', () => {
    const t1 = makeTrack('t1', [makeRegion({ id: 'r1' })])
    const t2 = makeTrack('t2', [makeRegion({ id: 'r2' })])
    const doc = makeDoc({ tracks: [t1, t2] })
    const tracks = clearRange(ctx(doc), sel(0, 4, ['t1']), ids())
    expect(tracks[0].regions).toEqual([])
    expect(tracks[1]).toBe(t2)
    expect(tracks[1].regions).toEqual(t2.regions)
  })

  it('片段和选区完全重合（边界都在小节线上）时整段被清掉', () => {
    const r = makeRegion({ id: 'r1', start: 4, srcStart: 0, srcEnd: 1 }) // 1 秒 = 第 4~6 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = clearRange(ctx(doc), sel(4, 6), ids())
    expect(tracks[0].regions).toEqual([])
  })

  it('零长度选区会把片段从该点起整段清掉（当前实现，疑似 bug）', () => {
    // cut() 先用选区起点切开，再在终点处 splitRegion(rest, 同一点) —— 返回 null，
    // 于是 inside 保留了后半段，而 clearRange 只取 outside，后半段被丢掉。
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 }) // 第 0~8 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = clearRange(ctx(doc), sel(2, 2), ids())
    expect(shape(tracks[0].regions)).toEqual([{ start: 0, srcStart: 0, srcEnd: 1 }])
  })

  it('零长度片段在选区里被清掉、在选区外保留', () => {
    const inside = makeRegion({ id: 'r1', start: 3, srcStart: 1, srcEnd: 1 })
    const outside = makeRegion({ id: 'r2', start: 5, srcStart: 1, srcEnd: 1 })
    const doc = makeDoc({ tracks: [makeTrack('t1', [inside, outside])] })
    const tracks = clearRange(ctx(doc), sel(2, 4), ids())
    expect(tracks[0].regions.map((r) => r.id)).toEqual(['r2'])
  })
})

describe('copyRange', () => {
  it('复制时按选区裁剪，位置相对选区开头', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 }) // 第 0~8 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const clip = copyRange(ctx(doc), sel(2, 6), ids())
    expect(clip.length).toBe(4)
    expect(clip.items).toHaveLength(1)
    expect(clip.items[0].trackId).toBe('t1')
    expect(clip.items[0].region).toEqual({ sourceId: 's1', start: 0, srcStart: 1, srcEnd: 3 })
    expect(clip.items[0].region).not.toHaveProperty('id') // 剪贴板里的片段不带 id
  })

  it('片段从选区中间开始复制时，相对位置不是 0', () => {
    const r = makeRegion({ id: 'r1', start: 3, srcStart: 0, srcEnd: 1 }) // 第 3~5 拍，完全在选区内
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const clip = copyRange(ctx(doc), sel(2, 6), ids())
    expect(clip.items[0].region).toMatchObject({ start: 1, srcStart: 0, srcEnd: 1 })
  })

  it('只复制选中轨里的片段', () => {
    const doc = makeDoc({
      tracks: [makeTrack('t1', [makeRegion({ id: 'r1' })]), makeTrack('t2', [makeRegion({ id: 'r2' })])],
    })
    const clip = copyRange(ctx(doc), sel(0, 2, ['t2']), ids())
    expect(clip.items.map((i) => i.trackId)).toEqual(['t2'])
  })

  it('选区里没有片段时 items 为空，但 length 仍是选区长度', () => {
    const doc = makeDoc({ tracks: [makeTrack('t1', [makeRegion({ id: 'r1', start: 0 })])] })
    const clip = copyRange(ctx(doc), sel(10, 12), ids())
    expect(clip.items).toEqual([])
    expect(clip.length).toBe(2)
  })

  it('零长度选区会复制出 length=0 却带一段内容的片段（当前实现，疑似 bug）', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 })
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const clip = copyRange(ctx(doc), sel(2, 2), ids())
    expect(clip.length).toBe(0)
    expect(clip.items).toHaveLength(1)
    expect(clip.items[0].region).toMatchObject({ start: 0, srcStart: 1, srcEnd: 4 })
  })
})

describe('shiftFrom', () => {
  it('跨过插入点的片段先切开，后半段整体后移', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 }) // 第 0~8 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = shiftFrom(ctx(doc), doc.tracks, 4, 2, ['t1'], ids())
    expect(shape(tracks[0].regions)).toEqual([
      { start: 0, srcStart: 0, srcEnd: 2 },
      { start: 6, srcStart: 2, srcEnd: 4 },
    ])
  })

  it('起点正好在插入点的片段不切开、整体后移', () => {
    const r = makeRegion({ id: 'r1', start: 4, srcStart: 0, srcEnd: 2 })
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = shiftFrom(ctx(doc), doc.tracks, 4, 2, ['t1'], ids())
    expect(tracks[0].regions).toHaveLength(1)
    expect(tracks[0].regions[0]).toMatchObject({ start: 6, srcStart: 0, srcEnd: 2 })
  })

  it('完全在插入点之前的片段不动（同一个对象）', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 2 }) // 第 0~4 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = shiftFrom(ctx(doc), doc.tracks, 4, 2, ['t1'], ids())
    expect(tracks[0].regions[0]).toBe(r)
  })

  it('不在 trackIds 里的轨原样返回', () => {
    const t1 = makeTrack('t1', [makeRegion({ id: 'r1' })])
    const t2 = makeTrack('t2', [makeRegion({ id: 'r2' })])
    const doc = makeDoc({ tracks: [t1, t2] })
    const tracks = shiftFrom(ctx(doc), doc.tracks, 0, 4, ['t1'], ids())
    expect(tracks[0].regions[0].start).toBe(4)
    expect(tracks[1]).toBe(t2)
  })

  it('delta 为负时整体前移（允许和左边的片段重叠）', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 })
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = shiftFrom(ctx(doc), doc.tracks, 4, -2, ['t1'], ids())
    expect(tracks[0].regions.map((x) => x.start)).toEqual([0, 2])
  })

  it('没有片段跨过插入点时不会调用 newId', () => {
    const doc = makeDoc({ tracks: [makeTrack('t1', [makeRegion({ id: 'r1', start: 4 })])] })
    let calls = 0
    shiftFrom(ctx(doc), doc.tracks, 4, 1, ['t1'], () => `x-${++calls}`)
    expect(calls).toBe(0)
  })
})

describe('rippleDelete', () => {
  it('删除选区内容后，后面的内容整体前移，总长缩短', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 }) // 第 0~8 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = rippleDelete(ctx(doc), sel(2, 4), ids())
    expect(shape(tracks[0].regions)).toEqual([
      { start: 0, srcStart: 0, srcEnd: 1 },
      { start: 2, srcStart: 2, srcEnd: 4 },
    ])
  })

  it('选区之后的片段整体前移', () => {
    const r = makeRegion({ id: 'r1', start: 6, srcStart: 0, srcEnd: 2 })
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = rippleDelete(ctx(doc), sel(2, 4), ids())
    expect(tracks[0].regions[0].start).toBe(4)
  })

  it('选区之前的片段不动', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 2 }) // 第 0~4 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = rippleDelete(ctx(doc), sel(2, 4), ids())
    expect(tracks[0].regions[0].start).toBe(0)
    expect(tracks[0].regions[0].srcEnd).toBe(1) // 被选区切掉一半
  })

  it('未选中轨不受影响', () => {
    const t2 = makeTrack('t2', [makeRegion({ id: 'r2', start: 6 })])
    const doc = makeDoc({ tracks: [makeTrack('t1', []), t2] })
    const tracks = rippleDelete(ctx(doc), sel(2, 4, ['t1']), ids())
    expect(tracks[1]).toBe(t2)
  })
})

describe('paste', () => {
  const clip = (): Clipboard => ({
    length: 2,
    items: [{ trackId: 't1', region: { sourceId: 's1', start: 0, srcStart: 1, srcEnd: 2 } }],
  })

  it('非插入粘贴覆盖目标区间：左右各切一刀再补上新片段', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 }) // 第 0~8 拍
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = paste(ctx(doc), clip(), 4, false, ids())
    expect(shape(tracks[0].regions)).toEqual([
      { start: 0, srcStart: 0, srcEnd: 2 },
      { start: 4, srcStart: 1, srcEnd: 2 },
      { start: 6, srcStart: 3, srcEnd: 4 },
    ])
    expect(tracks[0].regions[1].id).toBe('new-3') // 覆盖时切了两刀，新片段是第 3 个新 id
  })

  it('插入粘贴不覆盖：后面的内容先往后挪，再放进新片段', () => {
    const r = makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 4 })
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const tracks = paste(ctx(doc), clip(), 4, true, ids())
    expect(shape(tracks[0].regions)).toEqual([
      { start: 0, srcStart: 0, srcEnd: 2 },
      { start: 4, srcStart: 1, srcEnd: 2 },
      { start: 6, srcStart: 2, srcEnd: 4 },
    ])
    // 第三段整体后移 2 拍：起点 6，长度仍是 4 拍（第 6~10 拍）
    expect(tracks[0].regions[2].start).toBe(6)
  })

  it('剪贴板片段自身的相对 start 会加到粘贴位置上', () => {
    const doc = makeDoc({ tracks: [makeTrack('t1', [])] })
    const c: Clipboard = {
      length: 4,
      items: [{ trackId: 't1', region: { sourceId: 's1', start: 1, srcStart: 0, srcEnd: 1 } }],
    }
    const tracks = paste(ctx(doc), c, 4, false, ids())
    expect(tracks[0].regions[0].start).toBe(5)
  })

  it('目标轨不存在的剪贴板条目被忽略，轨道原样返回', () => {
    const t1 = makeTrack('t1', [makeRegion({ id: 'r1' })])
    const doc = makeDoc({ tracks: [t1] })
    const c: Clipboard = {
      length: 2,
      items: [{ trackId: 'ghost', region: { sourceId: 's1', start: 0, srcStart: 0, srcEnd: 1 } }],
    }
    const tracks = paste(ctx(doc), c, 4, false, ids())
    expect(tracks[0]).toBe(t1)
  })

  it('粘贴后片段按 start 排序', () => {
    const r = makeRegion({ id: 'r1', start: 8, srcStart: 0, srcEnd: 2 })
    const doc = makeDoc({ tracks: [makeTrack('t1', [r])] })
    const c: Clipboard = {
      length: 1,
      items: [{ trackId: 't1', region: { sourceId: 's1', start: 0, srcStart: 0, srcEnd: 1 } }],
    }
    const tracks = paste(ctx(doc), c, 0, false, ids())
    expect(tracks[0].regions.map((x) => x.start)).toEqual([0, 8])
  })

  it('多条轨的剪贴板分别粘到各自的轨上', () => {
    const doc = makeDoc({
      tracks: [makeTrack('t1', []), makeTrack('t2', [])],
    })
    const c: Clipboard = {
      length: 1,
      items: [
        { trackId: 't1', region: { sourceId: 's1', start: 0, srcStart: 0, srcEnd: 1 } },
        { trackId: 't2', region: { sourceId: 's1', start: 0, srcStart: 1, srcEnd: 2 } },
      ],
    }
    const tracks = paste(ctx(doc), c, 2, false, ids())
    expect(tracks[0].regions).toHaveLength(1)
    expect(tracks[1].regions).toHaveLength(1)
    expect(tracks[0].regions[0]).toMatchObject({ start: 2, srcStart: 0 })
    expect(tracks[1].regions[0]).toMatchObject({ start: 2, srcStart: 1 })
  })
})

describe('projectEnd', () => {
  it('空工程结束时间是 0', () => {
    expect(projectEnd(ctx(makeDoc()))).toBe(0)
  })

  it('取所有轨上所有片段里最晚的结束时间', () => {
    const doc = makeDoc({
      tracks: [
        makeTrack('t1', [makeRegion({ id: 'r1', start: 0, srcStart: 0, srcEnd: 3 })]), // 3 秒
        makeTrack('t2', [makeRegion({ id: 'r2', start: 2, srcStart: 0, srcEnd: 2 })]), // 1 秒起 +2 秒 = 3 秒
      ],
    })
    expect(projectEnd(ctx(doc))).toBeCloseTo(3, 12)
  })

  it('Flex 之后变短的片段按变短后的结束时间算', () => {
    const doc = makeDoc({ tracks: [makeTrack('t1', [makeRegion({ id: 'r1', srcStart: 0, srcEnd: 4 })])] })
    const points: MapPoint[] = [
      { src: 0, dst: 0 },
      { src: 4, dst: 2 },
    ]
    expect(projectEnd(ctx(doc, () => points))).toBeCloseTo(2, 12)
  })
})
