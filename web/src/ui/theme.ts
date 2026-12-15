import { Capacitor, registerPlugin } from '@capacitor/core'
import { useCallback, useMemo, useSyncExternalStore } from 'react'

import {
  THEME_PACKS,
  allThemePacks,
  applyThemePack,
  customThemePacks,
  isLightTheme,
  putCustomTheme,
  removeCustomTheme,
  subscribeThemePacks,
  themePack,
  themePacksVersion,
} from './themes'
import { parseThemeFile } from './themes/customThemes'

/**
 * 明暗主题。
 *
 * 主题只是 <html data-theme="..."> 上的一个属性，配色全在 index.css 的变量里，
 * 所以切换时不会有任何重排，只是重新取色。
 *
 * 用一个模块级的 store 而不是 useState：canvas 里的绘制也要跟着换色，
 * 而那些绘制散落在多个组件里，各自 useState 收不到通知。
 * 任何组件用 useTheme() 就能订阅。
 *
 * 选择存在 localStorage（按设备记）。为了避免刷新时先闪一下深色，
 * index.html 里有一段同步脚本在首屏渲染前就把 data-theme 设好。
 *
 * 另外还要通知原生层：Android 的系统状态栏/导航栏颜色是写在 styles.xml 里的，
 * CSS 改不到，不同步的话浅色界面上下会各挂一条黑边。
 */

interface ShellThemePlugin {
  apply(o: { theme: string }): Promise<{ theme: string; color: string }>
}

const ShellTheme = registerPlugin<ShellThemePlugin>('ShellTheme')

/** 把主题告诉原生层，让它把系统栏也换掉。非原生环境（浏览器）跳过。 */
function applyNativeBars(t: Theme) {
  if (!Capacitor.isNativePlatform()) return
  // 原生层只认 'light' / 'dark' —— 自定义主题按它的深浅归类传过去
  void ShellTheme.apply({ theme: isLightTheme(t) ? 'light' : 'dark' }).catch(() => {
    // 插件不存在（比如装了旧版 APK）时静默忽略，不影响界面
  })
}

const STORAGE_KEY = 'kagami.theme'

/** 主题 id。具体有哪些由 `ui/themes/packs/*.ts` 决定 —— 加一套主题只要放一个文件 */
export type Theme = string

function readStored(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && themePack(saved)) return saved
  } catch {
    /* 隐私模式读不到，走默认 */
  }
  return 'dark'
}

let current: Theme = readStored()
const listeners = new Set<() => void>()

/** 应用主题：`data-theme` + 自定义主题的内联变量都由主题包注册表处理 */
function apply(t: Theme) {
  applyThemePack(t)
  applyNativeBars(t)
}

/** 给 canvas 绘制用：读当前的 CSS 变量 */
export function cssVar(name: string, fallback = ''): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}

export function getTheme(): Theme {
  return current
}

export function setTheme(t: Theme) {
  if (current === t) return
  if (!themePack(t)) return
  current = t
  apply(t)
  try {
    localStorage.setItem(STORAGE_KEY, t)
  } catch {
    // 隐私模式下写不进去，忽略即可
  }
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/* ============================== 字号 ============================== */

const FONT_KEY = 'kagami.fontSize'

export type FontSize = 's' | 'm' | 'l'

/** 三档就够用了。px 写在这里，applyFont 把它设到 --fs 上，
    所有控件的高度/padding 都是 em，所以会整体等比缩放。 */
export const FONT_SIZES: { id: FontSize; label: string; px: number; hint: string }[] = [
  { id: 's', label: '小', px: 13, hint: '同屏显示更多内容' },
  { id: 'm', label: '标准', px: 15, hint: '默认，平衡' },
  { id: 'l', label: '大', px: 18, hint: '文字与按钮更大，更易辨认' },
]

function readStoredFont(): FontSize {
  try {
    const v = localStorage.getItem(FONT_KEY)
    return v === 's' || v === 'l' ? v : 'm'
  } catch {
    return 'm'
  }
}

let currentFont: FontSize = readStoredFont()

function applyFont(f: FontSize) {
  const px = FONT_SIZES.find((x) => x.id === f)?.px ?? 15
  document.documentElement.style.setProperty('--fs', `${px}px`)
}

export function getFontSize(): FontSize {
  return currentFont
}

export function setFontSize(f: FontSize) {
  if (currentFont === f) return
  currentFont = f
  applyFont(f)
  try {
    localStorage.setItem(FONT_KEY, f)
  } catch {
    // 忽略
  }
  for (const fn of listeners) fn()
}

// 模块加载时对齐一次（index.html 里的同步脚本可能已经设过 light）
apply(current)
applyFont(currentFont)

export interface ThemeOption {
  id: string
  label: string
  hint: string
  /** 深色主题 */
  dark: boolean
  /** 自定义（导入的）主题 —— 界面上会带删除按钮 */
  custom: boolean
}

/** 导入一个主题包（.zip 或 .json）。返回给界面显示的文案（成功时是主题名，失败时是原因）。 */
export async function importThemePack(file: File): Promise<{ ok: boolean; message: string }> {
  const r = await parseThemeFile(file, THEME_PACKS.map((p) => p.id))
  if (!r.ok) return { ok: false, message: r.error }
  const saved = putCustomTheme(r.pack)
  if (!saved.ok) return { ok: false, message: saved.error ?? '保存失败' }
  return { ok: true, message: r.pack.label }
}

/** 删除一个自定义主题；删的是当前主题就退回默认深色 */
export function removeThemePack(id: string): void {
  const wasCurrent = current === id
  removeCustomTheme(id)
  if (wasCurrent) setTheme('dark')
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getTheme, getTheme)
  // 主题包列表变了（导入 / 删除）也要重渲染
  const version = useSyncExternalStore(subscribeThemePacks, themePacksVersion, themePacksVersion)
  const set = useCallback((t: Theme) => setTheme(t), [])
  const themes = useMemo<ThemeOption[]>(
    () =>
      allThemePacks().map((p) => ({
        id: p.id,
        label: p.label,
        hint: p.hint,
        dark: p.dark,
        custom: !THEME_PACKS.some((b) => b.id === p.id),
      })),
    [version],
  )
  const customCodes = useMemo(() => customThemePacks().map((p) => p.id), [version])
  const importPack = useCallback((file: File) => importThemePack(file), [])
  const removePack = useCallback((id: string) => removeThemePack(id), [])
  return { theme, setTheme: set, themes, customCodes, importPack, removePack }
}

