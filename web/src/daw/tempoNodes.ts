/**
 * 速度轨上的自动化点（对应 Logic 速度轨上的点）。
 *
 * 速度轨道本身是每一拍的时间（beats）；点只是"把手"：两个相邻的点之间，每一拍的速度按直线从左边的值渐变到右边的值
 * （按这一拍中点的位置取值，所以两点一样高时就是平的），点以外的拍不受影响。改了以后后面的拍整体前移 / 后移，
 * 打开了 Flex（跟随速度）的音频跟着变。全是纯函数，方便测试。
 */
import type { TempoModel, TempoNode } from '../audio/tempoModel'

export type TrackTempo = Extract<TempoModel, { kind: 'track' }>

const toBpm = (gap: number, beatUnit: number) => (60 / gap) * (4 / beatUnit)
const toGap = (bpm: number, beatUnit: number) => (60 / bpm) * (4 / beatUnit)
/**
 * 整段平均速度。单位是「每分钟多少拍」，**按当前 beatUnit 计**，不是四分音符 BPM。
 *
 * 展示成 BPM 要走 ops.averageBpm()（那里乘 4/beatUnit 折算成四分音符）；
 * 而 TempoLane 算「每拍多少像素」时用的正是 60/average = 每拍秒数 —— 保持这个单位
 * 才对得上。曾以为这里漏了折算，其实是调用方各取所需，不需要改。
 */
const averageOf = (beats: number[]) => (60 * (beats.length - 1)) / (beats[beats.length - 1] - beats[0])
export const MIN_BPM = 20
export const MAX_BPM = 300
const clampBpm = (bpm: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, bpm))

/** 第 k 拍（beats[k] → beats[k+1]）的速度 */
export function intervalBpm(t: TrackTempo, k: number, beatUnit: number): number {
  const j = Math.max(0, Math.min(t.beats.length - 2, k))
  return toBpm(t.beats[j + 1] - t.beats[j], beatUnit)
}

/** 时间 → 最近的拍点下标 */
export function nearestIndex(t: TrackTempo, time: number): number {
  const b = t.beats
  let lo = 0
  let hi = b.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (b[mid] <= time) lo = mid
    else hi = mid
  }
  return Math.abs(b[hi] - time) < Math.abs(b[lo] - time) ? hi : lo
}

/** 拍号（0 = 第 1 小节第 1 拍）→ 拍点下标 */
export const indexOfBeat = (t: TrackTempo, beat: number) => Math.max(0, Math.min(t.beats.length - 1, Math.round(beat) + t.anchor))

/** 按点重新算速度：只算点数组里第 from 到 to 个点之间的那几段（默认全部） */
export function applyNodes(t: TrackTempo, nodes: TempoNode[], beatUnit: number, from = 0, to = nodes.length - 1): TrackTempo {
  const gaps = t.beats.slice(1).map((b, k) => b - t.beats[k])
  for (let j = Math.max(0, from); j < Math.min(nodes.length - 1, to); j++) {
    const a = nodes[j]
    const b = nodes[j + 1]
    if (b.i <= a.i) continue
    for (let k = a.i; k < b.i && k < gaps.length; k++) gaps[k] = toGap(a.bpm + ((b.bpm - a.bpm) * (k + 0.5 - a.i)) / (b.i - a.i), beatUnit)
  }
  const beats = [t.beats[0]]
  for (const g of gaps) beats.push(beats[beats.length - 1] + g)
  return { ...t, beats, nodes, average: averageOf(beats) }
}

/** 拍点 i 上的线的高度：在两个点之间按直线取值，不在任何两点之间就是这一拍的速度 */
export function valueAt(t: TrackTempo, i: number, beatUnit: number): number {
  const ns = t.nodes ?? []
  for (let j = 0; j < ns.length - 1; j++) {
    const a = ns[j]
    const b = ns[j + 1]
    if (b.i > a.i && a.i <= i && i <= b.i) return a.bpm + ((b.bpm - a.bpm) * (i - a.i)) / (b.i - a.i)
  }
  return intervalBpm(t, i, beatUnit)
}

/** 在拍点 i 加一个点（速度不变）；那里已经有点就不加。返回新模型和新点在数组里的位置 */
export function addNode(t: TrackTempo, i: number, beatUnit: number): { tempo: TrackTempo; index: number } {
  const ns = t.nodes ?? []
  const existing = ns.findIndex((n) => n.i === i)
  if (existing >= 0) return { tempo: t, index: existing }
  const node = { i, bpm: Math.round(valueAt(t, i, beatUnit) * 100) / 100 }
  const at = ns.findIndex((n) => n.i > i)
  const index = at < 0 ? ns.length : at
  return { tempo: { ...t, nodes: [...ns.slice(0, index), node, ...ns.slice(index)] }, index }
}

