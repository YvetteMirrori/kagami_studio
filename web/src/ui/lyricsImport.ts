import { downloadBlob } from '../audio/clip'
import { importLyrics, parseLyrics, toLrc } from '../daw/lyrics'
import { currentGroup } from '../daw/ops'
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
    s.setStatus({ text: '未找到歌词（内容为空）', error: true })
    return false
  }
  const n = importLyrics(s, parsed, replace)
  const timed = parsed.some((l) => l.start !== null)
  s.setStatus({
    text: timed
      ? `已导入 ${n} 句歌词（LRC，带时间）。如与音频存在偏差，可在「歌词」中使用「提前 0.1 秒 / 推后 0.1 秒」微调`
      : `已导入 ${n} 句歌词。在「歌词」中选中第一句并播放，每句开始演唱时按 L 打点`,
  })
  s.setUi({ editor: 'lyrics', editorOpen: true })
  return true
}

/** 导入歌词文件（已经有歌词时问替换还是接在后面） */
export async function importLyricsFile(s: Session, file: File): Promise<void> {
  try {
    const text = await readTextFile(file)
    importLyricsText(s, text, s.doc.lyrics.length === 0 || confirm('替换现有歌词？（取消则接在后面）'))
  } catch (e) {
    s.setStatus({ text: `无法读取「${file.name}」：${(e as Error).message}`, error: true })
  }
}

/** 导出 LRC（时间按当前这首歌的原始音频算） */
export async function exportLyrics(s: Session): Promise<void> {
  const g = currentGroup(s)
  const name = `${g?.name ?? '歌词'}.lrc`
  try {
    const where = await downloadBlob(new Blob([toLrc(s)], { type: 'text/plain;charset=utf-8' }), name)
    if (where) s.setStatus({ text: `已保存「${name}」到${where}` })
  } catch (e) {
    s.setStatus({ text: `导出「${name}」失败：${(e as Error).message}`, error: true })
  }
}
