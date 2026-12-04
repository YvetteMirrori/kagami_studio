import { useEffect, useState } from 'react'
import { formatClock } from '../audio/clip'
import { engine, usePlayhead, usePlaying } from '../audio/engine'
import type { Meter } from '../audio/metronome'
import { formatBarsBeats, tempoAt, type TempoModel } from '../audio/tempoModel'
import './TransportBar.css'

interface Props {
  model: TempoModel
  meter: Meter
}

/** 页面顶部的播放栏：片段和节拍器一起开始 / 停止 */
export default function TransportBar({ model, meter }: Props) {
  const playing = usePlaying()
  const seconds = usePlayhead()
  const [clickOn, setClickOn] = useState(true)

  useEffect(() => {
    engine.setClickEnabled(clickOn)
  }, [clickOn])

  // 空格键开始/停止（输入框里打字时不触发）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      const target = e.target as HTMLElement
      if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(target.tagName)) return
      e.preventDefault()
      void engine.toggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const bpm = tempoAt(model, meter, seconds)

  return (
    <div className="transport" role="toolbar" aria-label="播放栏">
      <button className={`transport-play ${playing ? 'is-playing' : ''}`} onClick={() => void engine.toggle()}>
        {playing ? '❚❚ 暂停' : '▶ 播放'}
      </button>
      <button onClick={() => engine.seek(0)} aria-label="回到开头" title="回到开头">
        ⏮
      </button>
      <div className="readout">
        <span className="bars" title="小节.拍">
          {formatBarsBeats(model, meter, seconds)}
        </span>
        <span className="clock" title="分:秒">
          {formatClock(seconds)}
        </span>
      </div>
      <div className="readout">
        <span className="bars" title="当前速度">
          {bpm.toFixed(1)}
        </span>
        <span className="clock">{model.kind === 'track' ? 'BPM · 跟随片段' : 'BPM'}</span>
      </div>
      <div className="readout">
        <span className="bars">
          {meter.beatsPerBar}/{meter.beatUnit}
        </span>
        <span className="clock">拍号</span>
      </div>
      <label className="click-toggle">
        <input type="checkbox" checked={clickOn} onChange={(e) => setClickOn(e.target.checked)} />
        节拍器
      </label>
      <span className="hint transport-hint">空格键开始 / 停止</span>
    </div>
  )
}
