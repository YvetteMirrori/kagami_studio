/**
 * 段落标记 + 命名循环。
 *
 * 这两个是「练唱」的核心：标记是地图（主歌 / 副歌 / 桥段在哪），
 * 循环是磨一段的工具（这一段反复 30 遍）。Transcribe! 的作者说过，
 * 扒歌最烦的不是听不清，而是「在曲子里找位置、反复播放某一句、
 * 并且随时知道自己在哪里」—— 这两样就是解这个的。
 *
 * 都存进 Doc（跟着工程走），不存 UI 状态：它们是作品的一部分，不是视图偏好。
 *
 * 循环这里多用了一个 ui.cycleId：它只是「当前这个循环来自哪一条命名循环」的记忆。
 * 真正生效的区间仍然是 ui.cycle —— 播放、渲染、导出全都继续读它，
 * 所以加命名循环不需要改动任何现有消费方。
 */
import { engine } from '../audio/engine'
import { barAtBeat, barStart, beatOf, timeOf } from './grid'
import { idMaker } from './store'
import type { Session } from './sessionContext'
import type { LoopRange, Marker } from './types'

/** 播放头所在拍（所有「在这里加…」都从它算） */
const playBeat = (s: Session) => beatOf(s.doc, engine.seconds)

/* ============================== 标记 ============================== */

/** 按拍排序（渲染、跳转、查找都用这个顺序） */
export const sortedMarkers = (markers: Marker[]): Marker[] => [...markers].sort((a, b) => a.beat - b.beat)

export function addMarker(s: Session, beat: number, name: string): string {
  const ids = idMaker(s.doc)
  const id = ids.next()
  s.dispatch({ type: 'patch', patch: { markers: [...s.doc.markers, { id, beat, name }], nextId: Number(id.slice(1)) + 1 } })
  s.setUi({ currentMarker: id })
  return id
}

/** 在播放头加标记；同一位置已经有就不重复加 */
export function addMarkerAtPlayhead(s: Session): void {
  const beat = playBeat(s)
  if (s.doc.markers.some((m) => Math.abs(m.beat - beat) < 0.01)) {
    s.setStatus({ text: '这个位置已经有标记了' })
    return
  }
  addMarker(s, beat, `标记 ${s.doc.markers.length + 1}`)
}

export function renameMarker(s: Session, id: string, name: string): void {
  const trimmed = name.trim()
  if (!trimmed) return
  s.dispatch({ type: 'patch', patch: { markers: s.doc.markers.map((m) => (m.id === id ? { ...m, name: trimmed } : m)) } })
}

export function moveMarker(s: Session, id: string, beat: number): void {
  const at = Math.max(0, beat)
  s.dispatch({ type: 'patch', patch: { markers: s.doc.markers.map((m) => (m.id === id ? { ...m, beat: at } : m)) } })
}

export function removeMarker(s: Session, id: string): void {
  s.dispatch({ type: 'patch', patch: { markers: s.doc.markers.filter((m) => m.id !== id) } })
  if (s.ui.currentMarker === id) s.setUi({ currentMarker: null })
}

/** 跳到下一个 / 上一个标记（秒）。没有就返回 null，由调用方决定提示。 */
export function markerJump(s: Session, dir: 1 | -1): number | null {
  const now = playBeat(s)
  const list = sortedMarkers(s.doc.markers)
  const target = dir > 0 ? list.find((m) => m.beat > now + 1e-3) : [...list].reverse().find((m) => m.beat < now - 1e-3)
  return target ? timeOf(s.doc, target.beat) : null
}

/** 播放头所在（或之前最近的）标记：状态栏「现在在哪一段」用 */
export function markerAt(markers: Marker[], beat: number): Marker | null {
  let found: Marker | null = null
  for (const m of sortedMarkers(markers)) {
    if (m.beat <= beat + 1e-3) found = m
    else break
  }
  return found
}

/**
 * 把两个标记之间设成循环（「循环这一段」）。
 * 这是标记最有价值的用法：标好主歌/副歌，点一下就开始磨那一段。
 */
export function loopMarkerSection(s: Session, id: string): void {
  const list = sortedMarkers(s.doc.markers)
  const i = list.findIndex((m) => m.id === id)
  if (i < 0) return
  const start = list[i].beat
  const next = list[i + 1]
  const end = next ? next.beat : barStart(s.doc.meters, barAtBeat(s.doc.meters, start).bar + 4)
  if (end <= start) return
  s.setUi({ cycle: { start, end }, cycleId: null, cycleOn: true })
  s.setStatus({ text: `循环「${list[i].name}」` })
}

/* ============================== 循环 ============================== */

const LOOP_COLOR = 0

/** 把当前选区存成一条命名循环，并立刻切到它 */
export function addLoopFromRange(s: Session, name?: string): string | null {
  const r = s.ui.range
  if (!r || r.end <= r.start) {
    s.setStatus({ text: '先在编排区选一段，再存成循环' })
    return null
  }
  const ids = idMaker(s.doc)
  const id = ids.next()
  const label = name?.trim() || `循环 ${s.doc.loops.length + 1}`
  const loop: LoopRange = { id, name: label, start: r.start, end: r.end }
  s.dispatch({ type: 'patch', patch: { loops: [...s.doc.loops, loop], nextId: Number(id.slice(1)) + 1 } })
  s.setUi({ cycle: { start: loop.start, end: loop.end }, cycleId: id, cycleOn: true })
  s.setStatus({ text: `存为「${label}」` })
  return id
}

/** 切到某条命名循环 */
export function activateLoop(s: Session, id: string): void {
  const loop = s.doc.loops.find((l) => l.id === id)
  if (!loop) return
  s.setUi({ cycle: { start: loop.start, end: loop.end }, cycleId: id, cycleOn: true })
}

export function renameLoop(s: Session, id: string, name: string): void {
  const trimmed = name.trim()
  if (!trimmed) return
  s.dispatch({ type: 'patch', patch: { loops: s.doc.loops.map((l) => (l.id === id ? { ...l, name: trimmed } : l)) } })
}

export function removeLoop(s: Session, id: string): void {
  s.dispatch({ type: 'patch', patch: { loops: s.doc.loops.filter((l) => l.id !== id) } })
  if (s.ui.cycleId === id) s.setUi({ cycleId: null })
}

/** 默认循环：把当前小节往后延 4 小节（控制条的循环按钮在还没有循环时用它） */
export function defaultCycleAround(s: Session, beat: number): { start: number; end: number } {
  const { bar, beatsPerBar } = barAtBeat(s.doc.meters, beat)
  const start = barStart(s.doc.meters, bar)
  return { start, end: start + beatsPerBar * 4 }
}

/** 当前循环是不是和某条命名循环完全一致（高亮用） */
export const isLoopActive = (s: Session, id: string): boolean => s.ui.cycleId === id

export { LOOP_COLOR }
