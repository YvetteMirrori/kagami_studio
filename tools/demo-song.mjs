// 全功能端到端测试：在一首真歌上跑完整流程，全程记录。
//
// 记录内容（都写进 <outDir>/run.log，追加不覆盖）：
//   · 每个阶段的时间戳、状态栏文字
//   · 页面控制台和异常
//   · 约每 2 秒采样的系统可用内存 + 浏览器 JS 堆 + DOM 节点数
//
// 护栏：系统可用内存低于 KAGAMI_GUARD_GB（默认 4 GB）就立刻中止，避免把机器吃光。
//
// 用法：
//   node tools/demo-song.mjs <appUrl> <audioPath> <lrcPath> <outDir> [debugPort] [memLogPath]

import fs from 'node:fs'
import path from 'node:path'

const [appUrl, audioPath, lrcPath, outDir, portArg, memLogArg] = process.argv.slice(2)
if (!appUrl || !audioPath || !outDir) {
  console.error('用法: node demo-song.mjs <appUrl> <audio> <lrc> <outDir> [port] [memLog]')
  process.exit(1)
}
const PORT = Number(portArg ?? 9223)
const GUARD_GB = Number(process.env.KAGAMI_GUARD_GB ?? 4)
const memFreeFile = memLogArg ? `${memLogArg}.free` : ''

fs.mkdirSync(outDir, { recursive: true })
const LOG = path.join(outDir, 'run.log')
const writeLog = (s) => {
  try {
    fs.appendFileSync(LOG, s + '\n', 'utf8')
  } catch {
    /* 记不下来也不能影响主流程 */
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const t0 = Date.now()
const stamp = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6)
const log = (s) => {
  const line = `  ${stamp()}s  ${s}`
  console.log(line)
  writeLog(`${new Date().toISOString()} ${line}`)
}

writeLog('')
writeLog('='.repeat(78))
writeLog(`# 运行开始 ${new Date().toISOString()}`)
writeLog(`# 应用   ${appUrl}`)
writeLog(`# 音频   ${audioPath}`)
writeLog(`# 歌词   ${lrcPath}`)
writeLog(`# 护栏   可用内存 < ${GUARD_GB} GB 时中止`)
writeLog('='.repeat(78))

// ── 连 CDP ──
const host = new URL(appUrl).host
let target = null
for (let i = 0; i < 60; i++) {
  try {
    const ts = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
    target = ts.find((t) => t.type === 'page' && t.url.includes(host))
    if (target) break
  } catch {
    /* 还没起来 */
  }
  await sleep(250)
}
if (!target) {
  log('✗ 找不到应用页目标')
  process.exit(1)
}
log(`页面目标: ${target.url}`)

const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((res, rej) => {
  ws.onopen = res
  ws.onerror = (e) => rej(new Error(String(e.message)))
})

let nextId = 1
const pending = new Map()
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id)
    pending.delete(m.id)
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)
    return
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const text = (m.params.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')
    if (text) writeLog(`${stamp()}s [console.${m.params.type}] ${text}`)
  }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails
    writeLog(`${stamp()}s [EXCEPTION] ${d?.text} ${d?.exception?.description ?? ''}`)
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
        reject(new Error('超时: ' + method))
      }
    }, 120000)
  })

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  })
  if (r.exceptionDetails) {
    throw new Error('页面异常: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
  }
  return r.result?.value
}

