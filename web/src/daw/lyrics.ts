/**
 * 歌词：手动导入（粘贴纯文本或 LRC），手动对时间（打点、拖动）。不做自动识别。
 * 时间存成时间线上的秒（和和弦一样）。
 */
import { homeRegion } from './follow'
import { idMaker } from './store'
import { placement } from './regions'
import { currentGroup, srcToTimeline } from './ops'
import type { Session } from './sessionContext'
import type { Doc, LyricLine } from './types'

/** 解析出来的一句（start 是歌曲原始音频里的秒，没有时间是 null） */
export interface ParsedLine {
  start: number | null
  text: string
}

const TIME_TAG = /^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/
const WORD_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g
const META_TAG = /^\[([a-z#]+):(.*)\]$/i

/**
 * 解析歌词文本：
 * - LRC：`[01:23.45]歌词`，一行可以有多个时间（副歌重复），`[offset:+200]` 整体偏移（毫秒，正数 = 歌词提前）；
 *   `[ar:]`、`[ti:]` 之类的信息行跳过；逐字时间 `<01:23.45>` 去掉
 * - 纯文本：每个非空行一句，没有时间
 */
export function parseLyrics(text: string): ParsedLine[] {
  let offset = 0
  const out: ParsedLine[] = []
  let timed = 0
  let untimed = 0
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const meta = META_TAG.exec(line)
    if (meta && !TIME_TAG.test(line)) {
      if (meta[1].toLowerCase() === 'offset') offset = (Number(meta[2].trim()) || 0) / 1000
      continue
    }
    const times: number[] = []
    let rest = line
    for (let m = TIME_TAG.exec(rest); m; m = TIME_TAG.exec(rest)) {
      times.push(Number(m[1]) * 60 + Number(m[2].replace(':', '.')))
      rest = rest.slice(m[0].length)
    }
    rest = rest.replace(WORD_TAG, '').trim()
    if (!times.length) {
      out.push({ start: null, text: rest })
      untimed++
      continue
    }
    for (const t of times) out.push({ start: t, text: rest })
    timed++
  }
  const shifted = out.map((l) => (l.start === null ? l : { ...l, start: Math.max(0, l.start - offset) }))
  // 全部带时间：按时间排（一行多个时间的要拆开排）；混着没时间的保持原来的顺序
  if (timed && !untimed) shifted.sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
  return shifted
}

/** 秒 → LRC 时间 mm:ss.xx */
export function lrcTime(t: number): string {
  const cs = Math.max(0, Math.round(t * 100))
  const m = Math.floor(cs / 6000)
  const s = Math.floor((cs % 6000) / 100)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`
}

/** 当前这首歌的原始音频第 0 秒在时间线上的位置（没有 Flex 时就是整体偏移） */
function songOffset(s: Session): number {
  const g = currentGroup(s)
  const r = g ? homeRegion(s.doc, g) : null
  if (!r) return 0
  const p = placement(s.ctx, r)
  return p.t0 - p.o0
}

/** 导出 LRC：时间按当前这首歌的原始音频算（开头没对齐 0 秒也没关系） */
export function toLrc(s: Session): string {
  const off = songOffset(s)
  const g = currentGroup(s)
  const head = g ? `[ti:${g.name}]\n` : ''
  return (
    head +
    s.doc.lyrics
      .filter((l) => l.start !== null)
      .map((l) => `[${lrcTime((l.start as number) - off)}]${l.text}`)
      .join('\n') +
    '\n'
  )
}

/**
 * 把解析出来的歌词放进工程：replace 替换掉现有的，否则接在后面。
 * 带时间的按当前这首歌的原始音频换算到时间线（歌在时间线上挪过、开了 Flex 都能对上）
 */
export function importLyrics(s: Session, parsed: ParsedLine[], replace: boolean): number {
  const g = currentGroup(s)
  const times = parsed.filter((l) => l.start !== null).map((l) => l.start as number)
  const mapped = g ? srcToTimeline(s, g, times) : times
  let k = 0
  const ids = idMaker(s.doc)
  const lines: LyricLine[] = parsed.map((l) => ({ id: ids.next(), text: l.text, start: l.start === null ? null : mapped[k++] }))
  s.dispatch({ type: 'patch', patch: { lyrics: replace ? lines : [...s.doc.lyrics, ...lines], ...ids.patch() } })
  return lines.length
}

export function setLyric(s: Session, id: string, patch: Partial<Omit<LyricLine, 'id'>>, coalesce?: string): void {
  s.dispatch({ type: 'update', fn: (doc) => ({ lyrics: doc.lyrics.map((l) => (l.id === id ? { ...l, ...patch } : l)) }), coalesce })
}

/** 在第 index 句后面插一句空的 */
export function insertLyric(s: Session, index: number): void {
  const ids = idMaker(s.doc)
  const line: LyricLine = { id: ids.next(), start: null, text: '' }
  const lyrics = [...s.doc.lyrics]
  lyrics.splice(index + 1, 0, line)
  s.dispatch({ type: 'patch', patch: { lyrics, ...ids.patch() } })
}

/** 选中的、对过时间的句子一起挪 dt 秒（连续点几下算一步撤销） */
export function shiftLyrics(s: Session, ids: Iterable<string>, dt: number): void {
  const pick = new Set(ids)
  s.dispatch({
    type: 'update',
    fn: (doc) => ({ lyrics: doc.lyrics.map((l) => (l.start === null || !pick.has(l.id) ? l : { ...l, start: Math.max(0, l.start + dt) })) }),
    coalesce: `lyrics-shift-${[...pick].sort().join(',')}`,
  })
}

export function deleteLyrics(s: Session, ids: Iterable<string>): void {
  const pick = new Set(ids)
  s.dispatch({ type: 'update', fn: (doc) => ({ lyrics: doc.lyrics.filter((l) => !pick.has(l.id)) }) })
}

/* ============================== 原文 / 译文 ============================== */

export type LyricKind = 'orig' | 'trans'

/** 时间轴上要显示哪些：原文 / 译文（注音另有开关） */
export interface LyricShow {
  orig: boolean
  trans: boolean
}

/**
 * 判断每行是**原文**还是**译文**。
 *
 * 双语 LRC 的常见写法是「同一个时间戳连着两行」，原文在前、译文在后：
 *
 *     [00:02.52]Чтение книг - полезная вещь,
 *     [00:02.52]读书是有益的事情
 *
 * 没有别的可靠信号（没有语言标记、没有轨道类型），所以就用「同一时间戳、
 * 排在前面的那条算原文」。容差 30ms —— 手动对过时间的双语文件里两行
 * 可能差个几毫秒。时间戳唯一的行一律算原文。
 */
export function classifyLyrics(lines: LyricLine[]): Map<string, LyricKind> {
  const out = new Map<string, LyricKind>()
  let groupStart: number | null = null
  for (const line of lines) {
    if (line.start === null) {
      out.set(line.id, 'orig')
      continue
    }
    const same = groupStart !== null && Math.abs(line.start - groupStart) <= 0.03
    out.set(line.id, same ? 'trans' : 'orig')
    // 连续三行同时间时，第二、三行都算译文（groupStart 保持指向那组的原文）
    if (!same) groupStart = line.start
  }
  return out
}

/**
 * 对过时间的句子，按时间排好，每句显示到下一句开始（最长 maxLen 秒）。
 * 文字为空的句子只用来结束上一句，不显示。
 *
 * ``show`` 控制原文/译文：双语 LRC 里两者共用同一个时间戳，时间轴上同一时刻
 * 只能放一行，所以先按时间分组、每组挑一条 —— **原文优先**，关掉原文才显示译文。
 * 这也顺手修掉了「同时间戳的第二行拿到零宽度块、于是时间轴上只剩译文」的老问题。
 */
export function lyricBlocks(
  doc: Pick<Doc, 'lyrics'>,
  maxLen = 8,
  show: LyricShow = { orig: true, trans: true },
): { line: LyricLine; start: number; end: number }[] {
  const kinds = classifyLyrics(doc.lyrics)
  const picked = new Map<number, LyricLine>()
  for (const line of doc.lyrics) {
    if (line.start === null) continue
    if (!line.text.trim()) continue
    const kind = kinds.get(line.id) ?? 'orig'
    if (kind === 'orig' ? !show.orig : !show.trans) continue
    const key = Math.round(line.start * 1000)
    // 原文在 doc.lyrics 里排在译文前面，先到先得即可
    if (!picked.has(key)) picked.set(key, line)
  }

  const placed = [...picked.values()].sort((a, b) => (a.start as number) - (b.start as number))
  return placed.map((line, i) => {
    const start = line.start as number
    const next = placed[i + 1]?.start ?? Infinity
    return { line, start, end: Math.min(next, start + maxLen) }
  })
}

/* ============================== 注音（振假名） ============================== */

/**
 * 注音写在正文后面的括号里，比如：
 *
 *     君(きみ)の名前(なまえ)を呼ぶよ
 *
 * 为什么用这个写法而不是加结构化字段：
 *  - 不动数据模型，`LyricLine.text` 还是一个普通字符串
 *  - LRC 导入导出天然往返，别人给的带假名标注的 LRC 直接就能用
 *  - 用户不用学新操作，就是打字
 *
 * 只在「汉字 + 全是假名的括号」时才认，所以下面这些不会被误判：
 *  - `English (test)`      —— 括号里不是假名
 *  - `副歌（第 2 段）`      —— 括号里不是假名
 *  - `（间奏）`             —— 前面没有汉字
 */
const RUBY_RE =
  /([\u4E00-\u9FFF\u3400-\u4DBF\u3005\u3006\u30F6]+)[（(]([\u3041-\u309F\u30A0-\u30FF\u30FC\u30FB]+)[）)]/g

export interface RubySeg {
  /** 正文 */
  base: string
  /** 上方的小字读音；没有就是普通文字 */
  ruby?: string
}

/** 把一行拆成「正文 / 注音」的片段。没有注音时返回一个整段 */
export function parseRuby(text: string): RubySeg[] {
  const out: RubySeg[] = []
  let last = 0
  RUBY_RE.lastIndex = 0
  for (let m = RUBY_RE.exec(text); m; m = RUBY_RE.exec(text)) {
    if (m.index > last) out.push({ base: text.slice(last, m.index) })
    out.push({ base: m[1], ruby: m[2] })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ base: text.slice(last) })
  return out.length ? out : [{ base: text }]
}

/** 这行有没有注音 */
export function hasRuby(text: string): boolean {
  RUBY_RE.lastIndex = 0
  const r = RUBY_RE.test(text)
  RUBY_RE.lastIndex = 0
  return r
}

/** 判断这行是不是日文：有假名就当日文（用来给元素加 lang="ja"，让字形走日文字形） */
const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF\uFF66-\uFF9F]/
export function langOf(text: string): 'ja' | undefined {
  return KANA_RE.test(text) ? 'ja' : undefined
}
