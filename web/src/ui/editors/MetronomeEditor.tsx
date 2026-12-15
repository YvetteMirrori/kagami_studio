import { useCallback, useEffect, useRef, useState } from 'react'

import { engine } from '../../audio/engine'
import { MAX_DB, MIN_DB } from '../../audio/mixer'
import { MAX_LATENCY_MS, TAP_COUNT, summarizeTaps, type TapSummary } from '../../audio/latency'
import {
  CLICK_SOUNDS,
  PATTERN_PRESETS,
  defaultPattern,
  presetPattern,
  resamplePattern,
  type ClickSound,
  type PatternPreset,
  type StepLevel,
} from '../../audio/metronome'
import { useSession } from '../../daw/sessionContext'
import { featureModules, useFeaturePacks } from '../../features'
import { Collapse, EditorForm, EditorRow, Panel } from '../controls'
import { isTypingTarget } from '../dom'

const SUBDIVISIONS = [
  { value: 1, label: '不细分' },
  { value: 2, label: '八分' },
  { value: 3, label: '三连音' },
  { value: 4, label: '十六分' },
]
type CueMode = 'onbeat' | 'ahead'
const CUE_OPTIONS: { value: CueMode; label: string }[] = [
  { value: 'onbeat', label: '踩在拍上' },
  { value: 'ahead', label: '提前一拍' },
]
const CUE_KEY = 'kagami.cueMode'
const LEVEL_NAMES = ['静音', '弱', '拍', '重音']
/** 跟着敲之前先空响几小节，让用户找到节奏再开始计 */
const WARMUP_BARS = 2

const loadCue = (): CueMode => {
  try {
    return localStorage.getItem(CUE_KEY) === 'ahead' ? 'ahead' : 'onbeat'
  } catch {
    return 'onbeat'
  }
}

type Phase = 'idle' | 'warmup' | 'counting'

/**
 * 节拍器：细分、节拍型（每一步的强弱）、格子提示方式、输出延迟补偿。
 *
 * 格子可点可拖，也能用方向键走、空格循环档位；音色、音量、模板在「更多设置」里。
 * 功能包（如 Swing）安装后会在「更多设置」里追加自己的参数。
 * 延迟可以敲击测量（先空响 2 小节再开始计）。
 */
