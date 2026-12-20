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
import { sc } from './keys'
import { IconCopy, IconCut, IconCycle, IconDelete, IconDuplicate, IconInspector, IconMarquee, IconMetronome, IconMixer, IconPaste, IconPointer, IconRedo, IconSave, IconSelectAll, IconSplit, IconUndo, IconZoomIn, IconZoomOut, IconGlue, IconEraser, IconToolScissors } from './quickIcons'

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

const at = (s: Session) => snapBeat(s.doc.meters, beatOf(s.doc, engine.seconds), s.ui.snap)

/** 所有可以放进快速功能区的动作 */
/** title 可能是函数（含快捷键的条目），取文本时统一走这里 */
export const titleOf = (a: QuickAction): string => (typeof a.title === 'function' ? a.title() : a.title)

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
    title: '选取框：按小节 / 拍选择跨轨范围，可剪切、拷贝或删除',
    active: (s) => s.ui.tool === 'marquee',
    run: (s) => s.setUi({ tool: 'marquee' }),
  },
  {
    id: 'scissors',
    label: '剪刀',
    icon: <IconToolScissors />,
    title: '剪刀工具：点击片段在该处切开',
    active: (s) => s.ui.tool === 'scissors',
    run: (s) => s.setUi({ tool: 'scissors' }),
  },
  {
    id: 'glue',
    label: '胶水',
      icon: <IconGlue />,
    title: '胶水工具：点击片段，与首尾相接的片段合并',
    active: (s) => s.ui.tool === 'glue',
    run: (s) => s.setUi({ tool: 'glue' }),
  },
  {
    id: 'eraser',
    label: '橡皮擦',
      icon: <IconEraser />,
    title: '橡皮擦工具：点击片段删除',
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
    icon: <IconUndo />,
    title: () => `撤销（${sc('mod+z')}）`,
    enabled: (s) => s.history.past.length > 0,
    run: (s) => s.dispatch({ type: 'undo' }),
  },
  {
    id: 'redo',
    label: '重做',
    icon: <IconRedo />,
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

export const realActions = QUICK_ACTIONS.filter((a) => !a.id.startsWith('sep'))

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