export function useFontSize() {
  const font = useSyncExternalStore(subscribe, getFontSize, getFontSize)
  const set = useCallback((f: FontSize) => setFontSize(f), [])
  return { font, setFont: set }
}

/* ============================== 应用图标 ============================== */

const ICON_KEY = 'kagami.appIcon'

export type AppIcon = 'k' | 'crab'

/**
 * 两版图标，用户自己挑：
 *
 *   k    —— 现行 LOGO，棱角分明的 K。深色主题下白 K 黑底，浅色主题下紫 K 白底。
 *   crab —— 最早的像素小螃蟹（原本是 logo.png，被当成吉祥物用）。
 *
 * 螃蟹在浅色主题下换成蓝紫色版本（logo-crab-light.png）：原版的浅灰 #dad8e2
 * 放在白底上几乎看不见，而浅色主题的强调色本来就是蓝紫 #6b4ee6，正好对上。
 */
export const APP_ICONS: { id: AppIcon; label: string; hint: string }[] = [
  { id: 'crab', label: '小螃蟹', hint: '最早的像素角色；浅色主题下为蓝紫色。平板上会同步为桌面图标' },
  { id: 'k', label: 'K 标', hint: '棱角分明的 K 标，随主题显示黑白或紫白' },
]

function readStoredIcon(): AppIcon {
  try {
    // 默认小螃蟹：第一次用（没存过）和存了别的值时，只有明确选了 'k' 才用 K 标
    return localStorage.getItem(ICON_KEY) === 'k' ? 'k' : 'crab'
  } catch {
    return 'crab'
  }
}

let currentIcon: AppIcon = readStoredIcon()

/** 桌面图标（启动器）插件。只在原生环境存在，浏览器里注册了也调不到。 */
interface AppIconPlugin {
  apply(o: { style: string }): Promise<{ style: string }>
}

const NativeAppIcon = registerPlugin<AppIconPlugin>('AppIcon')

/**
 * 把图标选择同步到桌面（启动器）。
 *
 * 切换的是 activity-alias，见 AppIconPlugin.java。失败（浏览器、旧版 APK）静默忽略，
 * 不能因为换不了桌面图标就让界面用不了。
 */
function applyNativeIcon(i: AppIcon) {
  if (!Capacitor.isNativePlatform()) return
  void NativeAppIcon.apply({ style: i }).catch(() => {
    // 插件不存在（装了旧版 APK）或系统拒绝，都不影响 App 内图标
  })
}

export function getAppIcon(): AppIcon {
  return currentIcon
}

export function setAppIcon(i: AppIcon) {
  if (currentIcon === i) return
  currentIcon = i
  try {
    localStorage.setItem(ICON_KEY, i)
  } catch {
    // 忽略
  }
  // 同步到桌面（启动器）。切换的是 activity-alias，见 AppIconPlugin.java
  applyNativeIcon(i)
  for (const fn of listeners) fn()
}

export function useAppIcon() {
  const icon = useSyncExternalStore(subscribe, getAppIcon, getAppIcon)
  const set = useCallback((i: AppIcon) => setAppIcon(i), [])
  return { icon, setIcon: set }
}

/** 当前图标该用哪个文件。深浅主题 + 两版图标 = 4 种组合，只有 3 个文件。 */
export function appIconSrc(icon: AppIcon, theme: Theme): string {
  const light = isLightTheme(theme)
  if (icon === 'crab') return light ? './logo-crab-light.png' : './logo.png'
  return light ? './app-icon-light.png' : './app-icon-dark.png'
}