// ── 内存采样 ──
let guardTripped = false
async function sampleMemory(tag = '') {
  let jsHeapMB = -1
  let nodes = -1
  let docs = -1
  try {
    const m = await send('Performance.getMetrics')
    const get = (n) => m.metrics.find((x) => x.name === n)?.value ?? -1
    jsHeapMB = Math.round(get('JSHeapUsedSize') / 1048576)
    nodes = get('Nodes')
    docs = get('Documents')
  } catch {
    /* 取不到就算了 */
  }
  let freeGB = -1
  try {
    if (memFreeFile && fs.existsSync(memFreeFile)) {
      freeGB = Number(fs.readFileSync(memFreeFile, 'utf8').trim())
    }
  } catch {
    /* 同上 */
  }
  const freeTxt = freeGB > 0 ? freeGB.toFixed(2) : '?'
  writeLog(`${stamp()}s [mem${tag ? ' ' + tag : ''}] free=${freeTxt}GB jsHeap=${jsHeapMB}MB nodes=${nodes} docs=${docs}`)
  if (freeGB > 0 && freeGB < GUARD_GB) {
    guardTripped = true
    throw new Error(`内存护栏触发：系统可用只剩 ${freeGB.toFixed(1)} GB（阈值 ${GUARD_GB} GB），中止`)
  }
  return { freeGB, jsHeapMB, nodes, docs }
}

async function waitFor(label, expr, timeoutMs, everyMs = 500) {
  const start = Date.now()
  let last = null
  let tick = 0
  const sampleEvery = Math.max(1, Math.round(2000 / everyMs))
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await evaluate(expr)
      last = v
      if (v) return v
    } catch (e) {
      last = String(e.message)
    }
    if (++tick % sampleEvery === 0) await sampleMemory(label)
    await sleep(everyMs)
  }
  throw new Error(`等待超时（${Math.round(timeoutMs / 1000)}s）: ${label}；最后的值: ${JSON.stringify(last)}`)
}

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  const p = path.join(outDir, name)
  fs.writeFileSync(p, Buffer.from(data, 'base64'))
  log(`截图 ${name} (${(fs.statSync(p).size / 1024).toFixed(0)} KB)`)
}

const STATUS = `(document.querySelector('.status-msg')?.textContent ?? '')`
const BUSY = `!!document.querySelector('.status-text .spinner')`
const TRACKS = `[...document.querySelectorAll('.track-name')].map((e) => e.textContent.trim())`
const LYRIC_ROWS = `document.querySelectorAll('.lyric-row').length`

async function setFileInput(selector, file) {
  const { root } = await send('DOM.getDocument', { depth: -1 })
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
  if (!nodeId) throw new Error('找不到 input: ' + selector)
  await send('DOM.setFileInputFiles', { files: [file], nodeId })
}

async function openMenu(name) {
  const ok = await evaluate(`(() => {
    const b = [...document.querySelectorAll('.menubar-item')].find((x) => x.textContent.trim() === ${JSON.stringify(name)})
    if (!b) return false
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 1, clientY: 1, pointerType: 'mouse' }))
    return true
  })()`)
  if (!ok) throw new Error('找不到菜单: ' + name)
  await sleep(250)
}

async function clickMenuItem(label) {
  const ok = await evaluate(`(() => {
    const items = [...document.querySelectorAll('.menu-item')]
    const hit = items.find((it) => (it.querySelector('.menu-label')?.textContent ?? '').trim() === ${JSON.stringify(label)})
    if (!hit) return false
    hit.click()
    return true
  })()`)
  if (!ok) {
    const avail = await evaluate(`[...document.querySelectorAll('.menu-label')].map((e) => e.textContent.trim())`)
    throw new Error(`菜单项「${label}」没找到；当前有: ${JSON.stringify(avail)}`)
  }
  await sleep(200)
}

// ───────────────────────── 开跑 ─────────────────────────

