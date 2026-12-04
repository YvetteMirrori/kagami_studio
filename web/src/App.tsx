import { useEffect, useMemo, useState } from 'react'
import type { AudioClip } from './audio/clip'
import { engine } from './audio/engine'
import { hasChanges, mapTimes, renderFlex, timeMap, type FlexState } from './audio/flex'
import { defaultPattern, type Meter } from './audio/metronome'
import type { BeatAnalysis } from './audio/tempo'
import { buildTrack, type TempoModel } from './audio/tempoModel'
import AudioClipPanel from './components/AudioClipPanel'
import Metronome from './components/Metronome'
import TempoAnalysisPanel from './components/TempoAnalysisPanel'
import TransportBar from './components/TransportBar'

/** 渲染好的 Flex 音频，以及它是按哪个 Flex 状态渲染的 */
interface Rendered {
  flex: FlexState
  buffer: AudioBuffer
}

export default function App() {
  // 项目速度（固定或跟随片段）和拍号放在最上层：播放栏、节拍器、波形标尺都共用
  const [model, setModel] = useState<TempoModel>({ kind: 'fixed', bpm: 120 })
  const [meter, setMeter] = useState<Meter>({ beatsPerBar: 4, beatUnit: 4, subdivision: 1 })
  const [clip, setClip] = useState<AudioClip | null>(null)
  const [analysis, setAnalysis] = useState<BeatAnalysis | null>(null)
  // Flex：标记和改动属于当前片段；关掉 Flex 时播放原始音频，标记保留
  const [flexOn, setFlexOn] = useState(false)
  const [flex, setFlex] = useState<FlexState | null>(null)
  const [rendered, setRendered] = useState<Rendered | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)

  const flexActive = !!clip && flexOn && hasChanges(flex)
  // 实际播放的音频：Flex 有改动并且渲染好了就用渲染结果（渲染新的期间先用上一版）
  const played = flexActive && rendered ? rendered : null
  const playBuffer = played?.buffer ?? clip?.buffer ?? null
  const rendering = flexActive && rendered?.flex !== flex

  // Flex 改动后在后台渲染（稍等一下再开始，连续调整时不用每次都渲染）
  useEffect(() => {
    if (!clip || !flexActive || !flex) return
    let cancelled = false
    const timer = setTimeout(() => {
      renderFlex(clip.buffer, timeMap(flex, clip.buffer.duration))
        .then((buffer) => {
          if (cancelled) return
          setRendered({ flex, buffer })
          setRenderError(null)
        })
        .catch((e: Error) => {
          if (!cancelled) setRenderError(`Flex 渲染失败：${e.message}`)
        })
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [clip, flex, flexActive])

  // 拍点分析是在原始音频上做的；Flex 之后按时间映射挪到新位置，波形、速度曲线、应用速度都用挪过的
  const shownAnalysis = useMemo(() => {
    if (!analysis || !clip || !played) return analysis
    const points = timeMap(played.flex, clip.buffer.duration)
    return { ...analysis, beats: mapTimes(analysis.beats, points), downbeats: mapTimes(analysis.downbeats, points) }
  }, [analysis, clip, played])

  useEffect(() => engine.setModel(model), [model])

  useEffect(() => {
    engine.setClip(playBuffer)
  }, [playBuffer])

  /** 速度轨道和 Flex 只属于当前片段：换片段时，项目速度换回固定（用之前的平均速度），Flex 清空 */
  const changeClip = (next: AudioClip | null) => {
    setClip(next)
    setAnalysis(null)
    setFlexOn(false)
    setFlex(null)
    setRendered(null)
    setRenderError(null)
    setModel((m) => (m.kind === 'track' ? { kind: 'fixed', bpm: Math.round(m.average) } : m))
    engine.seek(0)
  }

  const applyClipTempo = (factor: number) => {
    if (!shownAnalysis || !clip) return
    const built = buildTrack(shownAnalysis, factor, clip.name)
    if (!built) return
    if (built.beatsPerBar && built.beatsPerBar !== meter.beatsPerBar) {
      const next = { ...meter, beatsPerBar: built.beatsPerBar }
      setMeter(next)
      engine.setMeter(next, defaultPattern(next)) // 节拍器面板也会按新拍号重建步进图案
    }
    setModel(built.model)
  }

  const revertToFixed = () => {
    setModel((m) => (m.kind === 'track' ? { kind: 'fixed', bpm: Math.round(m.average * 10) / 10 } : m))
  }

  return (
    <main className="app">
      <header className="app-header">
        <h1>Kagami Studio</h1>
        <p>主唱的音频工作台</p>
      </header>
      <TransportBar model={model} meter={meter} />
      <div className="stack">
        <Metronome
          model={model}
          onTempoChange={(bpm) => setModel({ kind: 'fixed', bpm })}
          meter={meter}
          onMeterChange={setMeter}
        />
        <AudioClipPanel
          model={model}
          meter={meter}
          clip={clip}
          onClipChange={changeClip}
          analysis={shownAnalysis}
          playBuffer={playBuffer}
          flexOn={flexOn}
          onFlexToggle={setFlexOn}
          flex={flex}
          onFlexChange={setFlex}
          flexRendering={rendering}
          flexError={renderError}
        />
        <TempoAnalysisPanel
          clip={clip}
          analysis={shownAnalysis}
          onAnalysis={setAnalysis}
          onSeek={(t) => engine.seek(t)}
          onApply={applyClipTempo}
          applied={model.kind === 'track' && clip !== null && model.source === clip.name}
          onRevert={revertToFixed}
        />
      </div>
    </main>
  )
}
