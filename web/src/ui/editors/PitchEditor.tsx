import { useEffect, useMemo, useRef, useState } from 'react'
import { engine, usePlayhead, usePlaying } from '../../audio/engine'
import { discardTake, toggleRecording, useRecorder, clearRecorderError } from '../../audio/recorder'
import { barAtBeat, beatOf, formatTime, tempoAtTime, timeOf } from '../../daw/grid'
import { hasRuby, lyricBlocks } from '../../daw/lyrics'
import { addRecording, analyzePitch, pitchSource, RECORDING_TRACK_NAME, songGroup, srcToTimeline } from '../../daw/ops'
import { useSession } from '../../daw/sessionContext'
import { RECORDING_COLOR } from '../../daw/store'
import { useCanvas, useSize } from '../canvas'
import { EditorRow, EmptyState } from '../controls'
import { cssVar } from '../theme'
import { drawLyric } from '../lyricText'
import { noteName, usesFlats } from '../music'
import { run } from '../tasks'
import { notesOf, pitchRange } from './pitchNotes'

/** 左边琴键（音名）的宽度；下面录音键那一格也是这么宽 */
const KEYS_W = 40
/** 上面歌词条的高度 */
const LYRICS_H = 18
const BLACK = new Set([1, 3, 6, 8, 10])
/** 人声音高线（橙色）；录音的音高线是青色（RECORDING_COLOR） */
const LINE = '#ffb36b'

/** 一条音高线：每帧在时间线上的秒 + 音分（已经是听到的音高：人声加了移调，录音本来就是） */
interface Line {
  t: number[]
  c: number[]
  hop: number
}

/**
 * 人声音高线：钢琴卷帘的样子，横轴是时间（和编排区同一条时间线，跟着播放滚动），
 * 纵轴是音高（左边标音名，播放头上也标 C 的位置）。
 * - 橙色：识别出来的人声音高（方块是按半音归好的音）；移调了按移调后的音高显示
 * - 青色：自己唱的（左下角录音键跟着伴奏录，边录边画；录好的在下面一条预备轨，可以删掉或者并进「录音」轨）
 * 上下的范围只按人声定，琴键可以上下拖；人声、录音可以分开显示 / 隐藏。
 */
