/**
 * 片段在时间线上的位置和编辑操作（分割、清除、复制、粘贴、整体前后移）。
 * 片段的位置是拍；内容是原始音频的一段 [srcStart, srcEnd)，播放时按所属组的 Flex 时间映射换算。
 */
import { dstToSrc, srcToDst, type MapPoint } from '../audio/flex'
import { beatOf, timeOf } from './grid'
import type { Clipboard, Doc, RangeSelection, Region, Track } from './types'

/** 每组的 Flex 时间映射（没有 Flex 时是 null，表示原样） */
export type PointsOf = (groupId: string) => MapPoint[] | null

export interface Ctx {
  doc: Doc
  points: PointsOf
}

const toDst = (p: MapPoint[] | null, t: number) => (p ? srcToDst(p, t) : t)
const toSrc = (p: MapPoint[] | null, t: number) => (p ? dstToSrc(p, t) : t)

const pointsFor = (ctx: Ctx, r: Region) => ctx.points(ctx.doc.sources[r.sourceId]?.groupId ?? '')

/** 片段在时间线上的位置：t0 / t1 是秒，o0 / o1 是在渲染后音频里的位置，b0 / b1 是拍 */
export function placement(ctx: Ctx, r: Region) {
  const p = pointsFor(ctx, r)
  const o0 = toDst(p, r.srcStart)
  const o1 = toDst(p, r.srcEnd)
  const t0 = timeOf(ctx.doc, r.start)
  const t1 = t0 + Math.max(0, o1 - o0)
  return { t0, t1, o0, o1, b0: r.start, b1: beatOf(ctx.doc, t1) }
}

/** 时间线上第 beat 拍，对应片段原始音频的哪一秒 */
function srcAtBeat(ctx: Ctx, r: Region, beat: number): number {
  const { t0, o0 } = placement(ctx, r)
  return toSrc(pointsFor(ctx, r), o0 + (timeOf(ctx.doc, beat) - t0))
}

/** 在第 beat 拍把片段切成两段；beat 不在片段里时返回 null */
export function splitRegion(ctx: Ctx, r: Region, beat: number, newId: () => string): [Region, Region] | null {
  const { b0, b1 } = placement(ctx, r)
  if (beat <= b0 + 1e-6 || beat >= b1 - 1e-6) return null
  const src = srcAtBeat(ctx, r, beat)
  if (src <= r.srcStart + 1e-4 || src >= r.srcEnd - 1e-4) return null
  return [
    { ...r, srcEnd: src },
    { ...r, id: newId(), start: beat, srcStart: src },
  ]
}

/** 只保留片段在 [a, b) 拍以内 / 以外的部分 */
function cut(ctx: Ctx, r: Region, a: number, b: number, newId: () => string): { inside: Region | null; outside: Region[] } {
  // 零长度（或反向）选区什么都没选。
  // 少了这一句，下面两次 splitRegion 会在同一位置切两刀：第二刀的起点正好落在
  // 切出来的后半段开头，splitRegion 判断「切在边界上」返回 null，于是 inside 被
  // 当成整段后半部分，outside 里只剩前半段 —— 清除时后半段就被整段丢掉了。
  if (b - a <= 1e-6) return { inside: null, outside: [r] }
  const { b0, b1 } = placement(ctx, r)
  if (b1 <= a + 1e-6 || b0 >= b - 1e-6) return { inside: null, outside: [r] }
  let rest: Region = r
  const outside: Region[] = []
  if (a > b0 + 1e-6) {
    const parts = splitRegion(ctx, rest, a, newId)
    if (parts) {
      outside.push(parts[0])
      rest = parts[1]
    }
  }
  let inside: Region = rest
  if (b < b1 - 1e-6) {
    const parts = splitRegion(ctx, rest, b, newId)
    if (parts) {
      inside = parts[0]
      outside.push(parts[1])
    }
  }
  return { inside, outside }
}

const inRange = (sel: RangeSelection, t: Track) => sel.trackIds.includes(t.id)

/** 清除选区里的内容（留下空白） */
export function clearRange(ctx: Ctx, sel: RangeSelection, newId: () => string): Track[] {
  return ctx.doc.tracks.map((t) =>
    inRange(sel, t) ? { ...t, regions: t.regions.flatMap((r) => cut(ctx, r, sel.start, sel.end, newId).outside) } : t,
  )
}

/** 复制选区里的内容 */
export function copyRange(ctx: Ctx, sel: RangeSelection, newId: () => string): Clipboard {
  const items: Clipboard['items'] = []
  for (const t of ctx.doc.tracks) {
    if (!inRange(sel, t)) continue
    for (const r of t.regions) {
      const { inside } = cut(ctx, r, sel.start, sel.end, newId)
      if (!inside) continue
      const { id: _id, ...rest } = inside
      void _id
      items.push({ trackId: t.id, region: { ...rest, start: inside.start - sel.start } })
    }
  }
  return { length: sel.end - sel.start, items }
}

/** 某一拍之后（含）的片段整体挪 delta 拍；跨过这一拍的片段先在这里切开 */
export function shiftFrom(ctx: Ctx, tracks: Track[], from: number, delta: number, trackIds: string[], newId: () => string): Track[] {
  const c = { ...ctx, doc: { ...ctx.doc, tracks } }
  return tracks.map((t) => {
    if (!trackIds.includes(t.id)) return t
    const regions = t.regions.flatMap((r) => {
      const parts = splitRegion(c, r, from, newId)
      return parts ?? [r]
    })
    return { ...t, regions: regions.map((r) => (r.start >= from - 1e-6 ? { ...r, start: r.start + delta } : r)) }
  })
}

/** 删除选区并把后面的内容往前移（波纹删除） */
export function rippleDelete(ctx: Ctx, sel: RangeSelection, newId: () => string): Track[] {
  const cleared = clearRange(ctx, sel, newId)
  const len = sel.end - sel.start
  return cleared.map((t) =>
    inRange(sel, t) ? { ...t, regions: t.regions.map((r) => (r.start >= sel.end - 1e-6 ? { ...r, start: r.start - len } : r)) } : t,
  )
}

/** 粘贴到第 at 拍：覆盖那一段原有的内容；insert = true 时先把后面的内容往后挪（插入） */
export function paste(ctx: Ctx, clip: Clipboard, at: number, insert: boolean, newId: () => string): Track[] {
  const trackIds = [...new Set(clip.items.map((i) => i.trackId))].filter((id) => ctx.doc.tracks.some((t) => t.id === id))
  const range: RangeSelection = { start: at, end: at + clip.length, trackIds }
  let tracks = insert ? shiftFrom(ctx, ctx.doc.tracks, at, clip.length, trackIds, newId) : clearRange(ctx, range, newId)
  tracks = tracks.map((t) => {
    const add = clip.items.filter((i) => i.trackId === t.id).map((i) => ({ ...i.region, id: newId(), start: at + i.region.start }))
    return add.length ? { ...t, regions: [...t.regions, ...add].sort((a, b) => a.start - b.start) } : t
  })
  return tracks
}

/** 所有片段里最晚的结束时间（秒） */
export function projectEnd(ctx: Ctx): number {
  let end = 0
  for (const t of ctx.doc.tracks) for (const r of t.regions) end = Math.max(end, placement(ctx, r).t1)
  return end
}
