import { useEffect, useMemo, useRef, useState } from 'react'
import type { AudioClip } from '../audio/clip'
import { formatClock } from '../audio/clip'
import {
  analyzeBeats,
  averageBpm,
  barTempos,
  guessBeatsPerBar,
  tempoMap,
  type BeatAnalysis,
} from '../audio/tempo'
import TempoChart from './TempoChart'
import './TempoAnalysisPanel.css'

interface Props {
  clip: AudioClip | null
  analysis: BeatAnalysis | null
  onAnalysis: (analysis: BeatAnalysis | null) => void
  onSeek: (time: number) => void
}

const SMOOTHING = [
  { value: 1, label: '不平滑（每拍）' },
  { value: 3, label: '轻度（3 拍）' },
  { value: 5, label: '中等（5 拍）' },
  { value: 9, label: '较强（9 拍）' },
  { value: 17, label: '很强（17 拍）' },
]

const FACTORS = [
  { value: 0.5, label: '÷2' },
  { value: 1, label: '原速' },
  { value: 2, label: '×2' },
]

export default function TempoAnalysisPanel({ clip, analysis, onAnalysis, onSeek }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [smoothing, setSmoothing] = useState(5)
  const [factor, setFactor] = useState(1)
  const abortRef = useRef<AbortController | null>(null)

  // 换片段时清掉旧的提示和倍数（在渲染时比较，避免在 effect 里 setState）
  const [prevClip, setPrevClip] = useState(clip)
  if (clip !== prevClip) {
    setPrevClip(clip)
    setError(null)
    setFactor(1)
    setBusy(false)
  }
  // 换片段或离开页面时取消正在进行的分析
  useEffect(() => () => abortRef.current?.abort(), [clip])

  const run = async () => {
    if (!clip) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError(null)
    try {
      onAnalysis(await analyzeBeats(clip.buffer, controller.signal))
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      if (abortRef.current === controller) setBusy(false)
    }
  }

  const points = useMemo(
    () => (analysis ? tempoMap(analysis.beats, smoothing, factor) : []),
    [analysis, smoothing, factor],
  )
  const average = analysis ? averageBpm(analysis.beats, factor) : null
  const bars = useMemo(() => (analysis ? barTempos(analysis.beats, analysis.downbeats, factor) : []), [analysis, factor])
  const beatsPerBar = analysis ? guessBeatsPerBar(analysis.beats, analysis.downbeats) : null
  const range = points.length ? [Math.min(...points.map((p) => p.bpm)), Math.max(...points.map((p) => p.bpm))] : null

  return (
    <section className="panel tempo-panel" aria-label="速度分析">
      <header className="panel-header">
        <h2>速度分析</h2>
        <span className="hint">用 Beat This! 检测拍点，得到随时间变化的速度</span>
      </header>

      <div className="tempo-actions">
        <button className="analyze" onClick={() => void run()} disabled={!clip || busy}>
          {busy ? '正在分析…' : analysis ? '重新分析' : '分析片段速度'}
        </button>
        {!clip && <span className="hint">先在上面导入一个音频片段</span>}
        {analysis && !busy && (
          <span className="hint">
            {analysis.beats.length} 拍 · 用时 {analysis.elapsed.toFixed(1)} 秒（{analysis.device === 'cuda' ? '显卡' : 'CPU'}）
          </span>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      {analysis && analysis.beats.length < 2 && <p className="error">没有检测到足够的拍点，这段音频可能没有明显的节奏。</p>}

      {analysis && points.length > 0 && (
        <>
          <div className="tempo-stats">
            <div className="stat">
              <span className="stat-label">平均速度</span>
              <span className="stat-value">{average?.toFixed(1)}</span>
              <span className="stat-unit">BPM</span>
            </div>
            <div className="stat">
              <span className="stat-label">速度范围（平滑后）</span>
              <span className="stat-value small">
                {range![0].toFixed(1)} – {range![1].toFixed(1)}
              </span>
            </div>
            <div className="stat">
              <span className="stat-label">估计拍号</span>
              <span className="stat-value small">{beatsPerBar ? `每小节 ${beatsPerBar} 拍` : '—'}</span>
            </div>
          </div>

          <div className="tempo-options">
            <label>
              平滑
              <select value={smoothing} onChange={(e) => setSmoothing(Number(e.target.value))}>
                {SMOOTHING.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <span className="factor" role="group" aria-label="速度倍数">
              速度倍数
              {FACTORS.map((f) => (
                <button key={f.value} className={factor === f.value ? 'active' : ''} onClick={() => setFactor(f.value)}>
                  {f.label}
                </button>
              ))}
            </span>
          </div>

          <TempoChart
            points={points}
            average={average}
            duration={analysis.duration}
            downbeats={analysis.downbeats}
            onSeek={onSeek}
          />
          <p className="hint chart-hint">点击曲线可以让波形跳到那个位置。模型偶尔会把速度听成一半或两倍，可以用"速度倍数"修正。</p>

          {bars.length > 0 && (
            <details className="bar-table">
              <summary>每小节速度（{bars.length} 小节）</summary>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>小节</th>
                      <th>开始</th>
                      <th>BPM</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bars.map((b) => (
                      <tr key={b.bar} onClick={() => onSeek(b.start)}>
                        <td>{b.bar}</td>
                        <td>{formatClock(b.start)}</td>
                        <td>{b.bpm.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
    </section>
  )
}
