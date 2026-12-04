import * as Tone from 'tone'
import type { Meter } from './metronome'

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

/** 一拍的秒数（BPM 按四分音符计，拍号单位为 8 时一拍是八分音符） */
export function beatSeconds(tempo: number, meter: Meter): number {
  return (60 / tempo) * (4 / meter.beatUnit)
}

/** 秒 → "小节.拍"（都从 1 开始） */
export function formatBarsBeats(seconds: number, tempo: number, meter: Meter): string {
  const beats = seconds / beatSeconds(tempo, meter) + 1e-6
  const bar = Math.floor(beats / meter.beatsPerBar) + 1
  const beat = Math.floor(beats % meter.beatsPerBar) + 1
  return `${bar}.${beat}`
}

/** 秒 → "分:秒.毫秒" */
export function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${m}:${s.toFixed(3).padStart(6, '0')}`
}
