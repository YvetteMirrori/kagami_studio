import { useEffect, useMemo, useRef, useState } from 'react'
import { engine, usePlayhead } from '../../audio/engine'
import { barAtBeat, barStart, beatOf, beatsPerBarAt, timeOf } from '../../daw/grid'
import { analyzeChords, currentGroup } from '../../daw/ops'
import { useSession } from '../../daw/sessionContext'
import type { ChordSegment, KeyInfo } from '../../daw/types'
import { EditorRow, EmptyState } from '../controls'
import { run } from '../tasks'
import { chordDegree, chordName, noteName, usesFlats } from '../music'
import TransposeControl from '../TransposeControl'
import { InlineHelp } from './SectionHeading'

/** 和弦谱：按小节排列，跟着播放高亮；可以切换级数、移调（整首歌的音高跟着变）、改调、对齐到拍 */
export default function ChordEditor() {
  const s = useSession()
  const { doc } = s
  const g = currentGroup(s)
  const t = usePlayhead()
  const [mode, setMode] = useState<'name' | 'degree'>('name')
  const [pop, setPop] = useState<'settings' | 'more' | null>(null)
  const settingsWrapRef = useRef<HTMLSpanElement>(null)
  const moreWrapRef = useRef<HTMLSpanElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const transpose = doc.transpose
  const hasChords = doc.chords.length > 0

  /** 弹出层（调性与移调、更多操作）：点外面或按 Esc 关闭 */
  useEffect(() => {
    if (!pop) return
    const wrap = pop === 'settings' ? settingsWrapRef.current : moreWrapRef.current
    const onDown = (e: PointerEvent) => {
      if (wrap && !wrap.contains(e.target as Node)) setPop(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPop(null)
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [pop])

  const bars = useMemo(() => {
    const chords = doc.chords.filter((c) => c.label !== 'N')
    if (!chords.length) return []
    const first = Math.max(0, barAtBeat(doc.meters, beatOf(doc, chords[0].start)).bar)
    const last = barAtBeat(doc.meters, beatOf(doc, chords[chords.length - 1].end) - 1e-3).bar
    const out: {
      bar: number
      start: number
      end: number
      beats: number
      marker: string | null
      items: { c: ChordSegment; from: number; to: number }[]
    }[] = []
    for (let bar = first; bar <= last && bar - first < 2000; bar++) {
      const b0 = barStart(doc.meters, bar)
      const b1 = barStart(doc.meters, bar + 1)
      const t0 = timeOf(doc, b0)
      const t1 = timeOf(doc, b1)
      const items = doc.chords
        .filter((c) => c.end > t0 + 0.05 && c.start < t1 - 0.05)
        .map((c) => ({ c, from: Math.max(0, (c.start - t0) / (t1 - t0)), to: Math.min(1, (c.end - t0) / (t1 - t0)) }))
      const beats = Math.max(1, beatsPerBarAt(doc.meters, bar))
      const marker = doc.markers.find((m) => m.beat >= b0 - 1e-6 && m.beat < b1 - 1e-6)?.name ?? null
      out.push({ bar, start: t0, end: t1, beats, marker, items })
    }
    return out
  }, [doc])

  /** 每个和弦的开始和结束挪到最近的拍上（识别结果常常差几十毫秒） */
  const snapToBeats = () => {
    const snapT = (x: number) => timeOf(doc, Math.round(beatOf(doc, x)))
    const chords = doc.chords
      .map((c) => ({ ...c, start: snapT(c.start), end: snapT(c.end) }))
      .filter((c) => c.end - c.start > 1e-3)
      .reduce<ChordSegment[]>((acc, c) => {
        const prev = acc[acc.length - 1]
        if (prev && prev.label === c.label) prev.end = c.end
        else acc.push({ ...c })
        return acc
      }, [])
    s.dispatch({ type: 'patch', patch: { chords } })
  }

  const label = (c: ChordSegment) => (mode === 'degree' ? chordDegree(c, doc.key) : chordName(c, doc.key, transpose))

  // 加 1ms 容差：Tone 的 transport.seconds 读回来可能比 seek 目标少数十微秒，
  // 正好落在小节起点的跳转 / 播放会因此把上一小节当成当前小节
  const currentBar = bars.find((b) => t + 1e-3 >= b.start && t + 1e-3 < b.end)?.bar ?? -1

  /**
   * 当前小节换行时把这一行尽量滚到可视区中间；开头 / 结尾几行受滚动边界限制，自然贴边。
   * 只在当前小节变化时触发，直接写 scrollTop（不依赖平滑滚动的动画时序）。
   */
  useEffect(() => {
    if (currentBar < 0) return
    const grid = gridRef.current
    const el = grid?.querySelector<HTMLElement>('.chord-bar.current')
    if (!grid || !el) return
    const gr = grid.getBoundingClientRect()
    const er = el.getBoundingClientRect()
    const rowCenter = grid.scrollTop + (er.top - gr.top) + er.height / 2
    const max = Math.max(0, grid.scrollHeight - grid.clientHeight)
    const target = Math.max(0, Math.min(max, rowCenter - grid.clientHeight / 2))
    if (Math.abs(target - grid.scrollTop) > 2) grid.scrollTop = target
  }, [currentBar])

  return (
    <div className="chord-editor">
      <EditorRow className={`toolbar-row chord-toolbar ${hasChords ? 'has-more' : ''}`.trim()}>
        {!hasChords && (
          <button
            type="button"
            className="primary"
            disabled={!g}
            onClick={() => g && void run(s, () => analyzeChords(s, g))}
          >
            识别和弦
          </button>
        )}
        <span className="seg">
          <button type="button" className={mode === 'name' ? 'on' : ''} onClick={() => setMode('name')}>
            和弦名
          </button>
          <button type="button" className={mode === 'degree' ? 'on' : ''} onClick={() => setMode('degree')}>
            级数
          </button>
        </span>
        <span className="chord-pop-anchor" ref={settingsWrapRef}>
          <button
            type="button"
            className="chord-status-btn"
            aria-haspopup="dialog"
            aria-expanded={pop === 'settings'}
            title="调性与移调"
            onClick={() => setPop((p) => (p === 'settings' ? null : 'settings'))}
          >
            <span className="chord-status-text">
              原调{' '}
              {doc.key ? (
                <>
                  <KeyLabel k={doc.key} />
                  {transpose !== 0 && (
                    <>
                      {' → '}
                      <KeyLabel k={doc.key} transpose={transpose} />
                    </>
                  )}
                </>
              ) : (
                '未知'
              )}
            </span>
            <span className="chord-caret" aria-hidden="true">
              ▾
            </span>
          </button>
          {pop === 'settings' && (
            <div className="chord-pop" role="dialog" aria-label="调性与移调">
              <div className="chord-pop-title">调性与移调</div>
              <EditorRow>
                <span className="label">原调</span>
                <KeySelect value={doc.key} onChange={(key) => s.dispatch({ type: 'patch', patch: { key } })} />
              </EditorRow>
              <EditorRow>
                <span className="label" title="整首歌升降调：播放与导出的音高都会改变，和弦名同步更新">
                  移调
                </span>
                <TransposeControl />
              </EditorRow>
            </div>
          )}
        </span>
        {hasChords && (
          <span className="chord-pop-anchor chord-more-anchor" ref={moreWrapRef}>
            <button
              type="button"
              className="chord-more-btn"
              aria-haspopup="menu"
              aria-expanded={pop === 'more'}
              aria-label="更多操作"
              title="更多操作"
              onClick={() => setPop((p) => (p === 'more' ? null : 'more'))}
            >
              ⋯
            </button>
            {pop === 'more' && (
              <div className="chord-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  disabled={!g}
                  onClick={() => {
                    setPop(null)
                    if (g) void run(s, () => analyzeChords(s, g))
                  }}
                >
                  重新识别和弦
                </button>
                <button
                  type="button"
                  role="menuitem"
                  title="和弦变化对齐到最近的拍"
                  onClick={() => {
                    setPop(null)
                    snapToBeats()
                  }}
                >
                  对齐到拍
                </button>
              </div>
            )}
          </span>
        )}
        <InlineHelp helpId="chords.detect" />
      </EditorRow>
      {bars.length === 0 ? (
        <EmptyState>还没有和弦。点击「识别和弦」，结果会按小节排列在此处，并显示在编排区上方的和弦轨。</EmptyState>
      ) : (
        <div className="chord-grid" ref={gridRef}>
          {bars.map((b) => {
            const current = b.bar === currentBar
            return (
              <div key={b.bar} className={`chord-bar ${current ? 'current' : ''}`} onClick={() => engine.seek(b.start)}>
                {b.marker && (
                  <span className="chord-bar-marker" title={b.marker}>
                    {b.marker}
                  </span>
                )}
                <span className="chord-bar-num">{b.bar + 1}</span>
                {Array.from({ length: Math.max(0, b.beats - 1) }, (_, i) => (
                  <span
                    key={i}
                    className="chord-beat-line"
                    style={{ left: `${((i + 1) / b.beats) * 100}%` }}
                    aria-hidden="true"
                  />
                ))}
                <div className="chord-bar-body">
                  {b.items.map(({ c, from, to }, i) => {
                    const playing = t >= c.start && t < c.end
                    const continued = c.start < b.start - 0.05
                    return (
                      <span
                        key={i}
                        className={`chord-cell ${playing ? 'playing' : ''} ${continued ? 'continued' : ''} ${c.label === 'N' ? 'none' : ''}`}
                        style={{ flexGrow: Math.max(0.05, to - from), flexBasis: 0 }}
                        onClick={(e) => {
                          e.stopPropagation()
                          engine.seek(Math.max(c.start, b.start))
                        }}
                      >
                        {continued ? '·' : label(c)}
                      </span>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** 调名拆成「音名 + 大/小调」两个文本节点，让 DOM 翻译层能翻后半段 */
function KeyLabel({ k, transpose = 0 }: { k: KeyInfo; transpose?: number }) {
  const root = (k.root + transpose + 12) % 12
  const flat = usesFlats({ ...k, root })
  return (
    <>
      {noteName(root, flat)}
      {' '}
      {k.mode === 'major' ? '大调' : '小调'}
    </>
  )
}

function KeySelect({ value, onChange }: { value: KeyInfo | null; onChange: (k: KeyInfo | null) => void }) {
  const options: KeyInfo[] = []
  for (let r = 0; r < 12; r++) {
    options.push({ root: r, mode: 'major', name: noteName(r, true) })
    options.push({ root: r, mode: 'minor', name: `${noteName(r, true)}m` })
  }
  const id = value ? `${value.root}-${value.mode}` : ''
  return (
    <select
      value={id}
      aria-label="调"
      onChange={(e) => {
        const k = options.find((o) => `${o.root}-${o.mode}` === e.target.value) ?? null
        onChange(k)
      }}
    >
      <option value="">未知</option>
      {options.map((o) => (
        <option key={`${o.root}-${o.mode}`} value={`${o.root}-${o.mode}`}>
          <KeyLabel k={o} />
        </option>
      ))}
    </select>
  )
}
