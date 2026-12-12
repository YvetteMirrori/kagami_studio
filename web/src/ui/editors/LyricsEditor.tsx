import { useEffect, useMemo, useRef, useState } from 'react'
import { engine, usePlayhead } from '../../audio/engine'
import { deleteLyrics, hasRuby, insertLyric, langOf, lrcTime, lyricBlocks, parseRuby, setLyric, shiftLyrics } from '../../daw/lyrics'
import { useSession, type Session } from '../../daw/sessionContext'
import { importLyricsText } from '../lyricsImport'
import { closestFrom, isTypingTarget } from '../dom'

/** 一路打点的快捷键：把播放头的时间给选中的那句，然后选到下一句 */
export const TAP_KEY = 'l'

/**
 * 歌词：粘贴导入、逐句编辑、打点对时间、选中的句子一起挪。
 * 选句子和文件夹里选文件一样：单击选一句，Ctrl 单击加选 / 取消，Shift 单击选一段。
 * 导入 / 导出 LRC 在「文件」菜单里。不做自动识别。
 */
export default function LyricsEditor() {
  const s = useSession()
  const { doc } = s
  const t = usePlayhead()
  const [paste, setPaste] = useState<string | null>(null)
  const [sel, setSel] = useState<string[]>([])
  const [anchor, setAnchor] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const lines = doc.lyrics
  const blocks = useMemo(() => lyricBlocks(doc, Infinity), [doc])
  const currentId = blocks.find((b) => t >= b.start && t < b.end)?.line.id ?? null

  // 删掉的句子不能还算选中
  const selected = useMemo(() => {
    const alive = new Set(lines.map((l) => l.id))
    return new Set(sel.filter((id) => alive.has(id)))
  }, [sel, lines])
  const selectedTimed = lines.filter((l) => selected.has(l.id) && l.start !== null).length

  const select = (ids: string[], anchorId: string | null) => {
    setSel(ids)
    setAnchor(anchorId)
  }

  /** 和文件夹一样：单击 / Ctrl 单击 / Shift 单击（Ctrl+Shift 把一段加进已选的） */
  const clickRow = (e: React.MouseEvent, i: number) => {
    const id = lines[i].id
    const ctrl = e.ctrlKey || e.metaKey
    const from = anchor ? lines.findIndex((l) => l.id === anchor) : -1
    if (e.shiftKey && from >= 0) {
      const [a, b] = from < i ? [from, i] : [i, from]
      const range = lines.slice(a, b + 1).map((l) => l.id)
      setSel(ctrl ? [...new Set([...selected, ...range])] : range)
    } else if (ctrl) {
      select(selected.has(id) ? [...selected].filter((x) => x !== id) : [...selected, id], id)
    } else {
      select([id], id)
    }
    // 按着 Ctrl / Shift 时只是选句子，不进输入框、不选中文字
    if (ctrl || e.shiftKey) e.preventDefault()
  }

  // —— 一路打点：按 L 把播放头的时间给选中的那句，然后自动选到下一句 ——
  const latest = useRef({ s, selected, lines })
  useEffect(() => {
    latest.current = { s, selected, lines }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== TAP_KEY || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      if (isTypingTarget(e.target)) return
      const { s: cur, selected: picked, lines: ls } = latest.current
      if (!ls.length) return
      e.preventDefault()
      e.stopImmediatePropagation()
      let i = ls.findIndex((l) => picked.has(l.id))
      if (i < 0) i = Math.max(0, ls.findIndex((l) => l.start === null))
      setLyric(cur, ls[i].id, { start: engine.heardSeconds })
      const next = ls[i + 1]
      if (next) select([next.id], next.id)
      else {
        select([], null)
        cur.setStatus({ text: `打点打到最后一句了。拖编排区歌词轨上的句子可以微调` })
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // 列表里（不在输入框里）的键盘：Ctrl+A 全选、Delete 删除选中的句子、Esc 取消选择
  const onListKey = (e: React.KeyboardEvent) => {
    if (closestFrom(e.target, 'input, textarea')) return
    const key = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && key === 'a') select(lines.map((l) => l.id), lines[0]?.id ?? null)
    else if ((key === 'delete' || key === 'backspace') && selected.size) deleteLyrics(s, selected)
    else if (key === 'escape') select([], null)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  // 播放时让正在唱的那句保持在列表里看得见；打点时跟着选中的那句
  const focusId = selected.size === 1 ? [...selected][0] : currentId
  useEffect(() => {
    if (!focusId) return
    listRef.current?.querySelector(`[data-id="${focusId}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [focusId])

  const doImport = (text: string, replace: boolean) => importLyricsText(s, text, replace)
  const nudge = (dt: number) => shiftLyrics(s, selected, dt)

  return (
    <div className="lyrics-editor">
      <div className="ed-row toolbar-row">
        <button className={paste !== null ? 'on' : ''} onClick={() => setPaste(paste === null ? '' : null)}>
          粘贴歌词
        </button>
        <span className="sep" />
        <span className="label">选中 {selected.size} 句</span>
        <button disabled={!selectedTimed} onClick={() => nudge(-0.1)} title="选中的句子提前 0.1 秒">
          提前 0.1 秒
        </button>
        <button disabled={!selectedTimed} onClick={() => nudge(0.1)} title="选中的句子推后 0.1 秒">
          推后 0.1 秒
        </button>
        <button disabled={!selected.size} onClick={() => deleteLyrics(s, selected)} title="删除选中的句子（Delete）">
          删除
        </button>
        <span className="sep" />
        <button
          disabled={!lines.length}
          onClick={() => confirm('清空所有歌词？（可以撤销）') && s.dispatch({ type: 'patch', patch: { lyrics: [] } })}
        >
          清空
        </button>
        <span className="lyrics-hint">
          <kbd>{TAP_KEY.toUpperCase()}</kbd> 打点：把播放头的时间给选中的那句，然后选到下一句，一路按下去 · Ctrl / Shift 单击多选
        </span>
      </div>

      {paste !== null && (
        <div className="paste-box">
          <textarea
            autoFocus
            value={paste}
            // 粘贴框同理：整段可能是 RTL 歌词
            dir="auto"
            onChange={(e) => setPaste(e.target.value)}
            placeholder={'一行一句。也可以直接粘贴 LRC（[00:12.34]歌词），会带上时间'}
            aria-label="粘贴歌词"
          />
          <div className="ed-row">
            <button className="primary" disabled={!paste.trim()} onClick={() => doImport(paste, true) && setPaste(null)}>
              {lines.length ? '替换现有歌词' : '导入'}
            </button>
            {lines.length > 0 && (
              <button disabled={!paste.trim()} onClick={() => doImport(paste, false) && setPaste(null)}>
                接在后面
              </button>
            )}
            <button onClick={() => setPaste(null)}>取消</button>
          </div>
        </div>
      )}

      {lines.length === 0 ? (
        paste === null && (
          <div className="editor-empty">
            还没有歌词。点「粘贴歌词」，或者用「文件 → 导入歌词」导入 LRC / TXT。纯文本歌词导入后选中第一句，放歌，每句开始唱的时候按一下{' '}
            {TAP_KEY.toUpperCase()}，就对好时间了。
          </div>
        )
      ) : (
        <div className="lyrics-list" ref={listRef} tabIndex={-1} onKeyDown={onListKey}>
          {lines.map((l, i) => (
            <LyricRow
              key={l.id}
              s={s}
              index={i}
              line={l}
              playing={l.id === currentId}
              selected={selected.has(l.id)}
              onPick={(e) => !closestFrom(e.target, 'button') && clickRow(e, i)}
              onStamp={() => select([l.id], l.id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function LyricRow({
  s,
  index,
  line: l,
  playing,
  selected,
  onPick,
  onStamp,
}: {
  s: Session
  index: number
  line: Session['doc']['lyrics'][number]
  playing: boolean
  selected: boolean
  onPick: (e: React.MouseEvent) => void
  /** 设到播放头之后：选中这句（接着可以微调提前 / 推后） */
  onStamp: () => void
}) {
  return (
    <div
      data-id={l.id}
      className={`lyric-row ${playing ? 'playing' : ''} ${selected ? 'selected' : ''}`}
      onMouseDown={onPick}
      aria-selected={selected}
    >
      <span className="lyric-num">{index + 1}</span>
      <button
        className="lyric-time mono"
        disabled={l.start === null}
        onClick={() => l.start !== null && engine.seek(l.start)}
        title={l.start === null ? '还没对时间' : '跳到这句'}
      >
        {l.start === null ? '--:--.--' : lrcTime(l.start)}
      </button>
      <div className="lyric-text-col">
        <input
          className="lyric-text"
          value={l.text}
          // dir="auto"：按首个强字符决定基准方向。阿拉伯语/希伯来语这类 RTL 歌词
          // 不加这个会用 HTML 默认的 ltr —— 纯 RTL 行的字形顺序虽然还能对，
          // 但整行是左对齐的，而且和数字/括号混排时中性字符会排错边。
          dir="auto"
          // lang="ja"：有假名就当作日本语。Android 上的 Noto Sans CJK 是统一字体，
          // 靠 lang 选字形；不设的话 <html lang="zh-CN"> 会让日文汉字显示成中文字形。
          lang={langOf(l.text)}
          placeholder="（空行：上一句到这里结束）"
          aria-label={`第 ${index + 1} 句`}
          onChange={(e) => setLyric(s, l.id, { text: e.target.value }, `lyric-text-${l.id}`)}
        />
        {s.ui.furigana && hasRuby(l.text) && (
          <div className="lyric-ruby" lang="ja" title="注音预览：在正文后面的括号里写假名，就会显示在汉字上方">
            {parseRuby(l.text).map((seg, i) =>
              seg.ruby ? (
                <ruby key={i}>
                  {seg.base}
                  <rt>{seg.ruby}</rt>
                </ruby>
              ) : (
                <span key={i}>{seg.base}</span>
              ),
            )}
          </div>
        )}
      </div>
      <button
        title="把这句的开始设成播放头的位置（并选中这句）"
        onClick={() => {
          setLyric(s, l.id, { start: engine.heardSeconds })
          onStamp()
        }}
      >
        设到播放头
      </button>
      <button title="在后面插一句" onClick={() => insertLyric(s, index)}>
        +
      </button>
      <button title="删除这句" onClick={() => deleteLyrics(s, [l.id])}>
        ✕
      </button>
    </div>
  )
}
