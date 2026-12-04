import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { engine } from './audio/engine'
import { beatOf, snapBeat, timeOf } from './daw/grid'
import { placement } from './daw/regions'
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  importAudio,
  pasteAt,
  splitAt,
  splitRange,
} from './daw/ops'
import { SessionProvider } from './daw/Session'
import { useSession } from './daw/sessionContext'
import { isProjectFile, openProjectFile } from './project/projectFile'
import Arrange from './ui/Arrange'
import ControlBar from './ui/ControlBar'
import EditorPane from './ui/EditorPane'
import MenuBar from './ui/MenuBar'
import StatusBar from './ui/StatusBar'
import './ui/daw.css'

export default function App() {
  return (
    <SessionProvider>
      <Shell />
    </SessionProvider>
  )
}

function Shell() {
  const s = useSession()
  const sRef = useRef(s)
  useLayoutEffect(() => {
    sRef.current = s
    // 开发时给自动测试看工程状态
    if (import.meta.env.DEV) Object.assign(window, { __kagami: s, __kagamiLib: { placement, timeOf, beatOf, engine } })
  })
  const [dragOver, setDragOver] = useState(false)

  // 全局快捷键（输入框里打字时不算）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = sRef.current
      const target = e.target as HTMLElement
      if (target.closest('input, select, textarea, [contenteditable]')) return
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      const at = () => snapBeat(s.doc.meters, beatOf(s.doc, engine.seconds), s.ui.snap)
      const handled = () => e.preventDefault()
      if (key === ' ') {
        handled()
        void engine.toggle()
      } else if (key === 'enter' || key === 'home') {
        handled()
        engine.seek(0)
      } else if (mod && key === 'z') {
        handled()
        s.dispatch({ type: e.shiftKey ? 'redo' : 'undo' })
      } else if (mod && key === 'y') {
        handled()
        s.dispatch({ type: 'redo' })
      } else if (mod && key === 'x') {
        handled()
        cutSelection(s)
      } else if (mod && key === 'c') {
        handled()
        copySelection(s)
      } else if (mod && key === 'v') {
        handled()
        pasteAt(s, at(), e.shiftKey)
      } else if (mod && key === 'd') {
        handled()
        duplicateSelection(s)
      } else if (mod && key === 't') {
        handled()
        if (s.ui.range && s.ui.range.end > s.ui.range.start) splitRange(s)
        else splitAt(s, at())
      } else if (mod && key === 'a') {
        handled()
        s.setUi({ selected: s.doc.tracks.flatMap((t) => t.regions.map((r) => r.id)), range: null })
      } else if (key === 'delete' || key === 'backspace') {
        handled()
        deleteSelection(s, e.shiftKey)
      } else if (key === 'escape') {
        s.setUi({ selected: [], range: null })
      } else if (key === 'c' && !mod) {
        s.setUi((u) => ({ cycleOn: !u.cycleOn && !!u.cycle }))
      } else if (key === 'k' && !mod) {
        s.dispatch({ type: 'patch', patch: { click: { ...s.doc.click, mute: !s.doc.click.mute } } })
      } else if (key === 'x' && !mod) {
        s.setUi((u) => ({ editorOpen: !u.editorOpen }))
      } else if (key === 't' && !mod) {
        s.setUi((u) => ({ tool: u.tool === 'pointer' ? 'scissors' : 'pointer' }))
      } else if ((key === '=' || key === '+') && !mod) {
        s.setUi((u) => ({ zoom: Math.min(800, u.zoom * 1.25) }))
      } else if (key === '-' && !mod) {
        s.setUi((u) => ({ zoom: Math.max(2, u.zoom / 1.25) }))
      } else if ((key === 'm' || key === 's') && !mod) {
        const t = s.doc.tracks.find((x) => x.id === s.ui.currentTrack)
        if (t) s.dispatch({ type: 'track', id: t.id, patch: key === 'm' ? { mute: !t.mute } : { solo: !t.solo } })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 把文件拖进窗口：音频导入成新轨，.kagami 打开工程
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    for (const file of Array.from(e.dataTransfer.files)) {
      try {
        if (isProjectFile(file)) await openProjectFile(s, file)
        else await importAudio(s, file)
      } catch (err) {
        s.setStatus({ text: (err as Error).message || `无法打开「${file.name}」`, error: true })
      }
    }
  }

  return (
    <div
      className={`shell ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false)
      }}
      onDrop={(e) => void onDrop(e)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <MenuBar />
      <ControlBar />
      <Arrange />
      {s.ui.editorOpen && <EditorPane />}
      <StatusBar />
    </div>
  )
}
