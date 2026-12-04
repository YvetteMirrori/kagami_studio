import { useEffect, useMemo, useState } from 'react'
import { alignToAverage } from './audio/averageTempo'
import type { AudioClip } from './audio/clip'
import { engine, type PlayTrack } from './audio/engine'
import { hasChanges, mapTimes, renderFlex, timeMap, type FlexState } from './audio/flex'
import { defaultPattern, type Meter } from './audio/metronome'
import type { BeatAnalysis } from './audio/tempo'
import type { Stem } from './audio/stems'
import { buildTrack, type TempoModel } from './audio/tempoModel'
import AudioClipPanel from './components/AudioClipPanel'
import Metronome from './components/Metronome'
import StemsPanel from './components/StemsPanel'
import TempoAnalysisPanel from './components/TempoAnalysisPanel'
import TransportBar from './components/TransportBar'

/** 用平均速度替代之前的状态，撤销时恢复；applied 是替代时设的项目速度 */
interface BeforeAverage {
  model: TempoModel
  meter: Meter
  flex: FlexState | null
  flexOn: boolean
  applied: TempoModel
}

/** 渲染好的 Flex 音频，以及它是按哪个 Flex 状态渲染的；用分轨播放时，每一轨也按同样的 Flex 渲染 */
interface Rendered {
  flex: FlexState
  buffer: AudioBuffer
  /** 按哪一组分轨渲染的（null 表示没渲染分轨） */
  stemSource: Stem[] | null
  stems: AudioBuffer[] | null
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
  const [beforeAverage, setBeforeAverage] = useState<BeforeAverage | null>(null)
  // 分轨结果属于当前片段；stemsOn 时用分轨播放（可以单独调每一轨），否则播放原始片段
  const [stems, setStems] = useState<Stem[] | null>(null)
  const [stemsOn, setStemsOn] = useState(false)
  const playStems = stemsOn && stems ? stems : null

  const flexActive = !!clip && flexOn && hasChanges(flex)
  // 实际播放的音频：Flex 有改动并且渲染好了就用渲染结果（渲染新的期间先用上一版）
  const played = flexActive && rendered ? rendered : null
  const playBuffer = played?.buffer ?? clip?.buffer ?? null
  const rendering = flexActive && (rendered?.flex !== flex || rendered.stemSource !== playStems)

