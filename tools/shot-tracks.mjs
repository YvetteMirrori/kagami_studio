// 滚动轨道区让所有轨道露出来，然后截图
const PORT = Number(process.argv[2] ?? 9230)
const OUT = process.argv[3]
const SCROLL = Number(process.argv[4] ?? 260)
const fs = await import('node:fs')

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
    setTimeout(() => pending.has(i) && (pending.delete(i), reject(new Error('超时'))), 60000)
  })
const ev = async (e) => {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true, userGesture: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result?.value
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

await send('Runtime.enable')

const scrolled = await ev(`(() => {
  const cands = [...document.querySelectorAll('div')].filter((el) => {
    const s = getComputedStyle(el)
    return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 20
  })
  const el = cands.sort((a, b) => b.scrollHeight - a.scrollHeight)[0]
  if (!el) return 'none'
  el.scrollTop = ${SCROLL}
  return el.className + '  scroll ' + el.scrollHeight + '/' + el.clientHeight
})()`)
console.log('  滚动轨道区:', scrolled)
await sleep(800)

const info = await ev(`({
  tracks: [...document.querySelectorAll('.track-name')].map(e => e.textContent.trim()),
  label: (document.body.innerText.match(/\\d+ \\u6761\\u8f68/) ?? ['?'])[0],
})`)
console.log('  ' + JSON.stringify(info))

const { data } = await send('Page.captureScreenshot', { format: 'png' })
fs.writeFileSync(OUT, Buffer.from(data, 'base64'))
console.log('  截图:', OUT)
ws.close()
