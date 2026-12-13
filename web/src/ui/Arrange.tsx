/**
 * 编排区：标尺（循环范围）、和弦轨、速度轨、拍号轨，下面是音轨和片段。
 * 横轴是时间（秒），小节线按项目速度和拍号画；所有编辑按吸附设置对齐到小节 / 拍。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { activeMarkers, addMarker, dstToSrc, moveMarker, removeMarker } from '../audio/flex'
import { engine, usePlaying } from '../audio/engine'
import { envelopeOf } from '../audio/lanes'
import { barAtBeat, barStart, barsInRange, beatOf, snapBeat, snapCeil, snapFloor, tempoAtTime, timeOf } from '../daw/grid'
import {
  copySelection,
  cutSelection,
  deleteBeat,
  deleteSelection,
  duplicateSelection,
  insertBeat,
  moveBeat,
  scaleTempoRange,
  addTempoNode,
  averageTempoRange,
  clearTempoNodes,
  deleteTempoNode,
  moveTempoNode,
  rampTempoRange,
  moveRegions,
  pasteAt,
  removeMeterAt,
  setMeterAt,
  splitAt,
  splitRange,
  splitRegionAt,
  joinRegions,
  trimRegion,
} from '../daw/ops'
import { hasRuby, langOf, lyricBlocks, setLyric } from '../daw/lyrics'
import { placement } from '../daw/regions'
import { useSession, type Session } from '../daw/sessionContext'
import { finalOf, isFollowing, localOf } from '../daw/follow'
import type { TempoModel } from '../audio/tempoModel'
import { isLinked, type TrackTempo } from '../daw/tempoNodes'
import type { Region, Track } from '../daw/types'
import MascotStage from '../mascots/MascotStage'
import { alpha, clipFill, useCanvas, useSize } from './canvas'
import { cssVar } from './theme'
import { drawLyric } from './lyricText'
import ContextMenu, { type MenuItem } from './ContextMenu'
import { sc, useKeyPlatform } from './keys'
import { chordName, parseChord, transposeChord } from './music'
import TrackHeader from './TrackHeader'
import { InlineHelp } from './editors/SectionHeading'

export const HEAD_W = 210
const ROW_H = 66
const EDGE = 6

interface View {
  scrollT: number
  zoom: number
  width: number
  x: (t: number) => number
  t: (px: number) => number
}

type Drag =
  | { kind: 'move'; ids: string[]; startBeat: number; startRow: number; delta: number; rows: number; copy: boolean; moved: boolean }
  | { kind: 'range'; startBeat: number; startRow: number }
  | { kind: 'band'; startBeat: number; startRow: number; base: string[] }
  | { kind: 'trim'; id: string; side: 'left' | 'right'; key: string }
  | { kind: 'flex'; groupId: string; markerId: number; t0: number; o0: number; key: string }

export default function Arrange() {
  // 订阅快捷键平台设置：变更时重渲染，sc() 的文案才会跟着更新
  useKeyPlatform()
  const s = useSession()
  const { doc, ui, setUi } = s
  const lanesRef = useRef<HTMLDivElement>(null)
  const { width } = useSize(lanesRef)
  const laneW = Math.max(0, width - HEAD_W)
  const [scrollT, setScrollT] = useState(-0.5)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const zoom = ui.zoom
  const view: View = useMemo(
    () => ({ scrollT, zoom, width: laneW, x: (t) => (t - scrollT) * zoom, t: (px) => scrollT + px / zoom }),
    [scrollT, zoom, laneW],
  )

  const projectLen = useMemo(() => {
    let end = 30
    for (const t of doc.tracks) for (const r of t.regions) end = Math.max(end, placement(s.ctx, r).t1)
    return end
  }, [doc.tracks, s.ctx])

  // —— 播放线：每帧直接改样式，不触发重渲染；播放到右边缘时翻页（Logic 的 Catch）——
  const playheadRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef(view)
  useLayoutEffect(() => {
    viewRef.current = view
  })
  const playing = usePlaying()
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const v = viewRef.current
      const t = engine.heardSeconds
      const px = v.x(t)
      if (playheadRef.current) {
        playheadRef.current.style.transform = `translateX(${HEAD_W + px}px)`
        playheadRef.current.style.display = px < 0 || px > v.width ? 'none' : 'block'
      }
      if (engine.playing && (px > v.width - 24 || px < 0)) setScrollT(t - 8 / v.zoom)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  // —— 滚轮：Ctrl 缩放（以鼠标为中心）；横向滚动；竖向交给音轨区 ——
  useEffect(() => {
    const el = lanesRef.current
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
  }, [setUi])

  // 横向滚动条
  const scrollbarRef = useRef<HTMLDivElement>(null)
  const scrollingRef = useRef(false)
  useLayoutEffect(() => {
    const el = scrollbarRef.current
    if (!el || scrollingRef.current) return
    el.scrollLeft = Math.max(0, (scrollT + 2) * zoom)
  }, [scrollT, zoom])

  const openMenuAt = (x: number, y: number, extra: MenuItem[] = []) => {
    const at = snapBeat(doc.meters, beatOf(doc, engine.seconds), ui.snap)
    const hasSel = ui.selected.length > 0 || (!!ui.range && ui.range.end > ui.range.start)
    setMenu({
      x,
      y,
      items: [
        ...extra,
        { label: '剪切', shortcut: sc('mod+x'), disabled: !hasSel, action: () => cutSelection(s) },
        { label: '拷贝', shortcut: sc('mod+c'), disabled: !hasSel, action: () => void copySelection(s) },
        { label: '粘贴到播放头', shortcut: sc('mod+v'), disabled: !s.clipboard, action: () => pasteAt(s, at) },
        { label: '插入粘贴（后面的内容后移）', shortcut: sc('mod+shift+v'), disabled: !s.clipboard, action: () => pasteAt(s, at, true) },
        { label: '删除', shortcut: sc('backspace'), disabled: !hasSel, action: () => deleteSelection(s) },
        { label: '删除并前移（波纹删除）', shortcut: sc('shift+backspace'), disabled: !ui.range, action: () => deleteSelection(s, true) },
        { label: '重复', shortcut: sc('mod+d'), disabled: !hasSel, action: () => duplicateSelection(s) },
        { separator: true },
        { label: '在播放头处切开', shortcut: sc('mod+t'), action: () => splitAt(s, at) },
        { label: '按选区两端切开', disabled: !ui.range, action: () => splitRange(s) },
        { label: '把选区设为循环', disabled: !ui.range, action: () => ui.range && setUi({ cycle: { start: ui.range.start, end: ui.range.end }, cycleOn: true }) },
      ],
    })
  }

  /*
   * 触摸手势的 useEffect 是「挂载时绑一次」的，但 openMenuAt 会读 doc / ui / s。
   * 直接把它写进依赖数组会导致每次渲染都重新绑事件（很贵）。
   * 用 ref 存最新版本，effect 里通过 ref 调用 —— 既能拿到最新状态，又不用重绑。
   */
  const openMenuAtRef = useRef(openMenuAt)
  // 在 effect 里更新，而不是渲染期间直接赋值：渲染期写 ref 在并发渲染 / 严格模式下
  // 会被重复执行，可能读到半成品（oxlint 的 react(refs) 就是在说这个）。
  // 不写依赖数组 = 每次渲染后同步一次，正好是「最新版本」语义。
  useEffect(() => {
    openMenuAtRef.current = openMenuAt
  })

  const openMenu = (e: React.MouseEvent, extra: MenuItem[] = []) => {
    e.preventDefault()
    openMenuAt(e.clientX, e.clientY, extra)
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
  useEffect(() => {
    const el = lanesRef.current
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
  }, [setUi])

  return (
    <div className="arrange" ref={lanesRef}>
      <div className="arr-row ruler-row">
        <div className="arr-head corner">
          <span className="muted">{doc.tracks.length} 条轨</span>
        </div>
        <Ruler view={view} />
      </div>
      {ui.globalTracks && (
        <>
      <div className="arr-row global chord-row">
        <div className="arr-head global-head">和弦</div>
        <ChordLane view={view} />
      </div>
      <div className="arr-row global lyrics-row">
        <div className="arr-head global-head">歌词</div>
        <LyricsLane view={view} />
      </div>
      <div className="arr-row global tempo-row">
        <div className="arr-head global-head">
          速度
          <span className="muted">{doc.tempo.kind === 'track' ? '跟随片段' : '固定'}</span>
        </div>
        <TempoLane view={view} />
      </div>
      <div className="arr-row global sig-row">
        <div className="arr-head global-head">拍号</div>
        <SignatureLane view={view} />
      </div>
        </>
      )}
      <div className="tracks" onContextMenu={(e) => openMenu(e)}>
        {doc.tracks.map((t, i) => (
          <div className={`arr-row track-row ${ui.currentTrack === t.id ? 'current' : ''}`} key={t.id} style={{ height: ROW_H }}>
            <TrackHeader track={t} index={i} />
            <TrackLane track={t} row={i} view={view} onMenu={openMenu} />
          </div>
        ))}
        {doc.tracks.length === 0 && (
          <div className="empty-hint">
            把音频拖进窗口，或用「文件 → 导入音频」
            <InlineHelp helpId="arrange.empty" />
          </div>
        )}
        <div className="stage">
          <div className="arr-head stage-head" />
          <MascotStage on={ui.mascots} />
        </div>
      </div>
      <div className="arr-row hscroll-row">
        <div className="arr-head" />
        <div
          className="hscroll"
          ref={scrollbarRef}
          onScroll={(e) => {
            scrollingRef.current = true
            setScrollT(e.currentTarget.scrollLeft / zoom - 2)
            requestAnimationFrame(() => (scrollingRef.current = false))
          }}
        >
          <div style={{ width: (projectLen + 60) * zoom + laneW, height: 1 }} />
        </div>
      </div>
      <div className="playhead" ref={playheadRef} />
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}

/* ============================== 标尺 ============================== */

/**
 * canvas 的配色。
 *
 * 绘制发生在 <canvas> 上，CSS 变量管不到，所以每次绘制时主动从 CSS 变量读一遍。
 * 主题切换时 useCanvas 会把 theme 当依赖重画，于是这里读到的自然就是新的一套颜色。
 */
function cv() {
  return {
    lane: cssVar('--cv-lane', '#202125'),
    laneAlt: cssVar('--cv-lane-alt', '#1d1e22'),
    ruler: cssVar('--cv-ruler', '#26272c'),
    grid: cssVar('--cv-grid', 'rgba(255,255,255,0.10)'),
    gridWeak: cssVar('--cv-grid-weak', 'rgba(255,255,255,0.04)'),
    text: cssVar('--cv-text', '#c9cad0'),
    textDim: cssVar('--cv-text-dim', '#6f7178'),
    line: cssVar('--cv-line', 'rgba(255,255,255,0.08)'),
    ink: cssVar('--cv-ink', '#ffffff'),
    // 和弦 / 歌词文字在两种主题下要用不同的深浅，否则浅底上看不清
    chordText: cssVar('--cv-chord-text', '#e8e2ff'),
    lyricsText: cssVar('--cv-lyrics-text', '#f6e3e8'),
  }
}

/** 只取「墨色」：波形、选中描边这些需要和背景反差的线条用 */
function cvInk() {
  return cssVar('--cv-ink', '#ffffff')
}

function drawGrid(g: CanvasRenderingContext2D, s: Session, v: View, h: number, strong?: string, weak?: string) {
  const c = cv()
  const strongLine = strong ?? c.grid
  const weakLine = weak ?? c.gridWeak
  const { doc } = s
  const bars = barsInRange(doc, v.t(0), v.t(v.width))
  const barPx = bars.length > 1 ? v.x(bars[1].time) - v.x(bars[0].time) : 999
  const every = barPx < 14 ? 8 : barPx < 28 ? 4 : barPx < 50 ? 2 : 1
  for (const b of bars) {
    const x = Math.round(v.x(b.time)) + 0.5
    if (b.bar % every === 0) {
      g.fillStyle = strongLine
      g.fillRect(x, 0, 1, h)
    }
    if (barPx > 60) {
      const per = barAtBeat(doc.meters, b.beat).beatsPerBar
      for (let k = 1; k < per; k++) {
        g.fillStyle = weakLine
        g.fillRect(Math.round(v.x(timeOf(doc, b.beat + k))) + 0.5, 0, 1, h)
      }
    }
  }
  return { bars, every }
}

function Ruler({ view }: { view: View }) {
  const s = useSession()
  const { doc, ui, setUi } = s
  const drag = useRef<{ kind: 'cycle' | 'seek'; start: number } | null>(null)
  /** 顶部的标记带高度；下面的循环 / 小节数字整体往下让出这一条 */
  const MARK_H = 14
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
      title="顶部：点标记跳到那一段（拖可以移动它）；中间：拖动设循环；下面：点击 / 拖动移动播放头"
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
          }
          return
        }
        if (y < MARK_H + 13) {
          const start = snapFloor(doc.meters, b, snap === 'bar' ? 'bar' : snap)
          drag.current = { kind: 'cycle', start }
        } else {
          drag.current = { kind: 'seek', start: b }
          engine.seek(Math.max(0, timeOf(doc, b)))
        }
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

