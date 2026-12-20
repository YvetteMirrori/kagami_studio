import type { ThemePack } from '../index'

/**
 * 示例：一套自定义主题。
 *
 * 这个文件就是「怎么加主题」的完整答案 —— **只写和内置浅色不同的颜色变量**，
 * 放在同一个目录下就会自动出现在「设置 → 外观 → 主题」里，组件代码一个字都不用改。
 *
 * 浅色系的元素级覆盖（LCD 屏、循环区高亮等）仍然由 `data-theme='light'` 那批 CSS 规则负责，
 * 所以自定义主题不需要重画那些地方。
 */
const pack: ThemePack = {
  id: 'sakura',
  label: '樱花',
  hint: '示例主题：粉紫浅底；展示如何用单个文件扩展主题',
  dark: false,
  tokens: {
    '--bg0': '#fdf5f8',
    '--bg1': '#faedf2',
    '--bg2': '#f4e1ea',
    '--bg3': '#eed4e0',
    '--bg4': '#e5c3d3',
    '--line': '#e0c0cd',
    '--line-strong': '#cfa6b7',
    '--text': '#3a2a31',
    '--muted': '#7b6270',
    '--dim': '#a18e98',
    '--accent': '#d2608f',
    '--accent-soft': 'rgb(210 96 143 / 0.22)',
  },
}

export default pack
