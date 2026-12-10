// 生成并运行「导入歌词」的跨语言 × 跨编码测试。
//
// 关键：不重新实现解码和解析逻辑，而是把 web/src/daw/lyrics.ts 里
// 真实的 parseLyrics 源码**原样抽出来**，配上 lyricsImport.ts::readTextFile
// 的真实解码逻辑，这样测的就是应用本身的行为。
//
// 用法：node tools/test-lyrics-lang.mjs

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = path.join(ROOT, 'web/src/daw/lyrics.ts')
const DIR = path.join(ROOT, 'tools/_lyrics_test')

// ── 1. 从真实源码里抽出解析器 ──
const src = fs.readFileSync(SRC, 'utf8')
const startMarker = 'const TIME_TAG ='
const endMarker = '/** 秒 → LRC 时间 mm:ss.xx */'
const a = src.indexOf(startMarker)
const b = src.indexOf(endMarker)
if (a < 0 || b < 0 || b <= a) {
  console.error('✗ 在 lyrics.ts 里找不到 TIME_TAG / 结束标记，源码结构变了')
  process.exit(1)
}
const parser = src.slice(a, b).trimEnd()
console.log(`从 lyrics.ts 抽出 ${parser.split('\n').length} 行解析代码`)

// ── 2. 拼出测试脚本 ──
const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'))

const testFile = path.join(DIR, 'run.ts')
fs.writeFileSync(
  testFile,
  `// 自动生成，不要手改。来源：web/src/daw/lyrics.ts + web/src/ui/lyricsImport.ts
import fs from 'node:fs'
import path from 'node:path'

${parser}

// —— 与 lyricsImport.ts::readTextFile 完全相同的逻辑 ——
function readTextFile(buf: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('gb18030').decode(buf)
  }
}

const DIR = ${JSON.stringify(DIR)}
const manifest = ${JSON.stringify(manifest)}

const rows: any[] = []
for (const m of manifest) {
  const buf = fs.readFileSync(path.join(DIR, m.file))
  let decoded = ''
  let how = ''
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(buf)
    how = 'utf-8'
  } catch {
    decoded = new TextDecoder('gb18030').decode(buf)
    how = 'gb18030(兜底)'
  }
  const parsed = parseLyrics(decoded)
  const texts = parsed.map((l: any) => l.text)
  const matched = m.expect.filter((e: string) => texts.includes(e)).length
  const timedCount = parsed.filter((l: any) => l.start !== null).length
  rows.push({
    ...m,
    how,
    lineCount: parsed.length,
    timedCount,
    matched,
    total: m.expect.length,
    ok: matched === m.total && timedCount === m.total,
    sample: texts.slice(0, 3),
  })
}

console.log(JSON.stringify(rows, null, 0))
`,
  'utf8',
)

// ── 3. 跑（Node 24 原生支持 .ts 类型擦除）──
console.log('运行测试…\n')
const out = execFileSync(process.execPath, [testFile], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
const rows = JSON.parse(out)

// ── 4. 汇报 ──
const ENC_ORDER = ['utf-8', 'utf-8-sig', 'gb18030', 'big5', 'shift_jis', 'euc-kr', 'cp1251', 'cp1256', 'cp1255', 'cp874', 'cp1253', 'utf-16-le', 'utf-16', 'utf-32']

const pad = (s, n) => {
  // 中文占两格，按显示宽度补
  let w = 0
  for (const ch of s) w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1
  return s + ' '.repeat(Math.max(0, n - w))
}

console.log('=== 按编码分组 ===\n')
for (const enc of ENC_ORDER) {
  const group = rows.filter((r) => r.enc === enc)
  if (!group.length) continue
  const pass = group.filter((r) => r.ok).length
  const native = group.filter((r) => r.native)
  const nativePass = native.filter((r) => r.ok).length
  console.log(
    `${pad(enc, 12)} 语言 ${String(group.length).padStart(2)}  通过 ${String(pass).padStart(2)}` +
      (native.length !== group.length ? `   （对口语言 ${native.length} 个，通过 ${nativePass}）` : ''),
  )
  if (pass < group.length) {
    for (const r of group.filter((x) => !x.ok)) {
      const why = r.how === 'gb18030(兜底)' ? 'UTF-8 失败后按 GB18030 解 → 乱码' : '解码成功但内容不对'
      console.log(`     ✗ ${pad(r.lang, 10)} ${r.matched}/${r.total} 行匹配  ${why}`)
      console.log(`        得到: ${JSON.stringify(r.sample[0] ?? '')}`)
    }
  }
}

console.log('\n=== 按语言分组（只看 UTF-8，即「语言本身」）===\n')
const langs = [...new Set(rows.map((r) => r.lang))]
for (const lang of langs) {
  const g = rows.filter((r) => r.lang === lang && (r.enc === 'utf-8' || r.enc === 'utf-8-sig'))
  const label = g[0]?.lang_label ?? lang
  const allOk = g.every((r) => r.ok)
  console.log(`  ${allOk ? '✓' : '✗'} ${pad(label, 16)} ${g.map((r) => `${r.enc}:${r.ok ? 'OK' : 'FAIL'}`).join('  ')}`)
  if (!allOk) for (const r of g.filter((x) => !x.ok)) console.log(`      得到: ${JSON.stringify(r.sample[0] ?? '')}`)
}

console.log('\n=== 汇总 ===\n')
const total = rows.length
const pass = rows.filter((r) => r.ok).length
const nativeRows = rows.filter((r) => r.native)
console.log(`  全部 ${total} 个文件，通过 ${pass}（${((pass / total) * 100).toFixed(0)}%）`)
console.log(`  编码与语言**对口**的 ${nativeRows.length} 个，通过 ${nativeRows.filter((r) => r.ok).length}`)
const utf8 = rows.filter((r) => r.enc === 'utf-8' || r.enc === 'utf-8-sig')
console.log(`  UTF-8 / UTF-8-BOM 共 ${utf8.length} 个，通过 ${utf8.filter((r) => r.ok).length}`)
