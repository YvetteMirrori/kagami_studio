/**
 * 后端地址。
 *
 * 桌面版和 Vite 开发时，页面由后端同源提供（desktop/launcher.py 或 vite 代理），
 * 用相对路径就行，基址是空字符串 —— 行为和以前完全一样。
 *
 * 平板端（tablet/，Capacitor）页面跑在 https://localhost，后端在 PC 上，必须给绝对地址：
 *     VITE_KAGAMI_API=http://192.168.1.104:18765 npm run build
 *
 * 也可以在运行时通过 window.__KAGAMI_API__ 覆盖（同一个包换一台 PC 时不用重新构建）。
 */
const BUILD_BASE = (((import.meta.env.VITE_KAGAMI_API as string | undefined) ?? '')).trim()

function runtimeBase(): string {
  const w = window as unknown as { __KAGAMI_API__?: string }
  return (w.__KAGAMI_API__ ?? '').trim()
}

export const API_BASE = (runtimeBase() || BUILD_BASE).replace(/\/+$/, '')

/** '/api/analyze/beats' → 'http://192.168.1.104:18765/api/analyze/beats'；基址为空时原样返回 */
export function apiUrl(path: string): string {
  return API_BASE + path
}
