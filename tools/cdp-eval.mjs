// 在已经开着的无头浏览器里求值，看页面状态。
//
// 用法：node tools/cdp-eval.mjs <url片段> '<js表达式>' [debugPort]

const [urlPart, expr, portArg] = process.argv.slice(2)
if (!urlPart || !expr) {
  console.error("用法: node cdp-eval.mjs <url片段> '<js>' [port]")
  process.exit(1)
}
const PORT = Number(portArg ?? 9222)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
const page = targets.find((t) => t.type === 'page' && t.url.includes(urlPart))
if (!page) {
  console.error('没有匹配的 page 目标：', targets.filter((t) => t.type === 'page').map((t) => t.url))
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => {
  ws.onopen = res
  ws.onerror = (e) => rej(new Error('ws: ' + e.message))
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
    setTimeout(() => pending.has(i) && (pending.delete(i), reject(new Error('超时 ' + method))), 20000)
  })

await send('Runtime.enable')
const r = await send('Runtime.evaluate', {
  expression: expr,
  returnByValue: true,
  awaitPromise: true,
})
console.log(JSON.stringify(r.result?.value ?? r.result, null, 2))
ws.close()
process.exit(0)
