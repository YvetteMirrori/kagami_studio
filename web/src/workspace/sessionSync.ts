/**
 * 跨设备模块可编辑的工程同步基础：顶层 Doc 字段补丁。
 *
 * 为什么是顶层字段：工程里每个编辑器操作（歌词、和弦、轨道、速度、调色台……
 * 包括带闭包的 update/tempo action）都会先在本机产生的新的 Doc；只把发生变化的
 * 顶层字段发给其它设备，就能让任意编辑器在远端原生渲染并编辑，而不用为每个
 * action 写序列化器。并发编辑经过主机权威排序：同一顶层字段最后到达主机的写入
 * 生效，其它字段互不覆盖。未变化的字段不会出现在补丁里。
 */

import type { Doc } from '../daw/types'

const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

export type DocFieldPatch = Record<string, unknown>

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
