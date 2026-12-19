/**
 * 协同模式的持久化小旗标。
 *
 * 之所以单独放在这里，是让 autosave 这类底层模块不需要 import React / CollabProvider。
 * 平板作为远端时，主机的工程只存在于当前页面里；autosave 必须知道这一点，不能把
 * 主机工程写进平板自己的「上一次工程」。
 */

const GUEST_KEY = 'kagami.collab.guest'
const HOST_FLAG_KEY = 'kagami.collab.host'

export interface GuestConfig {
  hostUrl: string
  token: string
  deviceId: string
  hostName?: string
  hostId?: string
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readGuestConfig(): GuestConfig | null {
  try {
    const raw = storage()?.getItem(GUEST_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<GuestConfig>
    if (!value || typeof value.hostUrl !== 'string' || typeof value.token !== 'string' || typeof value.deviceId !== 'string') {
      return null
    }
    return {
      hostUrl: value.hostUrl,
      token: value.token,
      deviceId: value.deviceId,
      hostName: typeof value.hostName === 'string' ? value.hostName : undefined,
      hostId: typeof value.hostId === 'string' ? value.hostId : undefined,
    }
  } catch {
    return null
  }
}

export function saveGuestConfig(config: GuestConfig): void {
  try {
    storage()?.setItem(GUEST_KEY, JSON.stringify(config))
  } catch {
    /* 存不了就只在本次会话生效 */
  }
}

export function clearGuestConfig(): void {
  try {
    storage()?.removeItem(GUEST_KEY)
  } catch {
    /* ignore */
  }
}

let guestActive: boolean | null = null

/**
 * 浏览器免安装访客页面：由协同网关在 /guest/ 下托管前端。
 * 该路径永远不承载本机工程，也不能作为主机；自动保存/恢复都必须跳过。
 */
export function isBrowserGuest(): boolean {
  if (typeof window === 'undefined') return false
  const path = window.location.pathname
  return path === '/guest' || path === '/guest/' || path.startsWith('/guest/')
}

/** 当前页面是否正在作为主机工程的远端查看副本（用于 autosave 守卫）。 */
export function isGuestActive(): boolean {
  if (guestActive === null) guestActive = !!readGuestConfig() || isBrowserGuest()
  return guestActive
}

export function setGuestActive(active: boolean): void {
  guestActive = active
}

export function hostEnabledPreference(): boolean {
  try {
    return storage()?.getItem(HOST_FLAG_KEY) === 'on'
  } catch {
    return false
  }
}

export function setHostEnabledPreference(enabled: boolean): void {
  try {
    if (enabled) storage()?.setItem(HOST_FLAG_KEY, 'on')
    else storage()?.removeItem(HOST_FLAG_KEY)
  } catch {
    /* ignore */
  }
}