export default function PitchEditor() {
  const s = useSession()
  const { doc } = s
  const g = songGroup(s)
  const t = usePlayhead()
  const playing = usePlaying()
  const rec = useRecorder()
  const recording = rec.phase !== 'idle'
  const take = rec.take
  const boxRef = useRef<HTMLDivElement>(null)
  /**
   * 录音入口：有预备拍就先响完再开录。
   * 不这样做的话，按下键的那一刻就开始录，第一句必然被吞。
   */
  const startTake = async () => {
    if (recording) {
      toggleRecording()
      return
    }
    const bars = s.ui.countIn
    if (bars > 0) {
      setCounting(true)
      try {
        const { beatsPerBar } = barAtBeat(s.doc.meters, beatOf(s.doc, engine.seconds))
        await engine.countIn(bars, beatsPerBar, tempoAtTime(s.doc, engine.seconds))
      } finally {
        setCounting(false)
      }
    }
    await toggleRecording()
  }
  const { width, height } = useSize(boxRef)
  const [pxPerSec, setPxPerSec] = useState(90)
  const [start, setStart] = useState(0)
  const [follow, setFollow] = useState(true)
  const [showNotes, setShowNotes] = useState(true)
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  /** 正在响预备拍：这期间录音键禁用，免得连点 */
  const [counting, setCounting] = useState(false)
  const [showVocal, setShowVocal] = useState(true)
  const [showRec, setShowRec] = useState(true)

  const pitch = doc.pitch
  const src = pitch ? doc.sources[pitch.sourceId] : null
  const group = src ? doc.groups[src.groupId] : null
  const shift = doc.transpose * 100

  // 人声：每一帧在时间线上的位置（歌挪过、开了 Flex 都对得上），音高加上移调
  const line = useMemo<Line | null>(() => {
    if (!pitch || !group) return null
    const times = pitch.cents.map((_, i) => i * pitch.hop)
    return { t: srcToTimeline(s, group, times), c: pitch.cents.map((c) => (c ? c + shift : 0)), hop: pitch.hop }
    // 只和工程有关；s 每次渲染都是新的
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pitch, group, doc, shift])
  const notes = useMemo(() => (line ? notesOf(line.t, line.c, line.hop) : []), [line])

  // 并进「录音」轨的录音：每个片段一段
  const recLines = useMemo<Line[]>(() => {
    const out: Line[] = []
    for (const tr of doc.tracks) {
      for (const r of tr.regions) {
        const p = doc.recordings[r.sourceId]
        if (!p) continue
        const t0 = timeOf(doc, r.start)
        const i0 = Math.max(0, Math.ceil(r.srcStart / p.hop))
        const i1 = Math.min(p.cents.length, Math.ceil(r.srcEnd / p.hop))
        const l: Line = { t: [], c: [], hop: p.hop }
        for (let i = i0; i < i1; i++) {
          l.t.push(t0 + i * p.hop - r.srcStart)
          l.c.push(p.cents[i])
        }
        out.push(l)
      }
    }
    return out
  }, [doc])

  // 正在录的 / 录好还没处理的
  const takeLine = useMemo<Line | null>(
    () => (take ? { t: take.cents.map((_, i) => take.start + i * take.hop), c: take.cents, hop: take.hop } : null),
    [take],
  )

  // 显示范围只按人声定（录音里的杂音、唱高唱低跑出去的都不管，出了范围就画到外面去）；
  // 琴键可以上下拖 / 在琴键上滚轮，整体上下挪几个半音。人声范围变了（重新识别、移调）就回到原位
  const base = useMemo(() => pitchRange(line?.c ?? [], shift), [line, shift])
  const baseKey = `${base.lo},${base.hi}`
  const [vMove, setVMove] = useState({ key: baseKey, off: 0 })
  const pitchOff = vMove.key === baseKey ? vMove.off : 0
  // 最低到 C1，最高到 C8
  const clampOff = (off: number) => Math.max(24 - base.lo, Math.min(108 - base.hi, Math.round(off)))
  const setPitchOff = (off: number) => setVMove({ key: baseKey, off: clampOff(off) })
  const movePitch = (d: number) => setVMove((v) => ({ key: baseKey, off: clampOff((v.key === baseKey ? v.off : 0) + d) }))
  const range = { lo: base.lo + pitchOff, hi: base.hi + pitchOff }
  const rowPx = Math.max(1, (height - LYRICS_H) / (base.hi - base.lo + 1))
  const keyDrag = useRef<{ y: number; off: number } | null>(null)
  const [keyDragging, setKeyDragging] = useState(false)
  const lyrics = useMemo(
    () => lyricBlocks(doc, 8, { orig: s.ui.lyricOrig, trans: s.ui.lyricTrans }),
    [doc, s.ui.lyricOrig, s.ui.lyricTrans],
  )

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
  /** 音分 → "E4 +12" */
  const label = (c: number) => {
    const m = Math.round(c / 100)
    const off = c - m * 100
    return `${name(m)} ${off >= 0 ? '+' : ''}${off}`
  }

  const vocalNow = line && showVocal ? valueAt(line, t) : 0
  const recNow = !showRec
    ? 0
    : recording && takeLine
      ? lastValue(takeLine, 0.15)
      : ([...recLines, ...(takeLine ? [takeLine] : [])].map((l) => valueAt(l, t)).find((c) => c) ?? 0)

  const ref = useCanvas(
    (gc, w, h) => {
      const rows = range.hi - range.lo + 1
      const rowH = (h - LYRICS_H) / rows
      const yOf = (cents: number) => LYRICS_H + (range.hi + 0.5 - cents / 100) * rowH
      const v1 = view0 + span
      gc.fillStyle = cssVar('--cv-piano-bg', '#1c1d21')
      gc.fillRect(0, 0, w, h)

      // —— 每个半音一行：黑键行暗一点，C 行下面画线 ——
      for (let m = range.lo; m <= range.hi; m++) {
        const y = yOf(m * 100) - rowH / 2
        if (BLACK.has(m % 12)) {
          gc.fillStyle = cssVar('--cv-piano-black-row', '#17181b')
          gc.fillRect(KEYS_W, y, w - KEYS_W, rowH)
        }
        if (m % 12 === 0) {
          gc.fillStyle = cssVar('--cv-piano-octave', '#3a3c44')
          gc.fillRect(KEYS_W, y + rowH - 1, w - KEYS_W, 1)
        }
      }

      // —— 拍线、小节线 ——
      const b0 = Math.floor(beatOf(doc, view0))
      const b1 = Math.ceil(beatOf(doc, v1))
      for (let b = Math.max(0, b0); b <= b1 && b - b0 < 4000; b++) {
        const x = Math.round(xOf(timeOf(doc, b))) + 0.5
        if (x < KEYS_W) continue
        const isBar = barAtBeat(doc.meters, b).inBar < 1e-6
        if (!isBar && pxPerSec * (timeOf(doc, b + 1) - timeOf(doc, b)) < 8) continue
        gc.fillStyle = isBar ? cssVar('--cv-piano-octave', '#3a3c44') : cssVar('--cv-piano-beat', '#26282d')
        gc.fillRect(x, LYRICS_H, 1, h - LYRICS_H)
      }

      // —— 歌词 ——
      gc.fillStyle = cssVar('--cv-piano-lyrics-bg', '#202125')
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
        gc.fillStyle = cssVar('--cv-piano-lyric-tick', 'rgba(120,200,255,0.9)')
        gc.fillRect(x0, 3, 2, LYRICS_H - 6)
        gc.fillStyle = cssVar('--cv-piano-lyric-text', '#cfe9ff')
        // 和时间线一致的左锚定：块起点 = 开始唱的时刻
        // 这条歌词条只有 18px 高，注音得用更小的字号
        const ruby = s.ui.furigana && hasRuby(b.line.text)
        drawLyric(
          gc,
          b.line.text,
          Math.max(KEYS_W, x0) + 5,
          ruby ? LYRICS_H * 0.72 : LYRICS_H / 2,
          ruby ? LYRICS_H * 0.26 : null,
          ruby ? 9 : 11,
          6,
        )
        gc.restore()
      }

      // 音符块、音高线只画在卷帘里（出了范围的不会画到歌词条、琴键上）
      gc.save()
      gc.beginPath()
      gc.rect(KEYS_W, LYRICS_H, w - KEYS_W, h - LYRICS_H)
      gc.clip()

      // —— 人声的音符块：按半音归好的音 ——
      if (line && showNotes && showVocal) {
        for (const n of notes) {
          if (n.end < view0 || n.start > v1) continue
          const y = yOf(n.midi * 100) - rowH / 2
          gc.fillStyle = cssVar('--cv-piano-note-weak', 'rgba(255,179,107,0.22)')
          gc.strokeStyle = cssVar('--cv-piano-note-line', 'rgba(255,179,107,0.55)')
          gc.beginPath()
          gc.roundRect(xOf(n.start), y + 1, Math.max(2, (n.end - n.start) * pxPerSec), Math.max(2, rowH - 2), 3)
          gc.fill()
          gc.stroke()
        }
      }

      // —— 音高线：人声（橙）、录音（青）。不是人声、或者时间跳了（片段剪开 / 挪开）的地方断开 ——
      const stroke = (l: Line, color: string, width: number) => {
        gc.strokeStyle = color
        gc.lineWidth = width
        gc.lineJoin = 'round'
        gc.beginPath()
        let pen = false
        const { t: ts, c } = l
        for (let i = Math.max(0, lowerBound(ts, view0) - 1); i < ts.length; i++) {
          if (ts[i] > v1) break
          if (!c[i] || (i > 0 && Math.abs(ts[i] - ts[i - 1] - l.hop) > l.hop)) {
            pen = false
            if (!c[i]) continue
          }
          const x = xOf(ts[i])
          const y = yOf(c[i])
          if (pen) gc.lineTo(x, y)
          else gc.moveTo(x, y)
          pen = true
        }
        gc.stroke()
        gc.lineWidth = 1
      }
      if (line && showVocal) stroke(line, LINE, 2)
      if (showRec) {
        for (const l of recLines) stroke(l, RECORDING_COLOR, 2)
        if (takeLine) stroke(takeLine, recording ? RECORDING_COLOR : 'rgba(86,208,238,0.7)', 2)
      }
      gc.restore()

      // —— 鼠标所在的音 ——
      if (hover && hover.x > KEYS_W && hover.y > LYRICS_H) {
        const m = Math.round(range.hi + 0.5 - (hover.y - LYRICS_H) / rowH - 0.5)
        gc.fillStyle = cssVar('--cv-piano-hover', 'rgba(255,255,255,0.05)')
        gc.fillRect(KEYS_W, yOf(m * 100) - rowH / 2, w - KEYS_W, rowH)
      }

      // —— 播放头：线上标出每个 C 在哪（C3、C4、C5…），以及此刻唱的音 ——
      const px = xOf(t)
      if (px >= KEYS_W && px <= w) {
        gc.fillStyle = cssVar('--cv-ink', '#ffffff')
        gc.fillRect(Math.round(px), 0, 1, h)
        gc.font = '10px -apple-system, sans-serif'
        for (let m = range.lo; m <= range.hi; m++) {
          if (m % 12 !== 0) continue
          const y = yOf(m * 100) + rowH / 2 - 1
          if (y < LYRICS_H + 6) continue
          tag(gc, name(m), px + 4, y - 7, cssVar('--cv-piano-tag-bg', 'rgba(28,29,33,0.85)'), cssVar('--cv-piano-tag-text', '#c8cad2'), cssVar('--cv-piano-tag-border', '#4a4d57'))
        }
        // 此刻的音在范围外：贴着上 / 下边显示，前面加 ▲ / ▼
        const top = LYRICS_H + 9
        const bottom = h - 9
        const pillY = (c: number) => Math.max(top, Math.min(bottom, yOf(c)))
        const pillText = (c: number) => (yOf(c) < top ? '▲ ' : yOf(c) > bottom ? '▼ ' : '') + label(c)
        let after = px + 4
        if (vocalNow) after = tag(gc, pillText(vocalNow), px + 4, pillY(vocalNow), cssVar('--cv-piano-vocal-bg', 'rgba(60,40,20,0.92)'), cssVar('--cv-piano-vocal-text', '#ffd2a6'), LINE, true) + 4
        // 两个音挨得近（比如唱准了）就并排放，不叠在一起
        const recX = vocalNow && Math.abs(pillY(recNow) - pillY(vocalNow)) < 18 ? after : px + 4
        if (recNow) tag(gc, pillText(recNow), recX, pillY(recNow), cssVar('--cv-piano-rec-bg', 'rgba(16,48,58,0.92)'), cssVar('--cv-piano-rec-text', '#bfefff'), RECORDING_COLOR, true)
      }

      // —— 左边的琴键 ——
      gc.textBaseline = 'middle'
      for (let m = range.lo; m <= range.hi; m++) {
        const y = yOf(m * 100) - rowH / 2
        gc.fillStyle = BLACK.has(m % 12) ? cssVar('--cv-piano-key-black', '#2a2b30') : cssVar('--cv-piano-key-white', '#d9d9de')
        gc.fillRect(0, y, KEYS_W - 1, rowH - (rowH > 4 ? 1 : 0))
        if (m % 12 === 0 || rowH >= 13) {
          gc.fillStyle = BLACK.has(m % 12) ? cssVar('--cv-piano-key-black-text', '#bbbbbb') : cssVar('--cv-piano-key-white-text', '#333333')
          gc.font = `${m % 12 === 0 ? '600 ' : ''}${Math.min(10, Math.max(8, rowH - 2))}px -apple-system, sans-serif`
          gc.fillText(name(m), 3, y + rowH / 2)
        }
      }
      gc.fillStyle = cssVar('--cv-piano-bg', '#1c1d21')
      gc.fillRect(0, 0, KEYS_W, LYRICS_H)
    },
    [line, notes, recLines, takeLine, recording, range.lo, range.hi, lyrics, view0, pxPerSec, span, t, showNotes, showVocal, showRec, hover, doc.tempo, doc.meters, flats, vocalNow, recNow, s.ui.furigana],
  )

  // —— 下面的预备录音轨：录的时候实时长出来，录好可以删掉或者并进「录音」轨 ——
  const takeRef = useCanvas(
    (gc, w, h) => {
      gc.fillStyle = cssVar('--cv-piano-take-bg', '#18191c')
      gc.fillRect(0, 0, w, h)
      if (take && take.peaks.length) {
        const hop = take.hop
        const x0 = (take.start - view0) * pxPerSec
        const x1 = x0 + take.peaks.length * hop * pxPerSec
        gc.fillStyle = cssVar('--cv-piano-take-fill', 'rgba(86,208,238,0.16)')
        gc.strokeStyle = cssVar('--cv-piano-take-line', 'rgba(86,208,238,0.6)')
        gc.beginPath()
        gc.roundRect(x0, 3, Math.max(2, x1 - x0), h - 6, 4)
        gc.fill()
        gc.stroke()
        gc.fillStyle = RECORDING_COLOR
        const mid = h / 2
        const amp = (h - 10) / 2
        const from = Math.max(0, Math.floor(x0))
        const to = Math.min(w, Math.ceil(x1))
        for (let x = from; x < to; x++) {
          // 这一个像素里的最大振幅
          const a = Math.floor((x - x0) / (hop * pxPerSec))
          const b = Math.max(a + 1, Math.floor((x + 1 - x0) / (hop * pxPerSec)))
          let p = 0
          for (let i = Math.max(0, a); i < Math.min(take.peaks.length, b); i++) p = Math.max(p, take.peaks[i])
          const hh = Math.max(0.5, Math.min(1, p * 1.5) * amp)
          gc.fillRect(x, mid - hh, 1, hh * 2)
        }
      }
      const px = (t - view0) * pxPerSec
      if (px >= 0 && px <= w) {
        gc.fillStyle = cssVar('--cv-ink', '#ffffff')
        gc.fillRect(Math.round(px), 0, 1, h)
      }
    },
    [take, view0, pxPerSec, t],
  )

  // 鼠标处的读数：这一帧唱的是什么音、偏了多少音分
  const readout = (() => {
    if (!hover || hover.x < KEYS_W) return null
    const time = timeAt(hover.x)
    const parts = [formatTime(time)]
    const v = line && showVocal ? valueAt(line, time) : 0
    if (line && showVocal) parts.push(v ? `人声 ${label(v)}` : '没有人声')
    const r = showRec ? [...recLines, ...(takeLine ? [takeLine] : [])].map((l) => valueAt(l, time)).find((c) => c) : 0
    if (r) parts.push(`录音 ${label(r)}`)
    return parts.length > 1 ? parts.join('　') : null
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

  const seekAt = (clientX: number, el: HTMLElement, offset: number) => {
    const x = clientX - el.getBoundingClientRect().left + offset
    if (x > KEYS_W && !recording) engine.seek(Math.max(0, timeAt(x)))
  }
  const onWheel = (e: React.WheelEvent, offset: number) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left + offset
    // 在琴键上滚 / 按住 Alt 滚：上下挪音高（往下滚看低的音）
    if (offset === 0 && (x <= KEYS_W || e.altKey)) {
      const d = e.deltaY || e.deltaX
      if (d) movePitch(-Math.sign(d) * 2)
      return
    }
    if (e.ctrlKey || e.metaKey) {
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, Math.max(KEYS_W, x))
      return
    }
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    if (playing && follow) setFollow(false)
    setStart(Math.max(0, view0 + d / pxPerSec))
  }

  const endKeyDrag = () => {
    keyDrag.current = null
    setKeyDragging(false)
  }

  const takeSeconds = take ? take.peaks.length * take.hop : 0

  return (
    <div className="pitch-editor">
      <EditorRow className="toolbar-row">
        <button
          className="primary"
          disabled={!g || !!s.status?.busy || recording}
          onClick={() => g && void run(s, () => analyzePitch(s, g))}
          title={sourceLabel === '原始音频' ? '未分轨：伴奏会干扰，建议先分轨（或使用「一键扒歌」）' : `用${sourceLabel}识别`}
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
        <span className="pitch-legend">
          <label className="check" title="显示 / 隐藏人声的音高线和音符块">
            <input type="checkbox" checked={showVocal} onChange={(e) => setShowVocal(e.target.checked)} />
            <i style={{ background: LINE }} />
            人声
          </label>
          <label className="check" title="显示 / 隐藏录音的音高线">
            <input type="checkbox" checked={showRec} onChange={(e) => setShowRec(e.target.checked)} />
            <i style={{ background: RECORDING_COLOR }} />
            录音
          </label>
        </span>
        {doc.transpose !== 0 && pitch && (
          <span className="muted">人声按移调 {doc.transpose > 0 ? `+${doc.transpose}` : doc.transpose} 显示</span>
        )}
        <span className="pitch-readout mono">{readout ?? ''}</span>
      </EditorRow>
      <div
        className="pitch-canvas"
        ref={boxRef}
        style={{ cursor: keyDragging ? 'grabbing' : hover && hover.x <= KEYS_W ? 'ns-resize' : undefined }}
        title={hover && hover.x <= KEYS_W ? '上下拖动（或滚轮）调整音高范围，双击复位' : undefined}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setHover({ x: e.clientX - r.left, y: e.clientY - r.top })
          // 拖琴键：往下拖露出上面的高音（像拖纸一样）
          if (keyDrag.current) setPitchOff(keyDrag.current.off + (e.clientY - keyDrag.current.y) / rowPx)
        }}
        onPointerLeave={() => setHover(null)}
        onPointerDown={(e) => {
          if (e.clientX - e.currentTarget.getBoundingClientRect().left <= KEYS_W) {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            keyDrag.current = { y: e.clientY, off: pitchOff }
            setKeyDragging(true)
            return
          }
          seekAt(e.clientX, e.currentTarget, 0)
        }}
        onPointerUp={endKeyDrag}
        onPointerCancel={endKeyDrag}
        onDoubleClick={(e) => {
          if (e.clientX - e.currentTarget.getBoundingClientRect().left <= KEYS_W) setPitchOff(0)
        }}
        onWheel={(e) => onWheel(e, 0)}
      >
        <canvas ref={ref} />
        {!pitch && !recLines.length && !take && (
          <EmptyState variant="pitch">
            还没有音高线。点击「识别人声音高线」：先分轨（或使用「一键扒歌」）可提高识别准确度。橙色线为歌曲人声音高，方块为按半音归类的音符。
            <br />
            也可点击左下角的 ● 跟随伴奏演唱一段，青色线为你自己演唱的音高，可与原唱对比练习。
          </EmptyState>
        )}
      </div>
      <div className="pitch-take-row">
        <div className="pitch-rec-cell">
          <button
            className={`rec-btn ${recording ? 'on' : ''}`}
            disabled={rec.phase === 'starting' || counting}
            onClick={() => {
              // 录的时候总要看得到自己唱的线
              if (!recording) setShowRec(true)
              void startTake()
            }}
            title={
              recording
                ? '停止录音'
                : s.ui.countIn
                  ? `预备 ${s.ui.countIn} 小节后开始录音（可在「节拍器」中修改）`
                  : '从播放头开始跟随伴奏录音（实时显示演唱音高）'
            }
            aria-label={recording ? '停止录音' : '录音'}
          >
            <span />
          </button>
        </div>
        <div className="pitch-take" onPointerDown={(e) => seekAt(e.clientX, e.currentTarget, KEYS_W)} onWheel={(e) => onWheel(e, KEYS_W)}>
          <canvas ref={takeRef} />
          <div className="pitch-take-bar" onPointerDown={(e) => e.stopPropagation()}>
            {rec.error ? (
              <>
                <span className="warn">{rec.error}</span>
                <button onClick={clearRecorderError}>关闭</button>
              </>
            ) : recording ? (
              <span className="rec-live">{rec.phase === 'starting' ? '正在打开麦克风…' : `录音中 ${formatTime(takeSeconds)}`}</span>
            ) : take ? (
              <>
                <span className="muted">预备录音 {takeSeconds.toFixed(1)} 秒</span>
                <button
                  className="primary"
                  onClick={() => {
                    addRecording(s, take)
                    discardTake()
                  }}
                  title={`放入编排区的「${RECORDING_TRACK_NAME}」轨（位于人声轨下方），与已有录音重叠的部分将被覆盖`}
                >
                  并入「{RECORDING_TRACK_NAME}」轨
                </button>
                <button onClick={discardTake}>删除</button>
              </>
            ) : (
              <span className="muted">● 从播放头开始跟随伴奏录音，再按一次停止</span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/** 播放头旁边的小标签；pill = 圆角（此刻唱的音）。返回右边界 */
function tag(gc: CanvasRenderingContext2D, text: string, x: number, y: number, bg: string, fg: string, border: string, pill = false): number {
  gc.font = pill ? '600 11px -apple-system, sans-serif' : '10px -apple-system, sans-serif'
  gc.textBaseline = 'middle'
  const w = gc.measureText(text).width + (pill ? 10 : 6)
  const h = pill ? 16 : 13
  gc.fillStyle = bg
  gc.strokeStyle = border
  gc.beginPath()
  gc.roundRect(x, y - h / 2, w, h, pill ? 8 : 3)
  gc.fill()
  gc.stroke()
  gc.fillStyle = fg
  gc.fillText(text, x + (pill ? 5 : 3), y + 0.5)
  return x + w
}

/** 某一刻的音高（离最近一帧不超过 1.5 帧；没唱是 0） */
function valueAt(l: Line, time: number): number {
  const i = lowerBound(l.t, time)
  for (const k of [i - 1, i]) if (k >= 0 && k < l.t.length && Math.abs(l.t[k] - time) <= l.hop * 1.5 && l.c[k]) return l.c[k]
  return 0
}

/** 最后 within 秒里最新的一个音高（录音时显示"现在唱的"） */
function lastValue(l: Line, within: number): number {
  const n = Math.ceil(within / l.hop)
  for (let i = l.c.length - 1; i >= Math.max(0, l.c.length - n); i--) if (l.c[i]) return l.c[i]
  return 0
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
