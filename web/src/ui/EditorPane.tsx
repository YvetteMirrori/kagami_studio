import { useSession } from '../daw/sessionContext'
import ChordEditor from './editors/ChordEditor'
import FlexEditor from './editors/FlexEditor'
import LyricsEditor from './editors/LyricsEditor'
import MetronomeEditor from './editors/MetronomeEditor'
import Mixer from './editors/Mixer'
import PitchEditor from './editors/PitchEditor'
import SectionsEditor from './editors/SectionsEditor'
import TempoEditor from './editors/TempoEditor'


/**
 * 下方区域的内容。
 *
 * 页签和容器都在 Dock 里（见 EditorPane 在 App 里的挂载点），这里只渲染当前页签的内容。
 * 这样「切换视图」的控件只有一个地方，不用同时维护面板内外两排行。
 *
 * 高度由 --bottom-h 控制（Dock 的拖动手柄改），这里不再自己存一份。
 */
export default function EditorPane() {
  const s = useSession()
  return (
    <div className="editor-body">
      {s.ui.editor === 'mixer' && <Mixer />}
      {s.ui.editor === 'flex' && <FlexEditor />}
      {s.ui.editor === 'tempo' && <TempoEditor />}
      {s.ui.editor === 'chords' && <ChordEditor />}
      {s.ui.editor === 'lyrics' && <LyricsEditor />}
      {s.ui.editor === 'pitch' && <PitchEditor />}
      {s.ui.editor === 'metronome' && <MetronomeEditor />}
      {s.ui.editor === 'sections' && <SectionsEditor />}
    </div>
  )
}
