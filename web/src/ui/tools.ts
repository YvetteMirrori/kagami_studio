import type { Tool } from '../daw/types'

/** 工具和 Logic 工具菜单里的按键（按 T 打开菜单，再按字母选） */
export const TOOLS: { id: Tool; label: string; icon: string; key: string; hint: string }[] = [
  { id: 'pointer', label: '指针', icon: '↖', key: 't', hint: '选择、拖动、修剪片段；空白处拖动框选；按住 Ctrl 拖动选范围' },
  { id: 'marquee', label: '选取框', icon: '⬚', key: 'r', hint: '按小节 / 拍选一段范围（跨轨），然后剪切、拷贝、删除' },
  { id: 'scissors', label: '剪刀', icon: '✂', key: 'i', hint: '点片段在那里切开' },
  { id: 'glue', label: '胶水', icon: '⧉', key: 'j', hint: '点片段，和首尾相接的片段合并' },
  // 这里的 icon 是工具栏按钮上的单个字符，不是快捷键提示，别跟着快捷键一起换写法
  { id: 'eraser', label: '橡皮擦', icon: '⌫', key: 'e', hint: '点片段删除' },
]
