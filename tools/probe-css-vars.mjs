// 打印运行时解析出来的画布颜色变量
const PORT = Number(process.argv[2] ?? 9231)
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
const page = targets.find((t) => t.type === 'page' && t.url.includes('18765'))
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
    setTimeout(() => pending.has(i) && (pending.delete(i), reject(new Error('超时'))), 30000)
  })
await send('Runtime.enable')
const ev = async (e) => {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result?.value
}

const out = await ev(`(() => {
  const cs = getComputedStyle(document.documentElement)
  const names = ['--cv-ink','--cv-lane','--cv-clip-text','--accent','--accent2','--wave','--cv-wave','--track-wave']
  const vars = {}
  for (const n of names) vars[n] = cs.getPropertyValue(n).trim() || '(空)'
  const theme = document.documentElement.getAttribute('data-theme') || '(未设)'
  const cls = document.body.className
  return { theme, bodyClass: cls, vars }
})()`)
console.log(JSON.stringify(out, null, 2))
ws.close()
