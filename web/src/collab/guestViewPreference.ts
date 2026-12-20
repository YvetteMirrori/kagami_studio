/**
 * 本机记住远端设备的「主机编排 / 面板」手动选择。
 *
 * 仅在没有收到/失去模块时恢复；模块列表变化后由 App 清掉旧记录并回到默认
 * 面板工作台，避免旧模块签名在以后恰好匹配时突然跳回主机画面。
 */

import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'kagami.collab.guestViewHost'

type ReadableStorage = Pick<Storage, 'getItem'>
type WritableStorage = Pick<Storage, 'setItem' | 'removeItem'>

function localStore(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** 返回上次手动选择主机画面时的模块签名；未选择过或存储不可用时返回 null。 */
export function readGuestViewHost(storage: ReadableStorage | null = localStore()): string | null {
  try {
    return storage ? storage.getItem(STORAGE_KEY) : null
  } catch {
    return null
  }
}

/** 记录用户手动切到主机编排时的模块签名（空字符串表示当时没有模块，也要能保存）。 */
export function saveGuestViewHost(signature: string, storage: WritableStorage | null = localStore()): void {
  try {
    storage?.setItem(STORAGE_KEY, signature)
  } catch {
    /* 隐私模式等场景允许只在本次会话生效 */
  }
}

export function clearGuestViewHost(storage: WritableStorage | null = localStore()): void {
  try {
    storage?.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

const listeners = new Set<() => void>()
let snapshotLoaded = false
let snapshotValue: string | null = null

/** 给 useSyncExternalStore 的当前本机选择（按需从 localStorage 读一次）。 */
function getSnapshot(): string | null {
  if (!snapshotLoaded) {
    snapshotValue = readGuestViewHost()
    snapshotLoaded = true
  }
  return snapshotValue
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * 修改本机选择并通知使用它的界面。传 null 表示清除（回到默认面板）。
 * 不使用 React state，避免在 effect 里同步 setState 触发额外渲染。
 */
export function setGuestViewHostPreference(signature: string | null): void {
  snapshotLoaded = true
  snapshotValue = signature
  if (signature === null) clearGuestViewHost()
  else saveGuestViewHost(signature)
  for (const listener of [...listeners]) listener()
}

export function useGuestViewHostPreference(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
