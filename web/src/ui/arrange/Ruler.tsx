/**
 * 标尺：小节数字、循环范围、顶部的段落标记带，以及播放线。
 * 顶部标记带点标记跳转，空白处与下方点击 / 拖动移动播放头；中间拖动设置循环。
 */
import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { engine } from '../../audio/engine'
import { barAtBeat, beatOf, snapCeil, snapFloor, timeOf } from '../../daw/grid'
import { useSession } from '../../daw/sessionContext'
import { useCanvas } from '../canvas'
import { cssVar } from '../theme'
import { HEAD_W, cv, drawGrid, type View } from './shared'

/** 顶部的标记带高度；下面的循环 / 小节数字整体往下让出这一条 */
const MARK_H = 14

export function Ruler({ view }: { view: View }) {
  const s = useSession()
  const { doc, ui, setUi } = s
  const drag = useRef<{ kind: 'cycle' | 'seek'; start: number } | null>(null)
  const ref = useCanvas(
    (g, w, h) => {
      const c = cv()
      g.fillStyle = c.ruler
      g.fillRect(0, 0, w, h)
      // 循环范围（让出顶部标记带）
      if (ui.cycle) {
        const x0 = view.x(timeOf(doc, ui.cycle.start))
        const x1 = view.x(timeOf(doc, ui.cycle.end))
        g.fillStyle = ui.cycleOn ? cssVar('--cv-cycle', '#e2b93b') : cssVar('--cv-cycle-weak', 'rgba(226,185,59,0.25)')
        g.fillRect(x0, MARK_H + 1, x1 - x0, 11)
      }
      const { bars, every } = drawGrid(g, s, view, h, 'rgba(0,0,0,0)', 'rgba(0,0,0,0)')
      g.font = '10px -apple-system, sans-serif'
      g.textBaseline = 'middle'
      for (const b of bars) {
        const x = Math.round(view.x(b.time)) + 0.5
        if (b.bar % every !== 0) {
          g.fillStyle = c.grid
          g.fillRect(x, h - 5, 1, 5)
          continue
        }
        g.fillStyle = c.textDim
        g.fillRect(x, h - 11, 1, 11)
        g.fillStyle = b.bar < 0 ? c.textDim : c.text
        g.fillText(String(b.bar + 1), x + 3, h - 7)
      }
      /*
       * 顶部标记带：每个标记一条竖线 + 一个名字。
       * 标尺是小节数字（"在哪"），标记带是段落（"这是哪一段"），
       * 两件事分开画，扫一眼就知道自己在歌的什么位置。
       */
      if (doc.markers.length) {
        const marker = cssVar('--cv-marker', '#38bdf8')
        g.font = '600 9px -apple-system, sans-serif'
        for (const m of doc.markers) {
          const x = Math.round(view.x(timeOf(doc, m.beat)))
          if (x < -80 || x > w + 80) continue
          g.fillStyle = marker
          g.fillRect(x, 0, 2, MARK_H)
          const tw = g.measureText(m.name).width
          if (tw > 8) {
            g.fillStyle = marker
            g.globalAlpha = 0.18
            g.fillRect(x + 2, 1, tw + 6, MARK_H - 2)
            g.globalAlpha = 1
            g.fillText(m.name, x + 5, MARK_H / 2)
          }
        }
      }
      g.fillStyle = c.line
      g.fillRect(0, h - 1, w, 1)
    },
    [view, doc.tempo, doc.meters, doc.beatUnit, ui.cycle, ui.cycleOn, doc.markers],
  )
  const beatAtPx = (e: React.PointerEvent) => beatOf(doc, view.t(e.clientX - e.currentTarget.getBoundingClientRect().left))
  const snap = ui.snap === 'off' ? 'beat' : ui.snap
  return (
    <div
      className="lane ruler"
      title="顶部：点击标记跳转到对应段落（可拖动移动）；中间：拖动设置循环；下方：点击或拖动移动播放头"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        const y = e.clientY - e.currentTarget.getBoundingClientRect().top
        const b = beatAtPx(e)
        if (y < MARK_H) {
          // 点到哪个标记就跳到哪；顺带把它设为「当前」
          const hit = doc.markers.find((m) => Math.abs(view.x(timeOf(doc, m.beat)) - (e.clientX - e.currentTarget.getBoundingClientRect().left)) < 40)
          if (hit) {
            setUi({ currentMarker: hit.id })
            engine.seek(Math.max(0, timeOf(doc, hit.beat)))
            return
          }
          // 标记带空白处（包括播放头顶部的三角）也允许拖动播放头
        } else if (y < MARK_H + 13) {
          const start = snapFloor(doc.meters, b, snap === 'bar' ? 'bar' : snap)
          drag.current = { kind: 'cycle', start }
          return
        }
        drag.current = { kind: 'seek', start: b }
        engine.seek(Math.max(0, timeOf(doc, b)))
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const b = beatAtPx(e)
        if (d.kind === 'seek') engine.seek(Math.max(0, timeOf(doc, b)))
        else {
          const a = Math.min(d.start, b)
          const z = Math.max(d.start, b)
          const start = snapFloor(doc.meters, a, snap)
          const end = Math.max(snapCeil(doc.meters, z, snap), start + (snap === 'bar' ? barAtBeat(doc.meters, start).beatsPerBar : 1))
          setUi({ cycle: { start, end }, cycleOn: true })
        }
      }}
      onPointerUp={(e) => {
        const d = drag.current
        drag.current = null
        if (d?.kind === 'cycle' && Math.abs(beatAtPx(e) - d.start) < 0.05) setUi((u) => ({ cycleOn: !u.cycleOn && !!u.cycle }))
      }}
    >
      <canvas ref={ref} />
    </div>
  )
}

/**
 * 播放线：每帧直接改样式，不触发重渲染；播放到右边缘时翻页（Logic 的 Catch）。
 * 放在标尺这边，是因为它的横向坐标和标尺共用同一个 View。
 * 节点必须留在编排区的根下面（绝对定位是按整个编排区算的），所以它自己带一个 div。
 */
export function Playhead({
  viewRef,
  playing,
  setScrollT,
}: {
  viewRef: RefObject<View>
  playing: boolean
  setScrollT: Dispatch<SetStateAction<number>>
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const v = viewRef.current
      const t = engine.heardSeconds
      const px = v.x(t)
      if (ref.current) {
        ref.current.style.transform = `translateX(${HEAD_W + px}px)`
        ref.current.style.display = px < 0 || px > v.width ? 'none' : 'block'
      }
      if (engine.playing && (px > v.width - 24 || px < 0)) setScrollT(t - 8 / v.zoom)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, viewRef, setScrollT])
  return <div className="playhead" ref={ref} />
}
