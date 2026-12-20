/**
 * 「主机计算任务」：从当前工程里选一条音频，或选平板本地的录音/音频文件，
 * 上传 PCM 到协同主机，让 PC 执行分轨/节拍/和弦/瞬变/音高任务，并轮询结果。
 *
 * 任务在主机网关的任务队列里异步执行；关闭设置面板或断开平板连接都不会取消任务，
 * 重新打开面板会从 GET /api/collab/jobs 看到仍在进行或已完成的结果。
 */

import { useEffect, useMemo, useRef, useState } from 'react'

import { decodeAudioFile } from '../audio/clip'
import { audioAccept } from '../audio/decoders'
import { SEPARATION_MODELS, STEM_LABELS, type StemId } from '../audio/stems'
import { useSession } from '../daw/sessionContext'
import { Button, Section } from '../ui/controls'
import { capabilitySummary } from './capabilities'
import { useCollab } from './context'
import {
  cancelJobRequest,
  downloadJobBlob,
  fetchComputeNodes,
  fetchJobList,
  JOB_TASKS,
  submitPcmJob,
  taskLabel,
  type JobTaskId,
} from './jobs'
import type { ComputeNode, JobRecord } from './protocol'

const STATE_LABELS: Record<JobRecord['state'], string> = {
  queued: '排队中',
  running: '执行中',
  done: '已完成',
  error: '失败',
  cancelled: '已取消',
}

const PHASE_LABELS: Record<string, string> = {
  queued: '排队中',
  uploading: '上传输入',
  loading: '加载模型',
  running: '计算中',
  canceling: '正在取消',
  downloading: '下载/写入结果',
  done: '完成',
  error: '失败',
  cancelled: '已取消',
}

interface JobResult {
  json?: { blob?: string; size?: number }
  stems?: Record<string, { blob?: string; size?: number }>
}

