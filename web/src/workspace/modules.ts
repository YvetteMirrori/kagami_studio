/**
 * 可拆装模块注册表。
 *
 * 目前把下方面板的八个编辑器都视为模块：每个模块是原生 React 组件，可以在任意
 * 已连接设备上渲染；工程数据的实时同步由 session.doc 字段补丁负责。以后新面板
 * 只要在 MODULE_REGISTRY 里登记并在 moduleIds.ts 里补上 id/标签/顺序，工作区、
 * 拖拽和设备布局就会自动支持。
 */

import type { ComponentType } from 'react'

import ChordEditor from '../ui/editors/ChordEditor'
import FlexEditor from '../ui/editors/FlexEditor'
import LyricsEditor from '../ui/editors/LyricsEditor'
import MetronomeEditor from '../ui/editors/MetronomeEditor'
import Mixer from '../ui/editors/Mixer'
import PitchEditor from '../ui/editors/PitchEditor'
import SectionsEditor from '../ui/editors/SectionsEditor'
import TempoEditor from '../ui/editors/TempoEditor'
import type { ModuleId } from './moduleIds'

export { MODULE_IDS, MODULE_LABELS, MODULE_ORDER, moduleLabel } from './moduleIds'
export type { ModuleId } from './moduleIds'

export interface ModuleDefinition {
  id: ModuleId
  label: string
  component: ComponentType
}

export const MODULE_REGISTRY: Record<ModuleId, ModuleDefinition> = {
  mixer: { id: 'mixer', label: '调音台', component: Mixer },
  flex: { id: 'flex', label: 'Flex 编辑', component: FlexEditor },
  tempo: { id: 'tempo', label: '速度与拍子', component: TempoEditor },
  chords: { id: 'chords', label: '和弦', component: ChordEditor },
  lyrics: { id: 'lyrics', label: '歌词', component: LyricsEditor },
  pitch: { id: 'pitch', label: '音高线', component: PitchEditor },
  metronome: { id: 'metronome', label: '节拍器', component: MetronomeEditor },
  sections: { id: 'sections', label: '段落', component: SectionsEditor },
}
