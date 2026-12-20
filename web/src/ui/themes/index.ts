import { loadCustomThemes, saveCustomThemes } from './customThemes'

/**
 * 主题包。和语言包（`i18n/packs/*.ts`）、音频解码器（`audio/decoders/*.ts`）一样的思路：
 *
 *   **加一套主题 = 往 `themes/packs/` 放一个文件**，不改任何组件代码。
 *
 * 内置的「深色 / 浅色」两套不写 tokens —— 它们的配色在 `index.css` 里
 * （`:root` 是深色，`:root[data-theme='light']` 是浅色）。这样首屏不需要等 JS
 * 就能出正确颜色，`index.html` 的同步脚本也还能防闪白。
 *
 * 自定义主题（内置的 `sakura.ts`，或用户导入的 JSON）只需要写「和内置不同的那部分」
 * 颜色变量，应用时会覆盖到 `<html>` 的内联样式上，切走时再清掉。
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
  /** 包自己的版本（可选，只用于展示） */
  version?: string
}

const modules = import.meta.glob<{ default: ThemePack }>('./packs/*.ts', { eager: true })

/** 内置主题包，深色优先、其余按 id 排序 */
export const THEME_PACKS: ThemePack[] = Object.values(modules)
  .map((m) => m.default)
  .filter((p): p is ThemePack => !!p && typeof p.id === 'string' && typeof p.dark === 'boolean')
  .sort((a, b) => (a.dark === b.dark ? a.id.localeCompare(b.id) : a.dark ? -1 : 1))

/** 内置深/浅两套：它们由 CSS 提供，不需要内联覆盖 */
const BUILTIN = new Set(['dark', 'light'])

/* ============================== 自定义主题 ============================== */

let custom: ThemePack[] = loadCustomThemes()
let version = 0
const packListeners = new Set<() => void>()

function bump(): void {
  version++
  for (const fn of packListeners) fn()
}

export function customThemePacks(): ThemePack[] {
  return custom
}

export function themePacksVersion(): number {
  return version
}

export function subscribeThemePacks(fn: () => void): () => void {
  packListeners.add(fn)
  return () => {
    packListeners.delete(fn)
  }
}

/** 全部主题：内置在前，自定义在后 */
export function allThemePacks(): ThemePack[] {
  return [...THEME_PACKS, ...custom]
}

/** 存一套自定义主题（同 id 覆盖）。失败时返回错误，不改变内存里的列表。 */
export function putCustomTheme(pack: ThemePack): { ok: boolean; error?: string } {
  const next = [...custom.filter((p) => p.id !== pack.id), pack]
  const saved = saveCustomThemes(next)
  if (!saved.ok) return saved
  custom = next
  bump()
  return { ok: true }
}

export function removeCustomTheme(id: string): void {
  const next = custom.filter((p) => p.id !== id)
  if (next.length === custom.length) return
  saveCustomThemes(next)
  custom = next
  bump()
}

export function themePack(id: string): ThemePack | undefined {
  return THEME_PACKS.find((p) => p.id === id) ?? custom.find((p) => p.id === id)
}

/* ============================== 应用 ============================== */

/** 上一套主题写过哪些内联变量 —— 切走时要清掉，否则会残留 */
let appliedKeys: string[] = []

/**
 * 浅色系图标的色相：蓝紫（#7D63E2 / #6B4EE6），约 252°。
 * 用主题的强调色减去它，得到图标该转多少度 —— 樱花主题的粉色强调色
 * （#D2608F，约 335°）会让图标从蓝紫转到粉色，不再「紫罗兰配粉色」。
 */
const ICON_BASE_HUE = 252

/** 从 CSS 颜色值里取色相（0–360°）。只认 #rgb / #rrggbb / rgb()；灰色没有色相，返回 null。 */
export function hueOf(color: string): number | null {
  const s = color.trim().toLowerCase()
  if (!s) return null
  let r: number
  let g: number
  let b: number
  if (s.startsWith('#')) {
    const h = s.slice(1)
    if (h.length === 3) {
      r = parseInt(h[0] + h[0], 16)
      g = parseInt(h[1] + h[1], 16)
      b = parseInt(h[2] + h[2], 16)
    } else if (h.length === 6) {
      r = parseInt(h.slice(0, 2), 16)
      g = parseInt(h.slice(2, 4), 16)
      b = parseInt(h.slice(4, 6), 16)
    } else {
      return null
    }
    if ([r, g, b].some((v) => Number.isNaN(v))) return null
  } else {
    const m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/)
    if (!m) return null
    r = Number(m[1])
    g = Number(m[2])
    b = Number(m[3])
  }
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max === min) return null
  const d = max - min
  let h: number
  if (max === r) h = ((g - b) / d + 6) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h *= 60
  return h < 0 ? h + 360 : h
}

/**
 * 应用一套主题。
 *
 * 三件事：
 *   1. 把 `data-theme` 设成 `dark` / `light` —— CSS 里针对深浅色的元素级覆盖靠它
 *      （不只是颜色变量，LCD 屏、循环区高亮这些是写死在图上的）。
 *   2. 自定义主题：把 tokens 写到 `<html>` 的内联样式上，切走时清干净。
 *   3. 按主题的强调色算图标色相 `--icon-hue`，让浅色系图标跟着主题走。
 */
export function applyThemePack(id: string): void {
  const root = document.documentElement
  const pack = themePack(id)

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

  // 图标着色：拿当前生效的 --accent（自定义主题写在 tokens 里，内置主题在 CSS 里）
  const accent = getComputedStyle(root).getPropertyValue('--accent').trim()
  const hue = hueOf(accent)
  root.style.setProperty('--icon-hue', hue === null ? '0deg' : `${Math.round(hue - ICON_BASE_HUE)}deg`)
}

/** 当前主题是不是浅色系（图标、canvas 用） */
export function isLightTheme(id: string): boolean {
  return themePack(id)?.dark === false
}
