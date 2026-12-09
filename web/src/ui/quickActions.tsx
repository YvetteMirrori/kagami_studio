import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { engine } from '../audio/engine'
import { beatOf, snapBeat } from '../daw/grid'
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  pasteAt,
  splitAt,
} from '../daw/ops'
import type { Session } from '../daw/sessionContext'
import { save } from '../project/document'
import { PITCH_MODELS, usePitchModel } from './analysisPrefs'
import { sc, scAs, useKeyPlatform, useShortcutPref, SHORTCUT_OPTIONS, type KeyPlatform } from './keys'
import LogViewer from './LogViewer'
import { useTestMode, useLogs } from './testMode'
import { APP_ICONS, THEMES, FONT_SIZES, appIconSrc, useAppIcon, useFontSize, type Theme } from './theme'
import { IconCopy, IconCut, IconCycle, IconDelete, IconDuplicate, IconInspector, IconMarquee, IconMetronome, IconMixer, IconPaste, IconPointer, IconSave, IconSelectAll, IconSplit, IconZoomIn, IconZoomOut, IconGlue, IconEraser, IconToolScissors } from './quickIcons'

/**
 * 菜单栏右侧的「快速功能区」。
 *
 * 菜单栏左边是固定的一组菜单（Kagami/Studio、编辑、轨道、分析、视图），
 * 用一个竖线分隔之后，右边是这里定义的按钮——用户可以自己挑显示哪些。
 *
 * 选择存在 localStorage（每台设备各自记），不跟着工程走。
 */

const STORAGE_KEY = 'kagami.quickActions'

export interface QuickAction {
  id: string
  /** 按钮上显示的短文字（没有 icon 时用它） */
  label: string
  /** 用图形代替文字时填这个。用 SVG 而不是字形：↶ ↷ 这类字符笔画天生很细，
      放大到能看清时又显得单薄，SVG 可以自己定粗细和比例。 */
  icon?: ReactNode
  /** 悬停提示。含快捷键的条目写成函数：模块级常量只求值一次，
      写成字符串的话切换平台设置后文案不会更新 */
  title: string | (() => string)
  /** 什么时候可用；false 时按钮变灰 */
  enabled?: (s: Session) => boolean
  /** 这个动作当前是不是「激活」状态，例如工具类按钮。true 时按钮高亮 */
  active?: (s: Session) => boolean
  run: (s: Session) => void
}

/** 撤销：逆时针弧线 + 左上箭头（各家软件通用的样子） */
function UndoIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 5 3 11 9 11" />
      <path d="M4.6 16.5a8 8 0 1 0 1.9-9.9L3 11" />
    </svg>
  )
}

/** 重做：把撤销的弧线左右镜像 */
function RedoIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="21 5 21 11 15 11" />
      <path d="M19.4 16.5a8 8 0 1 1-1.9-9.9L21 11" />
    </svg>
  )
}

const at = (s: Session) => snapBeat(s.doc.meters, beatOf(s.doc, engine.seconds), s.ui.snap)

/** 所有可以放进快速功能区的动作 */
/** title 可能是函数（含快捷键的条目），取文本时统一走这里 */
const titleOf = (a: QuickAction): string => (typeof a.title === 'function' ? a.title() : a.title)

