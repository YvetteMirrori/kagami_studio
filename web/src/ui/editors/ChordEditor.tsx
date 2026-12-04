import { useMemo, useState } from 'react'
import { engine, usePlayhead } from '../../audio/engine'
import { barAtBeat, barStart, beatOf, timeOf } from '../../daw/grid'
import { analyzeChords, currentGroup } from '../../daw/ops'
import { useSession } from '../../daw/sessionContext'
import type { ChordSegment, KeyInfo } from '../../daw/types'
import { run } from '../tasks'
import { chordDegree, chordName, keyName, noteName } from '../music'

/** 和弦谱：按小节排列，跟着播放高亮；可以切换级数、移调、改调、对齐到拍 */
export default function ChordEditor() {
  const s = useSession()
  const { doc } = s
  const g = currentGroup(s)
  const t = usePlayhead()
  const [mode, setMode] = useState<'name' | 'degree'>('name')
  const [transpose, setTranspose] = useState(0)

  const bars = useMemo(() => {
    const chords = doc.chords.filter((c) => c.label !== 'N')
    if (!chords.length) return []
    const first = Math.max(0, barAtBeat(doc.meters, beatOf(doc, chords[0].start)).bar)
    const last = barAtBeat(doc.meters, beatOf(doc, chords[chords.length - 1].end) - 1e-3).bar
    const out: { bar: number; start: number; end: number; items: { c: ChordSegment; from: number; to: number }[] }[] = []
    for (let bar = first; bar <= last && bar - first < 2000; bar++) {
      const b0 = barStart(doc.meters, bar)
      const b1 = barStart(doc.meters, bar + 1)
      const t0 = timeOf(doc, b0)
      const t1 = timeOf(doc, b1)
      const items = doc.chords
        .filter((c) => c.end > t0 + 0.05 && c.start < t1 - 0.05)
        .map((c) => ({ c, from: Math.max(0, (c.start - t0) / (t1 - t0)), to: Math.min(1, (c.end - t0) / (t1 - t0)) }))
      out.push({ bar, start: t0, end: t1, items })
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

  return (
    <div className="chord-editor">
      <div className="ed-row toolbar-row">
        <button className="primary" disabled={!g} onClick={() => g && void run(s, () => analyzeChords(s, g))}>
          {doc.chords.length ? '重新识别和弦' : '识别和弦'}
        </button>
        <span className="seg">
          <button className={mode === 'name' ? 'on' : ''} onClick={() => setMode('name')}>
            和弦名
          </button>
          <button className={mode === 'degree' ? 'on' : ''} onClick={() => setMode('degree')}>
            级数
          </button>
        </span>
        <span className="label">移调</span>
        <button onClick={() => setTranspose((x) => x - 1)} disabled={mode === 'degree'} aria-label="降半音">
          −
        </button>
        <span className="mono">{transpose > 0 ? `+${transpose}` : transpose}</span>
        <button onClick={() => setTranspose((x) => x + 1)} disabled={mode === 'degree'} aria-label="升半音">
          +
        </button>
        <span className="label">调</span>
        <KeySelect value={doc.key} onChange={(key) => s.dispatch({ type: 'patch', patch: { key } })} />
        {doc.key && transpose !== 0 && mode === 'name' && <span className="muted">显示为 {keyName(doc.key, transpose)}</span>}
        <button disabled={!doc.chords.length} onClick={snapToBeats} title="和弦变化对齐到最近的拍">
          对齐到拍
        </button>
        <span className="hint">分过轨再识别更准（会去掉人声和鼓）。双击编排区和弦轨上的和弦可以手动改。</span>
      </div>
      {bars.length === 0 ? (
        <div className="editor-empty">还没有和弦。点「识别和弦」，结果会按小节排在这里，也会显示在编排区上方的和弦轨。</div>
      ) : (
        <div className="chord-grid">
          {bars.map((b) => {
            const current = t >= b.start && t < b.end
            return (
              <div key={b.bar} className={`chord-bar ${current ? 'current' : ''}`} onClick={() => engine.seek(b.start)}>
                <span className="chord-bar-num">{b.bar + 1}</span>
                <div className="chord-bar-body">
                  {b.items.map(({ c, from, to }, i) => {
                    const playing = t >= c.start && t < c.end
                    const continued = c.start < b.start - 0.05
                    return (
                      <span
                        key={i}
                        className={`chord-cell ${playing ? 'playing' : ''} ${continued ? 'continued' : ''} ${c.label === 'N' ? 'none' : ''}`}
                        style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }}
                        onClick={(e) => {
                          e.stopPropagation()
                          engine.seek(Math.max(c.start, b.start))
                        }}
                      >
                        {continued ? '' : label(c)}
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
          {keyName(o)}
        </option>
      ))}
    </select>
  )
}
