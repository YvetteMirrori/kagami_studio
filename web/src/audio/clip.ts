import * as Tone from 'tone'

import { apiUrl } from '../apiBase'
import { decoderFor, type DecodeContext } from './decoders'
import { saveToDevice } from '../platform/saveFile'

/** 导入的音频片段。buffer 是完整采样率的解码结果，后面的速度分析、Flex、分轨都用它 */
export interface AudioClip {
  name: string
  file: File
  buffer: AudioBuffer
}

/**
 * 浏览器解不了的格式，交给后端的 ffmpeg 转成 WAV。
 *
 * Web Audio 只认 WAV / MP3 / M4A / FLAC / OGG。APE、WMA、AIFF、DSD(.dsf/.dff)、
 * AMR 这些它一律解不了，但扒歌时偶尔就会遇到（无损播放器导出的、老录音）。
 * 后端把原始字节转成 44.1 kHz 16 位 WAV 送回来，前端再按普通 WAV 解码。
 *
 * 平板/纯浏览器模式没有后端，这时把原错误抛回去。
 */
async function transcodeOnBackend(file: File): Promise<ArrayBuffer> {
  const url = apiUrl(`/api/decode?name=${encodeURIComponent(file.name)}`)
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    })
  } catch {
    throw new Error('无法连接分析后端，无法解码此格式')
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const body = await res.json()
      if (typeof body.detail === 'string') detail = body.detail
    } catch {
      /* 不是 JSON 就用状态码 */
    }
    throw new Error(detail)
  }
  return await res.arrayBuffer()
}

export async function decodeAudioFile(file: File, ctx?: DecodeContext): Promise<AudioClip> {
  // 加密容器（.ncm 等）先走注册的解码器：它们要先解密出真正的 mp3/flac 再回来
  const custom = decoderFor(file.name)
  if (custom) return custom(file, ctx)

  const data = await file.arrayBuffer()
  // 用 Tone.js 的同一个 AudioContext 解码，采样率和播放端一致
  const raw = Tone.getContext().rawContext
  try {
    const buffer = await raw.decodeAudioData(data)
    return { name: file.name, file, buffer }
  } catch (cause) {
    // 常见格式以外的东西：让后端用 ffmpeg 转一道再试。
    // decodeAudioData 失败时不会消费掉 buffer，但为了保险重新取一份。
    const wav = await transcodeOnBackend(file)
    try {
      const buffer = await raw.decodeAudioData(wav)
      // 保留原始文件名，界面上仍显示用户拖进来的那个名字
      return { name: file.name, file, buffer }
    } catch {
      throw cause
    }
  }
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
  return encodeWav([mono], sampleRate)
}

/** 把若干声道（每个声道一个 Float32Array，长度相同）编码成 16 位 PCM WAV */
export function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  const n = channels.length
  const frames = channels[0]?.length ?? 0
  const bytes = frames * n * 2
  const view = new DataView(new ArrayBuffer(44 + bytes))
  const text = (offset: number, s: string) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + bytes, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, n, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * n * 2, true)
  view.setUint16(32, n * 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, bytes, true)
  let offset = 44
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < n; c++) {
      view.setInt16(offset, Math.max(-1, Math.min(1, channels[c][i])) * 0x7fff, true)
      offset += 2
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' })
}

/** AudioBuffer → WAV 文件 */
export function bufferToWav(buffer: AudioBuffer): Blob {
  return encodeWav(
    Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)),
    buffer.sampleRate,
  )
}

/** 保存一个文件。返回保存位置描述；桌面走浏览器下载时返回 null */
export async function downloadBlob(blob: Blob, filename: string): Promise<string | null> {
  // 平板：WebView 没有 <a download>，必须真的写盘
  const saved = await saveToDevice(blob, filename)
  if (saved) return saved.where

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return null
}
