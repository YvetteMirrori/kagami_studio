import { useEffect, useState } from 'react'
import { engine } from '../../audio/engine'
import { defaultPattern, type StepLevel } from '../../audio/metronome'
import { useSession } from '../../daw/sessionContext'
import { EditorForm, EditorRow, Panel } from '../controls'

const SUBDIVISIONS = [
  { value: 1, label: '不细分' },
  { value: 2, label: '八分' },
  { value: 3, label: '三连音' },
  { value: 4, label: '十六分' },
]
type CueMode = 'onbeat' | 'ahead'
const CUE_KEY = 'kagami.cueMode'
const LEVEL_NAMES = ['静音', '弱', '拍', '重音']
const MEASURE_TAPS = 10
const MEASURE_SKIP = 2
const MAX_LATENCY_MS = 500
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

const loadCue = (): CueMode => {
  try {
    return localStorage.getItem(CUE_KEY) === 'ahead' ? 'ahead' : 'onbeat'
  } catch {
    return 'onbeat'
  }
}

/** 节拍器：细分、步进图案（每一步的强弱）、格子提示方式、声音延迟（可以跟着敲测量） */
export default function MetronomeEditor() {
  const s = useSession()
  const { doc } = s
  const [heard, setHeard] = useState(-1)
  const [cue, setCue] = useState<CueMode>(loadCue)
  const [latencyMs, setLatencyMs] = useState(() => Math.round(engine.outputLatency * 1000))
  const [taps, setTaps] = useState<number[] | null>(null)
  // 测量是不是顺手把走带播起来了：如果是，取消 / 测完要把它停掉
  const [autoStarted, setAutoStarted] = useState(false)

  useEffect(() => engine.onStep(setHeard), [])
  useEffect(() => {
    try {
      localStorage.setItem(CUE_KEY, cue)
    } catch {
      /* 存不了就只在这次生效 */
    }
  }, [cue])
  useEffect(() => engine.setOutputLatency(latencyMs / 1000), [latencyMs])

  const perBar = doc.meters[0].beatsPerBar
  const sub = doc.subdivision
  const steps = perBar * sub
  const lit = heard < 0 ? -1 : cue === 'ahead' ? (heard + 1) % steps : heard

  const setSub = (n: number) =>
    s.dispatch({ type: 'patch', patch: { subdivision: n, pattern: defaultPattern({ beatsPerBar: perBar, beatUnit: doc.beatUnit, subdivision: n }) } })
  const cycleStep = (i: number) =>
    s.dispatch({ type: 'patch', patch: { pattern: doc.pattern.map((l, k) => (k === i ? (((l + 1) % 4) as StepLevel) : l)) }, coalesce: 'pattern' })

  const measureTap = (timeStamp: number) => {
    const t = engine.contextTimeAt(timeStamp)
    const click = engine.lastBeatClickBefore(t + 0.05)
    if (click === null || t - click > MAX_LATENCY_MS / 1000) return
    const next = [...(taps ?? []), t - click]
    if (next.length < MEASURE_TAPS) {
      setTaps(next)
      return
    }
    setLatencyMs(Math.min(MAX_LATENCY_MS, Math.max(0, Math.round(median(next.slice(MEASURE_SKIP)) * 1000))))
    setTaps(null)
    // 测完：如果是测量自己起的走带，收掉，别让节拍器一直响
    if (autoStarted) {
      engine.stop()
      setAutoStarted(false)
    }
  }

  return (
    <EditorForm>
      <Panel title={<>步进图案（{perBar}/{doc.beatUnit}）</>} helpId="metronome.pattern">
        <EditorRow>
          <label>
            细分
            <select value={sub} onChange={(e) => setSub(Number(e.target.value))} aria-label="细分">
              {SUBDIVISIONS.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          <label title="踩在拍上：听到哪一下，那一格亮着。提前一拍：听到这一下时下一格就亮着预告">
            格子提示
            <select value={cue} onChange={(e) => setCue(e.target.value as CueMode)} aria-label="格子提示">
              <option value="onbeat">踩在拍上</option>
              <option value="ahead">提前一拍</option>
            </select>
          </label>
          <button onClick={() => s.dispatch({ type: 'patch', patch: { pattern: defaultPattern({ beatsPerBar: perBar, beatUnit: doc.beatUnit, subdivision: sub }) } })}>
            恢复默认
          </button>
        </EditorRow>
        <div className="steps" role="group" aria-label="步进音序器">
          {doc.pattern.map((level, i) => (
            <button
              key={i}
              className={`step level-${level} ${i === lit ? 'current' : ''} ${i % sub === 0 ? 'beat-start' : ''}`}
              aria-label={`第 ${Math.floor(i / sub) + 1} 拍第 ${(i % sub) + 1} 步，${LEVEL_NAMES[level]}`}
              title={LEVEL_NAMES[level]}
              onClick={() => cycleStep(i)}
            >
              {i % sub === 0 ? Math.floor(i / sub) + 1 : ''}
            </button>
          ))}
        </div>
      </Panel>
      <Panel title="声音延迟" helpId="metronome.latency">
        <EditorRow>
          <input
            type="range"
            min={0}
            max={MAX_LATENCY_MS}
            value={latencyMs}
            onChange={(e) => setLatencyMs(Number(e.target.value))}
            aria-label="声音延迟"
          />
          <span className="mono">{latencyMs} ms</span>
          <button
            onClick={() => {
              if (taps) {
                setTaps(null)
                // 测量开始时是它自己起的走带就停掉；本来就在播的不动
                if (autoStarted) {
                  engine.stop()
                  setAutoStarted(false)
                }
              } else {
                setTaps([])
                if (!engine.playing) {
                  setAutoStarted(true)
                  void engine.play()
                } else {
                  setAutoStarted(false)
                }
              }
            }}
          >
            {taps ? '取消测量' : '跟着敲测量'}
          </button>
          {taps && (
            <button className="tap-pad" onPointerDown={(e) => measureTap(e.timeStamp)}>
              跟着节拍器敲这里（{taps.length}/{MEASURE_TAPS}）
            </button>
          )}
        </EditorRow>
      </Panel>
    </EditorForm>
  )
}
