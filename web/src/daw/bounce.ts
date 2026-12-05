/** 离线混音（导出）：按每条轨的音量、声像、静音 / 独奏和主音量，把片段混成立体声 */
import { encodeWav } from '../audio/clip'
import { identityPoints, renderFlex } from '../audio/flex'
import { faderToDb } from '../audio/mixer'
import { placement } from './regions'
import type { Session } from './sessionContext'

/** 导出时才把 Flex 和移调渲染出来（播放用的是实时变速） */
async function flexed(s: Session, sourceId: string): Promise<AudioBuffer | undefined> {
  const buffer = s.buffers.get(sourceId)
  const pts = s.pointsOf(s.doc.sources[sourceId]?.groupId ?? '')
  // 自己的录音不移调（录的时候已经是跟着移调后的伴奏唱的）
  const semitones = sourceId in s.doc.recordings ? 0 : s.doc.transpose
  if (!buffer || (!pts && !semitones)) return buffer
  return renderFlex(buffer, pts ?? identityPoints(buffer.duration), semitones)
}

export async function bounce(s: Session, from: number, to: number, onlyTrack?: string): Promise<Blob> {
  const rendered = new Map<string, AudioBuffer | undefined>()
  const { doc } = s
  const anySolo = doc.tracks.some((t) => t.solo)
  const first = [...s.buffers.values()][0]
  const sr = first?.sampleRate ?? 44100
  const length = Math.max(1, Math.ceil((to - from) * sr))
  const L = new Float32Array(length)
  const R = new Float32Array(length)
  const master = dbGain(faderToDb(doc.master.volume))
  for (const t of doc.tracks) {
    if (onlyTrack ? t.id !== onlyTrack : t.mute || (anySolo && !t.solo)) continue
    const gain = dbGain(faderToDb(t.volume)) * (onlyTrack ? 1 : master)
    if (gain === 0) continue
    // 等功率声像
    const angle = ((t.pan + 1) / 2) * (Math.PI / 2)
    const gl = gain * Math.cos(angle) * Math.SQRT2
    const gr = gain * Math.sin(angle) * Math.SQRT2
    for (const r of t.regions) {
      if (!rendered.has(r.sourceId)) rendered.set(r.sourceId, await flexed(s, r.sourceId))
      const buffer = rendered.get(r.sourceId)
      if (!buffer) continue
      const p = placement(s.ctx, r)
      const a = Math.max(p.t0, from)
      const b = Math.min(p.t1, to)
      if (b <= a) continue
      const cl = buffer.getChannelData(0)
      const cr = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : cl
      const out0 = Math.floor((a - from) * sr)
      const in0 = Math.floor((p.o0 + (a - p.t0)) * buffer.sampleRate)
      const n = Math.min(length - out0, Math.floor((b - a) * sr))
      const ratio = buffer.sampleRate / sr
      for (let i = 0; i < n; i++) {
        const j = in0 + Math.floor(i * ratio)
        if (j < 0 || j >= cl.length) continue
        L[out0 + i] += cl[j] * gl
        R[out0 + i] += cr[j] * gr
      }
    }
  }
  return encodeWav([L, R], sr)
}

const dbGain = (db: number) => (db === -Infinity ? 0 : Math.pow(10, db / 20))