  // Flex 改动后在后台渲染（稍等一下再开始，连续调整时不用每次都渲染）
  useEffect(() => {
    if (!clip || !flexActive || !flex) return
    let cancelled = false
    const timer = setTimeout(() => {
      const points = timeMap(flex, clip.buffer.duration)
      Promise.all([renderFlex(clip.buffer, points), ...(playStems ?? []).map((s) => renderFlex(s.buffer, points))])
        .then(([buffer, ...stemBuffers]) => {
          if (cancelled) return
          setRendered({ flex, buffer, stemSource: playStems, stems: playStems ? stemBuffers : null })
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
  }, [clip, flex, flexActive, playStems])

  // 要播放的音轨：分轨（Flex 时用渲染好的分轨）或者整段；分轨还没按当前 Flex 渲染好时先播整段
  const tracks = useMemo<PlayTrack[]>(() => {
    if (!playBuffer) return []
    if (playStems) {
      const buffers = !flexActive
        ? playStems.map((s) => s.buffer)
        : rendered?.stemSource === playStems
          ? rendered.stems
          : null
      if (buffers) return playStems.map((s, i) => ({ id: s.id, buffer: buffers[i] }))
    }
    return [{ id: 'mix', buffer: playBuffer }]
  }, [playBuffer, playStems, flexActive, rendered])

  // 拍点分析是在原始音频上做的；Flex 之后按时间映射挪到新位置，波形、速度曲线、应用速度都用挪过的
  const shownAnalysis = useMemo(() => {
    if (!analysis || !clip || !played) return analysis
    const points = timeMap(played.flex, clip.buffer.duration)
    return { ...analysis, beats: mapTimes(analysis.beats, points), downbeats: mapTimes(analysis.downbeats, points) }
  }, [analysis, clip, played])

  useEffect(() => engine.setModel(model), [model])

  useEffect(() => {
    engine.setTracks(tracks)
  }, [tracks])

  /** 速度轨道和 Flex 只属于当前片段：换片段时，项目速度换回固定（用之前的平均速度），Flex 清空 */
  const changeClip = (next: AudioClip | null) => {
    setClip(next)
    setAnalysis(null)
    setFlexOn(false)
    setFlex(null)
    setRendered(null)
    setRenderError(null)
    setBeforeAverage(null)
    setStems(null)
    setStemsOn(false)
    setModel((m) => (m.kind === 'track' ? { kind: 'fixed', bpm: Math.round(m.average) } : m))
    engine.seek(0)
  }

  /** 拍号被程序改掉时（应用速度、用平均速度替代、撤销），节拍器也要按新拍号重建步进图案 */
  const changeMeter = (next: Meter) => {
    const same = next.beatsPerBar === meter.beatsPerBar && next.beatUnit === meter.beatUnit && next.subdivision === meter.subdivision
    if (same) return
    setMeter(next)
    engine.setMeter(next, defaultPattern(next)) // 节拍器面板也会按新拍号重建步进图案
  }

  const applyClipTempo = (factor: number) => {
    if (!shownAnalysis || !clip) return
    const built = buildTrack(shownAnalysis, factor, clip.name)
    if (!built) return
    if (built.beatsPerBar) changeMeter({ ...meter, beatsPerBar: built.beatsPerBar })
    setModel(built.model)
  }

  /** 用平均速度替代：项目速度固定为平均速度，片段的每一拍用 Flex 对齐到这个网格 */
  const replaceWithAverage = (factor: number, round: boolean) => {
    if (!analysis || !clip) return
    const result = alignToAverage(analysis, factor, meter, clip.buffer.duration, round)
    if (!result) return
    // 连续替代多次时，撤销回到第一次替代之前
    if (!beforeAverage) setBeforeAverage({ model, meter, flex, flexOn, applied: result.model })
    else setBeforeAverage({ ...beforeAverage, applied: result.model })
    if (result.beatsPerBar) changeMeter({ ...meter, beatsPerBar: result.beatsPerBar })
    setModel(result.model)
    setFlex(result.flex)
    setFlexOn(true)
  }

  const undoAverage = () => {
    if (!beforeAverage) return
    changeMeter(beforeAverage.meter)
    setModel(beforeAverage.model)
    setFlex(beforeAverage.flex)
    setFlexOn(beforeAverage.flexOn)
    setBeforeAverage(null)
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
          onTempoChange={(bpm) => setModel((m) => ({ kind: 'fixed', bpm, offset: m.kind === 'fixed' ? m.offset : undefined }))}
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
        {clip && (
          <StemsPanel
            clip={clip}
            stems={stems}
            onStems={(next) => {
              setStems(next)
              setStemsOn(true)
            }}
            on={stemsOn}
            onToggle={setStemsOn}
            tracks={tracks}
            flexActive={flexActive}
            flexRendering={rendering}
          />
        )}
        <TempoAnalysisPanel
          clip={clip}
          analysis={shownAnalysis}
          onAnalysis={setAnalysis}
          onSeek={(t) => engine.seek(t)}
          onApply={applyClipTempo}
          applied={model.kind === 'track' && clip !== null && model.source === clip.name}
          onRevert={revertToFixed}
          onReplaceAverage={replaceWithAverage}
          averageApplied={beforeAverage !== null && model === beforeAverage.applied ? beforeAverage.applied : null}
          onUndoAverage={undoAverage}
          meter={meter}
        />
      </div>
    </main>
  )
}