export const QUICK_ACTIONS: QuickAction[] = [
  {
    id: 'pointer',
    label: '选择',
    icon: <IconPointer />,
    title: '选择工具：点选、拖动、修剪片段；空白处拖动框选',
    active: (s) => s.ui.tool === 'pointer',
    run: (s) => s.setUi({ tool: 'pointer' }),
  },
  {
    id: 'marquee',
    label: '框选',
    icon: <IconMarquee />,
    title: '选取框：按小节 / 拍选一段范围（跨轨），然后剪切、拷贝、删除',
    active: (s) => s.ui.tool === 'marquee',
    run: (s) => s.setUi({ tool: 'marquee' }),
  },
  {
    id: 'scissors',
    label: '剪刀',
    icon: <IconToolScissors />,
    title: '剪刀工具：点片段在那里切开',
    active: (s) => s.ui.tool === 'scissors',
    run: (s) => s.setUi({ tool: 'scissors' }),
  },
  {
    id: 'glue',
    label: '胶水',
      icon: <IconGlue />,
    title: '胶水工具：点片段，和首尾相接的片段合并',
    active: (s) => s.ui.tool === 'glue',
    run: (s) => s.setUi({ tool: 'glue' }),
  },
  {
    id: 'eraser',
    label: '橡皮擦',
      icon: <IconEraser />,
    title: '橡皮擦工具：点片段删除',
    active: (s) => s.ui.tool === 'eraser',
    run: (s) => s.setUi({ tool: 'eraser' }),
  },
  {
    id: 'selectall',
    label: '全选',
    icon: <IconSelectAll />,
    title: () => `全选片段（${sc('mod+a')}）`,
    enabled: (s) => s.doc.tracks.some((t) => t.regions.length > 0),
    run: (s) => s.setUi({ selected: s.doc.tracks.flatMap((t) => t.regions.map((r) => r.id)), range: null }),
  },
  {
    id: 'cut',
    label: '剪切',
    icon: <IconCut />,
    title: () => `剪切选中的片段（${sc('mod+x')}）`,
    run: (s) => cutSelection(s),
  },
  {
    id: 'copy',
    label: '拷贝',
    icon: <IconCopy />,
    title: () => `拷贝选中的片段（${sc('mod+c')}）`,
    run: (s) => void copySelection(s),
  },
  {
    id: 'paste',
    label: '粘贴',
    icon: <IconPaste />,
    title: () => `粘贴到播放头（${sc('mod+v')}）`,
    enabled: (s) => !!s.clipboard,
    run: (s) => pasteAt(s, at(s)),
  },
  {
    id: 'undo',
    label: '撤销',
    icon: <UndoIcon />,
    title: () => `撤销（${sc('mod+z')}）`,
    enabled: (s) => s.history.past.length > 0,
    run: (s) => s.dispatch({ type: 'undo' }),
  },
  {
    id: 'redo',
    label: '重做',
    icon: <RedoIcon />,
    title: () => `重做（${sc('mod+shift+z')}）`,
    enabled: (s) => s.history.future.length > 0,
    run: (s) => s.dispatch({ type: 'redo' }),
  },
  {
    id: 'save',
    label: '保存',
    icon: <IconSave />,
    title: () => `保存工程（${sc('mod+s')}）`,
    run: (s) => void save(s),
  },
  { id: 'sep1', label: '', title: '', run: () => {} },
  {
    id: 'delete',
    label: '删除',
    icon: <IconDelete />,
    title: () => `删除选中的片段（${sc('backspace')}）`,
    run: (s) => deleteSelection(s),
  },
  {
    id: 'split',
    label: '切开',
    icon: <IconSplit />,
    title: () => `在播放头处切开（${sc('mod+t')}）`,
    run: (s) => splitAt(s, at(s)),
  },
  {
    id: 'duplicate',
    label: '重复',
    icon: <IconDuplicate />,
    title: () => `重复选中的片段（${sc('mod+d')}）`,
    run: (s) => duplicateSelection(s),
  },
  { id: 'sep2', label: '', title: '', run: () => {} },
  {
    id: 'cycle',
    label: '循环',
    icon: <IconCycle />,
    title: '循环开关（C）',
    enabled: (s) => !!s.ui.cycle,
    run: (s) => s.setUi((u) => ({ cycleOn: !u.cycleOn })),
  },
  {
    id: 'metronome',
    label: '节拍器',
    icon: <IconMetronome />,
    title: '节拍器开关（K）',
    run: (s) => s.dispatch({ type: 'patch', patch: { click: { ...s.doc.click, mute: !s.doc.click.mute } } }),
  },
  {
    id: 'mixer',
    label: '调音台',
    icon: <IconMixer />,
    title: '打开 / 收起调音台（X）',
    run: (s) =>
      s.setUi((u) =>
        u.editorOpen && u.editor === 'mixer'
          ? { editorOpen: false }
          : { editorOpen: true, editor: 'mixer' },
      ),
  },
  {
    id: 'inspector',
    label: '检查器',
    icon: <IconInspector />,
    title: '打开 / 收起检查器（I）',
    run: (s) => s.setUi((u) => ({ inspector: !u.inspector })),
  },
  {
    id: 'zoomin',
    label: '放大',
    icon: <IconZoomIn />,
    title: '放大（＋）',
    run: (s) => s.setUi((u) => ({ zoom: Math.min(800, u.zoom * 1.25) })),
  },
  {
    id: 'zoomout',
    label: '缩小',
    icon: <IconZoomOut />,
    title: '缩小（－）',
    run: (s) => s.setUi((u) => ({ zoom: Math.max(2, u.zoom / 1.25) })),
  },
]