const sizeText = (bytes: number | undefined) => {
  if (typeof bytes !== 'number') return ''
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(2)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

export default function CollabJobs() {
  const { guest, host } = useCollab()
  const s = useSession()
  const guestMode = guest.state.mode
  const baseUrl = guestMode ? guest.state.config?.hostUrl : host.state.info?.localUrl
  const token = guestMode ? guest.state.config?.token : host.state.info?.hostToken
  const connected = guestMode ? guest.state.connected : host.state.connected
  const permissions = guestMode ? guest.state.permissions : ['view', 'control', 'upload', 'compute']
  const hostId = guestMode ? guest.state.config?.hostId : host.state.info?.hostId
  const hostName = guestMode ? guest.state.hostName : host.state.info?.hostName

  const [jobs, setJobs] = useState<JobRecord[]>([])
  const [nodes, setNodes] = useState<ComputeNode[]>([])
  const [targetNode, setTargetNode] = useState('')
  const [listError, setListError] = useState<string | null>(null)
  const [task, setTask] = useState<JobTaskId>('separate')
  const [separateModel, setSeparateModel] = useState<string>('htdemucs_6s')
  const [pitchModel, setPitchModel] = useState<string>('auto')
  const [sourceMode, setSourceMode] = useState<'project' | 'file'>('project')
  const [sourceId, setSourceId] = useState('')
  const [fileClip, setFileClip] = useState<{ name: string; buffer: AudioBuffer } | null>(null)
  const [decoding, setDecoding] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const canUpload = connected && permissions.includes('upload')
  const canCompute = connected && permissions.includes('compute')

  const projectSources = useMemo(() => {
    const seen = new Set<string>()
    const out: { id: string; name: string; duration: number }[] = []
    for (const track of s.doc.tracks) {
      const id = track.sourceId
      if (seen.has(id)) continue
      const buffer = s.buffers.get(id)
      if (!buffer) continue
      seen.add(id)
      const source = s.doc.sources[id]
      out.push({ id, name: source?.name ?? track.name, duration: source?.duration ?? buffer.duration })
    }
    return out
  }, [s.doc.tracks, s.doc.sources, s.buffers])

  const effectiveSourceId = projectSources.some((x) => x.id === sourceId) ? sourceId : (projectSources[0]?.id ?? '')

  useEffect(() => {
    if (!baseUrl || !token || !connected) return
    let alive = true
    const tick = async () => {
      try {
        const [list, nodeList] = await Promise.all([fetchJobList(baseUrl, token), fetchComputeNodes(baseUrl, token).catch(() => [])])
        if (alive) {
          setJobs(list)
          setNodes(nodeList)
          setListError(null)
        }
      } catch {
        if (alive) setListError('任务列表暂时不可用，稍后自动重试')
      }
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 1000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [baseUrl, token, connected])

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setDecoding(true)
    try {
      const clip = await decodeAudioFile(file)
      setFileClip({ name: file.name, buffer: clip.buffer })
      setSourceMode('file')
    } catch (e) {
      setFileClip(null)
      setError(`无法读取音频文件：${(e as Error).message || String(e)}`)
    } finally {
      setDecoding(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const submit = async () => {
    if (!baseUrl || !token || !canUpload || !canCompute) return
    setError(null)
    setUploadProgress(null)
    let buffer: AudioBuffer | null = null
    if (sourceMode === 'file') {
      if (!fileClip) {
        setError('请先选择平板上的音频/录音文件')
        return
      }
      buffer = fileClip.buffer
    } else {
      buffer = effectiveSourceId ? (s.buffers.get(effectiveSourceId) ?? null) : null
    }
    if (!buffer) {
      setError('找不到可用的音频数据')
      return
    }
    setSubmitting(true)
    try {
      const params: Record<string, unknown> = {}
      if (task === 'separate') params.model = separateModel
      if (task === 'analyze.pitch' && pitchModel !== 'auto') params.model = pitchModel
      const job = await submitPcmJob(baseUrl, token, task, buffer, params, targetNode || null, (p) => setUploadProgress(p))
      setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)])
    } catch (e) {
      setError(`提交任务失败：${(e as Error).message || String(e)}`)
    } finally {
      setSubmitting(false)
      setUploadProgress(null)
    }
  }

  const cancelJob = async (jobId: string) => {
    if (!baseUrl || !token) return
    try {
      const next = await cancelJobRequest(baseUrl, token, jobId)
      setJobs((prev) => prev.map((j) => (j.id === next.id ? next : j)))
    } catch (e) {
      setError(`取消失败：${(e as Error).message || String(e)}`)
    }
  }

  const downloadResult = async (sha: string, filename: string) => {
    if (!baseUrl || !token) return
    setDownloading(`${sha}:${filename}`)
    setError(null)
    try {
      await downloadJobBlob(baseUrl, token, sha, filename)
    } catch (e) {
      setError(`下载结果失败：${(e as Error).message || String(e)}`)
    } finally {
      setDownloading(null)
    }
  }

  if (!baseUrl || !token) return null

  return (
    <Section
      title="主机计算任务"
      hint={
        guestMode
          ? `把音频交给主机${hostName ? `「${hostName}」` : ''}计算：分轨、节拍、和弦、瞬变和音高在主机或所选计算节点上执行，结果完成后可直接下载。任务在主机端排队，关闭设置或断开平板不会取消；重新打开可看到进度。`
          : '把当前工程音频或本地音频文件提交到主机计算队列；可在「执行节点」选择本机主机或已添加的远程计算节点。平板也可以提交任务并从自己的设备下载结果；这里同样能查看队列进度。'
      }
    >
      {!connected && <p className="collab-hint">主机不在线，无法提交或查看计算任务。断开远端连接后可继续使用平板本机工程工具。</p>}
      {connected && (!canUpload || !canCompute) && (
        <p className="collab-err">这台设备当前没有「{!canUpload ? '上传' : '计算'}」权限，需要在主机端的已配对设备里重新授权。</p>
      )}
      <div className="collab-jobs-form">
        <div className="collab-jobs-row">
          <label className="collab-field">
            <span>音频来源</span>
            <select className="collab-input" value={sourceMode} onChange={(e) => setSourceMode(e.target.value as 'project' | 'file')}>
              <option value="project">当前工程里的音频</option>
              <option value="file">平板/本机上的音频或录音文件</option>
            </select>
          </label>
          {sourceMode === 'project' ? (
            <label className="collab-field">
              <span>工程音频</span>
              <select
                className="collab-input"
                value={effectiveSourceId}
                onChange={(e) => setSourceId(e.target.value)}
                disabled={projectSources.length === 0}
              >
                {projectSources.length === 0 && <option value="">没有已加载的音频</option>}
                {projectSources.map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.name}（{src.duration.toFixed(1)} 秒）
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="collab-field">
              <span>本地音频文件</span>
              <div className="collab-file-pick">
                <Button disabled={decoding} onClick={() => fileInputRef.current?.click()}>
                  {decoding ? '正在读取…' : '选择音频 / 录音文件'}
                </Button>
                <span className="collab-hint collab-file-name">{fileClip ? fileClip.name : '支持 WAV / MP3 / FLAC 等应用可解码格式'}</span>
              </div>
            </div>
          )}
        </div>

        <div className="collab-jobs-row">
          <label className="collab-field">
            <span>计算任务</span>
            <select className="collab-input" value={task} onChange={(e) => setTask(e.target.value as JobTaskId)}>
              {JOB_TASKS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          {task === 'separate' && (
            <label className="collab-field">
              <span>分轨模型</span>
              <select className="collab-input" value={separateModel} onChange={(e) => setSeparateModel(e.target.value)}>
                {SEPARATION_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {task === 'analyze.pitch' && (
            <label className="collab-field">
              <span>音高模型</span>
              <select className="collab-input" value={pitchModel} onChange={(e) => setPitchModel(e.target.value)}>
                <option value="auto">自动（有显卡用完整模型）</option>
                <option value="tiny">tiny（快）</option>
                <option value="full">full（准）</option>
              </select>
            </label>
          )}
          <label className="collab-field">
            <span>执行节点</span>
            <select className="collab-input" value={targetNode} onChange={(e) => setTargetNode(e.target.value)}>
              <option value="">自动（本机主机）</option>
              {nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.name} · {node.kind === 'host' ? '本机主机' : '远程节点'}
                  {capabilitySummary(node.capabilities) ? ` · ${capabilitySummary(node.capabilities)}` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="collab-btn-row">
          <Button
            variant="primary"
            disabled={
              submitting ||
              !connected ||
              !canUpload ||
              !canCompute ||
              decoding ||
              (sourceMode === 'project' ? !effectiveSourceId : !fileClip)
            }
            onClick={() => void submit()}
          >
            {submitting
              ? uploadProgress !== null
                ? `正在上传并提交… ${Math.round(uploadProgress * 100)}%`
                : '正在准备音频…'
              : '上传并在主机上执行'}
          </Button>
          {uploadProgress !== null && (
            <span className="collab-progress collab-progress-inline">
              <span style={{ width: `${Math.round(uploadProgress * 100)}%` }} />
            </span>
          )}
        </div>
        {error && <p className="collab-err">{error}</p>}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept={audioAccept()}
        hidden
        onChange={(e) => void pickFile(e.target.files?.[0])}
      />
      {listError && <p className="collab-hint">{listError}</p>}

      <div className="collab-jobs-list">
        {jobs.length === 0 && <p className="collab-hint">还没有任务。选好音频和任务后点「上传并在主机上执行」；执行设备默认是主机 PC。</p>}
        {jobs.map((job) => {
          const result = (job.result ?? {}) as JobResult
          const active = job.state === 'queued' || job.state === 'running'
          const jobNode = nodes.find((n) => n.id === job.deviceId)
          const executor =
            job.deviceId === hostId || jobNode?.kind === 'host'
              ? `主机${hostName ? `（${hostName}）` : ''}`
              : jobNode
                ? `${jobNode.name}（远程节点）`
                : job.deviceId
          return (
            <div className={`collab-job state-${job.state}`} key={job.id}>
              <div className="collab-job-head">
                <strong>{taskLabel(job.task)}</strong>
                <span className={`collab-job-state state-${job.state}`}>{STATE_LABELS[job.state] ?? job.state}</span>
              </div>
              <div className="collab-job-meta">
                执行节点：{executor} · 任务 {job.id.slice(-6)}
              </div>
              {active && (
                <div className="collab-job-progress-row">
                  <span className="collab-progress">
                    <span style={{ width: `${Math.max(0, Math.min(100, Math.round(job.progress * 100)))}%` }} />
                  </span>
                  <span className="collab-hint">{PHASE_LABELS[job.phase] ?? job.phase} {Math.round(job.progress * 100)}%</span>
                  {canCompute && (
                    <Button size="sm" onClick={() => void cancelJob(job.id)}>
                      取消
                    </Button>
                  )}
                </div>
              )}
              {job.state === 'error' && <p className="collab-err">{job.error || '任务执行失败'}</p>}
              {job.state === 'done' && (
                <div className="collab-job-results">
                  {result.json?.blob && (
                    <Button
                      size="sm"
                      disabled={downloading !== null}
                      onClick={() =>
                        void downloadResult(
                          result.json!.blob!,
                          `${job.task.replace('.', '-')}-${job.id.slice(-6)}.json`,
                        )
                      }
                    >
                      下载分析结果 JSON{result.json.size ? `（${sizeText(result.json.size)}）` : ''}
                    </Button>
                  )}
                  {result.json?.blob && (
                    <span className="collab-hint">结果由执行节点计算并回传到主机，按内容哈希保存在主机，可离线下载到平板。</span>
                  )}
                  {result.stems &&
                    Object.entries(result.stems).map(([stem, ref]) =>
                      ref.blob ? (
                        <Button
                          key={stem}
                          size="sm"
                          disabled={downloading !== null}
                          onClick={() =>
                            void downloadResult(ref.blob!, `${STEM_LABELS[stem as StemId] ?? stem}-${job.id.slice(-6)}.wav`)
                          }
                        >
                          下载 {STEM_LABELS[stem as StemId] ?? stem} WAV{ref.size ? `（${sizeText(ref.size)}）` : ''}
                        </Button>
                      ) : null,
                    )}
                  {!result.json?.blob && !result.stems && <span className="collab-hint">任务已完成，没有可下载的结果。</span>}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </Section>
  )
}
