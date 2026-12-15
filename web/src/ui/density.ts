import { useCallback, useSyncExternalStore } from 'react'

/**
 * 界面密度。
 *
 * 「字号」那档（`theme.ts` 的 FONT_SIZES）缩放的是 `--fs`，控件高度和间距大多是 em，
 * 所以整体等比放大。但**紧凑**这种「字号不变、间距收窄」的需求它表达不了 ——
 * 那需要单独调间距刻度。
 *
 * 这里直接覆盖 `tokens.css` 的 `--sN` 刻度：紧凑 ×0.75、常规不动、宽松 ×1.25。
 * 组件代码不用改，因为它们写的都是 `var(--s10)` 这类 token。
 */

const STORAGE_KEY = 'kagami.density'

export type Density = 'compact' | 'normal' | 'roomy'

/** 刻度基准值，必须和 tokens.css 里的 `--sN` 对得上 */
const BASE: Record<string, number> = {
  '--s1': 1,
  '--s2': 2,
  '--s3': 3,
  '--s4': 4,
  '--s5': 5,
  '--s6': 6,
  '--s8': 8,
  '--s10': 10,
  '--s12': 12,
  '--s14': 14,
  '--s16': 16,
  '--s20': 20,
  '--s24': 24,
  '--s32': 32,
}

function scale(factor: number): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(BASE)) {
    // 1px 这类极小值不再缩小，否则会变成 0.75px 被浏览器取整成 1px，反而没差别
    const n = v <= 2 ? v : Math.round(v * factor)
    out[k] = `${n}px`
  }
  return out
}

export const DENSITIES: { id: Density; label: string; hint: string; tokens: Record<string, string> }[] = [
  { id: 'compact', label: '紧凑', hint: '字号不变，间距收窄，同屏显示更多内容', tokens: scale(0.75) },
  { id: 'normal', label: '常规', hint: '默认间距', tokens: {} },
  { id: 'roomy', label: '宽松', hint: '间距加大，操作更从容', tokens: scale(1.25) },
]

function readStored(): Density {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v === 'compact' || v === 'roomy' ? v : 'normal'
  } catch {
    return 'normal'
  }
}

let current: Density = readStored()
const listeners = new Set<() => void>()
let appliedKeys: string[] = []

function apply(d: Density): void {
  const root = document.documentElement
  for (const k of appliedKeys) root.style.removeProperty(k)
  appliedKeys = []

  const pack = DENSITIES.find((x) => x.id === d)
  root.dataset.density = d
  for (const [k, v] of Object.entries(pack?.tokens ?? {})) {
    root.style.setProperty(k, v)
    appliedKeys.push(k)
  }
}

export function getDensity(): Density {
  return current
}

export function setDensity(d: Density): void {
  if (current === d) return
  current = d
  apply(d)
  try {
    localStorage.setItem(STORAGE_KEY, d)
  } catch {
    /* 隐私模式写不进去，本次会话仍然生效 */
  }
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function useDensity() {
  const density = useSyncExternalStore(subscribe, getDensity, getDensity)
  const set = useCallback((d: Density) => setDensity(d), [])
  return { density, setDensity: set }
}

// 模块加载时应用一次
apply(current)
