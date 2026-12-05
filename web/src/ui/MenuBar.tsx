import { useState } from 'react'
import { downloadBlob } from '../audio/clip'
import { engine } from '../audio/engine'
import { SEPARATION_MODELS } from '../audio/stems'
import { bounce } from '../daw/bounce'
import { beatOf, snapBeat, timeOf } from '../daw/grid'
import {
  analyzeChords,
  analyzePitch,
  analyzeTempo,
  copySelection,
  currentGroup,
  cutSelection,
  deleteSelection,
  detectFlex,
  duplicateSelection,
  importAudio,
  pasteAt,
  splitAt,
  splitRange,
} from '../daw/ops'
import { projectEnd } from '../daw/regions'
import { useSession, type EditorTab, type Session } from '../daw/sessionContext'
import { openProjectFile, PROJECT_EXT, projectFileName, saveProject } from '../project/projectFile'
import ContextMenu, { type MenuItem } from './ContextMenu'
import { exportLyrics, importLyricsFile } from './lyricsImport'
import { run, runOneClick, runSeparation } from './tasks'

/** 顶部菜单栏 */
export default function MenuBar() {
  const s = useSession()
  const [open, setOpen] = useState<{ name: string; x: number; y: number } | null>(null)
  const [audioInput, setAudioInput] = useState<HTMLInputElement | null>(null)
  const [projectInput, setProjectInput] = useState<HTMLInputElement | null>(null)
  const [lyricsInput, setLyricsInput] = useState<HTMLInputElement | null>(null)
  const group = currentGroup(s)

  const menus: Record<string, MenuItem[]> = {
    文件: [
      { label: '导入音频…', shortcut: '拖入窗口', action: () => audioInput?.click() },
      { label: `打开工程（${PROJECT_EXT}）…`, action: () => projectInput?.click() },
      { label: '导入歌词（LRC / TXT）…', action: () => lyricsInput?.click() },
      { label: '导出歌词（LRC）', disabled: !s.doc.lyrics.some((l) => l.start !== null), action: () => exportLyrics(s) },
      { separator: true },
      { label: '保存工程', action: () => void runSave(s, true) },
      { label: '保存工程（不含分轨，文件小）', action: () => void runSave(s, false) },
      { separator: true },
      { label: '导出混音（WAV）', disabled: !s.doc.tracks.length, action: () => void run(s, () => exportMix(s, false)) },
      { label: '导出循环范围的混音（WAV）', disabled: !s.ui.cycle, action: () => void run(s, () => exportMix(s, true)) },
    ],
    编辑: [
      { label: '撤销', shortcut: '⌘Z', disabled: !s.history.past.length, action: () => s.dispatch({ type: 'undo' }) },
      { label: '重做', shortcut: '⇧⌘Z', disabled: !s.history.future.length, action: () => s.dispatch({ type: 'redo' }) },
      { separator: true },
      { label: '剪切', shortcut: '⌘X', action: () => cutSelection(s) },
      { label: '拷贝', shortcut: '⌘C', action: () => void copySelection(s) },
      { label: '粘贴到播放头', shortcut: '⌘V', disabled: !s.clipboard, action: () => pasteAt(s, playheadSnapped(s)) },
      { label: '插入粘贴', shortcut: '⇧⌘V', disabled: !s.clipboard, action: () => pasteAt(s, playheadSnapped(s), true) },
      { label: '删除', shortcut: '⌫', action: () => deleteSelection(s) },
      { label: '删除并前移（波纹删除）', shortcut: '⇧⌫', disabled: !s.ui.range, action: () => deleteSelection(s, true) },
      { label: '重复', shortcut: '⌘D', action: () => duplicateSelection(s) },
      { separator: true },
      { label: '在播放头处切开', shortcut: '⌘T', action: () => splitAt(s, playheadSnapped(s)) },
      { label: '按选区两端切开', disabled: !s.ui.range, action: () => splitRange(s) },
      { label: '全选片段', shortcut: '⌘A', action: () => s.setUi({ selected: s.doc.tracks.flatMap((t) => t.regions.map((r) => r.id)), range: null }) },
    ],
    轨道: [
      ...SEPARATION_MODELS.map((m) => ({
        label: `分轨：${m.label}`,
        disabled: !group,
        action: () => group && void runSeparation(s, group.id, m.id),
      })),
      { separator: true as const },
      {
        label: '删除当前轨',
        disabled: !s.ui.currentTrack,
        action: () => s.dispatch({ type: 'tracks', tracks: s.doc.tracks.filter((t) => t.id !== s.ui.currentTrack) }),
      },
    ],
    分析: [
      {
        label: '一键扒歌（速度 + 六轨分轨 + 音高线）',
        disabled: !group || !!s.status?.busy,
        action: () => group && void runOneClick(s, group.id),
      },
      { separator: true as const },
      { label: '识别速度（Beat This!）', disabled: !group, action: () => group && void run(s, () => analyzeTempo(s, group), 'tempo') },
      { label: '识别和弦', disabled: !group, action: () => group && void run(s, () => analyzeChords(s, group), 'chords') },
      { label: '识别人声音高线', disabled: !group, action: () => group && void run(s, () => analyzePitch(s, group), 'pitch') },
      { label: '检测瞬变（Flex）', disabled: !group, action: () => group && void run(s, () => detectFlex(s, group), 'flex') },
    ],
    视图: [
      ...(
        [
          ['mixer', '调音台'],
          ['flex', 'Flex 编辑'],
          ['tempo', '速度与拍子'],
          ['chords', '和弦'],
          ['lyrics', '歌词'],
          ['pitch', '音高线'],
          ['metronome', '节拍器'],
        ] as [EditorTab, string][]
      ).map(([id, label]) => ({
        label,
        checked: s.ui.editorOpen && s.ui.editor === id,
        action: () => s.setUi({ editor: id, editorOpen: true }),
      })),
      { separator: true as const },
      { label: '在片段上显示 Flex 标记', checked: s.ui.flexView, action: () => s.setUi((u) => ({ flexView: !u.flexView })) },
      { label: '3D 小角色', checked: s.ui.mascots, action: () => s.setUi((u) => ({ mascots: !u.mascots })) },
    ],
  }

  return (
    <div className="menubar" role="menubar">
      <span className="app-name">Kagami Studio</span>
      {Object.keys(menus).map((name) => (
        <button
          key={name}
          className={`menubar-item ${open?.name === name ? 'open' : ''}`}
          onPointerDown={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setOpen(open?.name === name ? null : { name, x: r.left, y: r.bottom })
          }}
          onPointerEnter={(e) => {
            if (!open || open.name === name) return
            const r = e.currentTarget.getBoundingClientRect()
            setOpen({ name, x: r.left, y: r.bottom })
          }}
        >
          {name}
        </button>
      ))}
      <span className="menubar-title">{projectTitle(s)}</span>
      {open && <ContextMenu key={open.name} x={open.x} y={open.y} items={menus[open.name]} onClose={() => setOpen(null)} />}
      <input
        ref={setAudioInput}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aac"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          void (async () => {
            for (const f of files) await run(s, () => importAudio(s, f))
          })()
        }}
      />
      <input
        ref={setProjectInput}
        type="file"
        accept={PROJECT_EXT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void run(s, () => openProjectFile(s, f))
        }}
      />
      <input
        ref={setLyricsInput}
        type="file"
        accept=".lrc,.txt,text/plain"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void importLyricsFile(s, f)
        }}
      />
    </div>
  )
}

