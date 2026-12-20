import { decodeAudioFile, type AudioClip } from '../clip'
import { extractNcmAudio } from '../ncm'
import { registerAudioDecoder, type DecodeContext } from '../decoderRegistry'

/**
 * 网易云音乐 .ncm：先提取原始 MP3 / FLAC，再交回默认解码链路。
 * 扩展名不覆盖成 .mp3，避免把无损 FLAC 转成有损 MP3；文件名同步换成真实音频格式，
 * 这样工程里存下来的也是浏览器能直接解码的那份音频。
 */
export async function decodeNcm(file: File, ctx?: DecodeContext): Promise<AudioClip> {
  const { format, audio } = extractNcmAudio(await file.arrayBuffer())
  const extension = format === 'flac' ? '.flac' : '.mp3'
  const name = file.name.replace(/\.ncm$/i, extension)
  const type = format === 'flac' ? 'audio/flac' : 'audio/mpeg'
  return decodeAudioFile(new File([audio], name, { type }), ctx)
}

registerAudioDecoder('.ncm', decodeNcm)
