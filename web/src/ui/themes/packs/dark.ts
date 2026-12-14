import type { ThemePack } from '../index'

/** 默认主题。配色全在 `index.css` 的 `:root` 里，这里只声明「它存在」。 */
const pack: ThemePack = {
  id: 'dark',
  label: '深色',
  hint: '默认配色，适合暗环境',
  dark: true,
}

export default pack
