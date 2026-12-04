import { useEffect, useMemo, useState } from 'react'
import { alignToAverage } from './audio/averageTempo'
import type { AudioClip } from './audio/clip'
import { engine, type PlayTrack } from './audio/engine'
import { hasChanges, mapTimes, renderFlex, timeMap, type FlexState } from './audio/flex'
import { defaultDb, faderToDb } from './audio/mixer'
import { defaultPattern, type Meter, type StepLevel } from './audio/metronome'
import type { BeatAnalysis } from './audio/tempo'
import type { Stem } from './audio/stems'
import { buildTrack, type TempoModel } from './audio/tempoModel'
import AudioClipPanel from './components/AudioClipPanel'
import Metronome from './components/Metronome'
import MixerPanel from './components/MixerPanel'
import StemSeparator from './components/StemSeparator'
import TempoAnalysisPanel from './components/TempoAnalysisPanel'
import TransportBar from './components/TransportBar'
import MascotBackground from './mascots/MascotBackground'
import ProjectMenu from './project/ProjectMenu'
import { importProject, type BeforeAverage, type ProjectState } from './project/projectFile'

/** 渲染好的 Flex 音频，以及它是按哪个 Flex 状态渲染的；有分轨时，每一轨也按同样的 Flex 渲染 */
interface Rendered {
  flex: FlexState
  buffer: AudioBuffer
  /** 按哪一组分轨渲染的（null 表示没渲染分轨） */
  stemSource: Stem[] | null
  stems: AudioBuffer[] | null
}

const BG_KEY = 'kagami.mascots'
/** 背景动效开关，记在本机；读不到存储（隐私模式等）时默认打开 */
function loadBgOn(): boolean {
  try {
    return localStorage.getItem(BG_KEY) !== 'off'
  } catch {
    return true
  }
}

const INITIAL_METER: Meter = { beatsPerBar: 4, beatUnit: 4, subdivision: 1 }

/** 只保留某几个键 */
const pick = <T,>(obj: Record<string, T>, keys: string[]) =>
  Object.fromEntries(Object.entries(obj).filter(([k]) => keys.includes(k)))

