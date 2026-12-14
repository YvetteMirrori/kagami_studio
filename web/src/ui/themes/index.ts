/**
 * 主题包。和语言包（`i18n/packs/*.ts`）、音频解码器（`audio/decoders/*.ts`）一样的思路：
 *
 *   **加一套主题 = 往 `themes/packs/` 放一个文件**，不改任何组件代码。
 *
 * 内置的「深色 / 浅色」两套不写 tokens —— 它们的配色在 `index.css` 里
 * （`:root` 是深色，`:root[data-theme='light']` 是浅色）。这样首屏不需要等 JS
 * 就能出正确颜色，`index.html` 的同步脚本也还能防闪白。
 *
 * 自定义主题只需要写「和内置不同的那部分」颜色变量，应用时会覆盖到 `<html>` 的内联样式上，
 * 切走时再清掉。这样既不用改 CSS，也不会把内置主题的样式搞乱。
 *
 * 约束（照抄 `index.css` 的变量语义）：
 *   --bg0..--bg4      从最底层到最上层
 *   --line / --line-strong  分割线
 *   --text / --muted / --dim  文字三级
 *   --accent / --accent-soft  强调色
 */

export interface ThemePack {
  /** 唯一 id，同时写进 `<html data-theme>`（内置两套用 'dark' / 'light'，CSS 里依赖这个值） */
  id: string
  /** 中文名，会走界面翻译 */
  label: string
  /** 一两句说明 */
  hint: string
  /** 是不是深色主题：canvas 取色和原生状态栏要据此选 */
  dark: boolean
  /** 覆盖到 `<html>` 的颜色变量；内置主题省略（由 CSS 提供） */
  tokens?: Record<string, string>
}

const modules = import.meta.glob<{ default: ThemePack }>('./packs/*.ts', { eager: true })

/** 所有主题包，深色优先、其余按 id 排序 */
export const THEME_PACKS: ThemePack[] = Object.values(modules)
  .map((m) => m.default)
  .filter((p): p is ThemePack => !!p && typeof p.id === 'string' && typeof p.dark === 'boolean')
  .sort((a, b) => (a.dark === b.dark ? a.id.localeCompare(b.id) : a.dark ? -1 : 1))

const byId = new Map(THEME_PACKS.map((p) => [p.id, p]))

export function themePack(id: string): ThemePack | undefined {
  return byId.get(id)
}

/** 内置的深/浅两套：它们由 CSS 提供，不需要内联覆盖 */
const BUILTIN = new Set(['dark', 'light'])

/** 上一套主题写过哪些内联变量 —— 切走时要清掉，否则会残留 */
let appliedKeys: string[] = []

/**
 * 应用一套主题。
 *
 * 两件事：
 *   1. 把 `data-theme` 设成 `dark` / `light` —— CSS 里针对深浅色的元素级覆盖靠它
 *      （不只是颜色变量，LCD 屏、循环区高亮这些是写死在图上的）。
 *   2. 自定义主题：把 tokens 写到 `<html>` 的内联样式上，切走时清干净。
 */
export function applyThemePack(id: string): void {
  const root = document.documentElement
  const pack = byId.get(id)

  for (const k of appliedKeys) root.style.removeProperty(k)
  appliedKeys = []

  const dark = pack?.dark ?? true
  root.dataset.theme = dark ? 'dark' : 'light'

  if (pack?.tokens && !BUILTIN.has(id)) {
    for (const [k, v] of Object.entries(pack.tokens)) {
      root.style.setProperty(k, v)
      appliedKeys.push(k)
    }
  }
}

/** 当前主题是不是浅色系（图标、canvas 用） */
export function isLightTheme(id: string): boolean {
  return byId.get(id)?.dark === false
}