/* ============================== 和弦轨 ============================== */

function ChordLane({ view }: { view: View }) {
  const s = useSession()
  const { doc } = s
  const [edit, setEdit] = useState<{ index: number; x: number; text: string } | null>(null)
  const ref = useCanvas(
    (g, w, h) => {
      const c = cv()
      g.fillStyle = c.lane
      g.fillRect(0, 0, w, h)
      drawGrid(g, s, view, h)
      g.font = '600 11px -apple-system, sans-serif'
      g.textBaseline = 'middle'
      doc.chords.forEach((chord) => {
        const x0 = view.x(chord.start)
        const x1 = view.x(chord.end)
        if (x1 < 0 || x0 > w || chord.label === 'N') return
        g.fillStyle = cssVar('--cv-chord-weak', 'rgba(143,116,255,0.22)')
        g.fillRect(x0 + 0.5, 3, Math.max(1, x1 - x0 - 1), h - 6)
        g.fillStyle = cssVar('--cv-chord', 'rgba(143,116,255,0.9)')
        g.fillRect(x0 + 0.5, 3, 2, h - 6)
        if (x1 - x0 > 16) {
          g.save()
          g.beginPath()
          g.rect(x0, 0, x1 - x0 - 2, h)
          g.clip()
          g.fillStyle = c.chordText
          g.fillText(chordName(chord, doc.key, doc.transpose), Math.max(x0, 0) + 6, h / 2)
          g.restore()
        }
      })
      if (!doc.chords.length) {
        g.fillStyle = c.textDim
        g.font = '11px -apple-system, sans-serif'
        g.fillText('分析 → 识别和弦', 8, h / 2)
      }
    },
    [view, doc.chords, doc.key, doc.transpose, doc.tempo, doc.meters],
  )
  const hit = (e: React.MouseEvent) => {
    const t = view.t(e.clientX - e.currentTarget.getBoundingClientRect().left)
    return doc.chords.findIndex((c) => t >= c.start && t < c.end)
  }
  const commit = () => {
    if (!edit) return
    const parsed = parseChord(edit.text)
    setEdit(null)
    if (!parsed) {
      s.setStatus({ text: `看不懂「${edit.text}」，和弦写成 C、F#m7、Bb/D，或 N 表示无和弦`, error: true })
      return
    }
    // 输入的是移调后听到的和弦，存成原调的
    const chord = transposeChord(parsed, -doc.transpose)
    s.dispatch({ type: 'patch', patch: { chords: doc.chords.map((c, i) => (i === edit.index ? { ...c, ...chord } : c)) } })
  }
  return (
    <div
      className="lane chord-lane"
      title="点和弦跳到那里；双击改和弦"
      onPointerDown={(e) => {
        const i = hit(e)
        if (i >= 0) engine.seek(doc.chords[i].start)
      }}
      onDoubleClick={(e) => {
        const i = hit(e)
        if (i < 0) return
        const c = doc.chords[i]
        setEdit({ index: i, x: Math.max(0, view.x(c.start)), text: c.label === 'N' ? 'N' : chordName(c, doc.key, doc.transpose) })
      }}
    >
      <canvas ref={ref} />
      {edit && (
        <input
          autoFocus
          className="lane-input"
          style={{ left: edit.x }}
          aria-label="和弦"
          value={edit.text}
          onChange={(e) => setEdit({ ...edit, text: e.target.value })}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') setEdit(null)
            e.stopPropagation()
          }}
        />
      )}
    </div>
  )
}

