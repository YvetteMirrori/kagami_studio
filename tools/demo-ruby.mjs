// 用已经构建好的 web/dist 跑真实应用，然后把歌词文件塞进它的隐藏 file input，
// 再截图。走的是应用自己的导入流程（和用户点「文件 → 导入歌词」完全一样）。
//
// 用法：node tools/demo-ruby.mjs <appUrl> <lrcPath> <outPng> [debugPort]

import fs from 'node:fs'

const [appUrl, lrcPath, outPng, portArg] = process.argv.slice(2)
if (!appUrl || !lrcPath || !outPng) {
  console.error('用法: node demo-ruby.mjs <appUrl> <lrcPath> <outPng> [debugPort]')
  process.exit(1)
}
const PORT = Number(portArg ?? 9222)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── 找页面目标 ──
let targets = null
for (let i = 0; i < 40; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
    if (targets.some((t) => t.type === 'page')) break
  } catch {
    /* 还没起来 */
  }
  await sleep(250)
}
// 优先挑已经是应用页的目标（Edge 会自带 sync-confirmation-dialog 之类）
const host = new URL(appUrl).host
const page =
  targets?.find((t) => t.type === 'page' && t.url.includes(host)) ??
  targets?.find((t) => t.type === 'page')
if (!page) {
  console.error('找不到 page 目标，实际有：', targets?.map((t) => t.type))
  process.exit(1)
}
console.log(`  页面目标: ${page.url}`)

// ── WebSocket + 简易 CDP ──
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => {
  ws.onopen = res
  ws.onerror = (e) => rej(new Error('ws error: ' + e.message))
})

let nextId = 1
const pending = new Map()
const events = []
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(JSON.stringify(msg.error)))
    else resolve(msg.result)
  } else if (msg.method) {
    events.push(msg.method)
  }
}
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id)
        reject(new Error(`超时: ${method}`))
      }
    }, 30000)
  })

await send('Page.enable')
await send('Runtime.enable')
await send('DOM.enable')

// ── 打开应用 ──
if (page.url.includes(host)) {
  console.log('  已经在应用页，刷新一次')
} else {
  console.log('  打开应用 …')
}
await send('Page.navigate', { url: appUrl })
for (let i = 0; i < 80 && !events.includes('Page.loadEventFired'); i++) await sleep(100)
await sleep(2000) // 等 React 挂载 + 首帧

// ── 找到歌词的 file input 并塞文件 ──
const { root } = await send('DOM.getDocument', { depth: -1 })
const { nodeId } = await send('DOM.querySelector', {
  nodeId: root.nodeId,
  selector: 'input[type="file"][accept*=".lrc"]',
})
if (!nodeId) {
  console.error('没找到歌词的 file input')
  process.exit(1)
}
console.log(`  file input nodeId=${nodeId}，塞入 ${lrcPath}`)
await send('DOM.setFileInputFiles', { files: [lrcPath], nodeId })

// 导入后应用会自动打开「歌词」面板（importLyricsText 里 setUi）
await sleep(2500)

// ── 截图 ──
const { data } = await send('Page.captureScreenshot', {
  format: 'png',
  captureBeyondViewport: false,
})
fs.writeFileSync(outPng, Buffer.from(data, 'base64'))
console.log(`  截图已保存: ${outPng} (${(fs.statSync(outPng).size / 1024).toFixed(0)} KB)`)

ws.close()
process.exit(0)
