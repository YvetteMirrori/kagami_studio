import { useCallback, useEffect, useRef, useState } from 'react'

import { engine } from '../../audio/engine'
import { MAX_DB, MIN_DB } from '../../audio/mixer'
import { MAX_LATENCY_MS, TAP_COUNT, summarizeTaps, type TapSummary } from '../../audio/latency'
import { profileForCurrent, rememberProfile } from '../../audio/latencyProfiles'
import { measureLoopback } from '../../audio/loopback'
import {
  CLICK_SOUNDS,
  PATTERN_PRESETS,
  defaultPatternFor,
  patternBars,
  patternWithBars,
  presetPattern,
  resamplePattern,
  type ClickSound,
  type PatternPreset,
  type StepLevel,
} from '../../audio/metronome'
import { useSession } from '../../daw/sessionContext'
import { Collapse, EditorForm, EditorRow, Panel } from '../controls'
import { isTypingTarget } from '../dom'

const SUBDIVISIONS = [
  { value: 1, label: '不细分' },
  { value: 2, label: '八分' },
  { value: 3, label: '三连音' },
  { value: 4, label: '十六分' },
]
type CueMode = 'onbeat' | 'ahead'
const CUE_KEY = 'kagami.cueMode'
const LEVEL_NAMES = ['静音', '弱', '拍', '重音']
const BAR_OPTIONS = [1, 2, 4]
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
 * 节拍器：细分、步进图案（每一步的强弱）、格子提示方式、输出延迟补偿。
 *
 * 图案可以占多小节（1/2/4 小节），支持只响拍子 / 只响细分的快捷模板、Swing、音色选择；
 * 格子可点可拖，也能用方向键走、空格循环档位。
 * 延迟可以跟着敲测量（先空响 2 小节再开始计），也可以用麦克风回环测（更准），
 * 按「设备指纹」记住上次的实测值。
 */