/* ============================== 歌词轨 ============================== */

/** 歌词轨：每句显示到下一句开始。点一下跳过去；左右拖动改这句的开始时间；双击改字 */
function LyricsLane({ view }: { view: View }) {
  const s = useSession()
  const { doc } = s
  const [edit, setEdit] = useState<{ id: string; x: number; text: string } | null>(null)
  const drag = useRef<{ id: string; start: number; x0: number; moved: boolean } | null>(null)
  const blocks = useMemo(
    () => lyricBlocks(doc, 8, { orig: s.ui.lyricOrig, trans: s.ui.lyricTrans }),
    [doc, s.ui.lyricOrig, s.ui.lyricTrans],
  )
  const ref = useCanvas(
    (g, w, h) => {
      const c = cv()
      g.fillStyle = c.lane
      g.fillRect(0, 0, w, h)
      drawGrid(g, s, view, h)
      g.textBaseline = 'middle'
      // 有注音时正文缩小一点，给上面的读音腾出位置（这条轨只有 28px 高）
      const wantRuby = s.ui.furigana
      for (const b of blocks) {
        const x0 = view.x(b.start)
        const x1 = view.x(b.end)
        if (x1 < 0 || x0 > w) continue
        g.fillStyle = cssVar('--cv-lyric-weak', 'rgba(224,112,138,0.18)')
        g.fillRect(x0 + 0.5, 3, Math.max(1, x1 - x0 - 1), h - 6)
        g.fillStyle = cssVar('--cv-lyric', 'rgba(224,112,138,0.95)')
        g.fillRect(x0 + 0.5, 3, 2, h - 6)
        if (x1 - x0 > 14) {
          g.save()
          g.beginPath()
          g.rect(x0, 0, x1 - x0 - 2, h)
          g.clip()
          g.fillStyle = c.lyricsText
          // 时间线上**左锚定**：块起点 = 这句开始唱的时刻，
          // 不能让 RTL 把文字往左铺到块外面。字形顺序由 drawLyric 处理。
          const ruby = wantRuby && hasRuby(b.line.text)
          drawLyric(
            g,
            b.line.text,
            Math.max(x0, 0) + 6,
            ruby ? h * 0.68 : h / 2,
            ruby ? h * 0.26 : null,
            ruby ? 10 : 12,
            7,
          )
          g.restore()
        }
      }
      if (!blocks.length) {
        g.fillStyle = c.textDim
        g.font = '11px -apple-system, sans-serif'
        g.fillText(doc.lyrics.length ? '歌词还没对时间：在下方「歌词」里打点' : '文件 → 导入歌词，或在下方「歌词」里粘贴', 8, h / 2)
      }
    },
    [view, blocks, doc.lyrics.length, doc.tempo, doc.meters, s.ui.furigana],
  )
  const timeAt = (e: React.MouseEvent) => view.t(e.clientX - e.currentTarget.getBoundingClientRect().left)
  const hit = (e: React.MouseEvent) => {
    const t = timeAt(e)
    return blocks.find((b) => t >= b.start && t < b.end) ?? null
  }
  const commit = () => {
    if (!edit) return
    setLyric(s, edit.id, { text: edit.text.trim() })
    setEdit(null)
  }
  return (
    <div
      className="lane lyrics-lane"
      title="点一句跳到那里；左右拖动改开始时间；双击改字"
      onPointerDown={(e) => {
        const b = hit(e)
        if (!b) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { id: b.line.id, start: b.start, x0: e.clientX, moved: false }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const dx = e.clientX - d.x0
        if (!d.moved && Math.abs(dx) < 4) return
        d.moved = true
        setLyric(s, d.id, { start: Math.max(0, d.start + dx / view.zoom) }, `lyric-move-${d.id}`)
      }}
      onPointerUp={() => {
        const d = drag.current
        drag.current = null
        if (d && !d.moved) engine.seek(d.start)
      }}
      onDoubleClick={(e) => {
        const b = hit(e)
        if (b) setEdit({ id: b.line.id, x: Math.max(0, view.x(b.start)), text: b.line.text })
      }}
    >
      <canvas ref={ref} />
      {edit && (
        <input
          autoFocus
          className="lane-input wide"
          style={{ left: edit.x }}
          dir="auto"
          lang={langOf(edit.text)}
          aria-label="歌词"
          value={edit.text}
          onChange={(e) => setEdit({ ...edit, text: e.target.value })}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') setEdit(null)
            e.stopPropagation()
          }}
        />
      )}
    </div>
  )
}

