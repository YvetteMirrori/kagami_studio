import { useEffect, useState } from 'react'
import type { AudioClip } from './audio/clip'
import { engine } from './audio/engine'
import { defaultPattern, type Meter } from './audio/metronome'
import type { BeatAnalysis } from './audio/tempo'
import { buildTrack, type TempoModel } from './audio/tempoModel'
import AudioClipPanel from './components/AudioClipPanel'
import Metronome from './components/Metronome'
import TempoAnalysisPanel from './components/TempoAnalysisPanel'
import TransportBar from './components/TransportBar'

export default function App() {
  // 项目速度（固定或跟随片段）和拍号放在最上层：播放栏、节拍器、波形标尺都共用
  const [model, setModel] = useState<TempoModel>({ kind: 'fixed', bpm: 120 })
  const [meter, setMeter] = useState<Meter>({ beatsPerBar: 4, beatUnit: 4, subdivision: 1 })
  const [clip, setClip] = useState<AudioClip | null>(null)
  const [analysis, setAnalysis] = useState<BeatAnalysis | null>(null)

  useEffect(() => engine.setModel(model), [model])

  useEffect(() => {
    engine.setClip(clip?.buffer ?? null)
  }, [clip])

  /** 速度轨道只属于当前片段：换片段时，项目速度换回固定（用之前的平均速度） */
  const changeClip = (next: AudioClip | null) => {
    setClip(next)
    setAnalysis(null)
    setModel((m) => (m.kind === 'track' ? { kind: 'fixed', bpm: Math.round(m.average) } : m))
    engine.seek(0)
  }

  const applyClipTempo = (factor: number) => {
    if (!analysis || !clip) return
    const built = buildTrack(analysis, factor, clip.name)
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
        <AudioClipPanel model={model} meter={meter} clip={clip} onClipChange={changeClip} analysis={analysis} />
        <TempoAnalysisPanel
          clip={clip}
          analysis={analysis}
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
