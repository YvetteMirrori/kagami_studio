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
