// 干净窗口里只测「导入音频 → 轨道菜单 → 分轨：六轨」，盯着轨道数变化。
const PORT = Number(process.argv[2] ?? 9227)
const AUDIO = process.argv[3] ?? 'F:\\MP3\\Пора - Кино.flac'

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
const logs = []
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id)
    pending.delete(m.id)
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
    return
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const t = (m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')
    if (t) logs.push(t)
  }
  if (m.method === 'Runtime.exceptionThrown') {
    logs.push('EXC: ' + (m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text))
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

await send('Page.enable')
await send('Runtime.enable')
await send('DOM.enable')
await send('Performance.enable')

const state = () =>
  ev(`({
    names: [...document.querySelectorAll('.track-name')].map(e => e.textContent.trim()),
    label: (document.body.innerText.match(/\\d+ \\u6761\\u8f68/) ?? ['?'])[0],
    status: (document.querySelector('.status-msg')?.textContent ?? '').slice(0, 90),
  })`)

// 不刷新：这个窗口用的是全新 profile，本来就是空工程。
// （Page.navigate 在有自动保存工程时会卡住 —— 恢复工程要解码一整首歌的音频）
for (let i = 0; i < 60; i++) {
  if (await ev(`!!document.querySelector('.menubar')`)) break
  await sleep(300)
}
await sleep(800)
console.log('  初始:', JSON.stringify(await state()))

console.log('  导入音频')
const { root } = await send('DOM.getDocument', { depth: -1 })
const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type="file"][accept*="audio"]' })
await send('DOM.setFileInputFiles', { files: [AUDIO], nodeId })
await sleep(2500)
console.log('  导入后:', JSON.stringify(await state()))

console.log('  轨道菜单 → 六轨分轨')
await ev(`(() => {
  const b = [...document.querySelectorAll('.menubar-item')].find(x => x.textContent.trim() === '轨道')
  b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 1, clientY: 1, pointerType: 'mouse' }))
  return true
})()`)
await sleep(300)
console.log('  菜单项:', JSON.stringify(await ev(`[...document.querySelectorAll('.menu-label')].map(e => e.textContent.trim())`)))
await ev(`(() => {
  const hit = [...document.querySelectorAll('.menu-item')].find(it => (it.querySelector('.menu-label')?.textContent ?? '').includes('六轨'))
  if (!hit) return false
  hit.click()
  return true
})()`)

for (let i = 0; i < 40; i++) {
  await sleep(2000)
  const s = await state()
  console.log(`  ${(i + 1) * 2}s`, JSON.stringify(s))
  if (s.names.length > 1) break
}
console.log('  最终:', JSON.stringify(await state()))
if (logs.length) console.log('  控制台:', JSON.stringify(logs.slice(-10), null, 1))
ws.close()
