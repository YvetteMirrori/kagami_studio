// 测注音解析：从 web/src/daw/lyrics.ts 里抽出真实的 parseRuby / hasRuby / langOf
//
// 用法：node tools/test-ruby-parse.mjs

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = path.join(ROOT, 'web/src/daw/lyrics.ts')

const src = fs.readFileSync(SRC, 'utf8')
const start = src.indexOf('/* ============================== 注音（振假名）')
if (start < 0) {
  console.error('✗ 在 lyrics.ts 里找不到注音段')
  process.exit(1)
}
const parser = src.slice(start).trimEnd()
console.log(`抽出 ${parser.split('\n').length} 行注音代码`)

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kagami-ruby-'))
const testFile = path.join(tmp, 'run.ts')
fs.writeFileSync(
  testFile,
  `${parser}

const CASES: [string, number, string][] = [
  // [输入, 期望的注音段数, 说明]
  ['君(きみ)の名前(なまえ)を呼ぶよ', 2, '两个汉字各带读音'],
  ['東京(とうきょう)', 1, '单个词'],
  ['漢字（かんじ）', 1, '全角括号'],
  ['々(くりかえし)', 1, '叠字记号作正文'],
  ['English (test)', 0, '括号里不是假名 → 不算注音'],
  ['副歌（第2段）', 0, '中文括号注释 → 不算注音'],
  ['（间奏）', 0, '前面没有正文 → 不算注音'],
  ['カタカナ(かたかな)', 0, '片假名作正文 → 不算（正文只认汉字）'],
  ['普通的一行歌词', 0, '没有括号'],
  ['漢字(かんじ)漢字(かんじ)', 2, '相邻两组'],
  ['1. 君(きみ) 2. 僕(ぼく)', 2, '带序号'],
]

let pass = 0
let fail = 0
for (const [text, want, note] of CASES) {
  const segs = parseRuby(text)
  const n = segs.filter((s: any) => s.ruby).length
  const ok = n === want
  if (ok) pass++
  else fail++
  console.log(\`  \${ok ? '✓' : '✗'} \${JSON.stringify(text)}  → \${n} 组注音（期望 \${want}）  \${note}\`)
  if (!ok) console.log(\`      \${JSON.stringify(segs)}\`)
}

console.log()
console.log('=== 还原检查：拼回去要和原文一样 ===')
for (const [text] of CASES) {
  const back = parseRuby(text).map((s: any) => (s.ruby ? s.base + '(' + s.ruby + ')' : s.base)).join('')
  // 全角括号会变成半角，所以只比较「去掉括号」的内容
  const strip = (s: string) => s.replace(/[()（）]/g, '')
  const ok = strip(back) === strip(text)
  console.log(\`  \${ok ? '✓' : '✗'} \${JSON.stringify(text)}\`)
  if (!ok) console.log(\`      还原成 \${JSON.stringify(back)}\`)
}

console.log()
console.log('=== hasRuby / langOf ===')
for (const [t, wantRuby, wantLang] of [
  ['君(きみ)', true, 'ja'],
  ['English (test)', false, undefined],
  ['簡体中文：月亮', false, undefined],
  ['カタカナ', false, 'ja'],
  ['ひらがな', false, 'ja'],
  ['ﾊﾝｶｸ', false, 'ja'],
  ['한국어', false, undefined],
] as [string, boolean, string | undefined][]) {
  const r = hasRuby(t)
  const l = langOf(t)
  const ok = r === wantRuby && l === wantLang
  console.log(\`  \${ok ? '✓' : '✗'} \${JSON.stringify(t)}  hasRuby=\${r} (期望 \${wantRuby})  lang=\${l} (期望 \${wantLang})\`)
}

console.log()
console.log(\`结果：通过 \${pass}，失败 \${fail}\`)
`,
  'utf8',
)

const out = execFileSync(process.execPath, [testFile], { encoding: 'utf8' })
process.stdout.write(out)
fs.rmSync(tmp, { recursive: true, force: true })
