import { useEffect, useMemo, useRef, useState } from 'react'
import { downloadBlob } from '../../audio/clip'
import { engine, usePlayhead } from '../../audio/engine'
import { deleteLyric, insertLyric, lrcTime, lyricBlocks, setLyric, shiftLyrics, toLrc } from '../../daw/lyrics'
import { currentGroup } from '../../daw/ops'
import { useSession } from '../../daw/sessionContext'
import { importLyricsFile, importLyricsText } from '../lyricsImport'

/**
 * 歌词：导入（粘贴 / LRC / TXT）、逐句编辑、打点对时间（边听边按 Enter）、整体挪动、导出 LRC。
 * 不做自动识别。
 */
export default function LyricsEditor() {
  const s = useSession()
  const { doc } = s
  const t = usePlayhead()
  const [paste, setPaste] = useState<string | null>(null)
  const [tap, setTap] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const lines = doc.lyrics
  const blocks = useMemo(() => lyricBlocks(doc, Infinity), [doc])
  const currentId = blocks.find((b) => t >= b.start && t < b.end)?.line.id ?? null

  const stamp = (i: number) => {
    const cur = sRef.current
    const line = cur.doc.lyrics[i]
    if (!line) return
    setLyric(cur, line.id, { start: engine.heardSeconds })
    if (i + 1 >= cur.doc.lyrics.length) {
      setTap(null)
      cur.setStatus({ text: `打点完成：${cur.doc.lyrics.length} 句都对好了时间。拖编排区歌词轨上的句子可以微调` })
    } else setTap(i + 1)
  }

  // —— 打点：Enter / ↓ 把播放头的时间给下一句，↑ 回到上一句，Esc 结束 ——
  const tapRef = useRef(tap)
  const sRef = useRef(s)
  useEffect(() => {
    tapRef.current = tap
    sRef.current = s
  })
  useEffect(() => {
    if (tap === null) return
    const onKey = (e: KeyboardEvent) => {
      const i = tapRef.current
      const cur = sRef.current
      if (i === null || (e.target as HTMLElement).closest('input, textarea, select')) return
      if (e.key === 'Enter' || e.key === 'ArrowDown') {
        stamp(i)
      } else if (e.key === 'ArrowUp' || e.key === 'Backspace') {
        setTap(Math.max(0, i - 1))
      } else if (e.key === 'Escape') {
        setTap(null)
        cur.setStatus({ text: '已结束打点' })
      } else return
      // 不让全局快捷键（Enter 回到开头、⌫ 删除片段）再处理
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tap === null])

  const startTap = () => {
    const first = lines.findIndex((l) => l.start === null)
    setTap(first >= 0 ? first : 0)
    if (!engine.playing) void engine.play()
  }

  // 播放时让正在唱的那句（打点时是下一句）保持在列表里看得见
  const focusId = tap !== null ? lines[tap]?.id : currentId
  useEffect(() => {
    if (!focusId) return
    listRef.current?.querySelector(`[data-id="${focusId}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [focusId])

  const doImport = (text: string, replace: boolean) => importLyricsText(s, text, replace)

  const exportLrc = () => {
    const g = currentGroup(s)
    downloadBlob(new Blob([toLrc(s)], { type: 'text/plain;charset=utf-8' }), `${g?.name ?? '歌词'}.lrc`)
  }

  const tapLine = tap !== null ? lines[tap] : null

  return (
    <div className="lyrics-editor">
      <div className="ed-row toolbar-row">
        <button className="primary" onClick={() => fileRef.current?.click()}>
          导入 LRC / TXT…
        </button>
        <button className={paste !== null ? 'on' : ''} onClick={() => setPaste(paste === null ? '' : null)}>
          粘贴歌词
        </button>
        <button disabled={!lines.some((l) => l.start !== null)} onClick={exportLrc}>
          导出 LRC
        </button>
        <span className="sep" />
        {tap === null ? (
          <button className="primary" disabled={!lines.length} onClick={startTap} title="边听边在每句开头按 Enter（或点「打点」）">
            开始打点
          </button>
        ) : (
          <>
            <button className="primary tap-btn" onClick={() => stamp(tap)} title="Enter / ↓">
              打点（Enter）
            </button>
            <button onClick={() => setTap(Math.max(0, tap - 1))} title="↑">
              上一句
            </button>
            <button onClick={() => setTap(null)} title="Esc">
              结束打点
            </button>
          </>
        )}
        <span className="sep" />
        <span className="label">整体</span>
        <button disabled={!blocks.length} onClick={() => shiftLyrics(s, -0.1)} title="所有句子提前 0.1 秒">
          提前 0.1 秒
        </button>
        <button disabled={!blocks.length} onClick={() => shiftLyrics(s, 0.1)} title="所有句子推后 0.1 秒">
          推后 0.1 秒
        </button>
        <button
          disabled={!lines.length}
          onClick={() => confirm('清空所有歌词？（可以撤销）') && s.dispatch({ type: 'patch', patch: { lyrics: [] } })}
        >
          清空
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".lrc,.txt,text/plain"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void importLyricsFile(s, f)
          }}
        />
      </div>

      {tapLine && (
        <div className="tap-banner">
          <span className="muted">下一句（第 {(tap ?? 0) + 1} / {lines.length} 句）：</span>
          <span className="tap-text">{tapLine.text || '（空行：上一句到这里结束）'}</span>
          <span className="hint">在这句开始唱的时候按 Enter；↑ 回到上一句；Esc 结束</span>
        </div>
      )}

      {paste !== null && (
        <div className="paste-box">
          <textarea
            autoFocus
            value={paste}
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
            还没有歌词。导入 LRC / TXT 文件，或者点「粘贴歌词」。纯文本歌词导入后点「开始打点」：放歌，每句开始唱的时候按一下 Enter，就对好时间了。
          </div>
        )
      ) : (
        <div className="lyrics-list" ref={listRef}>
          {lines.map((l, i) => (
            <div
              key={l.id}
              data-id={l.id}
              className={`lyric-row ${l.id === currentId ? 'playing' : ''} ${i === tap ? 'tap-target' : ''}`}
            >
              <span className="lyric-num">{i + 1}</span>
              <button
                className="lyric-time mono"
                disabled={l.start === null}
                onClick={() => l.start !== null && engine.seek(l.start)}
                title={l.start === null ? '还没对时间' : '跳到这句'}
              >
                {l.start === null ? '--:--.--' : lrcTime(l.start)}
              </button>
              <input
                className="lyric-text"
                value={l.text}
                placeholder="（空行：上一句到这里结束）"
                aria-label={`第 ${i + 1} 句`}
                onChange={(e) => setLyric(s, l.id, { text: e.target.value }, `lyric-text-${l.id}`)}
              />
              <button title="把这句的开始设成播放头的位置" onClick={() => setLyric(s, l.id, { start: engine.heardSeconds })}>
                设到播放头
              </button>
              <button
                title="从这句开始打点（没在播放的话，播放头先退到这句前 2 秒）"
                onClick={() => {
                  setTap(i)
                  if (!engine.playing && l.start !== null) engine.seek(Math.max(0, l.start - 2))
                }}
              >
                从这句打点
              </button>
              <button title="在后面插一句" onClick={() => insertLyric(s, i)}>
                +
              </button>
              <button title="删除这句" onClick={() => deleteLyric(s, l.id)}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
