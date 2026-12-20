import type { ThemePack } from '../index'

/** 浅色主题。配色在 `index.css` 的 `:root[data-theme='light']` 里。 */
const pack: ThemePack = {
  id: 'light',
  label: '浅色',
  hint: '白底，适合亮环境或投影',
  dark: false,
}

export default pack
