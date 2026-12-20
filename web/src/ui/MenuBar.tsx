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
import { useCollab } from '../collab/context'
import { documentName, isDirty, newProject, openProject, save, saveAs, useDocFile } from '../project/document'
import { PROJECT_EXT } from '../project/projectFile'
import { audioAccept } from '../audio/decoders'
import ContextMenu, { type MenuItem } from './ContextMenu'
import { sc, useKeyPlatform } from './keys'
import { exportLyrics, importLyricsFile } from './lyricsImport'
import { run, runNativeSeparation, runOneClick, runSeparation } from './tasks'
import AppMark from './AppMark'
import About from './About'
import Settings from './Settings'
import { IconGear } from './icons'
import { useT } from '../i18n/hooks'
import { useQuickActions } from './quickActions'
import { QuickBar, QuickConfig } from './quickActionsUi'
import { useTheme } from './theme'

/** 顶部菜单栏 */
export default function MenuBar({ minimal = false }: { minimal?: boolean } = {}) {
  // 订阅快捷键平台设置：变更时重渲染，sc() 的文案才会跟着更新
  useKeyPlatform()
  const s = useSession()
  const collab = useCollab()
  const [open, setOpen] = useState<{ name: string; x: number; y: number } | null>(null)
  const [audioInput, setAudioInput] = useState<HTMLInputElement | null>(null)
  const [lyricsInput, setLyricsInput] = useState<HTMLInputElement | null>(null)
  /** 正在重命名工程名；null = 没有在改名。空字符串表示用户清空了名字（回退到派生的名字） */
  const [renaming, setRenaming] = useState<string | null>(null)
  // 性能基准：测「本机推理」和「PC 后端」两条路，帮用户决定用哪种模式
  const [benchOpen, setBenchOpen] = useState(false)
  // 快速功能区：竖线右侧那些按钮，用户可以在「个性化」里挑
  const quick = useQuickActions()
  const [quickCfg, setQuickCfg] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const t = useT()
  // 菜单名在代码里用中文当 key（matches menus 记录的键），显示时走翻译
  const menuLabel = (name: string) => t(MENU_KEYS[name] ?? name)
  // 明暗主题，也在「个性化」里选
  const theme = useTheme()
  const group = currentGroup(s)
  const file = useDocFile()
  const dirty = isDirty(s.doc, file) && !collab.guest.state.mode
  /** 提交改名：空名字回退到派生名（存 null），和其它操作一样可撤销 */
  const commitRename = () => {
    const v = renaming
    setRenaming(null)
    if (v === null) return
    const next = v.trim() ? v.trim() : null
    if (next === (s.doc.name ?? null)) return
    s.dispatch({ type: 'patch', patch: { name: next } })
  }

  // 内部用中文名当键（menus / open.name 都靠它匹配），显示时再翻译
  const MENU_KEYS: Record<string, string> = {
    文件: 'menu.file',
    编辑: 'menu.edit',
    轨道: 'menu.track',
    分析: 'menu.analyze',
    视图: 'menu.view',
  }

  const menus: Record<string, MenuItem[]> = {
    文件: [
      { label: '新建工程', action: () => void run(s, () => newProject(s)) },
      { label: `打开工程（${PROJECT_EXT}）…`, shortcut: sc('mod+o'), action: () => void run(s, () => openProject(s)) },
      { label: '重命名工程…', shortcut: '双击标题', action: () => setRenaming(documentName(s, file)) },
      { separator: true },
      { label: '保存', shortcut: sc('mod+s'), action: () => void save(s) },
      { label: '另存为…', shortcut: sc('mod+shift+s'), action: () => void saveAs(s, true) },
      { label: '另存为（不含分轨，文件较小）…', action: () => void saveAs(s, false) },
      { separator: true },
      { label: '导入音频…', shortcut: '拖入窗口', action: () => audioInput?.click() },
      { label: '导入歌词（LRC / TXT）…', action: () => lyricsInput?.click() },
      { label: '导出歌词（LRC）', disabled: !s.doc.lyrics.some((l) => l.start !== null), action: () => exportLyrics(s) },
      { separator: true },
      { label: '导出混音（WAV）', disabled: !s.doc.tracks.length, action: () => void run(s, () => exportMix(s, false)) },
      { label: '导出循环范围的混音（WAV）', disabled: !s.ui.cycle, action: () => void run(s, () => exportMix(s, true)) },
      { separator: true },
      { label: t('menu.personalize'), action: () => setQuickCfg(true) },
      // 「设置」是单个菜单项：二级分类在对话框里（左栏），菜单里不再叠一层。
      { label: `${t('menu.settings')}…`, icon: <IconGear />, action: () => setSettingsOpen(true) },
      { separator: true },
      { label: t('menu.about'), action: () => setAboutOpen(true) },
    ],
    编辑: [
      { label: '撤销', shortcut: sc('mod+z'), disabled: !s.history.past.length, action: () => s.dispatch({ type: 'undo' }) },
      { label: '重做', shortcut: sc('mod+shift+z'), disabled: !s.history.future.length, action: () => s.dispatch({ type: 'redo' }) },
      { separator: true },
      { label: '剪切', shortcut: sc('mod+x'), action: () => cutSelection(s) },
      { label: '拷贝', shortcut: sc('mod+c'), action: () => void copySelection(s) },
      { label: '粘贴到播放头', shortcut: sc('mod+v'), disabled: !s.clipboard, action: () => pasteAt(s, playheadSnapped(s)) },
      { label: '插入粘贴', shortcut: sc('mod+shift+v'), disabled: !s.clipboard, action: () => pasteAt(s, playheadSnapped(s), true) },
      { label: '删除', shortcut: sc('backspace'), action: () => deleteSelection(s) },
      { label: '删除并前移（波纹删除）', shortcut: sc('shift+backspace'), disabled: !s.ui.range, action: () => deleteSelection(s, true) },
      { label: '重复', shortcut: sc('mod+d'), action: () => duplicateSelection(s) },
      { separator: true },
      { label: '在播放头处切开', shortcut: sc('mod+t'), action: () => splitAt(s, playheadSnapped(s)) },
      { label: '按选区两端切开', disabled: !s.ui.range, action: () => splitRange(s) },
      { label: '全选片段', shortcut: sc('mod+a'), action: () => s.setUi({ selected: s.doc.tracks.flatMap((t) => t.regions.map((r) => r.id)), range: null }) },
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
        label: '一键扒歌',
        disabled: !group || !!s.status?.busy,
        action: () => group && void runOneClick(s, group.id),
      },
      { separator: true as const },
      { label: '识别速度（Beat This!）', disabled: !group, action: () => group && void run(s, () => analyzeTempo(s, group), 'tempo') },
      { label: '识别和弦', disabled: !group, action: () => group && void run(s, () => analyzeChords(s, group), 'chords') },
      { label: '识别人声音高线', disabled: !group, action: () => group && void run(s, () => analyzePitch(s, group), 'pitch') },
      { label: '检测瞬变（Flex）', disabled: !group, action: () => group && void run(s, () => detectFlex(s, group), 'flex') },
      { separator: true as const },
      {
        label: '本机分轨',
        disabled: !group || !!s.status?.busy,
        action: () => group && void runNativeSeparation(s, group.id),
      },
      { label: '性能基准…', action: () => setBenchOpen(true) },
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
      ['sections', '段落'],
        ] as [EditorTab, string][]
      ).map(([id, label]) => ({
        label,
        checked: s.ui.editorOpen && s.ui.editor === id,
        action: () => s.setUi({ editor: id, editorOpen: true }),
      })),
      { separator: true as const },
      { label: '在片段上显示 Flex 标记', checked: s.ui.flexView, action: () => s.setUi((u) => ({ flexView: !u.flexView })) },
      { label: '歌词：显示原文', checked: s.ui.lyricOrig, action: () => s.setUi((u) => ({ lyricOrig: !u.lyricOrig })) },
      { label: '歌词：显示译文', checked: s.ui.lyricTrans, action: () => s.setUi((u) => ({ lyricTrans: !u.lyricTrans })) },
      { label: '歌词：显示注音（振假名）', checked: s.ui.furigana, action: () => s.setUi((u) => ({ furigana: !u.furigana })) },
      { label: '3D 小角色', checked: s.ui.mascots, action: () => s.setUi((u) => ({ mascots: !u.mascots })) },
    ],
  }

  return (
    <div className={`menubar ${minimal ? 'remote-minimal-menubar' : ''}`} role={minimal ? 'banner' : 'menubar'}>
      {minimal && (
        <div className="remote-minimal-bar">
          <button
            type="button"
            className="remote-minimal-settings"
            title="打开设置"
            aria-label="打开设置"
            onClick={() => setSettingsOpen(true)}
          >
            <IconGear />
            <span>设置</span>
          </button>
          <span className="remote-minimal-title">{documentName(s, file)}</span>
        </div>
      )}
      <button
        className={`app-name ${open?.name === '文件' ? 'open' : ''}`}
        title="Kagami Studio — 文件（新建、打开、保存、导入、导出）"
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          // 应用名就是「文件」菜单的入口；再点一次收起
          setOpen(open?.name === '文件' ? null : { name: '文件', x: r.left, y: r.bottom })
        }}
        onPointerEnter={(e) => {
          // 同上：触摸不做悬停切换，否则紧接着的 pointerdown 会把这刚打开的菜单关掉
          if (e.pointerType !== 'mouse') return
          if (!open || open.name === '文件') return
          const r = e.currentTarget.getBoundingClientRect()
          setOpen({ name: '文件', x: r.left, y: r.bottom })
        }}
      >
        {/* 原来是竖排两行「Kagami / Studio」，换成 App 图标，省宽度也更像桌面软件。
            图标有深浅两套：黑底白形 / 白底黑形，跟着主题走。 */}
        <AppMark className="app-logo" />
      </button>
      {Object.keys(menus)
        .filter((name) => name !== '文件')
        .map((name) => (
          <button
            key={name}
            className={`menubar-item ${open?.name === name ? 'open' : ''}`}
            onPointerDown={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setOpen(open?.name === name ? null : { name, x: r.left, y: r.bottom })
            }}
            onPointerEnter={(e) => {
              // 只给鼠标做「悬停切换菜单」。触摸屏没有悬停：手指按下时会先触发
              // pointerenter，把 open 切成这一项，紧接着的 pointerdown 就以为
              // 是「再点一次」而立刻关掉 —— 表现是能看到收起动画但菜单从没出现。
              if (e.pointerType !== 'mouse') return
              if (!open || open.name === name) return
              const r = e.currentTarget.getBoundingClientRect()
              setOpen({ name, x: r.left, y: r.bottom })
            }}
          >
            {menuLabel(name)}
          </button>
        ))}
      {/* 基准菜单到此为止；竖线右边是用户自己配置的快速功能区 */}
      <span className="quick-divider" aria-hidden="true" />
      <QuickBar ids={quick.ids} s={s} />
      {/* 工程名放在快速功能区右侧这段剩余空间的**中间**，而不是贴到最右边 */}
      <div className="menubar-center">
        {renaming !== null ? (
          <input
            className="menubar-title-input"
            autoFocus
            value={renaming}
            aria-label="工程名"
            placeholder="工程名"
            onChange={(e) => setRenaming(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename()
              if (e.key === 'Escape') setRenaming(null)
              e.stopPropagation()
            }}
          />
        ) : (
          <span
            className="menubar-title"
            title={file.name ? `工程文件：${file.name}（双击重命名）` : '双击重命名'}
            onDoubleClick={() => setRenaming(documentName(s, file))}
          >
            {documentName(s, file)}
            {dirty && <span className="unsaved">● 未保存</span>}
          </span>
        )}
      </div>
      {open && (
        <ContextMenu
          key={open.name}
          x={open.x}
          y={open.y}
          items={menus[open.name]}
          onClose={() => setOpen(null)}
          // 「文件」菜单顶部放品牌区：App 图标 + 名称，像桌面软件的关于区
          header={
            open.name === '文件' ? (
              <>
                <AppMark className="menu-logo" />
                <div className="menu-brand-lines">
                  <span>Kagami</span>
                  <span>Studio</span>
                </div>
              </>
            ) : undefined
          }
        />
      )}
      {quickCfg && (
        <QuickConfig
          ids={quick.ids}
          onToggle={quick.toggle}
          onReset={quick.reset}
          onClose={() => setQuickCfg(false)}
          theme={theme.theme}
          onTheme={theme.setTheme}
        />
      )}
      {settingsOpen && <Settings onClose={() => setSettingsOpen(false)} />}
      {aboutOpen && <About onClose={() => setAboutOpen(false)} />}
      <input
        ref={setAudioInput}
        type="file"
        accept={audioAccept()}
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
      {/* 性能基准：居中的弹窗，后面半透明遮罩，和「个性化」的交互一致 */}
      {benchOpen && (
        <div className="bench-mask" onPointerDown={() => setBenchOpen(false)}>
          <div className="bench-panel" onPointerDown={(e) => e.stopPropagation()}>
            <div className="bench-head">
              <span>性能基准</span>
              <button className="bench-x" title="关闭" onPointerDown={() => setBenchOpen(false)}>
                ×
              </button>
            </div>
            <iframe src="./bench/index.html" title="性能基准" className="bench-frame" />
          </div>
        </div>
      )}
    </div>
  )
}

const playheadSnapped = (s: Session) => snapBeat(s.doc.meters, beatOf(s.doc, engine.seconds), s.ui.snap)

function projectTitle(s: Session): string {
  const g = Object.values(s.doc.groups)[0]
  return g ? g.name : '未命名工程'
}

async function exportMix(s: Session, cycleOnly: boolean): Promise<void> {
  const from = cycleOnly && s.ui.cycle ? timeOf(s.doc, s.ui.cycle.start) : 0
  const to = cycleOnly && s.ui.cycle ? timeOf(s.doc, s.ui.cycle.end) : projectEnd(s.ctx)
  s.setStatus({ text: '正在导出混音…', busy: true })
  const blob = await bounce(s, Math.max(0, from), to)
  const name = `${projectTitle(s)}${cycleOnly ? ' - 循环' : ''} - 混音.wav`
  try {
    const where = await downloadBlob(blob, name)
    s.setStatus({ text: where ? `已保存「${name}」到${where}` : `已导出「${name}」` })
  } catch (e) {
    s.setStatus({ text: `导出「${name}」失败：${(e as Error).message}`, error: true })
  }
}