const playheadSnapped = (s: Session) => snapBeat(s.doc.meters, beatOf(s.doc, engine.seconds), s.ui.snap)

function projectTitle(s: Session): string {
  const g = Object.values(s.doc.groups)[0]
  return g ? g.name : '未命名工程'
}

async function runSave(s: Session, withStems: boolean): Promise<void> {
  s.setStatus({ text: '正在打包工程…', busy: true })
  await run(s, async () => {
    const blob = await saveProject(s, withStems)
    const name = projectFileName(s)
    downloadBlob(blob, name)
    s.setStatus({ text: `已保存「${name}」（${(blob.size / 1024 / 1024).toFixed(1)} MB）` })
  })
}

async function exportMix(s: Session, cycleOnly: boolean): Promise<void> {
  const from = cycleOnly && s.ui.cycle ? timeOf(s.doc, s.ui.cycle.start) : 0
  const to = cycleOnly && s.ui.cycle ? timeOf(s.doc, s.ui.cycle.end) : projectEnd(s.ctx)
  s.setStatus({ text: '正在导出混音…', busy: true })
  const blob = await bounce(s, Math.max(0, from), to)
  const name = `${projectTitle(s)}${cycleOnly ? ' - 循环' : ''} - 混音.wav`
  downloadBlob(blob, name)
  s.setStatus({ text: `已导出「${name}」` })
}
