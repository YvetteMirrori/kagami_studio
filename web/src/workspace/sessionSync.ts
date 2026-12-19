/**
 * 跨设备模块可编辑的工程同步基础。
 *
 * 第一版按顶层 Doc 字段补丁同步：任意编辑器（包括带闭包的 update/tempo action）先在
 * 本机产生新 Doc，再把变化的字段发给其它设备。现在在顶层字段内部继续做「带 ID 的
 * 路径补丁」：
 * - 普通对象按键递归；
 * - 数组元素都带字符串 id 且前后顺序不变时，按 id 只更新发生变化的元素（tracks、
 *   regions、groups、歌词、循环、段落标记等）；
 * - 无 id 或顺序发生变化的数组保持整体替换（和弦段、节拍型等），但只影响这一个数组。
 *
 * 访客 -> 主机发送增量操作，主机把增量应用到当前工程上，因此主机同时修改了同
 * 一顶层字段里的其它对象（例如访客调某轨推子、主机拖另一轨片段）不会互相覆盖。
 * 主机 -> 访客广播仍然携带顶层字段的完整值，配合访客的 pending 版本确认来保证
 * 收敛和不丢更新。所有来自网络的数据都必须先经过 sanitize。
 */

import type { Doc } from '../daw/types'

const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const MAX_DELTAS_PER_FIELD = 500
const MAX_DELTA_DEPTH = 64

export type DocFieldPatch = Record<string, unknown>

/** 顶层字段内部的增量。 */
export type ValueDelta =
  | { kind: 'set'; value: unknown }
  | { kind: 'obj'; changes: Record<string, ValueDelta>; removed?: string[] }
  | { kind: 'ids'; changes: Record<string, ValueDelta> }

export type DocDeltaOps = Record<string, ValueDelta[]>

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIdArray(value: unknown): value is { id: string; [key: string]: unknown }[] {
  return Array.isArray(value) && value.every((item) => isPlainObject(item) && typeof item.id === 'string')
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false
    return true
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a)
    const bKeys = Object.keys(b)
    if (aKeys.length !== bKeys.length) return false
    for (const key of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false
      if (!deepEqual(a[key], b[key])) return false
    }
    return true
  }
  return false
}

/** 比较前后两个值，返回最小增量；内容相等时返回 undefined。 */
export function diffValue(base: unknown, next: unknown): ValueDelta | undefined {
  if (Object.is(base, next)) return undefined
  if (isPlainObject(base) && isPlainObject(next)) {
    const changes: Record<string, ValueDelta> = {}
    for (const key of Object.keys(next)) {
      if (BLOCKED_KEYS.has(key)) continue
      const delta = diffValue(base[key], next[key])
      if (delta) changes[key] = delta
    }
    const removed = Object.keys(base).filter((key) => !BLOCKED_KEYS.has(key) && !Object.prototype.hasOwnProperty.call(next, key))
    if (Object.keys(changes).length === 0 && removed.length === 0) return undefined
    return removed.length > 0 ? { kind: 'obj', changes, removed } : { kind: 'obj', changes }
  }
  if (Array.isArray(base) && Array.isArray(next)) {
    if (isIdArray(base) && isIdArray(next)) {
      const sameOrder = base.length === next.length && base.every((item, index) => item.id === next[index].id)
      if (sameOrder) {
        const changes: Record<string, ValueDelta> = {}
        for (let i = 0; i < base.length; i++) {
          const delta = diffValue(base[i], next[i])
          if (delta) changes[next[i].id] = delta
        }
        if (Object.keys(changes).length === 0) return undefined
        return { kind: 'ids', changes }
      }
    }
    return deepEqual(base, next) ? undefined : { kind: 'set', value: next }
  }
  return deepEqual(base, next) ? undefined : { kind: 'set', value: next }
}

/** 校验并清理来自网络的增量；格式不合法返回 null。 */
export function sanitizeValueDelta(raw: unknown, depth = 0): ValueDelta | null {
  if (!isPlainObject(raw) || depth > MAX_DELTA_DEPTH) return null
  const kind = raw.kind
  if (kind === 'set') return { kind: 'set', value: raw.value }
  if (kind === 'obj' || kind === 'ids') {
    const rawChanges = raw.changes
    if (!isPlainObject(rawChanges)) return null
    const changes: Record<string, ValueDelta> = {}
    for (const [key, value] of Object.entries(rawChanges)) {
      if (BLOCKED_KEYS.has(key)) continue
      const delta = sanitizeValueDelta(value, depth + 1)
      if (delta) changes[key] = delta
    }
    if (kind === 'ids') {
      if (Object.keys(changes).length === 0) return null
      return { kind: 'ids', changes }
    }
    let removed: string[] | undefined
    if (Array.isArray(raw.removed)) {
      const clean = raw.removed.filter((key): key is string => typeof key === 'string' && !BLOCKED_KEYS.has(key))
      if (clean.length > 0) removed = clean
    }
    if (Object.keys(changes).length === 0 && (!removed || removed.length === 0)) return null
    return removed ? { kind: 'obj', changes, removed } : { kind: 'obj', changes }
  }
  return null
}

interface ApplyResult {
  value: unknown
  changed: boolean
  conflicts: string[]
}

