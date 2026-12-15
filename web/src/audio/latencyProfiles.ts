import { engine } from './engine'

/**
 * 延迟 profile：按「设备指纹」（采样率 + 浏览器报告的两段延迟）记住用户实测的延迟。
 * 换个输出设备 / 改音频缓冲，指纹会变，这时用新的（没有记录就回退到系统报告值）。
 */

const PROFILES_KEY = 'kagami.latencyProfiles'

export interface LatencyProfile {
  key: string
  ms: number
}

function loadProfiles(): LatencyProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) return []
    const out: LatencyProfile[] = []
    for (const item of arr) {
      if (item && typeof item === 'object') {
        const { key, ms } = item as { key?: unknown; ms?: unknown }
        if (typeof key === 'string' && typeof ms === 'number' && Number.isFinite(ms)) out.push({ key, ms })
      }
    }
    return out
  } catch {
    return []
  }
}

/** 当前设备的实测值（按设备指纹找） */
export function profileForCurrent(): LatencyProfile | null {
  const key = engine.deviceLatencyKey
  return loadProfiles().find((p) => p.key === key) ?? null
}

/** 记住当前设备的实测值（同指纹覆盖；只留最近 12 条） */
export function rememberProfile(ms: number): void {
  const key = engine.deviceLatencyKey
  const next = loadProfiles().filter((p) => p.key !== key)
  next.push({ key, ms })
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(next.slice(-12)))
  } catch {
    /* 存不了就只在这次生效 */
  }
}