export default function App() {
  // 项目速度（固定或跟随片段）和拍号放在最上层：播放栏、节拍器、波形标尺都共用
  const [model, setModel] = useState<TempoModel>({ kind: 'fixed', bpm: 120 })
  const [meter, setMeter] = useState<Meter>(INITIAL_METER)
  // 节拍器步进图案：节拍器面板编辑，节拍器轨道的波形也按它画
  const [pattern, setPattern] = useState<StepLevel[]>(() => defaultPattern(INITIAL_METER))
  const [clip, setClip] = useState<AudioClip | null>(null)
  const [analysis, setAnalysis] = useState<BeatAnalysis | null>(null)
  // Flex：标记和改动属于当前片段；关掉 Flex 时播放原始音频，标记保留
  const [flexOn, setFlexOn] = useState(false)
  const [flex, setFlex] = useState<FlexState | null>(null)
  const [rendered, setRendered] = useState<Rendered | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [beforeAverage, setBeforeAverage] = useState<BeforeAverage | null>(null)
  // 分轨结果属于当前片段
  const [stems, setStems] = useState<Stem[] | null>(null)
  // 每条轨的开关和音量（dB）：click 是节拍器，mix 是主音轨，其余是分轨（vocals / drums / bass / other）
  const [trackOn, setTrackOn] = useState<Record<string, boolean>>({ click: true, mix: true })
  const [trackDb, setTrackDb] = useState<Record<string, number>>({})
  const [bgOn, setBgOn] = useState(loadBgOn)
  const toggleBg = () => {
    const next = !bgOn
    setBgOn(next)
    try {
      localStorage.setItem(BG_KEY, next ? 'on' : 'off')
    } catch {
      /* 存不了就只在这次生效 */
    }
  }

  const flexActive = !!clip && flexOn && hasChanges(flex)
  // 实际播放的音频：Flex 有改动并且渲染好了就用渲染结果（渲染新的期间先用上一版）
  const played = flexActive && rendered ? rendered : null
  const playBuffer = played?.buffer ?? clip?.buffer ?? null
  const rendering = flexActive && (rendered?.flex !== flex || rendered.stemSource !== stems)

  // Flex 改动后在后台渲染（稍等一下再开始，连续调整时不用每次都渲染）
  useEffect(() => {
    if (!clip || !flexActive || !flex) return
    let cancelled = false
    const timer = setTimeout(() => {
      const points = timeMap(flex, clip.buffer.duration)
      Promise.all([renderFlex(clip.buffer, points), ...(stems ?? []).map((s) => renderFlex(s.buffer, points))])
        .then(([buffer, ...stemBuffers]) => {
          if (cancelled) return
          setRendered({ flex, buffer, stemSource: stems, stems: stems ? stemBuffers : null })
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
  }, [clip, flex, flexActive, stems])

  // 正在用的分轨音频：Flex 时用渲染好的分轨（和主音轨用同一版 Flex）；还没按 Flex 渲染出分轨时是 null
  const stemBuffers = useMemo(() => {
    if (!stems) return null
    if (!flexActive) return stems.map((s) => s.buffer)
    return rendered?.stemSource === stems ? rendered.stems : null
  }, [stems, flexActive, rendered])

  // 要播放的音轨：主音轨 + 各分轨，一起挂在项目时钟上，用开关和音量决定听哪些
  const tracks = useMemo<PlayTrack[]>(() => {
    if (!playBuffer) return []
    const list: PlayTrack[] = [{ id: 'mix', buffer: playBuffer }]
    if (stems && stemBuffers) stems.forEach((s, i) => list.push({ id: s.id, buffer: stemBuffers[i] }))
    return list
  }, [playBuffer, stems, stemBuffers])

  // 分轨的波形：Flex 渲染好之前先显示原始分轨
  const stemLanes = useMemo(
    () => stems?.map((s, i) => ({ id: s.id, buffer: stemBuffers?.[i] ?? s.buffer })) ?? null,
    [stems, stemBuffers],
  )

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

  useEffect(() => engine.setPattern(pattern), [pattern])

  // 开关和音量交给播放引擎。分轨还没按 Flex 渲染好时只有主音轨在播：开着任何一条分轨就先播整段
  useEffect(() => {
    const anyStemOn = (stems ?? []).some((s) => trackOn[s.id])
    const stemsPlaying = tracks.length > 1
    for (const t of tracks) {
      const on = t.id === 'mix' ? trackOn.mix || (!stemsPlaying && anyStemOn) : !!trackOn[t.id]
      engine.setTrackLevel(t.id, on ? faderToDb(trackDb[t.id] ?? defaultDb(t.id)) : -Infinity)
    }
  }, [tracks, stems, trackOn, trackDb])

  useEffect(() => {
    engine.setClickEnabled(trackOn.click)
    engine.setClickVolume(faderToDb(trackDb.click ?? defaultDb('click')))
  }, [trackOn.click, trackDb.click])

  const toggleTrack = (id: string) => setTrackOn((t) => ({ ...t, [id]: !t[id] }))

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
    setTrackOn((t) => ({ click: t.click, mix: true }))
    setTrackDb((d) => pick(d, ['click', 'mix']))
    setModel((m) => (m.kind === 'track' ? { kind: 'fixed', bpm: Math.round(m.average) } : m))
    engine.seek(0)
  }

  /** 拍号被程序改掉时（应用速度、用平均速度替代、撤销），节拍器也要按新拍号重建步进图案 */
  const changeMeter = (next: Meter) => {
    const same = next.beatsPerBar === meter.beatsPerBar && next.beatUnit === meter.beatUnit && next.subdivision === meter.subdivision
    if (same) return
    const nextPattern = defaultPattern(next)
    setMeter(next)
    setPattern(nextPattern)
    engine.setMeter(next, nextPattern)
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

  /** 当前工程的全部状态（保存工程用） */
  const projectState = (): ProjectState => ({
    model,
    meter,
    pattern,
    clip,
    analysis,
    flexOn,
    flex,
    beforeAverage,
    stems,
    trackOn,
    trackDb,
  })

  /** 打开工程：整个替换当前工程 */
  const loadProject = (p: ProjectState) => {
    if (engine.playing) engine.pause()
    setClip(p.clip)
    setAnalysis(p.analysis)
    setFlexOn(p.flexOn)
    setFlex(p.flex)
    setRendered(null)
    setRenderError(null)
    setBeforeAverage(p.beforeAverage)
    setStems(p.stems)
    setTrackOn(p.trackOn)
    setTrackDb(p.trackDb)
    setMeter(p.meter)
    setPattern(p.pattern)
    engine.setMeter(p.meter, p.pattern)
    setModel(p.model)
    engine.seek(0)
  }

  const revertToFixed = () => {
    setModel((m) => (m.kind === 'track' ? { kind: 'fixed', bpm: Math.round(m.average * 10) / 10 } : m))
  }

  return (
    <>
      <MascotBackground on={bgOn} />
      <main className="app">
        <header className="app-header">
          <h1>Kagami Studio</h1>
          <p>主唱的音频工作台</p>
          <ProjectMenu getState={projectState} onLoad={loadProject} hasStems={!!stems?.length} />
          <button className="bg-toggle" onClick={toggleBg} aria-pressed={bgOn} title="背景里的小角色：播放时跟着拍子跳，点它们会跳一下">
            {bgOn ? '🦀 背景动效：开' : '背景动效：关'}
          </button>
        </header>
        <TransportBar
          model={model}
          meter={meter}
          clickOn={trackOn.click}
          onClickToggle={(on) => setTrackOn((t) => ({ ...t, click: on }))}
        />
        <div className="stack">
          <Metronome
            model={model}
            onTempoChange={(bpm) => setModel((m) => ({ kind: 'fixed', bpm, offset: m.kind === 'fixed' ? m.offset : undefined }))}
            meter={meter}
            onMeterChange={changeMeter}
            pattern={pattern}
            onPatternChange={setPattern}
          />
          <AudioClipPanel
            model={model}
            meter={meter}
            clip={clip}
            onClipChange={changeClip}
            onProjectFile={async (file) => loadProject(await importProject(file))}
            analysis={shownAnalysis}
            playBuffer={playBuffer}
            flexOn={flexOn}
            onFlexToggle={setFlexOn}
            flex={flex}
            onFlexChange={setFlex}
            flexRendering={rendering}
            flexError={renderError}
            pattern={pattern}
            trackOn={trackOn}
            onTrackToggle={toggleTrack}
            stemLanes={stemLanes}
          >
            {clip && (
              <StemSeparator
                clip={clip}
                stems={stems}
                onStems={(next) => {
                  // 分完轨默认听分轨：主音轨关掉，各分轨打开
                  setStems(next)
                  setTrackOn((t) => ({ ...t, mix: false, ...Object.fromEntries(next.map((s) => [s.id, true])) }))
                }}
                flexRendering={rendering && !!stems && !stemBuffers}
              />
            )}
          </AudioClipPanel>
          <MixerPanel
            clip={clip}
            stems={stems}
            tracks={tracks}
            flexActive={flexActive}
            trackOn={trackOn}
            onTrackOn={(patch) => setTrackOn((t) => ({ ...t, ...patch }))}
            trackDb={trackDb}
            onTrackDb={(id, db) => setTrackDb((d) => ({ ...d, [id]: db }))}
          />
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
    </>
  )
}
