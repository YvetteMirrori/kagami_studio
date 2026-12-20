/**
 * 编排区的交互状态与命中测试。
 *
 * 这里刻意不放 JSX：拖动预览、橡皮筋框要跨轨共享（模块级订阅），
 * 命中测试、吸附和分段也全是纯函数 —— 手势怎么读状态，和最后画成什么样无关。
 */
import { useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { activeMarkers } from '../../audio/flex'
import type { TempoModel } from '../../audio/tempoModel'
import { barAtBeat, barStart, beatOf } from '../../daw/grid'
import { finalOf } from '../../daw/follow'
import { placement, type Ctx, type PointsOf } from '../../daw/regions'
import type { Session } from '../../daw/sessionContext'
import type { TrackTempo } from '../../daw/tempoNodes'
import type { Doc, Group, RangeSelection, Region, Track } from '../../daw/types'
import { EDGE, HEAD_W, type View } from './shared'

/** 音轨泳道上的拖动：移动 / 拉选区 / 橡皮筋 / 修剪 / 拖 Flex 标记 */
export type Drag =
  | { kind: 'move'; ids: string[]; startBeat: number; startRow: number; delta: number; rows: number; copy: boolean; moved: boolean }
  | { kind: 'range'; startBeat: number; startRow: number }
  | { kind: 'band'; startBeat: number; startRow: number; base: string[] }
  | { kind: 'trim'; id: string; side: 'left' | 'right'; key: string }
  | { kind: 'flex'; groupId: string; markerId: number; t0: number; o0: number; key: string }

/** 速度轨上的拖动：拖拍点 / 改一段速度 / 拖速度点 / 还没决定方向 / 拉选区 */
export type TempoDrag =
  | { kind: 'beat'; index: number; key: string }
  | { kind: 'tempo'; base: TempoModel; a: number; b: number; bpm0: number; y: number; key: string }
  | { kind: 'node'; base: TrackTempo; j: number; bpm0: number; y: number; key: string; warned: boolean }
  | { kind: 'pending'; x: number; y: number; t: number; alt: boolean }
  | { kind: 'select'; start: number }

/* —— 拖动片段的预览：多条轨要一起看到，放在模块级的订阅里 —— */
export type MovePreview = { ids: string[]; delta: number; rows: number; copy: boolean }
let globalPreview: MovePreview = { ids: [], delta: 0, rows: 0, copy: false }
const previewListeners = new Set<(p: MovePreview) => void>()
export function setGlobalPreview(p: MovePreview) {
  globalPreview = p
  previewListeners.forEach((fn) => fn(p))
}
export function useMovePreview(): MovePreview {
  const [p, setP] = useState(globalPreview)
  useEffect(() => {
    previewListeners.add(setP)
    return () => void previewListeners.delete(setP)
  }, [])
  return p
}

/* —— 橡皮筋框：同样要跨轨显示 —— */
export type Band = { a: number; b: number; r0: number; r1: number } | null
let globalBand: Band = null
const bandListeners = new Set<(b: Band) => void>()
export function setBand(b: Band) {
  globalBand = b
  bandListeners.forEach((fn) => fn(b))
}
export function useBand(): Band {
  const [b, setB] = useState(globalBand)
  useEffect(() => {
    bandListeners.add(setB)
    return () => void bandListeners.delete(setB)
  }, [])
  return b
}

export function findRegion(doc: Doc, id: string): Region | undefined {
  for (const t of doc.tracks) for (const r of t.regions) if (r.id === id) return r
  return undefined
}

/** 泳道上的命中结果：片段、它在时间线上的位置，以及命中的是边缘还是 Flex 标记 */
export interface RegionHit {
  r: Region
  p: ReturnType<typeof placement>
  edge: 'left' | 'right' | null
  marker: number | null
  group: Group | undefined
}

/**
 * 鼠标下的片段，以及是不是在左右边缘 / Flex 标记上。
 * 从后往前找：后画的盖在上面，点到的应该是看得见的那一个。
 */
export function hitRegion(o: {
  track: Track
  px: number
  view: View
  ctx: Ctx
  doc: Doc
  flexView: boolean
  pointsOf: PointsOf
}): RegionHit | null {
  const { track, px, view, ctx, doc, flexView, pointsOf } = o
  for (let i = track.regions.length - 1; i >= 0; i--) {
    const r = track.regions[i]
    const p = placement(ctx, r)
    const x0 = view.x(p.t0)
    const x1 = view.x(p.t1)
    if (px < x0 - 1 || px > x1 + 1) continue
    const src = doc.sources[r.sourceId]
    const group = doc.groups[src?.groupId ?? '']
    if (flexView && group?.flexOn && group.flex) {
      const pts = pointsOf(group.id)
      for (const m of activeMarkers(group.flex)) {
        if (m.src < r.srcStart || m.src > r.srcEnd) continue
        const x = view.x(p.t0 + (pts ? finalOf(doc, group, m.dst) : m.src) - p.o0)
        if (Math.abs(x - px) <= 4) return { r, p, edge: null, marker: m.id, group }
      }
    }
    const edge = x1 - x0 > EDGE * 3 ? (px - x0 < EDGE ? 'left' : x1 - px < EDGE ? 'right' : null) : null
    return { r, p, edge: edge as 'left' | 'right' | null, marker: null, group }
  }
  return null
}

/** 胶水：和这个片段首尾相接、来源相同的那些片段 */
export function neighboursOf(track: Track, ctx: Ctx, r: Region): string[] {
  const p = placement(ctx, r)
  return track.regions
    .filter((x) => x.id !== r.id && x.sourceId === r.sourceId)
    .filter((x) => {
      const q = placement(ctx, x)
      return Math.abs(q.b1 - p.b0) < 0.01 || Math.abs(p.b1 - q.b0) < 0.01
    })
    .map((x) => x.id)
}

/** 鼠标下最近的拍点（5px 内），没有就是 -1；只有速度按拍点记录时才有拍点 */
export function nearestBeat(doc: Doc, view: View, t: number): number {
  const tempo = doc.tempo
  if (tempo.kind !== 'track') return -1
  let best = -1
  let d = 5 / view.zoom
  tempo.beats.forEach((b, i) => {
    if (Math.abs(b - t) < d) {
      d = Math.abs(b - t)
      best = i
    }
  })
  return best
}

/** 鼠标下的速度点（跳变处两个点重叠时取离得近的那个），没有就是 -1 */
export function nodeIndexAt(
  doc: Doc,
  view: View,
  yOf: (bpm: number, h: number) => number,
  x: number,
  y: number,
  h: number,
): number {
  const tempo = doc.tempo
  if (tempo.kind !== 'track') return -1
  const nodes = tempo.nodes ?? []
  let best = -1
  let d = 8
  nodes.forEach((n, j) => {
    const dist = Math.hypot(view.x(tempo.beats[n.i]) - x, yOf(n.bpm, h) - y)
    if (dist <= d) {
      d = dist
      best = j
    }
  })
  return best
}

/**
 * 竖着拖空白处时改哪一段：Option 整首；选区里就是选区；两个点之间就是那一段；
 * 否则鼠标所在的小节
 */
export function segmentRangeAt(doc: Doc, sel: RangeSelection | null, t: number, alt: boolean): [number, number] {
  const tempo = doc.tempo
  if (tempo.kind !== 'track' || alt) return [-1e9, 1e9]
  const beat = beatOf(doc, t)
  if (sel && beat >= sel.start && beat < sel.end) return [sel.start, sel.end]
  const nodes = tempo.nodes ?? []
  const k = beat + tempo.anchor
  const left = [...nodes].reverse().find((n) => n.i <= k)
  const right = nodes.find((n) => n.i > k)
  if (left && right) return [left.i - tempo.anchor, right.i - tempo.anchor]
  const bar = barAtBeat(doc.meters, beat).bar
  return [barStart(doc.meters, bar), barStart(doc.meters, bar + 1)]
}

/**
 * 滚轮：Ctrl / ⌘ 缩放（以鼠标为中心）；横向滚动；竖向交给音轨区。
 * 事件只绑一次，最新的视口从 viewRef 读，不然每滚一下就重绑一遍。
 */
export function useWheelZoom(
  rootRef: RefObject<HTMLDivElement | null>,
  viewRef: RefObject<View>,
  setUi: Session['setUi'],
  setScrollT: Dispatch<SetStateAction<number>>,
) {
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect()
      const px = e.clientX - rect.left - HEAD_W
      if (px < 0) return
      const v = viewRef.current
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const at = v.t(px)
        const z = Math.min(800, Math.max(2, v.zoom * Math.exp(-e.deltaY * 0.004)))
        setUi({ zoom: z })
        setScrollT(at - px / z)
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault()
        const d = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX
        setScrollT((x) => Math.max(-2, x + d / v.zoom))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [rootRef, viewRef, setUi, setScrollT])
}