/** 拖动第 j 个点到 bpm：它和左右两个邻居之间的速度跟着变。没有邻居时返回 null（一个点改不了，至少要两个） */
export function moveNode(base: TrackTempo, j: number, bpm: number, beatUnit: number): TrackTempo | null {
  const ns = (base.nodes ?? []).slice()
  if (!ns[j]) return null
  const linked = (k: number) => !!ns[k] && ns[k].i !== ns[j].i
  if (!linked(j - 1) && !linked(j + 1)) return null
  ns[j] = { ...ns[j], bpm: clampBpm(bpm) }
  return applyNodes(base, ns, beatUnit, j - 1, j + 1)
}

export function removeNode(t: TrackTempo, j: number): TrackTempo {
  return { ...t, nodes: (t.nodes ?? []).filter((_, k) => k !== j) }
}

/** 删掉拍点 [i0, i1] 之间的点（不传就是全部）；速度不变 */
export function clearNodes(t: TrackTempo, i0 = -Infinity, i1 = Infinity): TrackTempo {
  return { ...t, nodes: (t.nodes ?? []).filter((n) => n.i < i0 || n.i > i1) }
}

/**
 * 把拍点 [i0, i1) 这一段换成 left → right 的点（平均：一样高；渐变：首尾两拍的速度），中间原有的点删掉。
 * 两端外面还有点的话，在端点补一个保留原来速度的点，这样以后拖外面的点不会把这一段的跳变抹掉
 */
function replaceSpan(t: TrackTempo, i0: number, i1: number, left: number, right: number, beatUnit: number): TrackTempo {
  const ns = t.nodes ?? []
  const before = ns.filter((n) => n.i < i0)
  const after = ns.filter((n) => n.i > i1)
  const r = (x: number) => Math.round(x * 100) / 100
  const keepLeft: TempoNode[] = before.length && i0 > 0 ? [{ i: i0, bpm: r(intervalBpm(t, i0 - 1, beatUnit)) }] : []
  const keepRight: TempoNode[] = after.length && i1 < t.beats.length - 1 ? [{ i: i1, bpm: r(intervalBpm(t, i1, beatUnit)) }] : []
  const nodes = [...before, ...keepLeft, { i: i0, bpm: left }, { i: i1, bpm: right }, ...keepRight, ...after]
  const j = before.length + keepLeft.length
  return applyNodes(t, nodes, beatUnit, j, j + 1)
}

/** 拍点 [i0, i1) 这一段取平均速度（总时长不变，后面的拍不动），首尾放两个一样高的点 */
export function averageSpan(t: TrackTempo, i0: number, i1: number, beatUnit: number): TrackTempo | null {
  if (i1 - i0 < 1) return null
  const avg = toBpm((t.beats[i1] - t.beats[i0]) / (i1 - i0), beatUnit)
  return replaceSpan(t, i0, i1, avg, avg, beatUnit)
}

/** 拍点 [i0, i1) 这一段从第一拍的速度直线渐变到最后一拍的速度 */
export function rampSpan(t: TrackTempo, i0: number, i1: number, beatUnit: number): TrackTempo | null {
  if (i1 - i0 < 2) return null
  return replaceSpan(t, i0, i1, intervalBpm(t, i0, beatUnit), intervalBpm(t, i1 - 1, beatUnit), beatUnit)
}

/** 第 [i0, i1) 拍的速度乘了 factor 之后，这一段里的点也跟着乘（两端只乘朝里的那个） */
export function scaleNodes(nodes: TempoNode[] | undefined, i0: number, i1: number, factor: number): TempoNode[] | undefined {
  if (!nodes) return nodes
  return nodes.map((n, j) => {
    const lastAtI0 = n.i === i0 && nodes[j + 1]?.i !== i0
    const firstAtI1 = n.i === i1 && nodes[j - 1]?.i !== i1
    return (n.i > i0 && n.i < i1) || lastAtI0 || firstAtI1 ? { ...n, bpm: n.bpm * factor } : n
  })
}

/** 拍点下标变了（插入 / 删除拍、×2 / ÷2）：点跟着挪；map 返回 null 就删掉这个点 */
export function remapNodes(nodes: TempoNode[] | undefined, map: (n: TempoNode) => TempoNode | null): TempoNode[] | undefined {
  if (!nodes) return nodes
  const out = nodes.map(map).filter((n): n is TempoNode => !!n)
  return out.length ? out : undefined
}

/** 第 j 和 j+1 个点之间现在是不是真的按直线变（画连线用：只加了点、没拖过的地方不连线，免得线和实际速度对不上） */
export function isLinked(t: TrackTempo, j: number, beatUnit: number): boolean {
  const ns = t.nodes ?? []
  const a = ns[j]
  const b = ns[j + 1]
  if (!a || !b) return false
  if (b.i === a.i) return true
  for (let k = a.i; k < b.i && k < t.beats.length - 1; k++) {
    const want = a.bpm + ((b.bpm - a.bpm) * (k + 0.5 - a.i)) / (b.i - a.i)
    if (Math.abs(intervalBpm(t, k, beatUnit) - want) > 0.05) return false
  }
  return true
}
