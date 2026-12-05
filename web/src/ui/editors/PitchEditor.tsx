import { useEffect, useMemo, useRef, useState } from 'react'
import { engine, usePlayhead, usePlaying } from '../../audio/engine'
import { barAtBeat, beatOf, formatTime, timeOf } from '../../daw/grid'
import { lyricBlocks } from '../../daw/lyrics'
import { analyzePitch, currentGroup, pitchSource, srcToTimeline } from '../../daw/ops'
import { useSession } from '../../daw/sessionContext'
import { useCanvas, useSize } from '../canvas'
import { noteName, usesFlats } from '../music'
import { run } from '../tasks'
import { notesOf, pitchRange } from './pitchNotes'

/** 左边琴键（音名）的宽度 */
const KEYS_W = 40
/** 上面歌词条的高度 */
const LYRICS_H = 18
const BLACK = new Set([1, 3, 6, 8, 10])
const LINE = '#ffb36b'

/**
 * 人声音高线：钢琴卷帘的样子，横轴是时间（和编排区同一条时间线，跟着播放滚动），
 * 纵轴是音高（左边标音名）。画识别出来的连续音高线，再按半音归成"音符块"方便扒旋律；
 * 上面一条显示歌词。移调了就按移调后的音高显示（和听到的一样）
 */