/*
 * 触摸手势。鼠标能做的三件事，在平板上得用手势补齐：
 *
 *   · 双指捏合   → 缩放（以双指中点为锚点）
 *   · 双指平移   → 横向滚动
 *   · 单指长按   → 弹上下文菜单（原来只有右键能弹）
 *
 * 单指拖动保持原样（拖片段、拖播放头），所以这里只接双指和长按，
 * 一旦检测到移动就取消长按计时器。
 */
export function useTouchGestures(
  rootRef: RefObject<HTMLDivElement | null>,
  viewRef: RefObject<View>,
  setUi: Session['setUi'],
  setScrollT: Dispatch<SetStateAction<number>>,
  openMenuAtRef: RefObject<(x: number, y: number) => void>,
) {
  useEffect(() => {
    const el = rootRef.current
    if (!el) return

    let pinch: { d0: number; z0: number; at: number } | null = null
    let pressTimer: number | null = null
    let pressPt: { x: number; y: number } | null = null

    const cancelPress = () => {
      if (pressTimer !== null) {
        clearTimeout(pressTimer)
        pressTimer = null
      }
      pressPt = null
    }

    const dist = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)

    const onStart = (e: TouchEvent) => {
      const rect = el.getBoundingClientRect()
      if (e.touches.length >= 2) {
        cancelPress()
        const v = viewRef.current
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2
        const px = midX - rect.left - HEAD_W
        // 记住「双指中点下面那个音乐位置」，之后每帧把它重新钉在中点下：
        // 手指分开 = 放大，手指整体移动 = 平移，一个公式同时满足
        pinch = { d0: Math.max(1, dist(e.touches)), z0: v.zoom, at: v.t(px) }
        return
      }
      if (e.touches.length !== 1) return
      const t = e.touches[0]
      // 左侧表头区域不弹菜单（那里是轨道名/按钮）
      if (t.clientX - rect.left <= HEAD_W) return
      pressPt = { x: t.clientX, y: t.clientY }
      pressTimer = window.setTimeout(() => {
        pressTimer = null
        if (pressPt) {
          openMenuAtRef.current(pressPt.x, pressPt.y)
          pressPt = null
        }
      }, 550)
    }

    const onMove = (e: TouchEvent) => {
      if (e.touches.length >= 2 && pinch) {
        e.preventDefault()
        const rect = el.getBoundingClientRect()
        const ratio = dist(e.touches) / pinch.d0
        const z = Math.min(800, Math.max(2, pinch.z0 * ratio))
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2
        const px = midX - rect.left - HEAD_W
        setUi({ zoom: z })
        setScrollT(pinch.at - px / z)
        return
      }
      if (e.touches.length === 1 && pressPt) {
        const t = e.touches[0]
        if (Math.abs(t.clientX - pressPt.x) > 10 || Math.abs(t.clientY - pressPt.y) > 10) {
          cancelPress()
        }
      }
    }

    const onEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        cancelPress()
        pinch = null
      }
    }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd, { passive: true })
    el.addEventListener('touchcancel', onEnd, { passive: true })
    return () => {
      cancelPress()
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
  }, [rootRef, viewRef, setUi, setScrollT, openMenuAtRef])
}