/** 默认只放撤销 / 重做——这两个以前只能从菜单点，平板上够不着 */
/** 默认显示的动作：五个工具 + 剪切 / 拷贝 / 粘贴 + 撤销 / 重做 */
export const DEFAULT_QUICK = ['pointer', 'marquee', 'scissors', 'glue', 'eraser', 'cut', 'copy', 'paste', 'undo', 'redo']

/**
 * 老版本的默认值。如果用户存的就是这一个组合，说明他从没改过，
 * 直接升级成新默认 —— 否则老用户永远看不到新加的按钮。
 */
const LEGACY_DEFAULTS: string[][] = [
  ['undo', 'redo'],
  ['pointer', 'marquee', 'cut', 'copy', 'paste', 'undo', 'redo'],
]

const realActions = QUICK_ACTIONS.filter((a) => !a.id.startsWith('sep'))

function load(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_QUICK
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_QUICK
    const valid = parsed.filter((id) => realActions.some((a) => a.id === id))
    // 存过但全被删光了 → 回默认，避免功能区空着
    if (!valid.length) return DEFAULT_QUICK
    // 还是老默认（撤销 / 重做）的话，说明没自定义过，升级成新默认
    if (LEGACY_DEFAULTS.some((d) => valid.length === d.length && d.every((id) => valid.includes(id)))) {
      return DEFAULT_QUICK
    }
    return valid
  } catch {
    return DEFAULT_QUICK
  }
}

export function useQuickActions() {
  const [ids, setIds] = useState<string[]>(load)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ids))
    } catch {
      // 隐私模式下写不进去，忽略即可
    }
  }, [ids])

  const toggle = useCallback((id: string) => {
    setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
  }, [])

  const reset = useCallback(() => setIds(DEFAULT_QUICK), [])

  return { ids, toggle, reset, setIds }
}

/** 菜单栏右侧的按钮区（不含前面的竖线分隔，那条由 MenuBar 自己画） */
export function QuickBar({ ids, s }: { ids: string[]; s: Session }) {
  // 订阅快捷键平台设置：变更时重渲染，sc() 的文案才会跟着更新
  useKeyPlatform()
  // 按 QUICK_ACTIONS 的固定顺序渲染，用户勾选的顺序不影响排列
  const shown = QUICK_ACTIONS.filter((a) => ids.includes(a.id))
  return (
    <>
      {shown.map((a) => {
        if (a.id.startsWith('sep')) {
          return <span key={a.id} className="quick-sep" />
        }
        const usable = a.enabled ? a.enabled(s) : true
        const active = a.active ? a.active(s) : false
        return (
          <button
            key={a.id}
            className={`quick-btn ${a.icon ? 'icon' : ''}${active ? ' on' : ''}`}
            title={titleOf(a)}
            aria-label={a.label}
            disabled={!usable}
            onPointerDown={(e) => {
              e.preventDefault()
              if (!usable) return
              a.run(s)
            }}
          >
            {a.icon ?? a.label}
          </button>
        )
      })}
    </>
  )
}

