// 检查构建产物里还剩下哪些「字体符号」字符 —— 走带图标应该已经全换成 SVG
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const dir = process.argv[2] ?? 'web/dist/assets'
const js = readdirSync(dir).filter((f) => f.startsWith('index-') && f.endsWith('.js'))
if (!js.length) {
  console.error('找不到产物')
  process.exit(1)
}
const file = path.join(dir, js[0])
const text = readFileSync(file, 'utf8')
console.log(`  产物: ${js[0]}  ${(text.length / 1024).toFixed(0)} KB`)

const glyphs = ['⏮', '⏭', '⏸', '⏹', '⟲', '♩', '▶', '■', '♭', '♯']
console.log('\n  === 这些字符还在不在 ===')
let any = false
for (const g of glyphs) {
  const i = text.indexOf(g)
  if (i < 0) {
    console.log(`  ${g}  U+${g.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}   不在`)
  } else {
    any = true
    const around = text.slice(Math.max(0, i - 50), i + 50).replace(/\s+/g, ' ')
    console.log(`  ${g}  U+${g.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}   在 → …${around}…`)
  }
}

console.log('\n  === SVG 图标 ===')
console.log(`  viewBox "0 0 16 16" : ${text.includes('0 0 16 16')}`)
console.log(`  currentColor       : ${text.includes('currentColor')}`)

// 走带按钮的选择器
console.log('\n  === CSS 里的走带图标规则 ===')
const css = readdirSync(dir).filter((f) => f.startsWith('index-') && f.endsWith('.css'))
if (css.length) {
  const c = readFileSync(path.join(dir, css[0]), 'utf8')
  const m = c.match(/\.transport button svg\{[^}]*\}/)
  console.log('  ' + (m ? m[0] : '(没找到)'))
} else {
  console.log('  (没有 css 产物)')
}

if (!any) console.log('\n  ✓ 走带相关的字符全部不再出现')
