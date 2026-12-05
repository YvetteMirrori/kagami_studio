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

/**
 * 对过时间的句子，按时间排好，每句显示到下一句开始（最长 maxLen 秒）。
 * 文字为空的句子只用来结束上一句，不显示
 */
export function lyricBlocks(doc: Pick<Doc, 'lyrics'>, maxLen = 8): { line: LyricLine; start: number; end: number }[] {
  const placed = doc.lyrics.filter((l) => l.start !== null).sort((a, b) => (a.start as number) - (b.start as number))
  return placed
    .map((line, i) => {
      const start = line.start as number
      const next = placed[i + 1]?.start ?? Infinity
      return { line, start, end: Math.min(next, start + maxLen) }
    })
    .filter((b) => b.line.text.trim())
}
