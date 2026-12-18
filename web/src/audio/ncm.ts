import { parseNcm } from 'ncmdump-js'
import { decodeAudioFile, type AudioClip } from './clip'

export async function decodeNcm(input: File): Promise<AudioClip> {
  const name = input.name.replace(/\.ncm$/i, '.mp3')
  try {
    const { format, audio } = parseNcm(await input.arrayBuffer())
    const data = audio.slice().buffer
    const mp3 = format === 'flac' ? await encodeMp3(data) : data
    return await decodeAudioFile(new File([mp3], name, { type: 'audio/mpeg' }))
  } catch (cause) {
    throw new Error(`无法将「${input.name}」转换为 MP3，请检查 NCM 文件是否完整或换用其他音频格式。`, { cause })
  }
}

async function encodeMp3(flac: ArrayBuffer): Promise<Blob> {
  // 解码到 MP3 支持的采样率，避免高采样率 FLAC 受播放设备设置影响。
  const context = new OfflineAudioContext(2, 1, 44100)
  const pcm = await context.decodeAudioData(flac)
  if (pcm.numberOfChannels > 2) throw new Error('仅支持单声道和立体声')
  const { Mp3Encoder } = await import('@breezystack/lamejs')
  const encoder = new Mp3Encoder(pcm.numberOfChannels, pcm.sampleRate, 320)
  const channels = Array.from({ length: pcm.numberOfChannels }, (_, i) => pcm.getChannelData(i))
  const parts: ArrayBuffer[] = []
  let lastYield = performance.now()
  const blockSize = 1152 * 8
  for (let offset = 0; offset < pcm.length; offset += blockSize) {
    const [left, right] = channels.map((channel) =>
      Int16Array.from(channel.subarray(offset, offset + blockSize), (v) =>
        Math.max(-32768, Math.min(32767, Math.round(v * 32768))),
      ),
    )
    parts.push(new Uint8Array(encoder.encodeBuffer(left, right)).buffer)
    // 长曲编码期间让浏览器处理界面更新和输入。
    if (performance.now() - lastYield > 40) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      lastYield = performance.now()
    }
  }
  parts.push(new Uint8Array(encoder.flush()).buffer)
  return new Blob(parts, { type: 'audio/mpeg' })
}
