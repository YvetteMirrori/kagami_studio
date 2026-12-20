/**
 * 音轨泳道：片段的绘制（底色、名字条、波形、Flex 标记）和编辑手势
 * （移动 / 复制 / 修剪 / 框选 / 剪刀 / 胶水 / 橡皮擦）。
 *
 * 命中测试、跨轨预览状态在 ./interaction 里；这里只负责画和接手势。
 */
import { useMemo, useRef, useState } from 'react'
import { activeMarkers, addMarker, dstToSrc, moveMarker, removeMarker } from '../../audio/flex'
import { envelopeOf } from '../../audio/lanes'
import { beatOf, snapBeat, snapCeil, snapFloor, timeOf } from '../../daw/grid'
import { finalOf, isFollowing, localOf } from '../../daw/follow'
import { joinRegions, moveRegions, splitRegionAt, trimRegion } from '../../daw/ops'
import { placement } from '../../daw/regions'
import { useSession } from '../../daw/sessionContext'
import type { Region, Track } from '../../daw/types'
import { alpha, clipFill, useCanvas } from '../canvas'
import type { MenuItem } from '../ContextMenu'
import { cssVar } from '../theme'
import {
  findRegion,
  hitRegion,
  neighboursOf,
  setBand,
  setGlobalPreview,
  useBand,
  useMovePreview,
  type Drag,
} from './interaction'
import { ROW_H, cv, cvInk, drawGrid, roundRect, type View } from './shared'

