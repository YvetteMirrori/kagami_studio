import { importLyrics, parseLyrics } from '../daw/lyrics'
import type { Session } from '../daw/sessionContext'

/** 读文本文件：先按 UTF-8，不是的话按 GB18030（很多中文 LRC 是 GBK 编码） */
export async function readTextFile(file: File): Promise<string> {
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('gb18030').decode(bytes)
  }
}

export const isLyricsFile = (file: File) => /\.(lrc|txt)$/i.test(file.name)

/** 导入歌词文本，结果写在状态栏；没导入（空的）返回 false */
export function importLyricsText(s: Session, text: string, replace: boolean): boolean {
  const parsed = parseLyrics(text)
  if (!parsed.length) {
    s.setStatus({ text: '没找到歌词（空的？）', error: true })
    return false
  }
  const n = importLyrics(s, parsed, replace)
  const timed = parsed.some((l) => l.start !== null)
  s.setStatus({
    text: timed
      ? `导入了 ${n} 句歌词（LRC，带时间）。和音频差一点的话，在「歌词」里用「整体提前 / 推后」调`
      : `导入了 ${n} 句歌词。在「歌词」里点「开始打点」，边听边在每句开头按 Enter`,
  })
  s.setUi({ editor: 'lyrics', editorOpen: true })
  return true
}

/** 导入歌词文件（已经有歌词时问替换还是接在后面） */
export async function importLyricsFile(s: Session, file: File): Promise<void> {
  try {
    const text = await readTextFile(file)
    importLyricsText(s, text, s.doc.lyrics.length === 0 || confirm('替换现有的歌词？（取消 = 接在后面）'))
  } catch (e) {
    s.setStatus({ text: `读不了「${file.name}」：${(e as Error).message}`, error: true })
  }
}
