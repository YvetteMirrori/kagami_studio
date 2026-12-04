import { useEffect, useRef, useState } from 'react'
import type { AudioClip } from '../audio/clip'
import { isSeparationModel, separateStems, SEPARATION_MODELS, type SeparationModel, type SeparationPhase, type Stem } from '../audio/stems'
import './StemSeparator.css'

interface Props {
  clip: AudioClip
  /** 当前片段的分轨结果（还没分轨是 null） */
  stems: Stem[] | null
  onStems: (stems: Stem[]) => void
  /** 分轨正在按 Flex 渲染（渲染好之前先播放整段） */
  flexRendering: boolean
}

const PHASE_TEXT: Record<SeparationPhase, string> = {
  uploading: '正在上传…',
  queued: '排队中…',
  loading: '正在加载模型…（第一次会自动下载，可能要一两分钟）',
  running: '正在分轨',
  downloading: '正在下载分轨…',
}

const MODEL_KEY = 'kagami.separationModel'

/** 分轨（Demucs）：把片段分成 人声 / 鼓 / 贝斯 / 其他；分好的轨显示在主音轨下面，音量在调音台里调 */
export default function StemSeparator({ clip, stems, onStems, flexRendering }: Props) {
  const [model, setModel] = useState<SeparationModel>(() => {
    const saved = localStorage.getItem(MODEL_KEY)
    return isSeparationModel(saved) ? saved : 'htdemucs'
  })
  const [progress, setProgress] = useState<{ phase: SeparationPhase; value: number; started: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    localStorage.setItem(MODEL_KEY, model)
  }, [model])

  // 换片段时取消正在进行的分轨
  useEffect(
    () => () => {
      abortRef.current?.abort()
      setProgress(null)
      setError(null)
    },
    [clip],
  )

  // 分轨时每秒刷新一下已用时间
  useEffect(() => {
    if (!progress) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [progress])

  const separate = async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setError(null)
    const started = Date.now()
    setNow(started)
    setProgress({ phase: 'uploading', value: 0, started })
    try {
      const result = await separateStems(
        clip.buffer,
        model,
        (phase, value) => {
          if (!controller.signal.aborted) setProgress({ phase, value, started })
        },
        controller.signal,
      )
      if (!controller.signal.aborted) onStems(result)
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      if (abortRef.current === controller) setProgress(null)
    }
  }

  const cancel = () => {
    abortRef.current?.abort()
    setProgress(null)
  }

  const busy = progress !== null
  const percent = progress ? Math.round(progress.value * 100) : 0
  const seconds = progress ? Math.max(0, Math.round((now - progress.started) / 1000)) : 0

  return (
    <div className="stem-separator" aria-label="分轨">
      <div className="stems-row">
        <span className="stems-title">分轨</span>
        <select
          value={model}
          onChange={(e) => setModel(e.target.value as SeparationModel)}
          disabled={busy}
          aria-label="分轨模型"
          title="标准：四轨，最快。高质量：四轨，4 个模型一起算，人声更干净，慢约 4 倍，第一次用要下载约 320 MB。六轨：多分出吉他和钢琴（钢琴效果一般，串音较多），第一次用要下载约 55 MB"
        >
          {SEPARATION_MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        {busy ? (
          <button onClick={cancel}>取消</button>
        ) : (
          <button className="primary" onClick={() => void separate()}>
            {stems ? '重新分轨' : '开始分轨'}
          </button>
        )}
        <span className="hint">
          {stems
            ? flexRendering
              ? '分轨正在按 Flex 渲染，渲染好之前先播放整段。'
              : '分好的轨显示在主音轨下面；音量在下面的调音台里调。'
            : 'Demucs（MIT）把片段分成 人声 / 鼓 / 贝斯 / 其他，六轨模型再多分出 吉他 / 钢琴。有 NVIDIA 显卡时一首歌十几秒，Apple 芯片的 Mac 会用 GPU（MPS），只用 CPU 会慢很多。'}
        </span>
      </div>

      {progress && (
        <div className="stems-progress" role="status">
          <div className="bar">
            <div
              className={`fill ${progress.phase === 'running' ? '' : 'indeterminate'}`}
              style={{ width: progress.phase === 'running' ? `${percent}%` : undefined }}
            />
          </div>
          <span>
            {PHASE_TEXT[progress.phase]}
            {progress.phase === 'running' ? ` ${percent}%` : ''} · {seconds} 秒
          </span>
        </div>
      )}

      {error && <p className="error">{error}</p>}
    </div>
  )
}
