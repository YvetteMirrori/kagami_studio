/**
 * Flex 和跟随速度（对应 Logic Pro 的 Flex Time + 片段的「Flex 和跟随」）。
 *
 * 每组音频的时间映射分两层：
 * 1. 本地 Flex：瞬变标记（拖动 / 量化），原始时间 src → 本地位置 pos
 * 2. 跟随速度：一组锚点（本地位置 pos ↔ 拍 beat），把音频绑定到拍上；
 *    项目速度变了，每一拍的时间跟着变，音频就跟着伸缩（变速不变调）。
 *    最终位置 = timeOf(这个位置对应的拍) − timeOf(本地 0 秒对应的拍)，所以原始 0 秒总是在最终 0 秒。
 *
 * 改速度（拖速度轨、改 BPM、敲击测速）时音频跟着变；修网格（×2 / ÷2、挪一拍、设小节首拍、
 * 应用识别出的速度、拖拍点）时音频不动，锚点重新绑定（rebase）。
 */
import { dstToSrc, hasChanges, srcToDst, timeMap, type MapPoint } from '../audio/flex'
import { beatOf, timeOf } from './grid'
import type { Doc, Group, Region } from './types'

export interface Anchor {
  /** 本地位置（本地 Flex 之后的秒） */
  pos: number
  beat: number
}

const durationOf = (doc: Doc, g: Group) => doc.sources[g.fileSourceId]?.duration ?? 0

export const isFollowing = (g: Group | undefined) => !!g && g.flexOn && !!g.follow && g.follow.anchors.length >= 2

/** 本地 Flex 的时间映射；Flex 关着或没有改动时是 null */
export function localPoints(doc: Doc, g: Group): MapPoint[] | null {
  if (!g.flexOn || !g.flex || !hasChanges(g.flex)) return null
  return timeMap(g.flex, durationOf(doc, g))
}

export const localPos = (doc: Doc, g: Group, src: number) => {
  const p = localPoints(doc, g)
  return p ? srcToDst(p, src) : src
}

function interp(xs: number[], ys: number[], x: number): number {
  const n = xs.length
  if (x <= xs[0]) return ys[0] + ((x - xs[0]) * (ys[1] - ys[0])) / (xs[1] - xs[0] || 1)
  if (x >= xs[n - 1]) return ys[n - 1] + ((x - xs[n - 1]) * (ys[n - 1] - ys[n - 2])) / (xs[n - 1] - xs[n - 2] || 1)
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (xs[mid] <= x) lo = mid
    else hi = mid
  }
  const span = xs[hi] - xs[lo]
  return span > 0 ? ys[lo] + ((x - xs[lo]) / span) * (ys[hi] - ys[lo]) : ys[lo]
}

export const beatAtPos = (a: Anchor[], pos: number) =>
  interp(
    a.map((x) => x.pos),
    a.map((x) => x.beat),
    pos,
  )
export const posAtBeat = (a: Anchor[], beat: number) =>
  interp(
    a.map((x) => x.beat),
    a.map((x) => x.pos),
    beat,
  )

/** 本地位置 → 最终位置（渲染后音频里的秒） */
export function finalOf(doc: Doc, g: Group, pos: number): number {
  if (!isFollowing(g)) return pos
  const a = g.follow!.anchors
  return timeOf(doc, beatAtPos(a, pos)) - timeOf(doc, beatAtPos(a, 0))
}

/** 最终位置 → 本地位置 */
export function localOf(doc: Doc, g: Group, final: number): number {
  if (!isFollowing(g)) return final
  const a = g.follow!.anchors
  return posAtBeat(a, beatOf(doc, final + timeOf(doc, beatAtPos(a, 0))))
}

/** 组的完整时间映射（原始 → 最终）；没有任何变化时 null（直接播原始音频） */
export function groupPoints(doc: Doc, g: Group): MapPoint[] | null {
  const local = localPoints(doc, g)
  if (!isFollowing(g)) return local
  const dur = durationOf(doc, g)
  const L = local ?? [
    { src: 0, dst: 0 },
    { src: dur, dst: dur },
  ]
  const pts = L.map((p) => ({ src: p.src, pos: p.dst }))
  for (const a of g.follow!.anchors) {
    const src = dstToSrc(L, a.pos)
    if (src > 1e-3 && src < dur - 1e-3) pts.push({ src, pos: a.pos })
  }
  pts.sort((x, y) => x.src - y.src)
  const out: MapPoint[] = []
  for (const p of pts) {
    const dst = finalOf(doc, g, p.pos)
    const last = out[out.length - 1]
    if (last && (p.src - last.src < 1e-4 || dst - last.dst < 1e-4)) continue
    out.push({ src: p.src, dst })
  }
  return simplify(out)
}

/**
 * 去掉速度没变的中间点（相邻两段变速比例一样）；整段都是原速、也没有平移时返回 null（直接播原始音频）。
 * 刚打开跟随、或者网格就是按这首歌识别出来的时候，几乎全是原速
 */
function simplify(points: MapPoint[]): MapPoint[] | null {
  if (points.length < 2) return null
  const rate = (a: MapPoint, b: MapPoint) => (b.dst - a.dst) / (b.src - a.src)
  const out: MapPoint[] = [points[0]]
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1]
    if (Math.abs(rate(prev, points[i]) - rate(points[i], points[i + 1])) > 1e-4) out.push(points[i])
  }
  out.push(points[points.length - 1])
  const identity = Math.abs(out[0].dst - out[0].src) < 1e-4 && out.every((p, i) => i === 0 || Math.abs(rate(out[i - 1], p) - 1) < 1e-4)
  return identity ? null : out
}

/** 组里放原始文件的那条轨上最早的片段：用它确定音频在时间线上的位置 */
export function homeRegion(doc: Doc, g: Group): Region | null {
  let best: Region | null = null
  for (const t of doc.tracks) for (const r of t.regions) if (r.sourceId === g.fileSourceId && (!best || r.start < best.start)) best = r
  return best
}

/**
 * 把这一组按现在在时间线上的样子（按 audioDoc 算，音频不动）绑定到 gridDoc 的每一拍上。
 * 打开跟随、或者修网格（rebase）时用。
 */
export function followAnchors(audioDoc: Doc, gridDoc: Doc, g: Group): Anchor[] {
  const r = homeRegion(audioDoc, g)
  if (!r) return []
  const pos0 = localPos(audioDoc, g, r.srcStart)
  const t0 = timeOf(audioDoc, r.start)
  const f0 = finalOf(audioDoc, g, pos0)
  const timeOfPos = (P: number) => t0 + finalOf(audioDoc, g, P) - f0
  const posOfTime = (T: number) => localOf(audioDoc, g, T - t0 + f0)
  const end = localPos(audioDoc, g, durationOf(audioDoc, g))
  const b0 = Math.floor(beatOf(gridDoc, timeOfPos(0))) - 1
  const b1 = Math.ceil(beatOf(gridDoc, timeOfPos(end))) + 1
  const anchors: Anchor[] = []
  for (let n = b0; n <= b1 && n - b0 < 20000; n++) anchors.push({ pos: posOfTime(timeOf(gridDoc, n)), beat: n })
  return anchors
}
