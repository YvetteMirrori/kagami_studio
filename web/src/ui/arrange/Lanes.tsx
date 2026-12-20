/**
 * 全局轨的泳道：和弦、歌词、拍号。
 *
 * 这三条都是「在 canvas 上铺一层时间块 + 原地输入框」的同一个套路，
 * 所以放在一起；片段那条（TrackLane）要画波形、Flex 标记，单独一个文件。
 */
import { useMemo, useRef, useState } from 'react'
import { engine } from '../../audio/engine'
import { barAtBeat, barStart, beatOf, timeOf } from '../../daw/grid'
import { hasRuby, langOf, lyricBlocks, setLyric } from '../../daw/lyrics'
import { removeMeterAt, setMeterAt } from '../../daw/ops'
import { useSession } from '../../daw/sessionContext'
import { useCanvas } from '../canvas'
import { drawLyric } from '../lyricText'
import { chordName, parseChord, transposeChord } from '../music'
import { cssVar } from '../theme'
import { cv, drawGrid, type View } from './shared'

/* ============================== 和弦轨 ============================== */

export function ChordLane({ view }: { view: View }) {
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
      s.setStatus({ text: `无法识别「${edit.text}」；和弦请写为 C、F#m7、Bb/D，或 N 表示无和弦`, error: true })
      return
    }
    // 输入的是移调后听到的和弦，存成原调的
    const chord = transposeChord(parsed, -doc.transpose)
    s.dispatch({ type: 'patch', patch: { chords: doc.chords.map((c, i) => (i === edit.index ? { ...c, ...chord } : c)) } })
  }
  return (
    <div
      className="lane chord-lane"
      title="点击和弦跳转；双击修改和弦"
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
export function LyricsLane({ view }: { view: View }) {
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
        g.fillText(doc.lyrics.length ? '歌词尚未对时间：请在下方「歌词」中打点' : '文件 → 导入歌词，或在下方「歌词」里粘贴', 8, h / 2)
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
      title="点击句子跳转；左右拖动修改开始时间；双击修改文字"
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

/* ============================== 拍号轨 ============================== */

export function SignatureLane({ view }: { view: View }) {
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
      title="双击某小节，从该处开始更换拍号；右键点击拍号标记可删除"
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
