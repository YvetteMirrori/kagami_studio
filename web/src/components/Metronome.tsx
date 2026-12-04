import { useEffect, useRef, useState } from 'react'
import { engine } from '../audio/engine'
import { MAX_BPM, MIN_BPM, clampBpm, defaultPattern, type Meter, type StepLevel } from '../audio/metronome'
import type { TempoModel } from '../audio/tempoModel'
import './Metronome.css'

interface Props {
  /** 项目速度：固定 BPM，或跟随片段的速度轨道 */
  model: TempoModel
  /** 改成固定速度（BPM，四分音符计） */
  onTempoChange: (bpm: number) => void
  /** 项目拍号和细分 */
  meter: Meter
  onMeterChange: (meter: Meter) => void
}

const SUBDIVISIONS = [
  { value: 1, label: '不细分' },
  { value: 2, label: '八分' },
  { value: 3, label: '三连音' },
  { value: 4, label: '十六分' },
]

/**
 * 格子提示：
 * - onbeat：听到哪一下，那一格就闪一下
 * - ahead：听到这一下时，下一格就亮着等着（预告）
 */
type CueMode = 'onbeat' | 'ahead'
const CUE_KEY = 'kagami.cueMode'
const CUE_MODES: { value: CueMode; label: string }[] = [
  { value: 'onbeat', label: '踩在拍上' },
  { value: 'ahead', label: '提前一拍' },
]

/** 测量延迟：跟着拍子敲几下，丢掉最开始的几下（还没跟上），取中位数 */
const MEASURE_TAPS = 10
const MEASURE_SKIP = 2
const MAX_LATENCY_MS = 500

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

const LEVEL_NAMES = ['静音', '弱', '拍', '重音']

export default function Metronome({ model, onTempoChange, meter, onMeterChange }: Props) {
  // 跟随片段时，速度输入框显示平均速度；在这里改速度就会换回固定速度
  const tempo = model.kind === 'fixed' ? model.bpm : Math.round(model.average * 10) / 10
  const following = model.kind === 'track'
  const [pattern, setPattern] = useState<StepLevel[]>(() => defaultPattern(meter))
  // 拍号从外面被改掉（例如应用片段速度）时，按新拍号重建步进图案
  if (pattern.length !== meter.beatsPerBar * meter.subdivision) setPattern(defaultPattern(meter))
  const [volume, setVolume] = useState(-6)
  // 刚听到的是哪一格；count 每听到一下加 1，用来让"闪一下"的动画每次都重新播放
  const [heard, setHeard] = useState({ index: -1, count: 0 })
  const [cueMode, setCueMode] = useState<CueMode>(() => (localStorage.getItem(CUE_KEY) === 'ahead' ? 'ahead' : 'onbeat'))
  const [latencyMs, setLatencyMs] = useState(() => Math.round(engine.outputLatency * 1000))
  // 正在测量延迟时，记录每次敲击比拍头晚了多少秒；null 表示没在测量
  const [taps, setTaps] = useState<number[] | null>(null)
  // 正在编辑速度输入框时的草稿；null 表示没在编辑，直接显示项目速度
  const [tempoDraft, setTempoDraft] = useState<string | null>(null)

  const tapsRef = useRef<number[]>([])

  useEffect(() => engine.onStep((index) => setHeard((h) => ({ index, count: h.count + 1 }))), [])

  useEffect(() => {
    engine.setClickVolume(volume)
  }, [volume])

  useEffect(() => {
    localStorage.setItem(CUE_KEY, cueMode)
  }, [cueMode])

  useEffect(() => {
    engine.setOutputLatency(latencyMs / 1000)
  }, [latencyMs])

  const startMeasure = () => {
    setTaps([])
    if (!engine.playing) void engine.play()
  }

  /** 测量时每敲一下：算出比最近一个拍头晚了多少（这就是声音传到耳朵的延迟） */
  const measureTap = (timeStamp: number) => {
    const t = engine.contextTimeAt(timeStamp)
    const click = engine.lastBeatClickBefore(t + 0.05)
    if (click === null || t - click > MAX_LATENCY_MS / 1000) return
    const next = [...(taps ?? []), t - click]
    if (next.length < MEASURE_TAPS) {
      setTaps(next)
      return
    }
    const ms = Math.round(median(next.slice(MEASURE_SKIP)) * 1000)
    setLatencyMs(Math.min(MAX_LATENCY_MS, Math.max(0, ms)))
    setTaps(null)
  }

  useEffect(() => {
    engine.setPattern(pattern)
  }, [pattern])

  const changeMeter = (patch: Partial<Meter>) => {
    const next = { ...meter, ...patch }
    const nextPattern = defaultPattern(next)
    onMeterChange(next)
    setPattern(nextPattern)
    engine.setMeter(next, nextPattern)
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

  const steps = meter.beatsPerBar * meter.subdivision
  const cued = cueMode === 'ahead' && heard.index >= 0 ? (heard.index + 1) % steps : -1
  const flashing = cueMode === 'onbeat' && heard.index >= 0 ? heard.index : -1
  const stepClass = (level: StepLevel, index: number) =>
    [
      'step',
      `level-${level}`,
      index === cued ? 'current' : '',
      index === flashing ? `flash-${heard.count % 2 ? 'a' : 'b'}` : '',
      index % meter.subdivision === 0 ? 'beat-start' : '',
    ]
      .filter(Boolean)
      .join(' ')

  return (
    <section className="panel metronome" aria-label="节拍器">
      <header className="panel-header">
        <h2>节拍器</h2>
        <span className="hint">开始 / 停止在页面顶部的播放栏（空格键）</span>
      </header>

      {following && (
        <p className="follow-note">
          项目速度正在跟随片段「{model.source}」（可变，平均 {model.average.toFixed(1)} BPM）。在下面改速度会换回固定速度。
        </p>
      )}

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
          <span>{following ? '平均 BPM' : 'BPM'}</span>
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
        <label title="踩在拍上：听到哪一下，那一格闪一下。提前一拍：听到这一下时，下一格就亮着等着，用来预告">
          格子提示
          <select value={cueMode} onChange={(e) => setCueMode(e.target.value as CueMode)}>
            {CUE_MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label title="声音从电脑传到耳朵要一点时间（蓝牙耳机尤其明显）。格子和播放线会晚这么多再动，才能和听到的对上">
          声音延迟
          <input
            type="range"
            min={0}
            max={MAX_LATENCY_MS}
            step={5}
            value={latencyMs}
            onChange={(e) => setLatencyMs(Number(e.target.value))}
          />
          <span className="latency-value">{latencyMs} ms</span>
        </label>
        <button className="measure" onClick={() => (taps ? setTaps(null) : startMeasure())}>
          {taps ? '取消测量' : '跟着敲测量'}
        </button>
        <label>
          音量
          <input type="range" min={-40} max={0} step={1} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
        </label>
      </div>

      {taps && (
        <button className="tap-pad" onPointerDown={(e) => measureTap(e.timeStamp)}>
          <strong>听到拍子就在这里点一下</strong>
          <span>
            {taps.length} / {MEASURE_TAPS}（跟着重音和拍点，不用管格子）
          </span>
        </button>
      )}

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

    </section>
  )
}