/* ============================== 速度轨 ============================== */

/**
 * 速度轨（照 Logic）：
 * - 点一下：在最近的拍点加一个速度点；上下拖点：它和相邻的点之间按直线渐变；Option / Alt 点一下删掉点
 * - 横着拖：选一段（按吸附对齐），然后用浮动按钮或右键「取平均」「线性渐变」
 * - 竖着拖空白处：改一段的速度（选区里就是选区；两个点之间就是那一段；否则是鼠标所在的小节；Option / Alt 整首）
 * - 最下面一条是拍点：拖动修正网格（音频不动），双击加一拍，Option / Alt 点删掉
 */
function TempoLane({ view }: { view: View }) {
  const s = useSession()
  const { doc, ui, setUi } = s
  const BEAT_ZONE = 12 // 最下面这么高是拍点区：拖拍点修正网格
  type TempoDrag =
    | { kind: 'beat'; index: number; key: string }
    | { kind: 'tempo'; base: TempoModel; a: number; b: number; bpm0: number; y: number; key: string }
    | { kind: 'node'; base: TrackTempo; j: number; bpm0: number; y: number; key: string; warned: boolean }
    | { kind: 'pending'; x: number; y: number; t: number; alt: boolean }
    | { kind: 'select'; start: number }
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
  const nearestBeat = (t: number) => {
    if (doc.tempo.kind !== 'track') return -1
    let best = -1
    let d = 5 / view.zoom
    doc.tempo.beats.forEach((b, i) => {
      if (Math.abs(b - t) < d) {
        d = Math.abs(b - t)
        best = i
      }
    })
    return best
  }
  /** 鼠标下的速度点（跳变处两个点重叠时取离得近的那个） */
  const nodeAt = (e: React.MouseEvent) => {
    if (doc.tempo.kind !== 'track') return -1
    const { x, y, h } = local(e)
    let best = -1
    let d = 8
    nodes.forEach((n, j) => {
      const dist = Math.hypot(view.x((doc.tempo as TrackTempo).beats[n.i]) - x, yOf(n.bpm, h) - y)
      if (dist <= d) {
        d = dist
        best = j
      }
    })
    return best
  }
  /** 竖着拖空白处时改哪一段：Option 整首；选区里就是选区；两个点之间就是那一段；否则鼠标所在的小节 */
  const segmentAt = (t: number, alt: boolean): [number, number] => {
    if (doc.tempo.kind !== 'track' || alt) return [-1e9, 1e9]
    const beat = beatOf(doc, t)
    if (sel && beat >= sel.start && beat < sel.end) return [sel.start, sel.end]
    const k = beat + doc.tempo.anchor
    const left = [...nodes].reverse().find((n) => n.i <= k)
    const right = nodes.find((n) => n.i > k)
    if (left && right) return [left.i - doc.tempo.anchor, right.i - doc.tempo.anchor]
    const bar = barAtBeat(doc.meters, beat).bar
    return [barStart(doc.meters, bar), barStart(doc.meters, bar + 1)]
  }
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
      title="点一下加速度点，上下拖点做直线渐变（Option / Alt 点删掉）；横着拖选一段，再取平均或渐变；竖着拖空白处改一段的速度（Option / Alt 改整首）。最下面的白色竖线是拍点：拖动修正网格，双击加一拍"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const key = `tempo-${Date.now()}`
        const t = tAt(e)
        if (doc.tempo.kind === 'track' && inBeatZone(e)) {
          const i = nearestBeat(t)
          if (i < 0) return
          if (e.altKey) deleteBeat(s, i)
          else drag.current = { kind: 'beat', index: i, key }
          return
        }
        const j = nodeAt(e)
        if (j >= 0 && doc.tempo.kind === 'track') {
          if (e.altKey) {
            deleteTempoNode(s, j)
            return
          }
          const n = nodes[j]
          drag.current = { kind: 'node', base: doc.tempo, j, bpm0: n.bpm, y: e.clientY, key, warned: false }
          setSeg({ a: 0, b: 0, bpm: n.bpm, x: local(e).x, lo: autoRange[0], hi: autoRange[1] })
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
            const [a, b] = segmentAt(d.t, d.alt)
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
            s.setStatus({ text: '再加一个速度点：两个点之间才能做直线渐变' })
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
          <button onPointerDown={(e) => e.stopPropagation()} onClick={() => averageTempoRange(s, sel.start, sel.end)} title="选区里的速度拉平成平均速度（总时长不变）">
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

/* ============================== 拍号轨 ============================== */

function SignatureLane({ view }: { view: View }) {
  const s = useSession()
  const { doc } = s
  const [edit, setEdit] = useState<{ bar: number; x: number; text: string } | null>(null)
  const commit = () => {
    if (!edit) return
    const n = Math.round(Number(edit.text))
    setEdit(null)
    if (Number.isFinite(n) && n >= 1 && n <= 16) setMeterAt(s, edit.bar, n)
  }
  return (
    <div
      className="lane sig-lane"
      title="双击某个小节，从这里开始换拍号；右键拍号标记删除"
      onDoubleClick={(e) => {
        const px = e.clientX - e.currentTarget.getBoundingClientRect().left
        const { bar, beatsPerBar } = barAtBeat(doc.meters, beatOf(doc, view.t(px)) + 0.001)
        const b = Math.max(0, bar)
        setEdit({ bar: b, x: view.x(timeOf(doc, barStart(doc.meters, b))), text: String(beatsPerBar) })
      }}
    >
      {doc.meters.map((m) => {
        const x = view.x(timeOf(doc, barStart(doc.meters, m.bar)))
        if (x < -40 || x > view.width) return null
        return (
          <span
            key={m.bar}
            className="sig-mark"
            style={{ left: Math.max(0, x) }}
            title={`第 ${m.bar + 1} 小节起 ${m.beatsPerBar}/${doc.beatUnit}${m.bar ? '（右键删除）' : ''}`}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              removeMeterAt(s, m.bar)
            }}
          >
            {m.beatsPerBar}/{doc.beatUnit}
          </span>
        )
      })}
      {edit && (
        <span className="lane-input-wrap" style={{ left: Math.max(0, edit.x) }}>
          <input
            autoFocus
            className="lane-input small"
            aria-label="每小节几拍"
            value={edit.text}
            onChange={(e) => setEdit({ ...edit, text: e.target.value })}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
              if (e.key === 'Escape') setEdit(null)
              e.stopPropagation()
            }}
          />
          <span className="muted">/{doc.beatUnit} 起于第 {edit.bar + 1} 小节</span>
        </span>
      )}
    </div>
  )
}

