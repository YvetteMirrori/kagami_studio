import { useState } from 'react'
import Metronome from './components/Metronome'

export default function App() {
  // 项目速度放在最上层：以后"把片段速度应用到项目"等功能也会改它
  const [projectTempo, setProjectTempo] = useState(120)

  return (
    <main className="app">
      <header className="app-header">
        <h1>Kagami Studio</h1>
        <p>主唱的音频工作台</p>
      </header>
      <Metronome tempo={projectTempo} onTempoChange={setProjectTempo} />
    </main>
  )
}
