// 测 classifyLyrics / lyricBlocks 的原文-译文识别
//
// 从 web/src/daw/lyrics.ts 里抽真实的实现来跑，输入用 F:\MP3\Пора - Кино.lrc
// （俄语原文 + 中文译文，同一时间戳两行）。
//
// 用法：node tools/test-lyric-kinds.mjs

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = path.join(ROOT, 'web/src/daw/lyrics.ts')
const LRC = 'F:\\MP3\\Пора - Кино.lrc'

const src = fs.readFileSync(SRC, 'utf8')

// 抽出 classifyLyrics + lyricBlocks + 它们依赖的类型（去掉 import）
const startIdx = src.indexOf('/* ============================== 原文 / 译文')
const blocksIdx = src.indexOf('export function lyricBlocks')
if (startIdx < 0 || blocksIdx < 0) {
  console.error('✗ 没找到要抽的代码段')
  process.exit(1)
}
const classifyPart = src.slice(startIdx, src.indexOf('\n}', src.indexOf('export function classifyLyrics')) + 2)
const blocksPart = src.slice(blocksIdx, src.indexOf('\n}', src.indexOf('export function lyricBlocks')) + 2)

// 解析 LRC 成 LyricLine[]（和 web 端 parseLyrics 的规则一致：时间戳 + 文本）
function parseLrc(text) {
  const out = []
  let i = 0
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\](.*)$/)
    if (!m) continue
    const min = Number(m[1])
    const sec = Number(m[2].replace(':', '.'))
    const t = min * 60 + sec
    const body = m[3].trim()
    if (!body) continue
    out.push({ id: `l${i++}`, start: t, text: body })
  }
  return out
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kagami-kinds-'))
// 后缀必须是 .ts：抽出来的代码带类型标注，Node 24 会对 .ts 做类型擦除
const testFile = path.join(tmp, 'run.ts')
const lrcText = fs.readFileSync(LRC, 'utf8')
const lines = parseLrc(lrcText)

fs.writeFileSync(
  testFile,
  `
${classifyPart}

${blocksPart}

const LINES = ${JSON.stringify(lines)}

let pass = 0, fail = 0
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg) } else { fail++; console.log('  ✗ ' + msg) } }

console.log('真实 LRC：${lines.length} 行')
const kinds = classifyLyrics(LINES)
const orig = LINES.filter(l => kinds.get(l.id) === 'orig')
const trans = LINES.filter(l => kinds.get(l.id) === 'trans')
console.log('  判定：原文 ' + orig.length + ' 行，译文 ' + trans.length + ' 行')
ok(orig.length === 30 && trans.length === 30, '60 行对半分成 30 原文 / 30 译文')
ok(orig[0] && /[А-Яа-я]/.test(orig[0].text), '第 1 条原文是俄语：' + (orig[0]?.text ?? ''))
ok(trans[0] && /[\\u4e00-\\u9fff]/.test(trans[0].text), '第 1 条译文是中文：' + (trans[0]?.text ?? ''))

const doc = { lyrics: LINES }
const both = lyricBlocks(doc, 8, { orig: true, trans: true })
const onlyOrig = lyricBlocks(doc, 8, { orig: true, trans: false })
const onlyTrans = lyricBlocks(doc, 8, { orig: false, trans: true })
const none = lyricBlocks(doc, 8, { orig: false, trans: false })

ok(both.length === 30, '两块都开：30 个块（不是 60 —— 同一时刻只放一行）')
ok(onlyOrig.length === 30, '只开原文：30 个块')
ok(onlyTrans.length === 30, '只开译文：30 个块')
ok(none.length === 0, '都关掉：0 个块')
ok(both.every(b => /[А-Яа-я]/.test(b.line.text)), '两块都开时显示的是**原文**（俄语），不是译文')
ok(onlyTrans.every(b => /[\\u4e00-\\u9fff]/.test(b.line.text)), '只开译文时显示中文')

// 块不能有零宽度（老 bug：同时间戳的第二行拿到 end === start）
const zero = both.filter(b => b.end - b.start < 1e-6)
ok(zero.length === 0, '没有零宽度的块')

// 边界：三条同行时间 -> 后两条都算译文
const three = [
  { id: 'a', start: 1, text: 'orig' },
  { id: 'b', start: 1, text: 'trans1' },
  { id: 'c', start: 1, text: 'trans2' },
  { id: 'd', start: 5, text: 'next' },
]
const k3 = classifyLyrics(three)
ok(k3.get('a') === 'orig' && k3.get('b') === 'trans' && k3.get('c') === 'trans' && k3.get('d') === 'orig',
   '三行同一时间戳：第 1 条原文，后两条都是译文')

// 边界：时间戳差几毫秒也算同一组
const near = [
  { id: 'x', start: 10.0, text: 'orig' },
  { id: 'y', start: 10.02, text: 'trans' },
]
ok(classifyLyrics(near).get('y') === 'trans', '时间戳差 20ms 仍判为译文')

// 边界：没有时间戳的行算原文
ok(classifyLyrics([{ id: 'z', start: null, text: '没对时间' }]).get('z') === 'orig', '没时间戳的行算原文')

console.log()
console.log('结果：通过 ' + pass + '，失败 ' + fail)
if (fail) process.exit(1)
`,
  'utf8',
)

const out = execFileSync(process.execPath, [testFile], { encoding: 'utf8' })
process.stdout.write(out)
fs.rmSync(tmp, { recursive: true, force: true })