/* ============================== 音轨 ============================== */

function TrackLane({ track, row, view, onMenu }: { track: Track; row: number; view: View; onMenu: (e: React.MouseEvent, extra?: MenuItem[]) => void }) {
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
  const hit = (px: number) => {
    for (let i = track.regions.length - 1; i >= 0; i--) {
      const r = track.regions[i]
      const p = placement(s.ctx, r)
      const x0 = view.x(p.t0)
      const x1 = view.x(p.t1)
      if (px < x0 - 1 || px > x1 + 1) continue
      const src = doc.sources[r.sourceId]
      const group = doc.groups[src?.groupId ?? '']
      if (ui.flexView && group?.flexOn && group.flex) {
        const pts = s.pointsOf(group.id)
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

  const [cursor, setCursor] = useState('default')
  /** 胶水：点一个片段时，和它首尾相接的前后片段 */
  const neighbours = (r: Region) => {
    const p = placement(s.ctx, r)
    return track.regions
      .filter((x) => x.id !== r.id && x.sourceId === r.sourceId)
      .filter((x) => {
        const q = placement(s.ctx, x)
        return Math.abs(q.b1 - p.b0) < 0.01 || Math.abs(p.b1 - q.b0) < 0.01
      })
      .map((x) => x.id)
  }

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
          if (h) joinRegions(s, [...new Set([...ui.selected, h.r.id, ...neighbours(h.r)])])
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

/* —— 拖动片段的预览：多条轨要一起看到，放在模块级的订阅里 —— */
type MovePreview = { ids: string[]; delta: number; rows: number; copy: boolean }
let globalPreview: MovePreview = { ids: [], delta: 0, rows: 0, copy: false }
const previewListeners = new Set<(p: MovePreview) => void>()
function setGlobalPreview(p: MovePreview) {
  globalPreview = p
  previewListeners.forEach((fn) => fn(p))
}
function useMovePreview(): MovePreview {
  const [p, setP] = useState(globalPreview)
  useEffect(() => {
    previewListeners.add(setP)
    return () => void previewListeners.delete(setP)
  }, [])
  return p
}

/* —— 橡皮筋框：同样要跨轨显示 —— */
type Band = { a: number; b: number; r0: number; r1: number } | null
let globalBand: Band = null
const bandListeners = new Set<(b: Band) => void>()
function setBand(b: Band) {
  globalBand = b
  bandListeners.forEach((fn) => fn(b))
}
function useBand(): Band {
  const [b, setB] = useState(globalBand)
  useEffect(() => {
    bandListeners.add(setB)
    return () => void bandListeners.delete(setB)
  }, [])
  return b
}

function findRegion(doc: Session['doc'], id: string): Region | undefined {
  for (const t of doc.tracks) for (const r of t.regions) if (r.id === id) return r
  return undefined
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2))
}