export default function PitchEditor() {
  const s = useSession()
  const { doc } = s
  const g = currentGroup(s)
  const t = usePlayhead()
  const playing = usePlaying()
  const boxRef = useRef<HTMLDivElement>(null)
  const { width } = useSize(boxRef)
  const [pxPerSec, setPxPerSec] = useState(90)
  const [start, setStart] = useState(0)
  const [follow, setFollow] = useState(true)
  const [showNotes, setShowNotes] = useState(true)
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)

  const pitch = doc.pitch
  const src = pitch ? doc.sources[pitch.sourceId] : null
  const group = src ? doc.groups[src.groupId] : null
  const shift = doc.transpose * 100

  // 每一帧在时间线上的位置（歌挪过、开了 Flex 都对得上）
  const line = useMemo(() => {
    if (!pitch || !group) return null
    const times = pitch.cents.map((_, i) => i * pitch.hop)
    return { t: srcToTimeline(s, group, times), c: pitch.cents, hop: pitch.hop }
    // 只和工程有关；s 每次渲染都是新的
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pitch, group, doc])
  const notes = useMemo(() => (line ? notesOf(line.t, line.c, line.hop) : []), [line])
  const range = useMemo(() => pitchRange(pitch?.cents ?? [], shift), [pitch, shift])
  const lyrics = useMemo(() => lyricBlocks(doc), [doc])

  const plotW = Math.max(1, width - KEYS_W)
  const span = plotW / pxPerSec
  // 播放时跟着走：播放头保持在左边 30% 的地方
  const view0 = follow && playing ? Math.max(0, t - span * 0.3) : start
  const wasPlaying = useRef(playing)
  useEffect(() => {
    if (wasPlaying.current && !playing && follow) setStart(Math.max(0, engine.seconds - span * 0.3))
    wasPlaying.current = playing
  }, [playing, follow, span])

  const xOf = (time: number) => KEYS_W + (time - view0) * pxPerSec
  const timeAt = (x: number) => view0 + (x - KEYS_W) / pxPerSec
  const flats = usesFlats(doc.key ? { ...doc.key, root: (doc.key.root + doc.transpose + 120) % 12 } : null)
  const name = (midi: number) => `${noteName(midi, flats)}${Math.floor(midi / 12) - 1}`

  const ref = useCanvas(
    (gc, w, h) => {
      const rows = range.hi - range.lo + 1
      const rowH = (h - LYRICS_H) / rows
      const yOf = (cents: number) => LYRICS_H + (range.hi + 0.5 - cents / 100) * rowH
      gc.fillStyle = '#1c1d21'
      gc.fillRect(0, 0, w, h)

      // —— 每个半音一行：黑键行暗一点，C 行上画线 ——
      for (let m = range.lo; m <= range.hi; m++) {
        const y = yOf(m * 100) - rowH / 2
        if (BLACK.has(m % 12)) {
          gc.fillStyle = '#17181b'
          gc.fillRect(KEYS_W, y, w - KEYS_W, rowH)
        }
        if (m % 12 === 0) {
          gc.fillStyle = '#34363d'
          gc.fillRect(KEYS_W, y + rowH - 1, w - KEYS_W, 1)
        }
      }

      // —— 拍线、小节线 ——
      const b0 = Math.floor(beatOf(doc, view0))
      const b1 = Math.ceil(beatOf(doc, view0 + span))
      for (let b = Math.max(0, b0); b <= b1 && b - b0 < 4000; b++) {
        const x = Math.round(xOf(timeOf(doc, b))) + 0.5
        if (x < KEYS_W) continue
        const isBar = barAtBeat(doc.meters, b).inBar < 1e-6
        if (!isBar && pxPerSec * (timeOf(doc, b + 1) - timeOf(doc, b)) < 8) continue
        gc.fillStyle = isBar ? '#3a3c44' : '#26282d'
        gc.fillRect(x, LYRICS_H, 1, h - LYRICS_H)
      }

      // —— 歌词 ——
      gc.fillStyle = '#202125'
      gc.fillRect(KEYS_W, 0, w - KEYS_W, LYRICS_H)
      gc.font = '11px -apple-system, sans-serif'
      gc.textBaseline = 'middle'
      for (const b of lyrics) {
        const x0 = xOf(b.start)
        const x1 = xOf(b.end)
        if (x1 < KEYS_W || x0 > w) continue
        gc.save()
        gc.beginPath()
        gc.rect(Math.max(KEYS_W, x0), 0, x1 - Math.max(KEYS_W, x0) - 2, LYRICS_H)
        gc.clip()
        gc.fillStyle = 'rgba(120,200,255,0.9)'
        gc.fillRect(x0, 3, 2, LYRICS_H - 6)
        gc.fillStyle = '#cfe9ff'
        gc.fillText(b.line.text, Math.max(KEYS_W, x0) + 5, LYRICS_H / 2)
        gc.restore()
      }

      if (line) {
        const v1 = view0 + span
        // —— 音符块：按半音归好的音 ——
        if (showNotes) {
          for (const n of notes) {
            if (n.end < view0 || n.start > v1) continue
            const x0 = xOf(n.start)
            const y = yOf(n.midi * 100 + shift) - rowH / 2
            gc.fillStyle = 'rgba(255,179,107,0.22)'
            gc.strokeStyle = 'rgba(255,179,107,0.55)'
            gc.beginPath()
            gc.roundRect(x0, y + 1, Math.max(2, (n.end - n.start) * pxPerSec), Math.max(2, rowH - 2), 3)
            gc.fill()
            gc.stroke()
          }
        }
        // —— 连续的音高线：不是人声、或者时间跳了（片段剪开 / 挪开）的地方断开 ——
        gc.strokeStyle = LINE
        gc.lineWidth = 2
        gc.lineJoin = 'round'
        gc.beginPath()
        let pen = false
        const { t: ts, c } = line
        const i0 = Math.max(0, lowerBound(ts, view0) - 1)
        for (let i = i0; i < ts.length; i++) {
          if (ts[i] > v1) break
          if (!c[i] || (i > 0 && Math.abs(ts[i] - ts[i - 1] - line.hop) > line.hop)) {
            pen = false
            if (!c[i]) continue
          }
          const x = xOf(ts[i])
          const y = yOf(c[i] + shift)
          if (pen) gc.lineTo(x, y)
          else gc.moveTo(x, y)
          pen = true
        }
        gc.stroke()
        gc.lineWidth = 1
      }

      // —— 鼠标所在的音 ——
      if (hover && hover.x > KEYS_W && hover.y > LYRICS_H) {
        const m = Math.round(range.hi + 0.5 - (hover.y - LYRICS_H) / rowH - 0.5)
        gc.fillStyle = 'rgba(255,255,255,0.05)'
        gc.fillRect(KEYS_W, yOf(m * 100) - rowH / 2, w - KEYS_W, rowH)
      }

      // —— 播放头 ——
      const px = xOf(t)
      if (px >= KEYS_W && px <= w) {
        gc.fillStyle = '#fff'
        gc.fillRect(Math.round(px), 0, 1, h)
      }

      // —— 左边的琴键 ——
      for (let m = range.lo; m <= range.hi; m++) {
        const y = yOf(m * 100) - rowH / 2
        gc.fillStyle = BLACK.has(m % 12) ? '#2a2b30' : '#d9d9de'
        gc.fillRect(0, y, KEYS_W - 1, rowH - (rowH > 4 ? 1 : 0))
        if (m % 12 === 0 || rowH >= 13) {
          gc.fillStyle = BLACK.has(m % 12) ? '#bbb' : '#333'
          gc.font = `${Math.min(10, Math.max(8, rowH - 2))}px -apple-system, sans-serif`
          gc.fillText(name(m), 3, y + rowH / 2)
        }
      }
      gc.fillStyle = '#1c1d21'
      gc.fillRect(0, 0, KEYS_W, LYRICS_H)
    },
    [line, notes, range, lyrics, view0, pxPerSec, span, t, showNotes, hover, shift, doc.tempo, doc.meters, flats],
  )

  // 鼠标处的读数：这一帧唱的是什么音、偏了多少音分
  const readout = (() => {
    if (!hover || !line || hover.x < KEYS_W) return null
    const time = timeAt(hover.x)
    const i = lowerBound(line.t, time)
    const near = [i - 1, i].filter((k) => k >= 0 && k < line.t.length && Math.abs(line.t[k] - time) <= line.hop * 1.5 && line.c[k])
    if (!near.length) return `${formatTime(time)}　没有人声`
    const c = line.c[near[0]] + shift
    const m = Math.round(c / 100)
    const off = c - m * 100
    return `${formatTime(time)}　${name(m)} ${off >= 0 ? '+' : ''}${off} 音分`
  })()

  const sourceLabel = (() => {
    if (!g) return null
    const p = pitchSource(s, g)
    return p?.stem === 'vocals' ? '人声分轨' : '原始音频'
  })()

  const zoom = (k: number, atX = KEYS_W + plotW * 0.3) => {
    const at = timeAt(atX)
    const next = Math.min(800, Math.max(10, pxPerSec * k))
    setPxPerSec(next)
    setStart(Math.max(0, at - (atX - KEYS_W) / next))
  }

  return (
    <div className="pitch-editor">
      <div className="ed-row toolbar-row">
        <button
          className="primary"
          disabled={!g || !!s.status?.busy}
          onClick={() => g && void run(s, () => analyzePitch(s, g))}
          title={sourceLabel === '原始音频' ? '没分轨：伴奏会干扰，先分轨（或一键扒歌）会准很多' : `用${sourceLabel}识别`}
        >
          {pitch ? '重新识别' : '识别人声音高线'}
        </button>
        {sourceLabel && <span className={`muted ${sourceLabel === '原始音频' ? 'warn' : ''}`}>用{sourceLabel}</span>}
        <span className="sep" />
        <label className="check">
          <input type="checkbox" checked={showNotes} onChange={(e) => setShowNotes(e.target.checked)} />
          音符块
        </label>
        <label className="check">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          跟随播放
        </label>
        <button onClick={() => zoom(1 / 1.4)} title="缩小（Ctrl + 滚轮）">
          −
        </button>
        <button onClick={() => zoom(1.4)} title="放大（Ctrl + 滚轮）">
          +
        </button>
        {doc.transpose !== 0 && pitch && (
          <span className="muted">按移调 {doc.transpose > 0 ? `+${doc.transpose}` : doc.transpose} 显示</span>
        )}
        <span className="pitch-readout mono">{readout ?? ''}</span>
      </div>
      <div
        className="pitch-canvas"
        ref={boxRef}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setHover({ x: e.clientX - r.left, y: e.clientY - r.top })
        }}
        onPointerLeave={() => setHover(null)}
        onPointerDown={(e) => {
          const x = e.clientX - e.currentTarget.getBoundingClientRect().left
          if (x > KEYS_W) engine.seek(Math.max(0, timeAt(x)))
        }}
        onWheel={(e) => {
          const x = e.clientX - e.currentTarget.getBoundingClientRect().left
          if (e.ctrlKey || e.metaKey) {
            zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, Math.max(KEYS_W, x))
            return
          }
          const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
          if (playing && follow) setFollow(false)
          setStart(Math.max(0, view0 + d / pxPerSec))
        }}
      >
        <canvas ref={ref} />
        {!pitch && (
          <div className="pitch-empty">
            还没有音高线。点「识别人声音高线」：先分轨（或者一键扒歌）再识别会准很多。
            识别出来后橙色的线是你听到的人声音高，方块是按半音归好的音，鼠标指着能看到音名和偏了多少音分。
          </div>
        )}
      </div>
    </div>
  )
}

/** 第一个 >= x 的下标 */
function lowerBound(a: number[], x: number): number {
  let lo = 0
  let hi = a.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (a[mid] < x) lo = mid + 1
    else hi = mid
  }
  return lo
}
