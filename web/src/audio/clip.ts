import * as Tone from 'tone'

/** 导入的音频片段。buffer 是完整采样率的解码结果，后面的速度分析、Flex、分轨都用它 */
export interface AudioClip {
  name: string
  file: File
  buffer: AudioBuffer
}

export async function decodeAudioFile(file: File): Promise<AudioClip> {
  const data = await file.arrayBuffer()
  // 用 Tone.js 的同一个 AudioContext 解码，采样率和播放端一致
  const buffer = await Tone.getContext().rawContext.decodeAudioData(data)
  return { name: file.name, file, buffer }
}

/** 秒 → "分:秒.毫秒" */
export function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${m}:${s.toFixed(3).padStart(6, '0')}`
}

/**
 * 给波形显示用的小 WAV（单声道 11.025 kHz 16 位）：Flex 之后的音频没有原始文件，
 * wavesurfer 又只能从文件读，所以临时编码一份。只用来画波形，不用来播放。
 */
export async function waveformBlob(buffer: AudioBuffer): Promise<Blob> {
  const sampleRate = 11025
  const length = Math.max(1, Math.ceil(buffer.duration * sampleRate))
  const offline = new OfflineAudioContext(1, length, sampleRate)
  const source = offline.createBufferSource()
  source.buffer = buffer
  source.connect(offline.destination)
  source.start()
  const mono = (await offline.startRendering()).getChannelData(0)
  const view = new DataView(new ArrayBuffer(44 + mono.length * 2))
  const text = (offset: number, s: string) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + mono.length * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // 单声道
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, mono.length * 2, true)
  for (let i = 0; i < mono.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, mono[i])) * 0x7fff, true)
  return new Blob([view.buffer], { type: 'audio/wav' })
}
