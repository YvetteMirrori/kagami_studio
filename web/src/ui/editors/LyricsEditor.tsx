import { useEffect, useMemo, useRef, useState } from 'react'
import { engine, usePlayhead } from '../../audio/engine'
import { classifyLyrics, deleteLyrics, hasRuby, insertLyric, langOf, lrcTime, lyricBlocks, parseRuby, setLyric, shiftLyrics } from '../../daw/lyrics'
import type { LyricLine } from '../../daw/types'
import { useSession, type Session } from '../../daw/sessionContext'
import { importLyricsText } from '../lyricsImport'
import { EditorRow, EmptyState } from '../controls'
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
  // 双语 LRC 里原文和译文共用时间戳，时间轴同一时刻只能放一行 —— 由原文/译文开关决定给哪行
  const showOrig = s.ui.lyricOrig
  const showTrans = s.ui.lyricTrans
  const blocks = useMemo(
    () => lyricBlocks(doc, Infinity, { orig: showOrig, trans: showTrans }),
    [doc, showOrig, showTrans],
  )
  // 加 10ms 容差：Tone 的 transport.seconds 经 tick 取整后可能比 seek 目标少几毫秒，
  // 否则点某句的时间戳（或播放刚越过句首）时，高亮与自动滚动会落到上一句
  const currentId = blocks.find((b) => t + 0.01 >= b.start && t + 0.01 < b.end)?.line.id ?? null

  // 同一时间戳连续两行：第一行原文，后面的是译文
  const kinds = useMemo(() => classifyLyrics(lines), [lines])
  const visible = (l: LyricLine) => {
    const k = kinds.get(l.id) ?? 'orig'
    return k === 'orig' ? showOrig : showTrans
  }
  const hiddenCount = lines.filter((l) => !visible(l)).length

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
        cur.setStatus({ text: `已对最后一句打点。可在编排区歌词轨上拖动句子微调时间` })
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

  // 选中一句（打点 / 定位）时让它在列表里露出来；不把它居中，避免和播放跟随打架
  const focusId = selected.size === 1 ? [...selected][0] : null
  useEffect(() => {
    if (!focusId) return
    listRef.current?.querySelector(`[data-id="${focusId}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [focusId])

  /**
   * 和和弦谱一样：播放或跳转到新的一句时，把正在唱的那一行尽量滚到可视区中间；
   * 开头 / 结尾几行受滚动边界限制，自然贴边。只在当前句变化时触发，直接写 scrollTop。
   */
  useEffect(() => {
    if (!currentId) return
    const list = listRef.current
    const el = list?.querySelector<HTMLElement>('.lyric-row.playing')
    if (!list || !el) return
    const lr = list.getBoundingClientRect()
    const er = el.getBoundingClientRect()
    const rowCenter = list.scrollTop + (er.top - lr.top) + er.height / 2
    const max = Math.max(0, list.scrollHeight - list.clientHeight)
    const target = Math.max(0, Math.min(max, rowCenter - list.clientHeight / 2))
    if (Math.abs(target - list.scrollTop) > 2) list.scrollTop = target
  }, [currentId])

  const doImport = (text: string, replace: boolean) => importLyricsText(s, text, replace)
  const nudge = (dt: number) => shiftLyrics(s, selected, dt)

  return (
    <div className="lyrics-editor">
      <EditorRow className="toolbar-row lyrics-toolbar">
        <button className={paste !== null ? 'on' : ''} onClick={() => setPaste(paste === null ? '' : null)}>
          粘贴歌词
        </button>
        <span className="sep" />
        <span className="label">{`选中 ${selected.size} 句`}</span>
        <span className="seg">
          <button disabled={!selectedTimed} onClick={() => nudge(-0.1)} title="选中的句子提前 0.1 秒">
            提前 0.1 秒
          </button>
          <button disabled={!selectedTimed} onClick={() => nudge(0.1)} title="选中的句子推后 0.1 秒">
            推后 0.1 秒
          </button>
        </span>
        <button disabled={!selected.size} onClick={() => deleteLyrics(s, selected)} title="删除选中的句子（Delete）">
          删除
        </button>
        <span className="sep" />
        {/* 双语 LRC 里原文和译文共用时间戳。这里控制**显示哪些**（不影响数据）。 */}
        <span className="seg">
          <button
            className={s.ui.lyricOrig ? 'on' : ''}
            aria-pressed={s.ui.lyricOrig}
            title="显示原文（双语 LRC 中每个时间戳的第一行）"
            onClick={() => s.setUi((u) => ({ lyricOrig: !u.lyricOrig }))}
          >
            原文
          </button>
          <button
            className={s.ui.lyricTrans ? 'on' : ''}
            aria-pressed={s.ui.lyricTrans}
            title="显示译文（双语 LRC 中同一时间戳后续的行）"
            onClick={() => s.setUi((u) => ({ lyricTrans: !u.lyricTrans }))}
          >
            译文
          </button>
          <button
            className={s.ui.furigana ? 'on' : ''}
            aria-pressed={s.ui.furigana}
            title="显示注音（在正文后括号内写假名，将绘制到汉字上方）"
            onClick={() => s.setUi((u) => ({ furigana: !u.furigana }))}
          >
            注音
          </button>
        </span>
        <span className="sep" />
        <button
          disabled={!lines.length}
          onClick={() => confirm('清空所有歌词？（可撤销）') && s.dispatch({ type: 'patch', patch: { lyrics: [] } })}
        >
          清空
        </button>
        <span className="lyrics-hint">
          {hiddenCount > 0 && (
            <>
              <span className="lyrics-hidden">{`已隐藏 ${hiddenCount} 句`}</span> ·{' '}
            </>
          )}
          <kbd>{TAP_KEY.toUpperCase()}</kbd> 打点：将播放头时间赋给选中句并自动选中下一句，可连续操作 · Ctrl / Shift 单击多选
        </span>
      </EditorRow>

      {paste !== null && (
        <div className="paste-box">
          <textarea
            autoFocus
            value={paste}
            // 粘贴框同理：整段可能是 RTL 歌词
            dir="auto"
            onChange={(e) => setPaste(e.target.value)}
            placeholder={'一行一句。也可直接粘贴 LRC（[00:12.34]歌词），将保留时间信息'}
            aria-label="粘贴歌词"
          />
          <EditorRow>
            <button className="primary" disabled={!paste.trim()} onClick={() => doImport(paste, true) && setPaste(null)}>
              {lines.length ? '替换现有歌词' : '导入'}
            </button>
            {lines.length > 0 && (
              <button disabled={!paste.trim()} onClick={() => doImport(paste, false) && setPaste(null)}>
                接在后面
              </button>
            )}
            <button onClick={() => setPaste(null)}>取消</button>
          </EditorRow>
        </div>
      )}

      {lines.length === 0 ? (
        paste === null && (
          <EmptyState>
            还没有歌词。点击「粘贴歌词」，或使用「文件 → 导入歌词」导入 LRC / TXT。纯文本歌词导入后会选中第一句，播放歌曲，每句开始演唱时按一下{' '}
            {TAP_KEY.toUpperCase()}，即可完成时间对齐。
          </EmptyState>
        )
      ) : (
        <div className="lyrics-list" ref={listRef} tabIndex={-1} onKeyDown={onListKey}>
          {/* 保留原始下标 i：clickRow 用 lines[i] 定位，不能用过滤后的下标 */}
          {lines.map((l, i) =>
            visible(l) ? (
              <LyricRow
                key={l.id}
                s={s}
                index={i}
                line={l}
                kind={kinds.get(l.id) ?? 'orig'}
                playing={l.id === currentId}
                selected={selected.has(l.id)}
                onPick={(e) => !closestFrom(e.target, 'button') && clickRow(e, i)}
                onStamp={() => select([l.id], l.id)}
              />
            ) : null,
          )}
        </div>
      )}
    </div>
  )
}

function LyricRow({
  s,
  index,
  line: l,
  kind,
  playing,
  selected,
  onPick,
  onStamp,
}: {
  s: Session
  index: number
  line: Session['doc']['lyrics'][number]
  /** 原文还是译文（译文行标个「译」） */
  kind: 'orig' | 'trans'
  playing: boolean
  selected: boolean
  onPick: (e: React.MouseEvent) => void
  /** 设到播放头之后：选中这句（接着可以微调提前 / 推后） */
  onStamp: () => void
}) {
  return (
    <div
      data-id={l.id}
      className={`lyric-row ${playing ? 'playing' : ''} ${selected ? 'selected' : ''} ${kind === 'trans' ? 'trans' : ''}`}
      onMouseDown={onPick}
      aria-selected={selected}
    >
      <span className="lyric-num">{index + 1}</span>
      <span className="lyric-kind-slot">
        {kind === 'trans' && (
          <span className="lyric-kind" title="译文：和上一句共用同一个时间戳">
            译
          </span>
        )}
      </span>
      <button
        className="lyric-time mono"
        disabled={l.start === null}
        onClick={() => l.start !== null && engine.seek(l.start)}
        title={l.start === null ? '尚未对时间' : '跳转到此句'}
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
          <div className="lyric-ruby" lang="ja" title="注音预览：在正文后的括号内写假名，将显示在汉字上方">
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
      <div className="lyric-actions">
        <button
          title="将此句起始时间设为播放头位置（并选中此句）"
          onClick={() => {
            setLyric(s, l.id, { start: engine.heardSeconds })
            onStamp()
          }}
        >
          设到播放头
        </button>
        <button title="在下方插入一句" onClick={() => insertLyric(s, index)}>
          +
        </button>
        <button title="删除此句" onClick={() => deleteLyrics(s, [l.id])}>
          ✕
        </button>
      </div>
    </div>
  )
}
