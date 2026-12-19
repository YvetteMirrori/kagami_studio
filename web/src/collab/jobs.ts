/** 主机计算任务：准备 PCM 输入、上传 blob、提交任务、轮询状态、下载结果。 */

import { downloadBlob } from '../audio/clip'
import { ANALYSIS_SR, toMono } from '../audio/api'
import { downloadBytes, uploadBytes } from './blobs'
import { gatewayRequest } from './client'
import type { ComputeNode, JobRecord } from './protocol'

export type JobTaskId = 'separate' | 'analyze.beats' | 'analyze.chords' | 'analyze.onsets' | 'analyze.pitch'

export const JOB_TASKS: { id: JobTaskId; label: string }[] = [
  { id: 'separate', label: '分离为多轨（分轨）' },
  { id: 'analyze.beats', label: '识别速度 / 节拍' },
  { id: 'analyze.chords', label: '识别和弦' },
  { id: 'analyze.onsets', label: '识别瞬变（音头）' },
  { id: 'analyze.pitch', label: '识别人声音高线' },
]

export const taskLabel = (task: string): string => JOB_TASKS.find((t) => t.id === task)?.label ?? task

function float32Bytes(pcm: Float32Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(pcm.byteLength)
  out.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength))
  return out
}

/** 单声道 22.05 kHz，供节拍/和弦/瞬变/音高分析任务。 */
export async function audioBufferToMonoPcm(buffer: AudioBuffer): Promise<Uint8Array<ArrayBuffer>> {
  const mono = await toMono(buffer, ANALYSIS_SR)
  return float32Bytes(mono)
}

/** 立体声 44.1 kHz，按「先左声道全部、再右声道全部」排布，供 Demucs 分轨任务。 */
export async function audioBufferToStereoPcm(buffer: AudioBuffer): Promise<Uint8Array<ArrayBuffer>> {
  const sr = 44100
  const length = Math.ceil(buffer.duration * sr)
  const offline = new OfflineAudioContext(2, length, sr)
  const source = offline.createBufferSource()
  source.buffer = buffer
  source.connect(offline.destination)
  source.start()
  const rendered = await offline.startRendering()
  const planar = new Float32Array(length * 2)
  planar.set(rendered.getChannelData(0), 0)
  planar.set(rendered.getChannelData(1), length)
  return float32Bytes(planar)
}

export interface JobRequest {
  task: JobTaskId
  inputs: Record<string, string>
  params: Record<string, unknown>
  target?: string | null
}

export async function submitJobRequest(baseUrl: string, token: string, request: JobRequest): Promise<JobRecord> {
  return gatewayRequest<JobRecord>(baseUrl, '/api/collab/jobs', { method: 'POST', token, body: request })
}

export async function fetchJobList(baseUrl: string, token: string): Promise<JobRecord[]> {
  const res = await gatewayRequest<{ jobs: JobRecord[] }>(baseUrl, '/api/collab/jobs', { token })
  return Array.isArray(res.jobs) ? res.jobs : []
}

export async function fetchComputeNodes(baseUrl: string, token: string): Promise<ComputeNode[]> {
  const res = await gatewayRequest<{ nodes: ComputeNode[] }>(baseUrl, '/api/collab/nodes', { token })
  return Array.isArray(res.nodes) ? res.nodes : []
}

export async function cancelJobRequest(baseUrl: string, token: string, jobId: string): Promise<JobRecord> {
  return gatewayRequest<JobRecord>(baseUrl, `/api/collab/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST', token })
}

/** 上传 PCM 输入并提交任务。 */
export async function submitPcmJob(
  baseUrl: string,
  token: string,
  task: JobTaskId,
  buffer: AudioBuffer,
  params: Record<string, unknown>,
  target: string | null,
  onUploadProgress?: (progress: number) => void,
): Promise<JobRecord> {
  const bytes = task === 'separate' ? await audioBufferToStereoPcm(buffer) : await audioBufferToMonoPcm(buffer)
  const uploaded = await uploadBytes(baseUrl, token, bytes, onUploadProgress)
  return submitJobRequest(baseUrl, token, { task, inputs: { pcm: uploaded.sha }, params, target })
}

export async function downloadJobBlob(baseUrl: string, token: string, sha: string, filename: string): Promise<void> {
  const bytes = await downloadBytes(baseUrl, token, sha)
  const type = filename.toLowerCase().endsWith('.json') ? 'application/json' : 'audio/wav'
  await downloadBlob(new Blob([bytes], { type }), filename)
}
