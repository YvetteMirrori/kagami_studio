import { useState } from 'react'
import type { AudioClip } from './audio/clip'
import type { Meter } from './audio/metronome'
import type { BeatAnalysis } from './audio/tempo'
import AudioClipPanel from './components/AudioClipPanel'
import Metronome from './components/Metronome'
import TempoAnalysisPanel from './components/TempoAnalysisPanel'

export default function App() {
  // 项目速度和拍号放在最上层：节拍器、波形小节线、以后的"把片段速度应用到项目"都共用它们
  const [projectTempo, setProjectTempo] = useState(120)
  const [meter, setMeter] = useState<Meter>({ beatsPerBar: 4, beatUnit: 4, subdivision: 1 })
  const [clip, setClip] = useState<AudioClip | null>(null)
  const [analysis, setAnalysis] = useState<BeatAnalysis | null>(null)
  const [seekRequest, setSeekRequest] = useState<{ time: number; n: number } | null>(null)

  const changeClip = (next: AudioClip | null) => {
    setClip(next)
    setAnalysis(null) // 分析结果属于旧片段
  }

  return (
    <main className="app">
      <header className="app-header">
        <h1>Kagami Studio</h1>
        <p>主唱的音频工作台</p>
      </header>
      <div className="stack">
        <Metronome tempo={projectTempo} onTempoChange={setProjectTempo} meter={meter} onMeterChange={setMeter} />
        <AudioClipPanel
          tempo={projectTempo}
          meter={meter}
          clip={clip}
          onClipChange={changeClip}
          analysis={analysis}
          seekRequest={seekRequest}
        />
        <TempoAnalysisPanel
          clip={clip}
          analysis={analysis}
          onAnalysis={setAnalysis}
          onSeek={(time) => setSeekRequest((prev) => ({ time, n: (prev?.n ?? 0) + 1 }))}
        />
      </div>
    </main>
  )
}
