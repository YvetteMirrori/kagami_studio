import { flushAutosave } from '../project/autosave'
import type { Session } from '../daw/sessionContext'

/** 桌面版（打包好的 Windows 软件）自动更新：后端在 desktop/updater.py，网页版 / 开发环境没有这些接口，什么都不做 */

type UpdateState = {
  state: 'idle' | 'checking' | 'latest' | 'available' | 'full' | 'downloading' | 'ready' | 'error'
  current?: string
  version?: string
  notes?: string
  size?: number
  fullSize?: number
  page: string
  progress: number
  error: string
}

/** 点了「现在重启」：窗口马上要被关掉，别让浏览器再问「离开网站？」 */
export let restartingForUpdate = false

const mb = (n?: number) => (n ? `（约 ${Math.max(1, Math.round(n / 1048576))} MB）` : '')

async function get(method = 'GET'): Promise<UpdateState | null> {
  try {
    const r = await fetch('/api/app/update', { method })
    return r.ok ? ((await r.json()) as UpdateState) : null
  } catch {
    return null
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 别把分轨进度、报错之类的提示盖掉：等它们结束再说 */
async function waitIdle(s: () => Session) {
  while (s().status?.busy || s().status?.error) await sleep(3000)
}

export async function watchUpdates(s: () => Session): Promise<void> {
  try {
    const r = await fetch('/api/app/info')
    if (!r.ok || !(await r.json()).desktop) return
  } catch {
    return
  }
  // 后端启动后在后台检查，等它出结果
  let u = await get()
  while (u && (u.state === 'idle' || u.state === 'checking')) {
    await sleep(2000)
    u = await get()
  }
  if (u) await show(s, u)
}

async function show(s: () => Session, u: UpdateState, wait = true): Promise<void> {
  const whenIdle = wait ? waitIdle : async () => {}
  if (u.state === 'available' || u.state === 'error') {
    await whenIdle(s)
    s().setStatus({
      text:
        u.state === 'error'
          ? `更新没下载成功：${u.error}`
          : `发现新版本 ${u.version}${mb(u.size)}${u.notes ? `：${u.notes}` : ''}`,
      error: u.state === 'error',
      dismiss: '以后再说',
      actions: [
        { label: u.state === 'error' ? '重试' : '更新', title: '在后台下载，下载好再问你要不要重启', run: () => void download(s) },
      ],
    })
  } else if (u.state === 'ready') {
    await whenIdle(s)
    s().setStatus({
      text: `新版本 ${u.version} 已经下载好，重启软件就换上（工程会自动保存）`,
      dismiss: '以后再说',
      actions: [
        { label: '现在重启', run: () => void restart(s) },
      ],
    })
  } else if (u.state === 'full') {
    await whenIdle(s)
    s().setStatus({
      text: `发现新版本 ${u.version}，这次改动了 Python / PyTorch 等运行环境，需要重新下载完整包${mb(u.fullSize)}`,
      dismiss: '以后再说',
      actions: [
        { label: '打开下载页', run: () => window.open(u.page, '_blank') },
      ],
    })
  }
}

async function download(s: () => Session): Promise<void> {
  let u = await get('POST')
  while (u && u.state === 'downloading') {
    s().setStatus({ text: `正在下载新版本 ${u.version}…`, busy: true, progress: u.progress })
    await sleep(500)
    u = await get()
  }
  if (!u) s().setStatus({ text: '下载更新失败：连不上后台', error: true })
  else await show(s, u, false) // 「正在下载」是自己的提示，不用等它
}

async function restart(s: () => Session): Promise<void> {
  flushAutosave()
  restartingForUpdate = true
  s().setStatus({ text: '正在重启…', busy: true })
  try {
    const r = await fetch('/api/app/restart', { method: 'POST' })
    if (!r.ok) throw new Error(await r.text())
  } catch (e) {
    restartingForUpdate = false
    s().setStatus({ text: `重启失败：${(e as Error).message}`, error: true })
  }
}