export default function MetronomeEditor() {
  const s = useSession()
  const { doc } = s
  const [heard, setHeard] = useState(-1)
  const [cue, setCue] = useState<CueMode>(loadCue)
  const [latencyMs, setLatencyMs] = useState(() => {
    const prof = profileForCurrent()
    return prof ? Math.round(prof.ms) : Math.round(engine.outputLatency * 1000)
  })
  const [measuredMs, setMeasuredMs] = useState<number | null>(() => profileForCurrent()?.ms ?? null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [taps, setTaps] = useState<number[]>([])
  const [summary, setSummary] = useState<TapSummary | null>(null)
  const [hit, setHit] = useState(false)
  const [micBusy, setMicBusy] = useState(false)
  const [micMsg, setMicMsg] = useState<{ ok: boolean; detail: string } | null>(null)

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
  const bars = patternBars(doc.pattern, meter)
  const patternLen = Math.max(1, doc.pattern.length)
  const lit = heard < 0 ? -1 : cue === 'ahead' ? (heard + 1) % patternLen : heard
  const reportedMs = Math.round(engine.reportedLatency * 1000)

  const dispatchPattern = (pattern: StepLevel[], coalesce = 'pattern') =>
    s.dispatch({ type: 'patch', patch: { pattern }, coalesce })

  const setSub = (n: number) => {
    const oldMeter = meter
    const newMeter = { beatsPerBar: perBar, beatUnit: doc.beatUnit, subdivision: n }
    // 没改过的默认图案直接换默认；改过的按比例重采样保留（别一改细分就把图案清掉）
    const def = defaultPatternFor(oldMeter, bars)
    const isDefault = doc.pattern.length === def.length && doc.pattern.every((v, i) => v === def[i])
    const pattern = isDefault ? defaultPatternFor(newMeter, bars) : resamplePattern(doc.pattern, bars * perBar * n)
    s.dispatch({ type: 'patch', patch: { subdivision: n, pattern } })
  }
  const setBars = (n: number) => dispatchPattern(patternWithBars(doc.pattern, meter, n))
  const applyPreset = (preset: PatternPreset) => {
    const want = presetPattern(meter, bars, preset)
    const isActive = want.length === doc.pattern.length && want.every((v, i) => v === doc.pattern[i])
    // 已有就是切掉（回到默认图案），不是就切过去
    dispatchPattern(isActive ? defaultPatternFor(meter, bars) : want)
  }
  const presetActive = (preset: PatternPreset) => {
    const want = presetPattern(meter, bars, preset)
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
      rememberProfile(sum.medianMs)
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
    // 空格是敲击键 —— 如果焦点还留在「跟着敲测量」按钮上，空格松开会把那个按钮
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

  const runLoopback = async () => {
    if (micBusy) return
    setMicBusy(true)
    setMicMsg(null)
    try {
      const r = await measureLoopback()
      if (r.ok) {
        setMicMsg({ ok: true, detail: String(r.ms) })
        setLatencyMs(r.ms)
        setMeasuredMs(r.ms)
        rememberProfile(r.ms)
      } else {
        setMicMsg({ ok: false, detail: r.error ?? '测量失败' })
      }
    } catch (e) {
      setMicMsg({ ok: false, detail: (e as Error).message })
    } finally {
      setMicBusy(false)
    }
  }

  const measuredText = measuredMs === null ? '—' : Math.round(measuredMs) + ' ms'
  const clickDb =
    doc.click.volume <= MIN_DB ? '-∞' : (doc.click.volume > 0 ? '+' : '') + doc.click.volume.toFixed(1)

  return (
    <EditorForm>
      <Panel title={`步进图案（${perBar}/${doc.beatUnit}）`} helpId="metronome.pattern">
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
          <button title="恢复默认图案（保留当前小节数）" onClick={() => dispatchPattern(defaultPatternFor(meter, bars))}>
            恢复默认
          </button>
        </EditorRow>
        <div className="steps" role="group" aria-label="步进音序器" onPointerLeave={() => (paintingRef.current = null)}>
          {doc.pattern.map((level, i) => {
            const bar = Math.floor(i / barSteps)
            const inBar = i % barSteps
            const beat = Math.floor(inBar / sub)
            const k = inBar % sub
            const barFirst = inBar === 0
            return (
              <button
                key={i}
                ref={(el) => {
                  stepRefs.current[i] = el
                }}
                className={`step level-${level} ${i === lit ? 'current' : ''} ${k === 0 ? 'beat-start' : ''} ${barFirst ? 'bar-first' : ''} ${barFirst && i > 0 ? 'bar-gap' : ''}`}
                aria-label={`第 ${bar + 1} 小节第 ${beat + 1} 拍第 ${k + 1} 步，${LEVEL_NAMES[level]}`}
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
              >
                {barFirst ? '1' : k === 0 ? beat + 1 : ''}
              </button>
            )
          })}
        </div>
        <Collapse title="更多设置">
          <EditorRow>
            <label title="图案长度（小节）">
              图案长度
              <select value={bars} onChange={(e) => setBars(Number(e.target.value))} aria-label="图案长度">
                {Array.from(new Set([...BAR_OPTIONS, bars]))
                  .sort((a, b) => a - b)
                  .map((b) => (
                    <option key={b} value={b}>
                      {`${b} 小节`}
                    </option>
                  ))}
              </select>
            </label>
            <label title="节拍器音色">
              音色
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
            <label title="节拍器音量（调音台的节拍器通道同步）">
              音量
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
            <label title="Swing 比例：越大，每对细分的第二步越靠后；0 为平直">
              Swing
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.round(doc.click.swing * 100)}
                onChange={(e) =>
                  s.dispatch({
                    type: 'patch',
                    patch: { click: { ...doc.click, swing: Number(e.target.value) / 100 } },
                    coalesce: 'click-swing',
                  })
                }
                disabled={sub < 2 || sub % 2 !== 0}
                aria-label="Swing"
              />
              <span className="mono">{Math.round(doc.click.swing * 100)}%</span>
            </label>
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
      </Panel>
      <Panel title="输出延迟补偿" helpId="metronome.latency">
        <EditorRow>
          <input
            type="range"
            min={0}
            max={MAX_LATENCY_MS}
            value={latencyMs}
            onChange={(e) => setLatencyMs(Number(e.target.value))}
            aria-label="输出延迟补偿"
          />
          <span className="mono">{latencyMs} ms</span>
          {phase === 'idle' ? <button onClick={beginMeasure}>跟着敲测量</button> : <button onClick={cancelMeasure}>取消测量</button>}
        </EditorRow>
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
          <EditorRow>
            <button
              onClick={() => void runLoopback()}
              disabled={micBusy}
              title="由扬声器播放测试音并由麦克风采集，测量往返延迟（需使用扬声器）"
            >
              {micBusy ? '正在测量…' : '麦克风回环测量'}
            </button>
            {micMsg && <span className="hint">{micMsg.ok ? `麦克风回环测得 ${micMsg.detail} ms` : micMsg.detail}</span>}
          </EditorRow>
        </Collapse>
      </Panel>
    </EditorForm>
  )
}
