import { useRef, useState } from 'react'
import { useSession, type EditorTab } from '../daw/sessionContext'
import ChordEditor from './editors/ChordEditor'
import FlexEditor from './editors/FlexEditor'
import LyricsEditor from './editors/LyricsEditor'
import MetronomeEditor from './editors/MetronomeEditor'
import PitchEditor from './editors/PitchEditor'
import Mixer from './editors/Mixer'
import TempoEditor from './editors/TempoEditor'

const TABS: { id: EditorTab; label: string }[] = [
  { id: 'mixer', label: '调音台' },
  { id: 'flex', label: 'Flex 编辑' },
  { id: 'tempo', label: '速度与拍子' },
  { id: 'chords', label: '和弦' },
  { id: 'lyrics', label: '歌词' },
  { id: 'pitch', label: '音高线' },
  { id: 'metronome', label: '节拍器' },
]

const HEIGHT_KEY = 'kagami.editorHeight'
const loadHeight = () => {
  try {
    const v = Number(localStorage.getItem(HEIGHT_KEY))
    return v >= 140 && v <= 700 ? v : 290
  } catch {
    return 290
  }
}

/** 下方的编辑器区域：拖上边缘调高度 */
export default function EditorPane() {
  const s = useSession()
  const [height, setHeight] = useState(loadHeight)
  const drag = useRef<{ y: number; h: number } | null>(null)
  return (
    <div className="editor-pane" style={{ height }}>
      <div
        className="editor-resize"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { y: e.clientY, h: height }
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          setHeight(Math.min(innerHeight - 260, Math.max(140, drag.current.h + drag.current.y - e.clientY)))
        }}
        onPointerUp={() => {
          drag.current = null
          try {
            localStorage.setItem(HEIGHT_KEY, String(height))
          } catch {
            /* 不保存也没关系 */
          }
        }}
      />
      <div className="editor-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={s.ui.editor === t.id}
            className={`editor-tab ${s.ui.editor === t.id ? 'on' : ''}`}
            onClick={() => s.setUi({ editor: t.id })}
          >
            {t.label}
          </button>
        ))}
        <button className="editor-close" title="关闭编辑器（X）" onClick={() => s.setUi({ editorOpen: false })}>
          ✕
        </button>
      </div>
      <div className="editor-body">
        {s.ui.editor === 'mixer' && <Mixer />}
        {s.ui.editor === 'flex' && <FlexEditor />}
        {s.ui.editor === 'tempo' && <TempoEditor />}
        {s.ui.editor === 'chords' && <ChordEditor />}
        {s.ui.editor === 'lyrics' && <LyricsEditor />}
        {s.ui.editor === 'pitch' && <PitchEditor />}
        {s.ui.editor === 'metronome' && <MetronomeEditor />}
      </div>
    </div>
  )
}
