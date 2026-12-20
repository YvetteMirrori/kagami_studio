/**
 * 速度轨（照 Logic）：
 * - 点一下：在最近的拍点加一个速度点；上下拖点：它和相邻的点之间按直线渐变；Option / Alt 点一下删掉点
 * - 横着拖：选一段（按吸附对齐），然后用浮动按钮或右键「取平均」「线性渐变」
 * - 竖着拖空白处：改一段的速度（选区里就是选区；两个点之间就是那一段；否则是鼠标所在的小节；Option / Alt 整首）
 * - 最下面一条是拍点：拖动修正网格（音频不动），双击加一拍，Option / Alt 点删掉
 *
 * 命中测试和「拖的是哪一段」的判断在 ./interaction 里（纯函数），这里只管画和接手势。
 */
import { useMemo, useRef, useState } from 'react'
import {
  addTempoNode,
  averageTempoRange,
  clearTempoNodes,
  deleteBeat,
  deleteTempoNode,
  insertBeat,
  moveBeat,
  moveTempoNode,
  rampTempoRange,
  scaleTempoRange,
} from '../../daw/ops'
import { barAtBeat, beatOf, snapBeat, tempoAtTime, timeOf } from '../../daw/grid'
import { useSession, type Session } from '../../daw/sessionContext'
import { isLinked, type TrackTempo } from '../../daw/tempoNodes'
import { alpha, useCanvas } from '../canvas'
import ContextMenu, { type MenuItem } from '../ContextMenu'
import { cssVar } from '../theme'
import { nearestBeat, nodeIndexAt, segmentRangeAt, type TempoDrag } from './interaction'
import { cv, drawGrid, type View } from './shared'