let exitCode = 0
try {
  await send('Page.enable')
  await send('Runtime.enable')
  await send('DOM.enable')
  await send('Performance.enable')

  log('打开应用 …')
  await send('Page.navigate', { url: appUrl })
  await waitFor('应用挂载', `!!document.querySelector('.menubar') && !!document.querySelector('.statusbar')`, 60000)
  log('应用已挂载')
  await sampleMemory('起始')

  // ── 1. 导入音频 ──
  log('阶段 1/4：导入音频')
  await setFileInput('input[type="file"][accept*="audio"]', audioPath)
  await waitFor(
    '音频导入完成',
    `(document.querySelector('.menubar-title')?.textContent ?? '').trim() !== '未命名工程'`,
    180000,
  )
  await waitFor('状态栏空闲', `!${BUSY}`, 60000)
  const imported = await evaluate(`({ title: (document.querySelector('.menubar-title')?.textContent ?? '').trim(), tracks: ${TRACKS} })`)
  log(`导入完成：工程「${imported.title}」，轨道 ${JSON.stringify(imported.tracks)}`)
  await sampleMemory('导入后')
  await shot('01-imported.png')

  // ── 2. 一键扒歌 ──
  log('阶段 2/4：一键扒歌（速度 + 六轨分轨 + 人声音高）')
  await openMenu('分析')
  await clickMenuItem('一键扒歌')
  await waitFor('一键扒歌启动', `${BUSY}`, 30000)
  log(`已启动：${await evaluate(STATUS)}`)
  await waitFor(
    '一键扒歌完成',
    `${STATUS}.includes('一键扒歌完成') || ${STATUS}.includes('一键扒歌没有成功')`,
    1800000,
    1000,
  )
  log(`结果：${await evaluate(STATUS)}`)
  await waitFor('状态栏空闲', `!${BUSY}`, 60000)
  const tracksAfter = await evaluate(TRACKS)
  log(`现在 ${tracksAfter.length} 轨：${JSON.stringify(tracksAfter)}`)
  await sampleMemory('分轨后')
  await shot('02-oneclick.png')

  // ── 3. 导入歌词 ──
  if (lrcPath && fs.existsSync(lrcPath)) {
    log('阶段 3/4：导入歌词')
    const before = await evaluate(LYRIC_ROWS)
    await setFileInput('input[type="file"][accept*=".lrc"]', lrcPath)
    await waitFor('歌词行出现', `${LYRIC_ROWS} > ${before}`, 90000)
    await sleep(600)
    const lyrics = await evaluate(`({
      rows: ${LYRIC_ROWS},
      ruby: document.querySelectorAll('.lyric-ruby').length,
      first: [...document.querySelectorAll('.lyric-row')].slice(0, 6).map((r) => ({
        t: r.querySelector('.lyric-time')?.textContent?.trim(),
        x: r.querySelector('.lyric-text')?.value,
      })),
    })`)
    log(`歌词：${lyrics.rows} 行，注音预览 ${lyrics.ruby} 处`)
    for (const l of lyrics.first) writeLog(`${stamp()}s   lyric  ${l.t}  ${l.x}`)
    await sampleMemory('歌词后')
    await shot('03-lyrics.png')
  } else {
    log('阶段 3/4：跳过歌词（没给文件）')
  }

  // ── 4. 识别和弦 ──
  log('阶段 4/4：识别和弦')
  await openMenu('分析')
  await clickMenuItem('识别和弦')
  await waitFor('和弦识别启动', `${BUSY}`, 30000)
  await waitFor('和弦识别完成', `!${BUSY}`, 600000)
  await sleep(800)
  log(`和弦结果：${await evaluate(STATUS)}`)
  await sampleMemory('和弦后')
  await shot('04-chords.png')

  const summary = await evaluate(`({
    title: (document.querySelector('.menubar-title')?.textContent ?? '').trim(),
    tracks: ${TRACKS},
    chordRows: document.querySelectorAll('.chord-row').length,
    status: ${STATUS},
  })`)
  log('──────── 汇总 ────────')
  writeLog(JSON.stringify(summary, null, 2))
  console.log(JSON.stringify(summary, null, 2))
} catch (e) {
  exitCode = 1
  log(`✗ 中止：${e.message}`)
  writeLog(`${stamp()}s [FAIL] ${e.stack ?? e.message}`)
  if (guardTripped) {
    log('护栏触发，已中止；日志见 run.log')
    try {
      await shot('99-aborted.png')
    } catch {
      /* 截图也可能失败 */
    }
  }
} finally {
  await sampleMemory('结束').catch(() => {})
  log(`总用时 ${((Date.now() - t0) / 1000).toFixed(1)}s，日志：${LOG}`)
  writeLog(`# 运行结束 ${new Date().toISOString()}  退出码 ${exitCode}`)
  ws.close()
  process.exit(exitCode)
}