function applyValueDeltaInternal(current: unknown, delta: ValueDelta, path: string): ApplyResult {
  if (delta.kind === 'set') {
    return { value: delta.value, changed: !deepEqual(current, delta.value), conflicts: [] }
  }
  if (delta.kind === 'ids') {
    if (!Array.isArray(current)) return { value: current, changed: false, conflicts: [`${path}: 目标不是数组`] }
    const out = current.slice()
    let changed = false
    const conflicts: string[] = []
    for (const [id, child] of Object.entries(delta.changes)) {
      const index = out.findIndex((item) => isPlainObject(item) && item.id === id)
      if (index < 0) {
        conflicts.push(`${path}[id=${id}]: 目标不存在`)
        continue
      }
      const result = applyValueDeltaInternal(out[index], child, `${path}[id=${id}]`)
      conflicts.push(...result.conflicts)
      if (result.changed) {
        out[index] = result.value
        changed = true
      }
    }
    return { value: changed ? out : current, changed, conflicts }
  }
  if (!isPlainObject(current)) return { value: current, changed: false, conflicts: [`${path}: 目标不是对象`] }
  const out: Record<string, unknown> = { ...current }
  let changed = false
  const conflicts: string[] = []
  for (const key of delta.removed ?? []) {
    if (BLOCKED_KEYS.has(key)) continue
    if (Object.prototype.hasOwnProperty.call(out, key)) {
      delete out[key]
      changed = true
    }
  }
  for (const [key, child] of Object.entries(delta.changes)) {
    if (BLOCKED_KEYS.has(key)) continue
    const result = applyValueDeltaInternal(out[key], child, path ? `${path}.${key}` : key)
    conflicts.push(...result.conflicts)
    if (result.changed) {
      out[key] = result.value
      changed = true
    }
  }
  return { value: changed ? out : current, changed, conflicts }
}

/** 校验来自网络的 Doc 增量操作：只接受当前工程已有的顶层字段。 */
export function sanitizeDocDeltaOps(raw: unknown, doc: Doc): DocDeltaOps {
  if (!isPlainObject(raw)) return {}
  const out: DocDeltaOps = {}
  for (const [field, rawList] of Object.entries(raw)) {
    if (BLOCKED_KEYS.has(field) || !Object.prototype.hasOwnProperty.call(doc, field) || !Array.isArray(rawList)) continue
    const list: ValueDelta[] = []
    for (const item of rawList.slice(0, MAX_DELTAS_PER_FIELD)) {
      const delta = sanitizeValueDelta(item)
      if (delta) list.push(delta)
    }
    if (list.length > 0) out[field] = list
  }
  return out
}

/**
 * 把访客发来的增量按顺序应用到主机当前工程上。返回的 doc 在没有任何变化时可能是
 * 原对象（调用方仍可自行构造新对象以触发确认广播）；fields 列出本次操作涉及的所有
 * 合法顶层字段，即使值实际上没有变化也会保留，用于让源设备清除 pending。
 */
export function applyDocDeltaOps(doc: Doc, ops: DocDeltaOps): { doc: Doc; fields: string[]; conflicts: string[] } {
  const fields = Object.keys(ops)
  if (fields.length === 0) return { doc, fields: [], conflicts: [] }
  const next: Record<string, unknown> = { ...(doc as unknown as Record<string, unknown>) }
  let changed = false
  const conflicts: string[] = []
  for (const field of fields) {
    if (BLOCKED_KEYS.has(field) || !Object.prototype.hasOwnProperty.call(doc, field)) continue
    let value: unknown = (doc as unknown as Record<string, unknown>)[field]
    for (const delta of ops[field]) {
      const result = applyValueDeltaInternal(value, delta, field)
      value = result.value
      conflicts.push(...result.conflicts)
    }
    if (!deepEqual(value, (doc as unknown as Record<string, unknown>)[field])) {
      next[field] = value
      changed = true
    }
  }
  return { doc: changed ? (next as unknown as Doc) : doc, fields, conflicts }
}

/** 提取前后两份工程之间发生变化的顶层字段，并转换成顶层字段内部的增量。 */
export function diffDocFields(prev: Doc, next: Doc): Record<string, ValueDelta> {
  const out: Record<string, ValueDelta> = {}
  for (const key of Object.keys(next)) {
    if (BLOCKED_KEYS.has(String(key))) continue
    if ((prev as unknown as Record<string, unknown>)[key] === (next as unknown as Record<string, unknown>)[key]) continue
    const delta = diffValue((prev as unknown as Record<string, unknown>)[key], (next as unknown as Record<string, unknown>)[key])
    if (delta) out[String(key)] = delta
  }
  return out
}

/** 比较前后两份工程的顶层字段，返回发生变化的字段（引用变化即视为变化）。 */
export function docFieldPatch(prev: Doc, next: Doc): DocFieldPatch {
  const patch: DocFieldPatch = {}
  for (const key of Object.keys(next) as (keyof Doc)[]) {
    if (BLOCKED_KEYS.has(String(key))) continue
    if (prev[key] !== next[key]) patch[String(key)] = next[key]
  }
  return patch
}

/** 校验来自网络的补丁：只接受当前工程已有的顶层字段，去掉原型链相关键。 */
export function sanitizeDocFieldPatch(raw: unknown, doc: Doc): DocFieldPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const patch: DocFieldPatch = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (BLOCKED_KEYS.has(key) || !(key in doc) || value === undefined) continue
    patch[key] = value
  }
  return patch
}

export function applyDocFieldPatch(doc: Doc, patch: DocFieldPatch): Doc {
  return { ...doc, ...patch } as Doc
}
