import { useEffect, useRef, useState } from 'react'
import { bufferToWav, downloadBlob, type AudioClip } from '../audio/clip'
import { engine, type PlayTrack } from '../audio/engine'
import {
  mixStems,
  separateStems,
  SEPARATION_MODELS,
  STEM_LABELS,
  type SeparationModel,
  type SeparationPhase,
  type Stem,
  type StemId,
} from '../audio/stems'
import './StemsPanel.css'

interface Props {
  clip: AudioClip
  /** 当前片段的分轨结果（还没分轨是 null） */
  stems: Stem[] | null
  onStems: (stems: Stem[]) => void
  /** 是否用分轨播放 */
  on: boolean
  onToggle: (on: boolean) => void
  /** 正在播放的音轨（Flex 打开时是渲染过的），下载时用 */
  tracks: PlayTrack[]
  flexActive: boolean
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
const MIN_DB = -30
const MAX_DB = 6

/** 文件名去掉扩展名 */
const baseName = (name: string) => name.replace(/\.[^.]+$/, '')

/** 分轨（Demucs）：把片段分成 人声 / 鼓 / 贝斯 / 其他，可以单独调音量、静音、独奏，也可以下载 */
export default function StemsPanel({ clip, stems, onStems, on, onToggle, tracks, flexActive, flexRendering }: Props) {
  const [model, setModel] = useState<SeparationModel>(() =>
    localStorage.getItem(MODEL_KEY) === 'htdemucs_ft' ? 'htdemucs_ft' : 'htdemucs',
  )
  const [progress, setProgress] = useState<{ phase: SeparationPhase; value: number; started: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const abortRef = useRef<AbortController | null>(null)

  // 调音台：每一轨的音量（dB）、静音、独奏
  const [levels, setLevels] = useState<Partial<Record<StemId, number>>>({})
  const [muted, setMuted] = useState<StemId[]>([])
  const [soloed, setSoloed] = useState<StemId[]>([])

  useEffect(() => {
    localStorage.setItem(MODEL_KEY, model)
  }, [model])

  // 换片段时取消正在进行的分轨，调音台复位
  useEffect(
    () => () => {
      abortRef.current?.abort()
      setProgress(null)
      setError(null)
      setLevels({})
      setMuted([])
      setSoloed([])
    },
    [clip],
  )

  // 分轨时每秒刷新一下已用时间
  useEffect(() => {
    if (!progress) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [progress])

  // 把调音台的设置交给播放引擎：有独奏时只听独奏的轨，否则不听静音的轨
  useEffect(() => {
    for (const s of stems ?? []) {
      const audible = soloed.length ? soloed.includes(s.id) : !muted.includes(s.id)
      engine.setTrackLevel(s.id, audible ? (levels[s.id] ?? 0) : -Infinity)
    }
  }, [stems, levels, muted, soloed])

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

  const toggleIn = (list: StemId[], id: StemId) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])

  /** 下载正在听的版本：用分轨播放且 Flex 打开时是 Flex 之后的，否则是原始分轨 */
  const bufferOf = (id: StemId) =>
    tracks.find((t) => t.id === id)?.buffer ?? stems?.find((s) => s.id === id)?.buffer ?? null

  const download = (id: StemId) => {
    const buffer = bufferOf(id)
    if (buffer) downloadBlob(bufferToWav(buffer), `${baseName(clip.name)} - ${STEM_LABELS[id]}.wav`)
  }

  const downloadAccompaniment = () => {
    const buffers = (stems ?? [])
      .filter((s) => s.id !== 'vocals')
      .map((s) => bufferOf(s.id))
      .filter((b): b is AudioBuffer => b !== null)
    if (buffers.length) downloadBlob(bufferToWav(mixStems(buffers)), `${baseName(clip.name)} - 伴奏.wav`)
  }

  const preset = (kind: 'all' | 'vocals' | 'karaoke') => {
    setSoloed(kind === 'vocals' ? ['vocals'] : [])
    setMuted(kind === 'karaoke' ? ['vocals'] : [])
    onToggle(true)
  }

  const busy = progress !== null
  const percent = progress ? Math.round(progress.value * 100) : 0
  const seconds = progress ? Math.max(0, Math.round((now - progress.started) / 1000)) : 0

  return (
    <section className="panel stems-panel" aria-label="分轨">
      <header className="panel-header">
        <h2>分轨</h2>
        <span className="hint">Demucs：人声 / 鼓 / 贝斯 / 其他</span>
      </header>

      <div className="stems-row">
        <select value={model} onChange={(e) => setModel(e.target.value as SeparationModel)} disabled={busy} aria-label="分轨模型" title="高质量：4 个模型一起算，人声更干净，速度慢约 4 倍；第一次用要下载约 320 MB">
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
        {stems && !busy && (
          <label className="stems-toggle">
            <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />
            用分轨播放
          </label>
        )}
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

      {!stems && !busy && (
        <p className="hint">
          在后端用 Demucs（MIT）把片段分成四轨，分完可以单独调每一轨的音量、静音或独奏，比如只听人声、或者去掉人声当伴奏，也可以下载。
          有 NVIDIA 显卡时一首歌十几秒，只用 CPU 会慢很多。
        </p>
      )}

      {stems && (
        <>
          <div className="stems-presets">
            <button onClick={() => preset('all')}>全部</button>
            <button onClick={() => preset('vocals')}>只听人声</button>
            <button onClick={() => preset('karaoke')}>伴奏（去人声）</button>
            <button onClick={downloadAccompaniment} title="鼓 + 贝斯 + 其他 混成一轨">
              下载伴奏
            </button>
          </div>
          <div className={`stems-mixer ${on ? '' : 'is-off'}`}>
            {stems.map((s) => {
              const isMuted = muted.includes(s.id)
              const isSolo = soloed.includes(s.id)
              const audible = soloed.length ? isSolo : !isMuted
              const db = levels[s.id] ?? 0
              return (
                <div className={`stem ${audible ? '' : 'is-silent'}`} key={s.id}>
                  <span className="stem-name" title={s.id === 'other' ? '除了人声、鼓、贝斯以外的乐器（吉他、键盘、弦乐等）' : undefined}>
                    {STEM_LABELS[s.id]}
                  </span>
                  <button
                    className={`stem-btn mute ${isMuted ? 'is-on' : ''}`}
                    aria-pressed={isMuted}
                    onClick={() => setMuted((m) => toggleIn(m, s.id))}
                    title="静音"
                  >
                    M
                  </button>
                  <button
                    className={`stem-btn solo ${isSolo ? 'is-on' : ''}`}
                    aria-pressed={isSolo}
                    onClick={() => setSoloed((m) => toggleIn(m, s.id))}
                    title="独奏（只听独奏的轨）"
                  >
                    S
                  </button>
                  <input
                    type="range"
                    min={MIN_DB}
                    max={MAX_DB}
                    step={0.5}
                    value={db}
                    onChange={(e) => setLevels((l) => ({ ...l, [s.id]: Number(e.target.value) }))}
                    onDoubleClick={() => setLevels((l) => ({ ...l, [s.id]: 0 }))}
                    aria-label={`${STEM_LABELS[s.id]}音量`}
                  />
                  <span className="stem-db">{db > 0 ? `+${db}` : db} dB</span>
                  <button className="stem-download" onClick={() => download(s.id)}>
                    下载
                  </button>
                </div>
              )
            })}
          </div>
          <p className="hint">
            {on
              ? '双击音量滑块回到 0 dB。下载的是正在听的版本（Flex 打开时是对齐之后的），16 位 WAV。'
              : '现在播放的是原始片段；勾上「用分轨播放」后调音台才起作用。'}
            {on && flexActive && flexRendering ? ' 分轨正在按 Flex 渲染，渲染好之前先播放整段。' : ''}
          </p>
        </>
      )}

      {error && <p className="error">{error}</p>}
    </section>
  )
}
