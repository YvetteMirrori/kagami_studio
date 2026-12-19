import type { EditorTab } from '../daw/sessionContext'
import { MODULE_IDS, moduleLabel } from '../workspace/moduleIds'

/**
 * 下方区域里所有的页签。
 *
 * 单独一个文件，而不是放在 EditorPane.tsx 里：
 * 那个文件只导出一个组件，React Fast Refresh 才能只替换组件本身、
 * 保留当前 state。混着导出常量会让每次热更新退化成整页刷新。
 *
 * 调音台本来是和这里并列的另一个面板（自己的开关、自己的浮层），
 * 但它其实就是「下方区域的一个视图」，和和弦 / 歌词 / 节拍器是一类东西，
 * 所以统一成同一排页签：一个入口、一套切换逻辑、一样的外观。
 */
export const TABS: { id: EditorTab; label: string }[] = MODULE_IDS.map((id) => ({ id, label: moduleLabel(id) }))