export function TrackLane({
  track,
  row,
  view,
  onMenu,
}: {
  track: Track
  row: number
  view: View
  onMenu: (e: React.MouseEvent, extra?: MenuItem[]) => void
}) {
  const s = useSession()
  const { doc, ui, setUi } = s
  const drag = useRef<Drag | null>(null)
  const selected = useMemo(() => new Set(ui.selected), [ui.selected])

  // 别的轨拖过来的片段也要画（移动预览是按片段 id 记在全局的）
  const movePreview = useMovePreview()
  const band = useBand()

  const ref = useCanvas(
    (g, w, h) => {
      const c = cv()
      // 相邻行交替深浅，方便看一条轨延伸到哪
      g.fillStyle = row % 2 ? c.laneAlt : c.lane
      g.fillRect(0, 0, w, h)
      drawGrid(g, s, view, h)
      // 选区
      if (ui.range && ui.range.trackIds.includes(track.id)) {
        const x0 = view.x(timeOf(doc, ui.range.start))
        const x1 = view.x(timeOf(doc, ui.range.end))
        g.fillStyle = cssVar('--cv-sel-weak', 'rgba(143,116,255,0.18)')
        g.fillRect(x0, 0, x1 - x0, h)
        g.fillStyle = cssVar('--cv-sel', 'rgba(143,116,255,0.8)')
        g.fillRect(x0, 0, 1, h)
        g.fillRect(x1, 0, 1, h)
      }
      const drawRegion = (r: Region, ghost: boolean) => {
        const p = placement(s.ctx, r)
        const x0 = view.x(p.t0)
        const x1 = view.x(p.t1)
        if (x1 < 0 || x0 > w) return
        const sel = selected.has(r.id)
        const color = track.color
        const top = 2
        const hh = h - 4
        g.globalAlpha = ghost ? 0.55 : track.mute ? 0.45 : 1
        // 用 clipFill 而不是直接 alpha：深色主题下青/蓝/紫这类颜色在 0.32 透明度
        // 时和泳道背景的对比度只有 1.5~1.7，糊成一片。clipFill 会按对比度自动
        // 把透明度提上去（最多 0.62），浅色主题本来就够，不受影响。
        g.fillStyle = clipFill(color, cssVar('--cv-lane', '#202125'), sel ? 0.55 : 0.32)
        roundRect(g, x0 + 0.5, top, Math.max(2, x1 - x0 - 1), hh, 4)
        g.fill()
        g.strokeStyle = sel ? cvInk() : alpha(color, 0.9)
        g.lineWidth = sel ? 1.5 : 1
        g.stroke()
        // 名字条
        g.fillStyle = alpha(color, sel ? 0.95 : 0.75)
        g.save()
        roundRect(g, x0 + 0.5, top, Math.max(2, x1 - x0 - 1), hh, 4)
        g.clip()
        g.fillRect(x0, top, x1 - x0, 13)
        g.fillStyle = cssVar('--cv-clip-text', '#101114')
        g.font = '600 10px -apple-system, sans-serif'
        g.textBaseline = 'middle'
        const src = doc.sources[r.sourceId]
        g.fillText(src?.stem ? track.name : (src?.name.replace(/\.[^.]+$/, '') ?? ''), Math.max(x0, 0) + 4, top + 7)
        if (isFollowing(doc.groups[src?.groupId ?? '']) && x1 - x0 > 90) {
          g.textAlign = 'right'
          g.fillText('Flex · 跟随速度', Math.min(x1, w) - 5, top + 7)
          g.textAlign = 'left'
        }
        // 波形
        // 波形用原始音频画：Flex 时每个像素按时间映射换回原始位置（不用预先渲染）
        const audio = s.buffers.get(r.sourceId)
        const env = audio ? envelopeOf(audio) : { peaks: new Float32Array(2), duration: 1 }
        const wpts = s.pointsOf(src?.groupId ?? '')
        const mid = top + 13 + (hh - 13) / 2
        const amp = (hh - 15) / 2
        g.fillStyle = alpha(cvInk(), 0.62)
        const pairs = env.peaks.length / 2
        const perSec = pairs / Math.max(1e-6, env.duration)
        const a = Math.max(0, Math.floor(x0))
        const b = Math.min(w, Math.ceil(x1))
        for (let px = a; px < b; px++) {
          const o = p.o0 + (view.t(px) - p.t0)
          const o2 = o + 1 / view.zoom
          const s1 = wpts ? dstToSrc(wpts, o) : o
          const s2 = wpts ? dstToSrc(wpts, o2) : o2
          const i0 = Math.max(0, Math.floor(s1 * perSec))
          const i1 = Math.min(pairs, Math.max(i0 + 1, Math.floor(s2 * perSec)))
          let hi = 0
          let lo = 0
          for (let i = i0; i < i1; i++) {
            if (env.peaks[2 * i] > hi) hi = env.peaks[2 * i]
            if (env.peaks[2 * i + 1] < lo) lo = env.peaks[2 * i + 1]
          }
          const y0 = mid - hi * amp
          const y1 = mid - lo * amp
          g.fillRect(px, y0, 1, Math.max(1, y1 - y0))
        }
        // Flex 标记
        const group = doc.groups[src?.groupId ?? '']
        if (ui.flexView && group?.flexOn && group.flex) {
          const pts = s.pointsOf(group.id)
          for (const m of activeMarkers(group.flex)) {
            if (m.src < r.srcStart || m.src > r.srcEnd) continue
            const x = view.x(p.t0 + (pts ? finalOf(doc, group, m.dst) : m.src) - p.o0)
            const moved = Math.abs(m.dst - m.src) > 1e-4
            g.fillStyle = moved ? cssVar('--cv-flex', '#f39a3c') : cssVar('--cv-flex-weak', 'rgba(243,154,60,0.55)')
            g.fillRect(Math.round(x), top + 13, moved ? 2 : 1, hh - 13)
          }
        }
        g.restore()
        g.globalAlpha = 1
      }
      for (const r of track.regions) {
        const hidden = movePreview.ids.includes(r.id) && !movePreview.copy
        if (!hidden) drawRegion(r, false)
      }
      // 橡皮筋框选
      if (band && row >= band.r0 && row <= band.r1) {
        const xa = view.x(timeOf(doc, band.a))
        const xb = view.x(timeOf(doc, band.b))
        g.fillStyle = alpha(cvInk(), 0.08)
        g.fillRect(xa, 0, xb - xa, h)
        g.strokeStyle = alpha(cvInk(), 0.6)
        g.setLineDash([3, 3])
        g.strokeRect(xa + 0.5, 0.5, xb - xa - 1, h - 1)
        g.setLineDash([])
      }
      // 拖动中的片段（可能来自别的轨）
      if (movePreview.ids.length) {
        for (const t of doc.tracks) {
          const ti = doc.tracks.indexOf(t)
          for (const r of t.regions) {
            if (!movePreview.ids.includes(r.id)) continue
            const to = Math.min(doc.tracks.length - 1, Math.max(0, ti + movePreview.rows))
            if (to === row) drawRegion({ ...r, start: r.start + movePreview.delta }, true)
          }
        }
      }
    },
    [view, track, doc, s.ctx, ui.range, selected, ui.flexView, movePreview, band, s.buffers, s.pointsOf],
  )

  const pos = (e: React.PointerEvent | React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - rect.left
    return { px, t: view.t(px), beat: beatOf(doc, view.t(px)) }
  }

  /** 鼠标下的片段，以及是不是在左右边缘 / Flex 标记上 */
  const hit = (px: number) =>
    hitRegion({ track, px, view, ctx: s.ctx, doc, flexView: ui.flexView, pointsOf: s.pointsOf })

  const [cursor, setCursor] = useState('default')

  return (
    <div
      className="lane track-lane"
      style={{ cursor }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const { px, beat } = pos(e)
        const h = hit(px)
        setUi({ currentTrack: track.id })
        if (ui.tool === 'scissors') {
          if (h) splitRegionAt(s, h.r.id, snapBeat(doc.meters, beat, ui.snap))
          return
        }
        if (ui.tool === 'eraser') {
          if (h) s.dispatch({ type: 'tracks', tracks: doc.tracks.map((t) => ({ ...t, regions: t.regions.filter((r) => r.id !== h.r.id) })) })
          return
        }
        if (ui.tool === 'glue') {
          if (h) joinRegions(s, [...new Set([...ui.selected, h.r.id, ...neighboursOf(track, s.ctx, h.r)])])
          return
        }
        // 选取框工具，或按住 Ctrl 拖：按小节 / 拍选范围（Logic 的 Marquee）
        if (ui.tool === 'marquee' || e.metaKey) {
          setUi({ selected: [], range: null })
          drag.current = { kind: 'range', startBeat: beat, startRow: row }
          return
        }
        if (h?.marker !== null && h?.marker !== undefined && h.group) {
          if (e.altKey) {
            const flex = removeMarker(h.group.flex!, h.marker)
            s.dispatch({ type: 'group', id: h.group.id, patch: { flex } })
            return
          }
          drag.current = { kind: 'flex', groupId: h.group.id, markerId: h.marker, t0: h.p.t0, o0: h.p.o0, key: `flex-${Date.now()}` }
          return
        }
        if (h?.edge) {
          drag.current = { kind: 'trim', id: h.r.id, side: h.edge, key: `trim-${Date.now()}` }
          return
        }
        if (h) {
          const ids = e.shiftKey ? (selected.has(h.r.id) ? ui.selected.filter((x) => x !== h.r.id) : [...ui.selected, h.r.id]) : selected.has(h.r.id) ? ui.selected : [h.r.id]
          setUi({ selected: ids, range: null })
          drag.current = { kind: 'move', ids, startBeat: beat, startRow: row, delta: 0, rows: 0, copy: e.altKey, moved: false }
          return
        }
        // 空白处：橡皮筋框选片段（按住 Shift 加选）
        const base = e.shiftKey ? ui.selected : []
        setUi({ selected: base, range: null })
        drag.current = { kind: 'band', startBeat: beat, startRow: row, base }
      }}
      onPointerMove={(e) => {
        const { px, beat, t } = pos(e)
        const d = drag.current
        if (!d) {
          if (ui.tool !== 'pointer') {
            setCursor({ marquee: 'crosshair', scissors: 'crosshair', glue: 'copy', eraser: 'cell', pointer: 'default' }[ui.tool])
            return
          }
          const h = hit(px)
          setCursor(e.metaKey ? 'crosshair' : h?.marker != null ? 'ew-resize' : h?.edge ? 'col-resize' : h ? 'grab' : 'default')
          return
        }
        const rows = Math.round((e.clientY - e.currentTarget.getBoundingClientRect().top - ROW_H / 2) / ROW_H)
        if (d.kind === 'move') {
          // 让被点住的片段开头吸附到网格
          const first = track.regions.find((r) => d.ids.includes(r.id)) ?? findRegion(doc, d.ids[0])
          const base = first?.start ?? d.startBeat
          const target = snapBeat(doc.meters, base + (beat - d.startBeat), ui.snap)
          d.delta = target - base
          d.rows = rows
          d.copy = e.altKey
          d.moved = d.moved || Math.abs(beat - d.startBeat) > 0.02 || rows !== 0
          setGlobalPreview({ ids: d.ids, delta: d.delta, rows, copy: d.copy })
        } else if (d.kind === 'range') {
          const a = Math.min(d.startBeat, beat)
          const z = Math.max(d.startBeat, beat)
          const snap = ui.snap
          const start = snapFloor(doc.meters, a, snap)
          const end = snapCeil(doc.meters, z, snap)
          const r0 = Math.max(0, Math.min(row, row + rows))
          const r1 = Math.min(doc.tracks.length - 1, Math.max(row, row + rows))
          setUi({ range: { start, end: Math.max(end, start + 0.25), trackIds: doc.tracks.slice(r0, r1 + 1).map((x) => x.id) } })
        } else if (d.kind === 'band') {
          const a = Math.min(d.startBeat, beat)
          const b = Math.max(d.startBeat, beat)
          const r0 = Math.max(0, Math.min(row, row + rows))
          const r1 = Math.min(doc.tracks.length - 1, Math.max(row, row + rows))
          setBand({ a, b, r0, r1 })
          const hitIds = doc.tracks.slice(r0, r1 + 1).flatMap((t) =>
            t.regions.filter((r) => {
              const p = placement(s.ctx, r)
              return p.b1 > a && p.b0 < b
            }).map((r) => r.id),
          )
          setUi({ selected: [...new Set([...d.base, ...hitIds])] })
        } else if (d.kind === 'trim') {
          trimRegion(s, d.id, d.side, snapBeat(doc.meters, beat, ui.snap), d.key)
        } else if (d.kind === 'flex') {
          const g = doc.groups[d.groupId]
          if (!g?.flex) return
          // 拖到的时间线位置 → 本地位置（跟随速度时经过锚点换算）；跟随保持打开
          const flex = moveMarker(g.flex, d.markerId, localOf(doc, g, d.o0 + (t - d.t0)))
          s.dispatch({ type: 'group', id: d.groupId, patch: { flex }, coalesce: d.key })
        }
      }}
      onPointerUp={() => {
        const d = drag.current
        drag.current = null
        if (d?.kind === 'move') {
          setGlobalPreview({ ids: [], delta: 0, rows: 0, copy: false })
          if (d.moved && (Math.abs(d.delta) > 1e-6 || d.rows !== 0)) moveRegions(s, d.ids, d.delta, d.rows, d.copy)
        } else if (d?.kind === 'range') {
          if (ui.range && ui.range.end - ui.range.start <= 0.26) setUi({ range: null })
        } else if (d?.kind === 'band') {
          setBand(null)
        }
      }}
      onDoubleClick={(e) => {
        const { px, t } = pos(e)
        const h = hit(px)
        if (!h || !h.group) return
        // Logic：双击片段打开编辑器；Flex 视图里双击加标记
        if (!ui.flexView) {
          setUi({ editor: 'flex', editorOpen: true })
          return
        }
        const g = h.group
        const dur = doc.sources[g.fileSourceId]?.duration ?? 0
        const flex = addMarker(g.flex ?? { markers: [], threshold: 0.2 }, localOf(doc, g, h.p.o0 + (t - h.p.t0)), dur)
        s.dispatch({ type: 'group', id: g.id, patch: { flex, flexOn: true } })
      }}
      onContextMenu={(e) => {
        e.stopPropagation()
        const { px } = pos(e)
        const h = hit(px)
        if (h && !selected.has(h.r.id)) setUi({ selected: [h.r.id], range: null })
        onMenu(e)
      }}
    >
      <canvas ref={ref} />
    </div>
  )
}