export default function MetronomeEditor() {
  const s = useSession()
  const { doc } = s
  const packs = useFeaturePacks()
  const [heard, setHeard] = useState(-1)
  const [cue, setCue] = useState<CueMode>(loadCue)
  const [latencyMs, setLatencyMs] = useState(() => Math.round(engine.outputLatency * 1000))
  const [measuredMs, setMeasuredMs] = useState<number | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [taps, setTaps] = useState<number[]>([])
  const [summary, setSummary] = useState<TapSummary | null>(null)
  const [hit, setHit] = useState(false)

  const tapsRef = useRef<number[]>([])
  const phaseRef = useRef<Phase>('idle')
  const seenRef = useRef(0)
  const warmupStepsRef = useRef(1)
  const autoStartedRef = useRef(false)
  const stepRefs = useRef<(HTMLButtonElement | null)[]>([])
  const paintingRef = useRef<StepLevel | null>(null)
  const hitTimer = useRef<number | null>(null)

  useEffect(() => {
    return engine.onStep((i) => {
      setHeard(i)
      if (phaseRef.current === 'warmup') {
        seenRef.current += 1
        if (seenRef.current >= warmupStepsRef.current) {
          seenRef.current = 0
          phaseRef.current = 'counting'
          setPhase('counting')
        }
      }
    })
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem(CUE_KEY, cue)
    } catch {
      /* 存不了就只在这次生效 */
    }
  }, [cue])
  useEffect(() => engine.setOutputLatency(latencyMs / 1000), [latencyMs])
  useEffect(() => {
    // 拖拽涂画：松手（无论在不在格子上）就停止
    const up = () => {
      paintingRef.current = null
    }
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [])
  useEffect(
    () => () => {
      if (hitTimer.current) window.clearTimeout(hitTimer.current)
    },
    [],
  )

  const perBar = doc.meters[0].beatsPerBar
  const sub = doc.subdivision
  const meter = { beatsPerBar: perBar, beatUnit: doc.beatUnit, subdivision: sub }
  const barSteps = perBar * sub
  const patternLen = Math.max(1, doc.pattern.length)
  const lit = heard < 0 ? -1 : cue === 'ahead' ? (heard + 1) % patternLen : heard
  const reportedMs = Math.round(engine.reportedLatency * 1000)
  // 已安装功能包对应的模块（参数控件按它渲染）
  const activeFeatures = featureModules().filter((m) => packs.some((p) => p.id === m.id))

  const dispatchPattern = (pattern: StepLevel[], coalesce = 'pattern') =>
    s.dispatch({ type: 'patch', patch: { pattern }, coalesce })

  const setSub = (n: number) => {
    const oldMeter = meter
    const newMeter = { beatsPerBar: perBar, beatUnit: doc.beatUnit, subdivision: n }
    // 没改过的默认图案直接换默认；改过的按比例重采样保留（别一改细分就把图案清掉）
    const def = defaultPattern(oldMeter)
    const isDefault = doc.pattern.length === def.length && doc.pattern.every((v, i) => v === def[i])
    const pattern = isDefault ? defaultPattern(newMeter) : resamplePattern(doc.pattern, perBar * n)
    s.dispatch({ type: 'patch', patch: { subdivision: n, pattern } })
  }
  const applyPreset = (preset: PatternPreset) => {
    const want = presetPattern(meter, preset)
    const isActive = want.length === doc.pattern.length && want.every((v, i) => v === doc.pattern[i])
    // 已有就是切掉（回到默认图案），不是就切过去
    dispatchPattern(isActive ? defaultPattern(meter) : want)
  }
  const presetActive = (preset: PatternPreset) => {
    const want = presetPattern(meter, preset)
    return want.length === doc.pattern.length && want.every((v, i) => v === doc.pattern[i])
  }
  const cycleStep = (i: number) => {
    const cur = doc.pattern[i] ?? 0
    const next = ((cur + 1) % 4) as StepLevel
    dispatchPattern(doc.pattern.map((l, k) => (k === i ? next : l)))
    engine.previewClick(next)
  }
  const paintStep = (i: number, level: StepLevel) => {
    const pattern = s.latest().doc.pattern
    if ((pattern[i] ?? 0) === level) return
    dispatchPattern(pattern.map((l, k) => (k === i ? level : l)))
  }
  const startPaint = (i: number) => {
    const cur = doc.pattern[i] ?? 0
    const next = ((cur + 1) % 4) as StepLevel
    paintingRef.current = next
    paintStep(i, next)
    if (next > 0) engine.previewClick(next)
  }
  const onStepKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const len = doc.pattern.length
    const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + len) % len
    stepRefs.current[next]?.focus()
  }

  /* ---------------------------- 延迟测量 ---------------------------- */

  const finishMeasure = useCallback((all: number[]) => {
    const sum = summarizeTaps(all)
    setSummary(sum)
    phaseRef.current = 'idle'
    setPhase('idle')
    setTaps([])
    tapsRef.current = []
    if (sum.ok) {
      setLatencyMs(sum.medianMs)
      setMeasuredMs(sum.medianMs)
    }
    if (autoStartedRef.current) {
      engine.stop()
      autoStartedRef.current = false
    }
  }, [])

  const measureTap = useCallback(
    (timeStamp: number) => {
      if (phaseRef.current !== 'counting') return
      const t = engine.contextTimeAt(timeStamp)
      const click = engine.lastBeatClickBefore(t + 0.05)
      if (click === null || t - click > MAX_LATENCY_MS / 1000) return
      const next = [...tapsRef.current, (t - click) * 1000]
      tapsRef.current = next
      setTaps(next)
      setHit(true)
      if (hitTimer.current) window.clearTimeout(hitTimer.current)
      hitTimer.current = window.setTimeout(() => setHit(false), 120)
      if (next.length >= TAP_COUNT) finishMeasure(next)
    },
    [finishMeasure],
  )

  const beginMeasure = () => {
    setSummary(null)
    setTaps([])
    tapsRef.current = []
    seenRef.current = 0
    warmupStepsRef.current = WARMUP_BARS * barSteps
    phaseRef.current = 'warmup'
    setPhase('warmup')
    if (!engine.playing) {
      autoStartedRef.current = true
      void engine.play()
    } else {
      autoStartedRef.current = false
    }
    // 空格是敲击键 —— 如果焦点还留在「敲击测量」按钮上，空格松开会把那个按钮
    // 重新点一次（等于立刻取消 / 重新开始测量）。测量期间先把焦点挪走。
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }
  const cancelMeasure = () => {
    phaseRef.current = 'idle'
    setPhase('idle')
    setTaps([])
    tapsRef.current = []
    if (autoStartedRef.current) {
      engine.stop()
      autoStartedRef.current = false
    }
  }

  useEffect(() => {
    if (phase !== 'counting') return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key !== ' ' && e.key.toLowerCase() !== 't') return
      if (isTypingTarget(e.target)) return
      // 捕获阶段截住：空格在 App 里是全局播放/暂停（冒泡阶段，注册得更早），
      // 不拦截的话每敲一下就把走带停掉，测量会一直收不到拍点。
      e.preventDefault()
      e.stopPropagation()
      measureTap(e.timeStamp)
    }
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== ' ' && e.key.toLowerCase() !== 't') return
      if (isTypingTarget(e.target)) return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onUp, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onUp, true)
    }
  }, [phase, measureTap])

  const measuredText = measuredMs === null ? '—' : Math.round(measuredMs) + ' ms'
  const clickDb =
    doc.click.volume <= MIN_DB ? '-∞' : (doc.click.volume > 0 ? '+' : '') + doc.click.volume.toFixed(1)

  return (
    <EditorForm columns className="metronome-editor">
      <Panel title={`节拍型（${perBar}/${doc.beatUnit}）`} helpId="metronome.pattern">
        <EditorRow>
          <span className="label">细分</span>
          <span className="seg" role="group" aria-label="细分">
            {SUBDIVISIONS.map((x) => (
              <button
                key={x.value}
                type="button"
                className={sub === x.value ? 'on' : ''}
                aria-pressed={sub === x.value}
                onClick={() => setSub(x.value)}
              >
                {x.label}
              </button>
            ))}
          </span>
        </EditorRow>
        <EditorRow>
          <span
            className="label"
            title="踩在拍上：高亮当前听到的拍。提前一拍：在当前拍时提前高亮下一格"
          >
            格子提示
          </span>
          <span className="seg" role="group" aria-label="格子提示">
            {CUE_OPTIONS.map((x) => (
              <button
                key={x.value}
                type="button"
                className={cue === x.value ? 'on' : ''}
                aria-pressed={cue === x.value}
                onClick={() => setCue(x.value)}
              >
                {x.label}
              </button>
            ))}
          </span>
          <button className="metronome-reset" onClick={() => dispatchPattern(defaultPattern(meter))}>
            恢复默认
          </button>
        </EditorRow>
        <div className="metronome-body">
          <div className="steps-stage">
            <div className="steps" role="group" aria-label="节拍型" onPointerLeave={() => (paintingRef.current = null)}>
              {Array.from({ length: perBar }, (_, beat) => {
                const from = beat * sub
                const here = lit >= 0 && Math.floor(lit / sub) === beat
                return (
                  <div key={beat} className={`beat ${here ? 'current' : ''}`}>
                    <span className={`beat-num ${beat === 0 ? 'first' : ''}`}>{beat + 1}</span>
                    <div className="beat-steps">
                      {doc.pattern.slice(from, from + sub).map((level, k) => {
                        const i = from + k
                        return (
                          <button
                            key={i}
                            ref={(el) => {
                              stepRefs.current[i] = el
                            }}
                            className={`step level-${level} ${i === lit ? 'current' : ''}`}
                            aria-label={`第 ${beat + 1} 小节第 ${beat + 1} 拍第 ${k + 1} 步，${LEVEL_NAMES[level]}`}
                            title={LEVEL_NAMES[level]}
                            onPointerDown={(e) => {
                              if (e.button !== 0) return
                              e.preventDefault()
                              startPaint(i)
                            }}
                            onPointerEnter={() => {
                              const lv = paintingRef.current
                              if (lv !== null) paintStep(i, lv)
                            }}
                            onClick={(e) => {
                              // 键盘触发（Enter / 空格）的 click detail 是 0；鼠标走 pointerdown 涂色
                              if (e.detail === 0) cycleStep(i)
                            }}
                            onKeyDown={(e) => onStepKey(e, i)}
                          />
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
          <div className="metronome-side">
            <Collapse title="更多设置">
              <EditorRow>
                <label title="节拍器音色">
                  <span className="label">音色</span>
                  <select
                    value={doc.click.sound}
                    onChange={(e) => s.dispatch({ type: 'patch', patch: { click: { ...doc.click, sound: e.target.value as ClickSound } } })}
                    aria-label="音色"
                  >
                    {CLICK_SOUNDS.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label title="节拍器音量（与调音台节拍器通道同步）">
                  <span className="label">音量</span>
                  <input
                    type="range"
                    min={MIN_DB}
                    max={MAX_DB}
                    step={0.5}
                    value={doc.click.volume}
                    onChange={(e) =>
                      s.dispatch({
                        type: 'patch',
                        patch: { click: { ...doc.click, volume: Number(e.target.value) } },
                        coalesce: 'click-vol',
                      })
                    }
                    aria-label="音量"
                  />
                  <span className="mono">{clickDb} dB</span>
                </label>
              </EditorRow>
              <EditorRow>
                {activeFeatures.flatMap((f) =>
                  f.params.map((p) => {
                    const stored = doc.features?.[f.id]?.[p.id]
                    const value = typeof stored === 'number' ? stored : p.defaultValue
                    const scale = p.displayScale ?? 1
                    const shown = Math.round(value * scale * 100) / 100
                    return (
                      <label key={`${f.id}:${p.id}`} title={p.hint}>
                        <span className="label">{p.label}</span>
                        <input
                          type="range"
                          min={p.min}
                          max={p.max}
                          step={p.step}
                          value={value}
                          disabled={p.disabled?.({ subdivision: sub }) ?? false}
                          onChange={(e) => {
                            const v = Number(e.target.value)
                            s.dispatch({
                              type: 'patch',
                              patch: { features: { ...doc.features, [f.id]: { ...(doc.features[f.id] ?? {}), [p.id]: v } } },
                              coalesce: `feature-${f.id}-${p.id}`,
                            })
                          }}
                          aria-label={p.label}
                        />
                        <span className="mono">
                          {shown}
                          {p.unit ?? ''}
                        </span>
                      </label>
                    )
                  }),
                )}
                <span className="label">模板</span>
                {PATTERN_PRESETS.filter((p) => p.id !== 'default').map((preset) => (
                  <button
                    key={preset.id}
                    className={presetActive(preset.id) ? 'on' : ''}
                    title={preset.id === 'beats' ? '只保留拍子' : '只保留细分'}
                    disabled={preset.id === 'sub' && sub < 2}
                    onClick={() => applyPreset(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </EditorRow>
            </Collapse>
            <div className="steps-legend" aria-hidden="true">
              {LEVEL_NAMES.map((name, lv) => (
                <span key={lv} className="legend-item">
                  <i className={`legend-swatch level-${lv}`} />
                  {name}
                </span>
              ))}
            </div>
          </div>
        </div>
      </Panel>
      <Panel title="输出延迟补偿" helpId="metronome.latency">
        <div className="latency-card">
          <div className="latency-head">
            <span className="latency-ms mono">
              {latencyMs}
              <small>ms</small>
            </span>
            {phase === 'idle' ? (
              <button onClick={beginMeasure}>敲击测量</button>
            ) : (
              <button onClick={cancelMeasure}>取消测量</button>
            )}
          </div>
          <input
            type="range"
            className="latency-range"
            min={0}
            max={MAX_LATENCY_MS}
            value={latencyMs}
            onChange={(e) => setLatencyMs(Number(e.target.value))}
            aria-label="输出延迟补偿"
          />
        </div>
        {phase === 'warmup' && <p className="hint">预备 2 小节后开始计数</p>}
        {phase === 'counting' && (
          <EditorRow>
            <button
              className={`tap-pad ${hit ? 'hit' : ''}`}
              onPointerDown={(e) => {
                e.preventDefault()
                measureTap(e.timeStamp)
              }}
            >
              {`按节拍敲击（${taps.length}/${TAP_COUNT}）`}
            </button>
            <span className="hint">也可按空格键或 T 键</span>
          </EditorRow>
        )}
        {summary && (
          <EditorRow>
            <span className="hint">
              {summary.ok
                ? `已测得 ${summary.medianMs} ms（有效 ${summary.kept} 次，去除预热 ${summary.warmup} 次、离群 ${summary.outliers} 次，波动 ±${summary.spreadMs} ms）`
                : `结果波动较大（±${summary.spreadMs} ms），未应用，请重新测量`}
            </span>
            <button onClick={beginMeasure}>重新测量</button>
          </EditorRow>
        )}
        <Collapse title="更多设置">
          <EditorRow>
            <span className="hint">{`系统报告 ${reportedMs} ms · 实测 ${measuredText}`}</span>
            <button onClick={() => setLatencyMs(reportedMs)} title="使用浏览器报告的硬件延迟">
              使用系统值
            </button>
            {measuredMs !== null && (
              <button onClick={() => setLatencyMs(Math.round(measuredMs))} title="使用上一次的实测值">
                使用实测值
              </button>
            )}
          </EditorRow>
        </Collapse>
      </Panel>
    </EditorForm>
  )
}
