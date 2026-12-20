/**
 * 主机邀请链接：二维码与浏览器访客共用同一个 HTTP(S) 邀请地址，不依赖自定义 URL scheme。
 *
 *   http://192.168.1.8:18766/guest/#c=123456
 *
 * - 平板浏览器/系统相机扫码：直接打开网关托管的 /guest/ 页面，自动进入配对。
 * - Kagami App 内扫码：解析出主机 origin + 一次性配对码，交给原有配对流程。
 * - 配对码仍然受 120 秒有效期和主机批准约束；邀请链接不会绕过审批。
 */

import { normalizeHostUrl } from './client'

export interface InviteInfo {
  hostUrl: string
  code: string
}

export function inviteCodeFromUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl)
    if (!/^https?:$/.test(url.protocol)) return null
    let code = url.searchParams.get('c') ?? url.searchParams.get('code')
    if (!code) {
      const hash = new URLSearchParams(url.hash.replace(/^#/, ''))
      code = hash.get('c') ?? hash.get('code')
    }
    if (!code) return null
    code = code.trim()
    return /^\d{4,8}$/.test(code) ? code : null
  } catch {
    return null
  }
}

/** 解析邀请链接；必须是访客页面（/guest 或 /guest/）并且带有效配对码。 */
export function parseInviteLink(raw: string): InviteInfo | null {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (!/^https?:$/.test(url.protocol)) return null
  if (url.pathname !== '/guest' && url.pathname !== '/guest/') return null
  const code = inviteCodeFromUrl(url.href)
  if (!code) return null
  return { hostUrl: `${url.protocol}//${url.host}`, code }
}

/** 主机端生成邀请链接；baseUrl 可以是局域网/热点/Tailscale/反向代理外部地址。 */
export function buildInviteUrl(baseUrl: string, code: string): string {
  try {
    const base = normalizeHostUrl(baseUrl)
    if (!/^\d{4,8}$/.test(code)) return ''
    return `${base}/guest/#c=${encodeURIComponent(code)}`
  } catch {
    return ''
  }
}

/** 从当前浏览器地址里取邀请码（用于 /guest/ 自动配对）。 */
export function inviteCodeFromLocation(): string | null {
  if (typeof window === 'undefined') return null
  return inviteCodeFromUrl(window.location.href)
}
