import { useState } from 'react'
import { engine } from '../../audio/engine'
import { barAtBeat, formatBarBeat, timeOf } from '../../daw/grid'
import {
  addLoopFromRange,
  addMarkerAtPlayhead,
  loopMarkerSection,
  markerAt,
  removeLoop,
  removeMarker,
  renameLoop,
  renameMarker,
  sortedMarkers,
  activateLoop,
} from '../../daw/markers'
import { useSession } from '../../daw/sessionContext'
import type { Doc } from '../../daw/types'
import { InlineHelp } from './SectionHeading'

/**
 * 「段落」页：标记 + 命名循环。
 *
 * 这两件事放一个页里，是因为它们是同一个动作的两半：
 * 先在标尺上标出「这是主歌」，再把主歌设成循环开始磨。
 * 分开放会让人在两个页签之间来回跳。
 */
export default function SectionsEditor() {
  const s = useSession()
  const { doc, ui } = s
  const markers = sortedMarkers(doc.markers)
  const [editing, setEditing] = useState<{ kind: 'marker' | 'loop'; id: string } | null>(null)

  const seek = (beat: number) => engine.seek(Math.max(0, timeOf(doc, beat)))

  return (
    <div className="sections-editor">
      <section className="sec-block">
        <header className="sec-head">
          <h3>段落标记</h3>
          <span className="hint">{markers.length ? `${markers.length} 个` : '还没有'}</span>
          <InlineHelp helpId="sections.markers" />
          <button className="sec-add" onClick={() => addMarkerAtPlayhead(s)} title="在播放头位置加一个标记">
            + 在播放头加
          </button>
        </header>
        {markers.length === 0 ? (
          <p className="sec-empty">把播放头放到主歌、副歌开始的地方，点「+ 在播放头加」。标好后在标尺上点名字就能跳过去。</p>
        ) : (
          <ul className="sec-list">
            {markers.map((m) => {
              const here = ui.currentMarker === m.id
              return (
                <li key={m.id} className={`sec-item ${here ? 'on' : ''}`}>
                  <button className="sec-jump" onClick={() => { s.setUi({ currentMarker: m.id }); seek(m.beat) }} title="跳到这个标记">
                    {formatPosition(doc, m.beat)}
                  </button>
                  {editing?.kind === 'marker' && editing.id === m.id ? (
                    <input
                      className="sec-name-input"
                      autoFocus
                      defaultValue={m.name}
                      onBlur={(e) => {
                        renameMarker(s, m.id, e.target.value)
                        setEditing(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') setEditing(null)
                      }}
                    />
                  ) : (
                    <button className="sec-name" onClick={() => setEditing({ kind: 'marker', id: m.id })} title="改名">
                      {m.name}
                    </button>
                  )}
                  <button className="sec-loop" onClick={() => loopMarkerSection(s, m.id)} title="循环这一段（到下一个标记）">
                    循环
                  </button>
                  <button className="sec-del" onClick={() => removeMarker(s, m.id)} title="删除标记">
                    ×
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="sec-block">
        <header className="sec-head">
          <h3>循环</h3>
          <span className="hint">{doc.loops.length ? `${doc.loops.length} 条` : '还没有'}</span>
          <InlineHelp helpId="sections.loops" />
          <button className="sec-add" onClick={() => addLoopFromRange(s)} disabled={!ui.range} title="把编排区里的选区存成一条循环">
            + 存选区
          </button>
        </header>
        {doc.loops.length === 0 ? (
          <p className="sec-empty">在编排区里选一段（或用底部的小节选择），点「+ 存选区」，之后就能在这几条循环之间来回切。</p>
        ) : (
          <ul className="sec-list">
            {doc.loops.map((l) => {
              const here = ui.cycleId === l.id
              return (
                <li key={l.id} className={`sec-item ${here ? 'on' : ''}`}>
                  <button className="sec-jump" onClick={() => { activateLoop(s, l.id); seek(l.start) }} title="切换并从这个循环开头开始播">
                    {formatPosition(doc, l.start)}
                  </button>
                  {editing?.kind === 'loop' && editing.id === l.id ? (
                    <input
                      className="sec-name-input"
                      autoFocus
                      defaultValue={l.name}
                      onBlur={(e) => {
                        renameLoop(s, l.id, e.target.value)
                        setEditing(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') setEditing(null)
                      }}
                    />
                  ) : (
                    <button className="sec-name" onClick={() => setEditing({ kind: 'loop', id: l.id })} title="改名">
                      {l.name}
                    </button>
                  )}
                  <span className="sec-len">{Math.max(1, barAtBeat(doc.meters, l.end).bar - barAtBeat(doc.meters, l.start).bar + 1)} 小节</span>
                  <button className="sec-del" onClick={() => removeLoop(s, l.id)} title="删除这条循环">
                    ×
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="sec-block sec-now">
        <header className="sec-head">
          <h3>现在</h3>
        </header>
        <div className="sec-now-body">
          <span>
            当前段落：<b>{markerAt(doc.markers, ui.cycle?.start ?? 0)?.name ?? '（未标记）'}</b>
          </span>
          <span>
            循环：
            <b>{ui.cycleOn && ui.cycle ? `${formatBarBeat(doc.meters, ui.cycle.start)} – ${formatBarBeat(doc.meters, ui.cycle.end)}` : '关'}</b>
          </span>
        </div>
      </section>
    </div>
  )
}

/** 标记列表里的位置显示：小节.拍（和 LCD 一致） */
const formatPosition = (doc: Doc, beat: number) => formatBarBeat(doc.meters, beat)
