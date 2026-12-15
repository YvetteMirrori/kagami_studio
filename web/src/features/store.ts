import { useSyncExternalStore } from 'react'

import { parseFeaturePackFile, validateFeaturePack, type FeaturePack } from './featurePack'

/**
 * 已安装功能包的本地存储（localStorage: kagami.features，一个 JSON 数组）。
 *
 * 模块级 store + useSyncExternalStore：设置页、节拍器编辑器、Session（给引擎
 * 同步步进时间变换）都要跟着安装 / 移除立即更新。和主题 store 同一套做法。
 */

const STORAGE_KEY = 'kagami.features'

function load(): FeaturePack[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) return []
    // 读的时候也校验：localStorage 可能被手工改过，或者升级后某个功能被删掉了
    const out: FeaturePack[] = []
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue
      const o = item as Record<string, unknown>
      const r = validateFeaturePack(o, typeof o.version === 'string' ? o.version : null)
      if (r.ok) out.push(r.pack)
    }
    return out
  } catch {
    return []
  }
}

let packs: FeaturePack[] = load()
const listeners = new Set<() => void>()

function emit(): void {
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function save(list: FeaturePack[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

export function featurePacks(): FeaturePack[] {
  return packs
}

/** 某个功能包是否已安装 */
export function featureEnabled(id: string): boolean {
  return packs.some((p) => p.id === id)
}

export function useFeaturePacks(): FeaturePack[] {
  return useSyncExternalStore(subscribe, () => packs)
}

/** 安装 / 更新（同 id 覆盖）一个功能包 */
export function putFeaturePack(pack: FeaturePack): { ok: boolean; error?: string } {
  const next = [...packs.filter((p) => p.id !== pack.id), pack]
  if (!save(next)) return { ok: false, error: '无法写入本地存储' }
  packs = next
  emit()
  return { ok: true }
}

export function removeFeaturePack(id: string): void {
  if (!packs.some((p) => p.id === id)) return
  const next = packs.filter((p) => p.id !== id)
  if (!save(next)) return
  packs = next
  emit()
}

/** 导入功能包文件（.zip / .json）。成功时 message 是功能包名字，失败时是原因。 */
export async function importFeaturePack(file: File): Promise<{ ok: boolean; message: string }> {
  const r = await parseFeaturePackFile(file)
  if (!r.ok) return { ok: false, message: r.error }
  const saved = putFeaturePack(r.pack)
  if (!saved.ok) return { ok: false, message: saved.error ?? '保存失败' }
  return { ok: true, message: r.pack.label }
}
