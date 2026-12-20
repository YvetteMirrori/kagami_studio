/** 模块 id / 标签 / 顺序（纯数据，不引入 React 组件，测试与布局算法可单独使用）。 */

import type { EditorTab } from '../daw/sessionContext'

export type ModuleId = EditorTab

export const MODULE_ORDER: ModuleId[] = ['mixer', 'flex', 'tempo', 'chords', 'lyrics', 'pitch', 'metronome', 'sections']

export const MODULE_IDS: ModuleId[] = MODULE_ORDER

export const MODULE_LABELS: Record<ModuleId, string> = {
  mixer: '调音台',
  flex: 'Flex 编辑',
  tempo: '速度与拍子',
  chords: '和弦',
  lyrics: '歌词',
  pitch: '音高线',
  metronome: '节拍器',
  sections: '段落',
}

export function moduleLabel(id: string): string {
  return MODULE_LABELS[id as ModuleId] ?? id
}