/** 个性化设置对话框 */
export function QuickConfig({
  ids,
  onToggle,
  onReset,
  onClose,
  theme,
  onTheme,
}: {
  ids: string[]
  onToggle: (id: string) => void
  onReset: () => void
  onClose: () => void
  theme: Theme
  onTheme: (t: Theme) => void
}) {
  const test = useTestMode()
  const logs = useLogs()
  const font = useFontSize()
  const keys = useShortcutPref()
  const pitch = usePitchModel()
  const appIcon = useAppIcon()
  const [logOpen, setLogOpen] = useState(false)
  // 分区折叠状态：快速功能区最长（16 项），默认收起；字号 / 主题常用，默认展开
  const [openSec, setOpenSec] = useState<Record<string, boolean>>({
    quick: false,
    font: true,
    theme: true,
    icon: true,
    keys: true,
    pitch: true,
    test: false,
  })
  const toggleSec = (id: string) => setOpenSec((o) => ({ ...o, [id]: !o[id] }))

  if (logOpen) {
    return <LogViewer onClose={() => setLogOpen(false)} />
  }

  return (
    <div className="quick-cfg-mask" onPointerDown={onClose}>
      <div className="quick-cfg" onPointerDown={(e) => e.stopPropagation()}>
        <div className="quick-cfg-head">
          <span>个性化</span>
          <button className="quick-cfg-x" title="关闭" onPointerDown={onClose}>
            ×
          </button>
        </div>

        <div className="quick-cfg-body">
        <Section id="quick" title="快速功能区" count={`${ids.length}/${realActions.length}`} open={openSec.quick} onToggle={() => toggleSec('quick')}>
        <div className="quick-cfg-hint">
          勾选的按钮会出现在菜单栏右侧，竖线 <b>|</b> 之后。
        </div>
        <div className="quick-cfg-list">
          {realActions.map((a) => (
            <label key={a.id} className="quick-cfg-row">
              <input
                type="checkbox"
                checked={ids.includes(a.id)}
                onChange={() => onToggle(a.id)}
              />
              <span className="quick-cfg-label">{a.label}</span>
              <span className="quick-cfg-title">{titleOf(a)}</span>
            </label>
          ))}
        </div>
        </Section>
        <Section id="font" title="字号" open={openSec.font} onToggle={() => toggleSec('font')}>
        <div className="quick-cfg-fonts">
          {FONT_SIZES.map((f) => (
            <button
              key={f.id}
              className={`quick-font ${font.font === f.id ? 'on' : ''}`}
              title={f.hint}
              onPointerDown={() => font.setFont(f.id)}
            >
              <span className="quick-font-sample" style={{ fontSize: `${f.px}px` }}>
                小节 1.1.1
              </span>
              <span className="quick-font-label">
                {f.label} · {f.px}px
              </span>
            </button>
          ))}
        </div>

        </Section>
        <Section id="theme" title="主题" open={openSec.theme} onToggle={() => toggleSec('theme')}>
        <div className="quick-cfg-themes">
          {THEMES.map((t) => (
            <button
              key={t.id}
              className={`quick-theme ${theme === t.id ? 'on' : ''}`}
              title={t.hint}
              onPointerDown={() => onTheme(t.id)}
            >
              <span className={`quick-theme-swatch ${t.id}`} />
              <span className="quick-theme-label">{t.label}</span>
              <span className="quick-theme-hint">{t.hint}</span>
            </button>
          ))}
        </div>

        </Section>
        <Section id="icon" title="应用图标" open={openSec.icon} onToggle={() => toggleSec('icon')}>
        <div className="quick-cfg-fonts">
          {APP_ICONS.map((ic) => (
            <button
              key={ic.id}
              className={`quick-font app-icon-opt ${appIcon.icon === ic.id ? 'on' : ''}`}
              title={ic.hint}
              onPointerDown={() => appIcon.setIcon(ic.id)}
            >
              <img className="app-icon-preview" src={appIconSrc(ic.id, theme)} alt="" draggable={false} />
              <span className="quick-font-label">{ic.label}</span>
            </button>
          ))}
        </div>
        <div className="quick-cfg-hint">
          菜单栏左上角、「文件」菜单顶部和「关于」里都用这个图标；在平板上还会同步成桌面图标。
          小螃蟹在浅色主题下会换成蓝紫色版本。切换桌面图标时系统会短暂回到桌面，
          点一下图标重新打开即可。
        </div>
        </Section>
        <Section id="keys" title="快捷键" open={openSec.keys} onToggle={() => toggleSec('keys')}>
        <div className="quick-cfg-keys">
          <div className="quick-cfg-seg">
            {SHORTCUT_OPTIONS.filter((o): o is { id: KeyPlatform; label: string } => o.id !== 'auto').map((o) => (
              <button
                key={o.id}
                className={`quick-key ${keys.pref === o.id ? 'on' : ''}`}
                // 自动打开时手动的那两个不能点
                disabled={keys.pref === 'auto'}
                title={o.id === 'mac' ? 'Mac 写法：⇧⌘S' : 'Windows / 安卓写法：Ctrl+Shift+S'}
                onPointerDown={() => keys.setPref(o.id)}
              >
                <span className="quick-key-main">{o.label}</span>
                <span className="quick-key-sample">{scAs(o.id, 'mod+shift+s')}</span>
              </button>
            ))}
          </div>
          <button
            className={`quick-key auto ${keys.pref === 'auto' ? 'on' : ''}`}
            title="按系统自动判断用哪种写法；再点一次关掉，就能手动选"
            onPointerDown={() => keys.setPref(keys.pref === 'auto' ? keys.detected : 'auto')}
          >
            <span className="quick-key-main">自动</span>
            <span className="quick-key-sample">{keys.pref === 'auto' ? `跟随系统` : '关'}</span>
          </button>
        </div>
        <div className="quick-cfg-hint">
          只影响菜单和提示里显示的写法，不影响实际按键——两种写法在哪个平台都能用。
          {keys.pref === 'auto' && ` 当前判断为：${keys.detected === 'mac' ? 'Mac' : 'Windows'}。`}
        </div>

        </Section>
        <Section id="pitch" title="音高模型" open={openSec.pitch} onToggle={() => toggleSec('pitch')}>
        <div className="quick-cfg-fonts">
          {PITCH_MODELS.map((m) => (
            <button
              key={m.id}
              className={`quick-font ${pitch.model === m.id ? 'on' : ''}`}
              title={m.hint}
              onPointerDown={() => pitch.setModel(m.id)}
            >
              <span className="quick-key-main">{m.label}</span>
              <span className="quick-key-sample">
                {m.id === 'auto' ? '跟随显卡' : m.id === 'tiny' ? '0.49M 参数' : '22.2M 参数'}
              </span>
            </button>
          ))}
        </div>
        <div className="quick-cfg-hint">
          影响「识别人声音高线」用哪个 CREPE 模型。快和准参数量差 45 倍；
          以前是自动按有没有显卡选，现在可以手动指定。
        </div>

        </Section>
        <Section id="test" title="测试" open={openSec.test} onToggle={() => toggleSec('test')}>
        <div className="quick-cfg-test">
          <label className="quick-cfg-row">
            <input
              type="checkbox"
              checked={test.on}
              onChange={() => test.set(!test.on)}
            />
            <span className="quick-cfg-label">测试模式</span>
            <span className="quick-cfg-title">
              后台记录日志与控制台输出，重启 App 后记录仍在
            </span>
          </label>
          <button className="quick-cfg-btn log-open" onPointerDown={() => setLogOpen(true)}>
            查看日志（{logs.length} 条）
          </button>
        </div>

        </Section>
        </div>
        <div className="quick-cfg-foot">
          <button className="quick-cfg-btn" onPointerDown={onReset}>
            恢复默认
          </button>
          <button className="quick-cfg-btn primary" onPointerDown={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * 个性化面板里的一个可折叠分区。
 *
 * 整块面板原来是一条长列表，快速功能区那 16 个勾选框把字号 / 主题挤到很下面。
 * 现在每块都能折叠，最长的那个默认收起，打开面板第一眼看到的是常用项。
 */
function Section({
  title,
  count,
  open,
  onToggle,
  children,
}: {
  id: string
  title: string
  count?: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div className={`quick-sec ${open ? 'open' : ''}`}>
      <button className="quick-sec-head" onClick={onToggle} title={open ? '收起' : '展开'}>
        <span className="quick-sec-caret">{open ? '▾' : '▸'}</span>
        <span className="quick-sec-title">{title}</span>
        {count && <span className="quick-sec-count">{count}</span>}
      </button>
      {open && <div className="quick-sec-body">{children}</div>}
    </div>
  )
}
