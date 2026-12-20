import { describe, expect, it } from 'vitest'

import { compile, fill } from './template'

describe('compile', () => {
  it('没有 {n} 占位符的普通文案不是模板', () => {
    expect(compile('播放')).toBeNull()
    expect(compile('')).toBeNull()
    expect(compile('{}')).toBeNull()
    expect(compile('{x}')).toBeNull()
    expect(compile('已选择片段')).toBeNull()
  })

  it('单个占位符：捕获组按顺序取出中间的内容', () => {
    const c = compile('已选择 {0} 个片段')!
    expect(c.slots).toBe(1)
    expect(c.literals).toBe(6) // 「已选择」3 + 「个片段」3
    expect(c.re.exec('已选择 3 个片段')![1]).toBe('3')
  })

  it('多个占位符按顺序捕获', () => {
    const c = compile('{0} 条轨 / {1} 个片段')!
    expect(c.slots).toBe(2)
    expect(c.re.exec('3 条轨 / 12 个片段')!.slice(1)).toEqual(['3', '12'])
  })

  it('同一个下标出现两次时按占位符个数算 slots', () => {
    const c = compile('{0} 和 {0}')!
    expect(c.slots).toBe(2)
    expect(c.re.exec('A 和 B')!.slice(1)).toEqual(['A', 'B'])
  })

  it('相邻占位符 {0}{1} 能匹配，但字面长度为 0（调用方据此不把它当模板）', () => {
    const c = compile('{0}{1}')!
    expect(c.slots).toBe(2)
    expect(c.literals).toBe(0)
    // 没有字面量兜底，等于万能通配：这正是 dom.tsx 用 literals >= 2 过滤的原因
    expect(c.re.test('任意内容')).toBe(true)
    // 惰性捕获：第一个组尽量短
    expect(c.re.exec('ab')!.slice(1)).toEqual(['', 'ab'])
  })

  it('{0} {1}（中间只有空格）的字面长度同样是 0', () => {
    const c = compile('{0} {1}')!
    expect(c.literals).toBe(0)
    expect(c.re.test('a b')).toBe(true)
  })

  it('字面长度按 trim 后的字符数算，忽略首尾空白', () => {
    expect(compile(' {0} ')).toMatchObject({ slots: 1, literals: 0 })
    expect(compile('{0} 个片段')!.literals).toBe(3)
    expect(compile('已选择 {0} 个片段')!.literals).toBe(6)
  })

  it('正则特殊字符被转义成字面量，不会当通配符', () => {
    const paren = compile('文件 ({0}).wav')!
    expect(paren.re.test('文件 (take 1).wav')).toBe(true)
    expect(paren.re.test('文件 take 1.wav')).toBe(false)
    expect(paren.re.exec('文件 (a+b).wav')![1]).toBe('a+b')

    const dot = compile('版本 {0}.*')!
    expect(dot.re.test('版本 1.*')).toBe(true)
    expect(dot.re.test('版本 1.0')).toBe(false)
  })

  it('按整串匹配，前后多一个字符都不行', () => {
    const c = compile('第 {0} 小节')!
    expect(c.re.test('第 3 小节')).toBe(true)
    expect(c.re.test('前 第 3 小节')).toBe(false)
    expect(c.re.test('第 3 小节 后')).toBe(false)
    expect(c.re.test('第 3 小节\n')).toBe(false)
  })

  it('多位数占位符 {10} 也认', () => {
    const c = compile('{10}')!
    expect(c.slots).toBe(1)
    expect(c.re.exec('x')![1]).toBe('x')
  })

  it('未规范化的源码写法 ${0} 不会被当成占位符键（字面量 $ 会挡住）', () => {
    // 语言包里的键在生成时会被 canonical() 统一成 {0}；如果直接拿源码里的
    // `${...}` 当键，$ 会变成字面量，渲染后的文本永远匹配不上。
    const c = compile('已选择 ${0} 个片段')!
    expect(c.re.test('已选择 3 个片段')).toBe(false)
    expect(c.re.test('已选择 $3 个片段')).toBe(true)
  })
})

describe('fill', () => {
  it('按序号把捕获组填进译文', () => {
    expect(fill('Selected {0} clips', ['3'])).toBe('Selected 3 clips')
  })

  it('多个占位符按序号取，不按出现顺序', () => {
    expect(fill('{1}-{0}', ['a', 'b'])).toBe('b-a')
  })

  it('同一个占位符出现多次都替换', () => {
    expect(fill('{0} 和 {0}', ['A'])).toBe('A 和 A')
  })

  it('缺少对应捕获组时填空串', () => {
    expect(fill('{0} / {1}', ['a'])).toBe('a / ')
    expect(fill('{2}', [])).toBe('')
  })

  it('不是占位符的花括号原样保留', () => {
    expect(fill('100% {x} {0}', ['ok'])).toBe('100% {x} ok')
  })

  it('译文里没有占位符时原样返回', () => {
    expect(fill('播放', ['a'])).toBe('播放')
  })
})

describe('compile + fill', () => {
  it('完整走一遍「中文模板 → 捕获 → 译文填充」', () => {
    const c = compile('已选择 {0} 个片段')!
    const m = c.re.exec('已选择 12 个片段')!
    expect(fill('Selected {0} clips', m.slice(1))).toBe('Selected 12 clips')
  })

  it('两个占位符的模板也能完整走通', () => {
    const c = compile('{0} 条轨 / {1} 个片段')!
    const m = c.re.exec('4 条轨 / 9 个片段')!
    expect(fill('{0} tracks / {1} regions', m.slice(1))).toBe('4 tracks / 9 regions')
  })
})
