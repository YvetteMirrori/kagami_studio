import { useCallback, useSyncExternalStore } from 'react'

/**
 * 快捷键提示的显示格式。
 *
 * 同一套逻辑按键，在两种平台上写法完全不同：
 *
 *   Mac      ⇧⌘S      ⌘Z      ⌫      ⇧⌫
 *   Win/安卓  Ctrl+Shift+S   Ctrl+Z   ⌫      Shift+⌫
 *
 * 所以界面里不写死字符串，统一用 sc('mod+shift+s') 这种逻辑写法，
 * 渲染时再按当前设定转成展示文本。
 *
 * 平台来源有三种：
 *   auto —— 自动探测（Capacitor 的原生平台名优先，其次 UA）
 *   win  —— 强制 Windows/安卓写法（Ctrl）
 *   mac  —— 强制 Mac 写法（⌘）
 *
 * 自动探测有可能猜错（比如某些平板 UA 里没有线索、或者用户在 Mac 上装了安卓版），
 * 所以「个性化」里留了手动覆盖。
 *
 * 逻辑键名：
 *   mod        —— Mac 的 ⌘ / 其他平台的 Ctrl
 *   shift      —— ⇧ / Shift
 *   alt        —— ⌥ / Alt
 *   backspace  —— ⌫（两个平台都用符号，写成文字太占地方）
 *   其余        —— 单个字母或符号，原样转大写
 */

export type KeyPlatform = 'mac' | 'win'

/** 用户的选择：自动，或手动指定 */
export type ShortcutPref = 'auto' | 'win' | 'mac'

const STORAGE_KEY = 'kagami.shortcutPref'

/** 自动探测结果（只算一次：真平台不会在运行期间变） */
function detect(): KeyPlatform {
  // 原生壳能直接报平台名，比猜 UA 可靠
  type Cap = { getPlatform?: () => string }
  const cap = (globalThis as { Capacitor?: Cap }).Capacitor
  const native = cap?.getPlatform?.()
  if (native === 'android') return 'win'
  if (native === 'ios') return 'mac'

  // 浏览器：看 UA。navigator.platform 已废弃，不用它
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent || ''
  return /Macintosh|Mac OS X/i.test(ua) ? 'mac' : 'win'
}

/** 自动探测到的平台，界面上显示成「自动（Windows）」这样 */
export const DETECTED: KeyPlatform = detect()

function readStored(): ShortcutPref {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v === 'win' || v === 'mac' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

let pref: ShortcutPref = readStored()
let current: KeyPlatform = pref === 'auto' ? DETECTED : pref

const listeners = new Set<() => void>()

function notify() {
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** 当前实际生效的平台（手动设置优先，否则用自动探测结果） */
export function resolvedPlatform(): KeyPlatform {
  return current
}

export function getShortcutPref(): ShortcutPref {
  return pref
}

export function setShortcutPref(p: ShortcutPref) {
  if (pref === p) return
  pref = p
  current = p === 'auto' ? DETECTED : p
  try {
    localStorage.setItem(STORAGE_KEY, p)
  } catch {
    // 隐私模式下写不进去，这次会话内仍然生效
  }
  notify()
}

/* ============================== 格式化 ============================== */

const SPECIAL: Record<string, string> = {
  backspace: '⌫',
  delete: '⌦',
  enter: '⏎',
  escape: 'Esc',
  tab: '⇥',
  space: '␣',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
}

/**
 * 把逻辑写法转成当前平台的展示文本。
 *
 *   sc('mod+z')        Mac → '⌘Z'        Win → 'Ctrl+Z'
 *   sc('mod+shift+s')  Mac → '⇧⌘S'       Win → 'Ctrl+Shift+S'
 *   sc('backspace')    两边 → '⌫'
 *   sc('shift+backspace') Mac → '⇧⌫'     Win → 'Shift+⌫'
 */
export function sc(spec: string): string {
  const parts = spec.toLowerCase().split('+').map((s) => s.trim()).filter(Boolean)
  if (!parts.length) return ''

  const mac = current === 'mac'
  const modLabel = mac ? '⌘' : 'Ctrl'
  const shiftLabel = mac ? '⇧' : 'Shift'
  const altLabel = mac ? '⌥' : 'Alt'

  const mods: string[] = []
  let key = ''

  for (const p of parts) {
    if (p === 'mod') mods.push(modLabel)
    else if (p === 'shift') mods.push(shiftLabel)
    else if (p === 'alt') mods.push(altLabel)
    else key = SPECIAL[p] ?? (p.length === 1 ? p.toUpperCase() : p)
  }

  if (mac) {
    // Mac 惯例：修饰键按 ⇧⌃⌥⌘ 的顺序紧挨着写，不加加号
    const order = ['⌃', '⌥', '⇧', '⌘']
    const sorted = order.filter((m) => mods.includes(m)).join('')
    const rest = mods.filter((m) => !order.includes(m)).join('')
    return sorted + rest + key
  }

  // Windows：修饰键 + 加号 + 主键
  return [...mods, key].filter(Boolean).join('+')
}

/** 「个性化」里显示的样例写法（用真实格式渲染，不带说明文字） */
export const SHORTCUT_OPTIONS: { id: ShortcutPref; label: string }[] = [
  { id: 'win', label: 'Win' },
  { id: 'mac', label: 'Mac' },
  { id: 'auto', label: '自动' },
]

/** 临时切换平台来算样例：不动全局状态，只用于渲染示例文本 */
export function scAs(platform: KeyPlatform, spec: string): string {
  const parts = spec.toLowerCase().split('+').map((s) => s.trim()).filter(Boolean)
  if (!parts.length) return ''
  const mac = platform === 'mac'
  const mods: string[] = []
  let key = ''
  for (const p of parts) {
    if (p === 'mod') mods.push(mac ? '⌘' : 'Ctrl')
    else if (p === 'shift') mods.push(mac ? '⇧' : 'Shift')
    else if (p === 'alt') mods.push(mac ? '⌥' : 'Alt')
    else key = SPECIAL[p] ?? (p.length === 1 ? p.toUpperCase() : p)
  }
  if (mac) {
    const order = ['⌃', '⌥', '⇧', '⌘']
    const sorted = order.filter((m) => mods.includes(m)).join('')
    const rest = mods.filter((m) => !order.includes(m)).join('')
    return sorted + rest + key
  }
  return [...mods, key].filter(Boolean).join('+')
}
/* ============================== React 绑定 ============================== */

/**
 * 订阅快捷键平台。
 *
 * 组件里只要调一次，设置变更时就会重渲染；sc() 本身读模块里的 current，
 * 不需要把平台传下去。
 */
export function useKeyPlatform(): KeyPlatform {
  return useSyncExternalStore(subscribe, resolvedPlatform, resolvedPlatform)
}

export function useShortcutPref() {
  const p = useSyncExternalStore(subscribe, getShortcutPref, getShortcutPref)
  const set = useCallback((v: ShortcutPref) => setShortcutPref(v), [])
  return { pref: p, setPref: set, platform: current, detected: DETECTED }
}
