import { useEffect, useRef, useState } from 'react'
import {
  MAX_BPM,
  MIN_BPM,
  MetronomeEngine,
  clampBpm,
  defaultPattern,
  type Meter,
  type StepLevel,
} from '../audio/metronome'
import './Metronome.css'

interface Props {
  /** 项目速度（BPM，四分音符计） */
  tempo: number
  onTempoChange: (bpm: number) => void
}

const SUBDIVISIONS = [
  { value: 1, label: '不细分' },
  { value: 2, label: '八分' },
  { value: 3, label: '三连音' },
  { value: 4, label: '十六分' },
]

const LEVEL_NAMES = ['静音', '弱', '拍', '重音']

export default function Metronome({ tempo, onTempoChange }: Props) {
  const [meter, setMeter] = useState<Meter>({ beatsPerBar: 4, beatUnit: 4, subdivision: 1 })
  const [pattern, setPattern] = useState<StepLevel[]>(() => defaultPattern({ beatsPerBar: 4, beatUnit: 4, subdivision: 1 }))
  const [volume, setVolume] = useState(-6)
  const [playing, setPlaying] = useState(false)
  const [currentStep, setCurrentStep] = useState(-1)
  // 正在编辑速度输入框时的草稿；null 表示没在编辑，直接显示项目速度
  const [tempoDraft, setTempoDraft] = useState<string | null>(null)

  const engineRef = useRef<MetronomeEngine | null>(null)
  const tapsRef = useRef<number[]>([])

  // 创建 / 销毁音频引擎
  useEffect(() => {
    const engine = new MetronomeEngine(meter, pattern)
    engine.onStep = setCurrentStep
    engine.setTempo(tempo)
    engine.setVolume(volume)
    engineRef.current = engine
    return () => {
      engine.dispose()
      engineRef.current = null
      setPlaying(false)
    }
    // 只在挂载时创建，后续变化由下面的 effect 同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    engineRef.current?.setTempo(tempo)
  }, [tempo])

  useEffect(() => {
    engineRef.current?.setVolume(volume)
  }, [volume])

  useEffect(() => {
    engineRef.current?.setPattern(pattern)
  }, [pattern])

  const togglePlay = async () => {
    const engine = engineRef.current
    if (!engine) return
    if (engine.isPlaying) {
      engine.stop()
      setPlaying(false)
    } else {
      await engine.start()
      setPlaying(true)
    }
  }

  // 空格键开始/停止（输入框里打字时不触发）
  const toggleRef = useRef(togglePlay)
  useEffect(() => {
    toggleRef.current = togglePlay
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      const target = e.target as HTMLElement
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return
      e.preventDefault()
      void toggleRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const changeMeter = (patch: Partial<Meter>) => {
    const next = { ...meter, ...patch }
    const nextPattern = defaultPattern(next)
    setMeter(next)
    setPattern(nextPattern)
    engineRef.current?.setMeter(next, nextPattern)
  }

  /** 点击一步：静音 → 弱 → 拍 → 重音 → 静音 循环 */
  const cycleStep = (index: number) => {
    setPattern((prev) => prev.map((level, i) => (i === index ? (((level + 1) % 4) as StepLevel) : level)))
  }

  const commitTempoDraft = () => {
    if (tempoDraft === null) return
    const value = Number(tempoDraft)
    if (Number.isFinite(value) && tempoDraft.trim() !== '') onTempoChange(clampBpm(value))
    setTempoDraft(null)
  }

  /** 敲击测速：取最近几次敲击间隔的平均值，超过 2 秒没敲就重新计 */
  const tap = () => {
    const now = performance.now()
    const taps = tapsRef.current.filter((t) => now - t < 2000)
    taps.push(now)
    tapsRef.current = taps.slice(-5)
    if (tapsRef.current.length >= 2) {
      const list = tapsRef.current
      const avg = (list[list.length - 1] - list[0]) / (list.length - 1)
      onTempoChange(clampBpm(Math.round(60000 / avg)))
    }
  }

  const stepClass = (level: StepLevel, index: number) =>
    ['step', `level-${level}`, index === currentStep ? 'current' : '', index % meter.subdivision === 0 ? 'beat-start' : '']
      .filter(Boolean)
      .join(' ')

  return (
    <section className="panel metronome" aria-label="节拍器">
      <header className="panel-header">
        <h2>节拍器</h2>
        <span className="hint">空格键开始 / 停止</span>
      </header>

      <div className="tempo-row">
        <button className="round" onClick={() => onTempoChange(clampBpm(tempo - 1))} aria-label="速度减 1">
          −
        </button>
        <label className="tempo-display">
          <input
            type="text"
            inputMode="decimal"
            value={tempoDraft ?? String(tempo)}
            onFocus={() => setTempoDraft(String(tempo))}
            onChange={(e) => setTempoDraft(e.target.value)}
            onBlur={commitTempoDraft}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            }}
            aria-label="项目速度 BPM"
          />
          <span>BPM</span>
        </label>
        <button className="round" onClick={() => onTempoChange(clampBpm(tempo + 1))} aria-label="速度加 1">
          +
        </button>
        <button className="tap" onClick={tap}>
          敲击测速
        </button>
      </div>

      <input
        className="tempo-slider"
        type="range"
        min={MIN_BPM}
        max={MAX_BPM}
        step={1}
        value={tempo}
        onChange={(e) => onTempoChange(Number(e.target.value))}
        aria-label="项目速度滑块"
      />

      <div className="settings">
        <label>
          拍号
          <span className="meter-inputs">
            <select value={meter.beatsPerBar} onChange={(e) => changeMeter({ beatsPerBar: Number(e.target.value) })}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            /
            <select value={meter.beatUnit} onChange={(e) => changeMeter({ beatUnit: Number(e.target.value) })}>
              {[2, 4, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </span>
        </label>
        <label>
          细分
          <select value={meter.subdivision} onChange={(e) => changeMeter({ subdivision: Number(e.target.value) })}>
            {SUBDIVISIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          音量
          <input type="range" min={-40} max={0} step={1} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
        </label>
      </div>

      <div className="sequencer" role="group" aria-label="步进音序器">
        {Array.from({ length: meter.beatsPerBar }, (_, beat) => (
          <div className="beat" key={beat}>
            <span className="beat-number">{beat + 1}</span>
            <div className="beat-steps">
              {pattern.slice(beat * meter.subdivision, (beat + 1) * meter.subdivision).map((level, j) => {
                const index = beat * meter.subdivision + j
                return (
                  <button
                    key={index}
                    className={stepClass(level, index)}
                    onClick={() => cycleStep(index)}
                    title={`第 ${beat + 1} 拍第 ${j + 1} 步：${LEVEL_NAMES[level]}（点击切换）`}
                    aria-label={`第 ${beat + 1} 拍第 ${j + 1} 步，${LEVEL_NAMES[level]}`}
                  />
                )
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="legend">
        点击格子切换：<i className="swatch level-3" />重音 <i className="swatch level-2" />拍 <i className="swatch level-1" />弱{' '}
        <i className="swatch level-0" />静音
      </p>

      <button className={`play ${playing ? 'is-playing' : ''}`} onClick={() => void togglePlay()}>
        {playing ? '■ 停止' : '▶ 开始'}
      </button>
    </section>
  )
}