export function TempoLane({ view }: { view: View }) {
  const s = useSession()
  const { doc, ui, setUi } = s
  const BEAT_ZONE = 12 // 最下面这么高是拍点区：拖拍点修正网格
  const drag = useRef<TempoDrag | null>(null)
  const [seg, setSeg] = useState<{ a: number; b: number; bpm: number; x: number; lo: number; hi: number } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const nodes = doc.tempo.kind === 'track' ? (doc.tempo.nodes ?? []) : []
  const autoRange = useMemo(() => {
    if (doc.tempo.kind === 'fixed') return [doc.tempo.bpm - 20, doc.tempo.bpm + 20]
    const b = doc.tempo.beats
    const vals: number[] = []
    for (let i = 1; i < b.length; i++) vals.push((60 / (b[i] - b[i - 1])) * (4 / doc.beatUnit))
    for (const n of doc.tempo.nodes ?? []) vals.push(n.bpm)
    vals.sort((x, y) => x - y)
    const lo = vals[Math.floor(vals.length * 0.02)] ?? 60
    const hi = vals[Math.floor(vals.length * 0.98)] ?? 180
    return [Math.min(lo - 8, (lo + hi) / 2 - 20), Math.max(hi + 8, (lo + hi) / 2 + 20)]
  }, [doc.tempo, doc.beatUnit])
  // 拖动时纵轴范围不变，不然线会跟着跳
  const range = seg ? [seg.lo, seg.hi] : autoRange
  const yOf = (bpm: number, h: number) => 4 + (1 - (bpm - range[0]) / (range[1] - range[0])) * (h - BEAT_ZONE - 8)
  const sel = ui.range && ui.range.end > ui.range.start ? ui.range : null
  const ref = useCanvas(
    (g, w, h) => {
      const c = cv()
      g.fillStyle = c.laneAlt
      g.fillRect(0, 0, w, h)
      drawGrid(g, s, view, h)
      if (sel) {
        const x0 = Math.max(0, view.x(timeOf(doc, sel.start)))
        const x1 = Math.min(w, view.x(timeOf(doc, sel.end)))
        g.fillStyle = cssVar('--cv-sel-weak', 'rgba(120,160,255,0.16)')
        g.fillRect(x0, 0, x1 - x0, h)
      }
      if (seg) {
        const x0 = Math.max(0, view.x(timeOf(doc, seg.a)))
        const x1 = Math.min(w, view.x(timeOf(doc, seg.b)))
        g.fillStyle = cssVar('--cv-tempo-weak', 'rgba(105,210,155,0.12)')
        g.fillRect(x0, 0, x1 - x0, h)
      }
      const y = (bpm: number) => yOf(bpm, h)
      // 线下面填一层（像 Logic）
      g.beginPath()
      g.moveTo(0, h - BEAT_ZONE)
      for (let px = 0; px <= w; px += 2) g.lineTo(px, y(tempoAtTime(doc, view.t(px))))
      g.lineTo(w, h - BEAT_ZONE)
      g.closePath()
      g.fillStyle = cssVar('--cv-tempo-fill', 'rgba(105,210,155,0.1)')
      g.fill()
      g.strokeStyle = cssVar('--cv-tempo', '#69d29b')
      g.lineWidth = 1.5
      g.beginPath()
      for (let px = 0; px <= w; px += 2) {
        const bpm = tempoAtTime(doc, view.t(px))
        if (px === 0) g.moveTo(px, y(bpm))
        else g.lineTo(px, y(bpm))
      }
      g.stroke()
      if (doc.tempo.kind === 'track') {
        const beats = doc.tempo.beats
        // 速度点：点之间连直线，点上标速度
        if (nodes.length) {
          g.strokeStyle = c.ink
          g.lineWidth = 1
          g.beginPath()
          nodes.forEach((n, j) => {
            if (!isLinked(doc.tempo as TrackTempo, j, doc.beatUnit)) return
            const m = nodes[j + 1]
            g.moveTo(view.x(beats[n.i]), y(n.bpm))
            g.lineTo(view.x(beats[m.i]), y(m.bpm))
          })
          g.stroke()
          g.font = '10px -apple-system, sans-serif'
          g.textBaseline = 'middle'
          let lastLabel = -Infinity
          nodes.forEach((n, j) => {
            const x = view.x(beats[n.i])
            if (x < -8 || x > w + 8) return
            g.fillStyle = c.ink
            g.beginPath()
            g.arc(x, y(n.bpm), 3.5, 0, Math.PI * 2)
            g.fill()
            // 跳变处两个点重叠：只标右边那个
            if (nodes[j + 1]?.i === n.i) return
            if (x - lastLabel < 44) return
            lastLabel = x
            const label = n.bpm.toFixed(1)
            const ly = Math.min(h - BEAT_ZONE - 8, Math.max(8, y(n.bpm) + (y(n.bpm) < 18 ? 10 : -9)))
            g.fillStyle = cssVar('--cv-tip-bg', 'rgba(0,0,0,0.55)')
            g.fillRect(x + 4, ly - 6, g.measureText(label).width + 6, 12)
            g.fillStyle = cssVar('--cv-tip-text', '#f2f3f5')
            g.fillText(label, x + 7, ly)
          })
        }
        // 每一拍一个小竖线（小节首拍高一点），拖它修正网格
        const pxPerBeat = (60 / averageOf(doc)) * view.zoom
        if (pxPerBeat > 5) {
          beats.forEach((t, i) => {
            const x = view.x(t)
            if (x < -2 || x > w + 2) return
            const n = i - (doc.tempo.kind === 'track' ? doc.tempo.anchor : 0)
            const down = barAtBeat(doc.meters, n).inBar < 1e-6
            g.fillStyle = down ? c.ink : alpha(c.ink, 0.45)
            g.fillRect(Math.round(x) - 1, down ? h - BEAT_ZONE : h - 6, 2, down ? BEAT_ZONE : 6)
          })
        }
      }
      g.font = '10px -apple-system, sans-serif'
      g.fillStyle = c.textDim
      g.textBaseline = 'top'
      g.fillText(`${Math.round(range[1])}`, 3, 2)
      g.textBaseline = 'bottom'
      g.fillText(`${Math.round(range[0])}`, 3, h - BEAT_ZONE - 1)
    },
    [view, doc.tempo, doc.meters, doc.beatUnit, range[0], range[1], seg, sel],
  )
  const local = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top, h: r.height }
  }
  const tAt = (e: React.MouseEvent) => view.t(local(e).x)
  const inBeatZone = (e: React.MouseEvent) => local(e).y > e.currentTarget.clientHeight - BEAT_ZONE
  const selectionItems = (): MenuItem[] => [
    { label: '选区取平均速度', key: 'a', disabled: !sel, action: () => sel && averageTempoRange(s, sel.start, sel.end) },
    { label: '选区线性渐变（第一拍 → 最后一拍）', key: 'r', disabled: !sel, action: () => sel && rampTempoRange(s, sel.start, sel.end) },
    { label: '删除选区里的速度点', disabled: !sel || !nodes.length, action: () => sel && clearTempoNodes(s, sel.start, sel.end) },
    { separator: true },
    { label: '删除全部速度点', disabled: !nodes.length, action: () => clearTempoNodes(s) },
  ]
  return (
    <div
      className="lane tempo-lane"
      title="点击添加速度点，上下拖动速度点可做直线渐变（Option / Alt 点击删除）；横向拖动选择一段，再取平均或渐变；纵向拖动空白处修改一段的速度（Option / Alt 修改整首）。底部的白色竖线为拍点：拖动可修正网格，双击添加一拍"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const key = `tempo-${Date.now()}`
        const t = tAt(e)
        if (doc.tempo.kind === 'track' && inBeatZone(e)) {
          const i = nearestBeat(doc, view, t)
          if (i < 0) return
          if (e.altKey) deleteBeat(s, i)
          else drag.current = { kind: 'beat', index: i, key }
          return
        }
        const at = local(e)
        const j = nodeIndexAt(doc, view, yOf, at.x, at.y, at.h)
        if (j >= 0 && doc.tempo.kind === 'track') {
          if (e.altKey) {
            deleteTempoNode(s, j)
            return
          }
          const n = nodes[j]
          drag.current = { kind: 'node', base: doc.tempo, j, bpm0: n.bpm, y: e.clientY, key, warned: false }
          setSeg({ a: 0, b: 0, bpm: n.bpm, x: at.x, lo: autoRange[0], hi: autoRange[1] })
          return
        }
        drag.current = { kind: 'pending', x: e.clientX, y: e.clientY, t, alt: e.altKey }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        if (d.kind === 'beat') {
          moveBeat(s, d.index, tAt(e), d.key)
          return
        }
        if (d.kind === 'pending') {
          const dx = e.clientX - d.x
          const dy = e.clientY - d.y
          if (Math.hypot(dx, dy) < 4) return
          if (Math.abs(dx) > Math.abs(dy)) {
            const start = snapBeat(doc.meters, beatOf(doc, d.t), ui.snap === 'off' ? 'beat' : ui.snap)
            drag.current = { kind: 'select', start }
          } else {
            const [a, b] = segmentRangeAt(doc, sel, d.t, d.alt)
            const bpm0 = tempoAtTime(doc, d.t)
            drag.current = { kind: 'tempo', base: doc.tempo, a, b, bpm0, y: d.y, key: `tempo-${Date.now()}` }
            setSeg({ a, b, bpm: bpm0, x: local(e).x, lo: autoRange[0], hi: autoRange[1] })
          }
          return
        }
        if (d.kind === 'select') {
          const snap = ui.snap === 'off' ? 'beat' : ui.snap
          const here = snapBeat(doc.meters, beatOf(doc, tAt(e)), snap)
          const [a, b] = here >= d.start ? [d.start, Math.max(here, d.start + 1)] : [here, d.start]
          setUi({ range: { start: a, end: b, trackIds: [] }, selected: [] })
          return
        }
        if (d.kind === 'node') {
          const bpm = Math.round(Math.min(300, Math.max(20, d.bpm0 + (d.y - e.clientY) * 0.2)) * 10) / 10
          if (moveTempoNode(s, d.base, d.j, bpm, d.key)) setSeg((x) => (x ? { ...x, bpm } : x))
          else if (!d.warned) {
            d.warned = true
            s.setStatus({ text: '请再添加一个速度点：两个点之间才能做直线渐变' })
          }
          return
        }
        const bpm = Math.min(300, Math.max(20, d.bpm0 + (d.y - e.clientY) * 0.2))
        scaleTempoRange(s, d.base, d.a, d.b, bpm / d.bpm0, d.key)
        setSeg((x) => (x ? { ...x, bpm } : x))
      }}
      onPointerUp={() => {
        const d = drag.current
        drag.current = null
        setSeg(null)
        // 只是点了一下：有选区就取消选区，否则加一个速度点
        if (d?.kind === 'pending') {
          if (sel) setUi({ range: null })
          else if (!d.alt) addTempoNode(s, d.t)
        }
      }}
      onDoubleClick={(e) => {
        if (doc.tempo.kind === 'track' && inBeatZone(e)) insertBeat(s, tAt(e))
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY, items: selectionItems() })
      }}
    >
      <canvas ref={ref} />
      {seg && (
        <span className="tempo-readout mono" style={{ left: seg.x + 8 }}>
          {seg.bpm.toFixed(1)} BPM{seg.a < -1e8 ? '（整首）' : ''}
        </span>
      )}
      {sel && !seg && (
        <div className="tempo-sel-tools" style={{ left: Math.max(4, Math.min(view.width - 150, view.x(timeOf(doc, sel.start)) + 4)) }}>
          <button onPointerDown={(e) => e.stopPropagation()} onClick={() => averageTempoRange(s, sel.start, sel.end)} title="将选区内的速度统一为平均速度（总时长不变）">
            取平均
          </button>
          <button onPointerDown={(e) => e.stopPropagation()} onClick={() => rampTempoRange(s, sel.start, sel.end)} title="从选区第一拍的速度直线渐变到最后一拍的速度">
            渐变
          </button>
        </div>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}

const averageOf = (doc: Session['doc']) => (doc.tempo.kind === 'fixed' ? doc.tempo.bpm : doc.tempo.average)
