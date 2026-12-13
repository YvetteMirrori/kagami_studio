// 验证移调按钮（♭/♯）和「关于」里的折叠箭头现在是 SVG
const PORT = Number(process.argv[2] ?? 9241)
const OUTDIR = process.argv[3]
const fs = await import('node:fs')
const path = await import('node:path')

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
const page = targets.find((t) => t.type === 'page' && t.url.includes('18765'))
if (!page) {
  console.error('找不到应用页')
  process.exit(1)
}
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => {
  ws.onopen = res
  ws.onerror = (e) => rej(new Error(String(e.message)))
})
let id = 1
const pending = new Map()
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id)
    pending.delete(m.id)
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
  }
}
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const i = id++
    pending.set(i, { resolve, reject })
    ws.send(JSON.stringify({ id: i, method, params }))
    setTimeout(() => pending.has(i) && (pending.delete(i), reject(new Error('超时 ' + method))), 60000)
  })
const ev = async (e) => {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true, userGesture: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result?.value
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const shot = async (name) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(OUTDIR, name), Buffer.from(data, 'base64'))
  console.log('  截图', name)
}

await send('Page.enable')
await send('Runtime.enable')
for (let i = 0; i < 60; i++) {
  if (await ev(`!!document.querySelector('.menubar')`)) break
  await sleep(300)
}
await sleep(800)

// 1) 控制条：移调按钮
const lcd = await ev(`({
  btnSvgs: document.querySelectorAll('.lcd-btn svg').length,
  transports: document.querySelectorAll('.transport button svg').length,
  text: [...document.querySelectorAll('.lcd-btn')].map(b => b.textContent.trim()),
})`)
console.log('  移调按钮:', JSON.stringify(lcd))
await shot('full.png')

// 2) 打开「文件」菜单（螃蟹图标）→ 关于
const opened = await ev(`(() => {
  const b = document.querySelector('.app-name, button.app-name')
  if (!b) return 'no-app-button'
  b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 1, clientY: 1, pointerType: 'mouse' }))
  return 'ok'
})()`)
console.log('  打开文件菜单:', opened)
await sleep(400)
const labels = await ev(`[...document.querySelectorAll('.menu-label')].map(e => e.textContent.trim())`)
console.log('  菜单项:', JSON.stringify(labels.slice(0, 12)))
const clicked = await ev(`(() => {
  const hit = [...document.querySelectorAll('.menu-item')].find(it => (it.querySelector('.menu-label')?.textContent ?? '').includes('关于'))
  if (!hit) return false
  hit.click()
  return true
})()`)
console.log('  点「关于」:', clicked)
await sleep(900)

const about = await ev(`({
  open: !!document.querySelector('.about'),
  carets: document.querySelectorAll('.about-caret svg').length,
  caretText: [...document.querySelectorAll('.about-caret')].map(e => e.textContent).join('|'),
})`)
console.log('  关于面板:', JSON.stringify(about))
await shot('about.png')
ws.close()
