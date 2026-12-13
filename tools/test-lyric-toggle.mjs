// 在干净窗口里验证「原文 / 译文 / 注音」三个开关
// 用法: node test-lyric-toggle.mjs <port> <outDir> [audioPath] [lrcPath]
const PORT = Number(process.argv[2] ?? 9240)
const OUTDIR = process.argv[3]
const AUDIO = process.argv[4] ?? 'F:\\MP3\\Пора - Кино.flac'
const LRC = process.argv[5] ?? 'F:\\MP3\\Пора - Кино.lrc'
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
async function setFile(selector, file) {
  const { root } = await send('DOM.getDocument', { depth: -1 })
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
  if (!nodeId) throw new Error('找不到 ' + selector)
  await send('DOM.setFileInputFiles', { files: [file], nodeId })
}

await send('Page.enable')
await send('Runtime.enable')
await send('DOM.enable')

for (let i = 0; i < 60; i++) {
  if (await ev(`!!document.querySelector('.menubar')`)) break
  await sleep(300)
}
await sleep(800)

console.log('  导入音频')
await setFile('input[type="file"][accept*="audio"]', AUDIO)
await sleep(2500)
console.log('  导入歌词')
await setFile('input[type="file"][accept*=".lrc"]', LRC)
for (let i = 0; i < 40; i++) {
  if (await ev(`document.querySelectorAll('.lyric-row').length > 0`)) break
  await sleep(400)
}
await sleep(900)

const state = () =>
  ev(`(() => {
    const rows = [...document.querySelectorAll('.lyric-row')]
    const texts = rows.map(r => r.querySelector('.lyric-text')?.value ?? '')
    const lane = [...document.querySelectorAll('canvas')].length
    return {
      rows: rows.length,
      badges: document.querySelectorAll('.lyric-kind').length,
      firstThree: texts.slice(0, 3),
      hidden: (document.body.innerText.match(/已隐藏 (\\d+) 句/) ?? [null, '0'])[1],
      origOn: !!document.querySelector('button[title^="显示原文"]')?.classList.contains('on'),
      transOn: !!document.querySelector('button[title^="显示译文"]')?.classList.contains('on'),
      furiganaOn: !!document.querySelector('button[title^="显示注音"]')?.classList.contains('on'),
    }
  })()`)
const click = (prefix) =>
  ev(`(() => { const b = document.querySelector('button[title^="${prefix}"]'); if (!b) return 'no-button'; b.click(); return 'ok' })()`)

console.log('  默认:', JSON.stringify(await state()))
await shot('a-default.png')

console.log('  关掉原文 →', await click('显示原文'))
await sleep(900)
console.log('  只开译文:', JSON.stringify(await state()))
await shot('b-trans-only.png')

console.log('  开回原文 →', await click('显示原文'))
await sleep(400)
console.log('  关掉译文 →', await click('显示译文'))
await sleep(900)
console.log('  只开原文:', JSON.stringify(await state()))
await shot('c-orig-only.png')

console.log('  开回译文 →', await click('显示译文'))
await sleep(700)
console.log('  都开回来:', JSON.stringify(await state()))
ws.close()
