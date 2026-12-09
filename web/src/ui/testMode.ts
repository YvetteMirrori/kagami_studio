import { useSyncExternalStore } from 'react'

/**
 * 测试模式：把运行时的日志记录到本地，方便在平板上排查问题。
 *
 * 打开后会做三件事：
 *   1. 接管 console.log / info / warn / error，把内容存起来
 *   2. 监听 window 的 error 和 unhandledrejection（未捕获异常）
 *   3. 把记录写进 localStorage，即使 App 被系统杀掉，重启后还能翻
 *
 * 为什么需要「后台记录」：平板没有控制台，adb 也不是随时能接。
 * 出了问题往往要复现一次才知道，而那一刻的日志只有在事前就记下来才拿得到。
 *
 * 关闭时不接管 console，开销为零。
 */

const MODE_KEY = 'kagami.testMode'
const LOG_KEY = 'kagami.testLogs'
/** 环形缓冲区上限——太大的话 localStorage 会写不进去（一般是 5 MB 配额） */
const MAX_ENTRIES = 400

export type LogLevel = 'log' | 'info' | 'warn' | 'error'

export interface LogEntry {
  /** 毫秒时间戳 */
  t: number
  level: LogLevel
  msg: string
}

let enabled = false
let entries: LogEntry[] = []
let patched = false
const originals: Partial<Record<LogLevel, (...a: unknown[]) => void>> = {}

const listeners = new Set<() => void>()
/** useSyncExternalStore 要求 getSnapshot 返回稳定引用，所以用版本号而不是数组本身 */
let version = 0

function notify() {
  version++
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function getVersion() {
  return version
}

function safeStringify(v: unknown): string {
  if (typeof v === 'string') return v
  if (v instanceof Error) return `${v.name}: ${v.message}` + (v.stack ? `\n${v.stack.split('\n').slice(0, 4).join('\n')}` : '')
  if (v === null || v === undefined) return String(v)
  if (typeof v === 'object') {
    try {
      const s = JSON.stringify(v)
      // 对象可能很大（AudioBuffer、session 之类），截断，只留下能定位问题的部分
      return s.length > 600 ? s.slice(0, 600) + '…' : s
    } catch {
      return '[无法序列化的对象]'
    }
  }
  return String(v)
}

function stamp(t: number): string {
  const d = new Date(t)
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
}

function persist() {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(entries))
  } catch {
    // 配额满了就丢掉最旧的一半再试一次
    try {
      entries = entries.slice(-Math.floor(MAX_ENTRIES / 2))
      localStorage.setItem(LOG_KEY, JSON.stringify(entries))
    } catch {
      // 还是不行就算了，内存里还有
    }
  }
}

function push(level: LogLevel, args: unknown[]) {
  const msg = args.map(safeStringify).join(' ')
  entries.push({ t: Date.now(), level, msg })
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES)
  persist()
  notify()
}

function patchConsole() {
  if (patched) return
  patched = true
  for (const level of ['log', 'info', 'warn', 'error'] as LogLevel[]) {
    const orig = console[level].bind(console)
    originals[level] = orig
    console[level] = (...args: unknown[]) => {
      push(level, args)
      orig(...args)
    }
  }
}

function unpatchConsole() {
  if (!patched) return
  patched = false
  for (const level of ['log', 'info', 'warn', 'error'] as LogLevel[]) {
    const orig = originals[level]
    if (orig) console[level] = orig as typeof console.log
  }
}

function onError(e: ErrorEvent) {
  push('error', ['[未捕获]', e.message, `${e.filename}:${e.lineno}:${e.colno}`])
}

function onRejection(e: PromiseRejectionEvent) {
  push('error', ['[未处理的 Promise]', e.reason])
}

function install() {
  patchConsole()
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
}

function uninstall() {
  unpatchConsole()
  window.removeEventListener('error', onError)
  window.removeEventListener('unhandledrejection', onRejection)
}

/** 从 localStorage 恢复上次的开关和记录 */
export function initTestMode() {
  try {
    enabled = localStorage.getItem(MODE_KEY) === '1'
  } catch {
    enabled = false
  }
  try {
    const raw = localStorage.getItem(LOG_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) entries = parsed.slice(-MAX_ENTRIES)
    }
  } catch {
    entries = []
  }
  if (enabled) install()
}

export function isTestModeOn() {
  return enabled
}

export function setTestMode(on: boolean) {
  if (enabled === on) return
  enabled = on
  try {
    localStorage.setItem(MODE_KEY, on ? '1' : '0')
  } catch {
    // 忽略
  }
  if (on) {
    install()
    push('info', ['—— 已开启测试模式 ——'])
  } else {
    push('info', ['—— 已关闭测试模式 ——'])
    uninstall()
  }
  notify()
}

export function getLogs(): LogEntry[] {
  return entries
}

export function clearLogs() {
  entries = []
  try {
    localStorage.removeItem(LOG_KEY)
  } catch {
    // 忽略
  }
  notify()
}

/** 导出成纯文本，方便贴到聊天里或者存成文件 */
export function logsAsText(): string {
  if (!entries.length) return '（没有记录）'
  return entries.map((e) => `${stamp(e.t)} [${e.level}] ${e.msg}`).join('\n')
}

/** 订阅开关状态 */
export function useTestMode() {
  const v = useSyncExternalStore(subscribe, getVersion, getVersion)
  // v 只是用来触发重渲染，实际值直接读模块状态
  void v
  return { on: enabled, set: setTestMode }
}

/** 订阅日志内容（日志查看器用） */
export function useLogs() {
  const v = useSyncExternalStore(subscribe, getVersion, getVersion)
  void v
  return entries
}
