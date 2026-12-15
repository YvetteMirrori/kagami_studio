import { useEffect, useRef } from 'react'
import { downloadBlob } from '../../audio/clip'
import { engine } from '../../audio/engine'
import { MAX_DB, MIN_DB } from '../../audio/mixer'
import { bounce } from '../../daw/bounce'
import { projectEnd } from '../../daw/regions'
import { useSession } from '../../daw/sessionContext'
import { EmptyState } from '../controls'

/** 调音台：每条轨一条通道（声像、推子、电平表、静音 / 独奏、导出），加节拍器和主通道 */
export default function Mixer() {
  const s = useSession()
  const { doc } = s
  const meters = useRef(new Map<string, HTMLDivElement>())

  // 电平表：每帧读引擎的电平
  useEffect(() => {
    let raf = 0
    const peaks = new Map<string, number>()
    const tick = () => {
      const levels = engine.levels()
      for (const [id, el] of meters.current) {
        const db = levels[id] ?? -Infinity
        const pct = db === -Infinity ? 0 : Math.max(0, Math.min(1, (db + 60) / 66))
        const peak = Math.max(pct, (peaks.get(id) ?? 0) - 0.008)
        peaks.set(id, peak)
        el.style.setProperty('--level', String(pct))
        el.style.setProperty('--peak', String(peak))
        el.classList.toggle('clip', db > -0.5)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  const meterRef = (id: string) => (el: HTMLDivElement | null) => {
    if (el) meters.current.set(id, el)
    else meters.current.delete(id)
  }

  return (
    <div className="mixer">
      <Strip
        name="节拍器"
        color="#8d8f97"
        volume={doc.click.volume}
        onVolume={(v) => s.dispatch({ type: 'patch', patch: { click: { ...doc.click, volume: v } }, coalesce: 'click-vol' })}
        mute={doc.click.mute}
        onMute={() => s.dispatch({ type: 'patch', patch: { click: { ...doc.click, mute: !doc.click.mute } } })}
        defaultVolume={-6}
      />
      <div className="mixer-sep" />
      {doc.tracks.map((t) => (
        <Strip
          key={t.id}
          name={t.name}
          color={t.color}
          current={s.ui.currentTrack === t.id}
          onSelect={() => s.setUi({ currentTrack: t.id })}
          volume={t.volume}
          onVolume={(v) => s.dispatch({ type: 'track', id: t.id, patch: { volume: v }, coalesce: `vol-${t.id}` })}
          pan={t.pan}
          onPan={(p) => s.dispatch({ type: 'track', id: t.id, patch: { pan: p }, coalesce: `pan-${t.id}` })}
          mute={t.mute}
          onMute={() => s.dispatch({ type: 'track', id: t.id, patch: { mute: !t.mute } })}
          solo={t.solo}
          onSolo={() => s.dispatch({ type: 'track', id: t.id, patch: { solo: !t.solo } })}
          meterRef={meterRef(t.id)}
          onExport={() =>
            void bounce(s, 0, projectEnd(s.ctx), t.id).then((blob) => downloadBlob(blob, `${t.name}.wav`))
          }
        />
      ))}
      {doc.tracks.length === 0 && <EmptyState variant="mixer">导入音频后，每条轨会在此处显示一条通道</EmptyState>}
      <div className="mixer-sep" />
      <Strip
        name="主输出"
        color="#dcdde1"
        master
        volume={doc.master.volume}
        onVolume={(v) => s.dispatch({ type: 'patch', patch: { master: { volume: v } }, coalesce: 'master-vol' })}
        meterRef={meterRef('master')}
      />
    </div>
  )
}

interface StripProps {
  name: string
  color: string
  volume: number
  onVolume: (v: number) => void
  defaultVolume?: number
  pan?: number
  onPan?: (p: number) => void
  mute?: boolean
  onMute?: () => void
  solo?: boolean
  onSolo?: () => void
  meterRef?: (el: HTMLDivElement | null) => void
  onExport?: () => void
  current?: boolean
  onSelect?: () => void
  master?: boolean
}

function Strip(p: StripProps) {
  const db = p.volume <= MIN_DB ? '-∞' : `${p.volume > 0 ? '+' : ''}${p.volume.toFixed(1)}`
  return (
    <div className={`strip ${p.current ? 'current' : ''} ${p.master ? 'master' : ''}`} onPointerDown={p.onSelect}>
      <div className="strip-pan">
        {p.onPan ? (
          <input
            type="range"
            min={-1}
            max={1}
            step={0.02}
            value={p.pan ?? 0}
            aria-label={`${p.name} 声像`}
            title={`声像 ${panLabel(p.pan ?? 0)}（双击居中）`}
            onChange={(e) => p.onPan!(Number(e.target.value))}
            onDoubleClick={() => p.onPan!(0)}
          />
        ) : (
          <span className="muted">—</span>
        )}
        {p.onPan && <span className="strip-small">{panLabel(p.pan ?? 0)}</span>}
      </div>
      <div className="strip-fader">
        <input
          type="range"
          className="vfader"
          min={MIN_DB}
          max={MAX_DB}
          step={0.5}
          value={p.volume}
          aria-label={`${p.name}音量`}
          title={`${p.name}音量（双击回到 ${p.defaultVolume ?? 0} dB）`}
          onChange={(e) => p.onVolume(Number(e.target.value))}
          onDoubleClick={() => p.onVolume(p.defaultVolume ?? 0)}
        />
        {p.meterRef && (
          <div className="meter" ref={p.meterRef}>
            <span className="meter-fill" />
            <span className="meter-peak" />
          </div>
        )}
      </div>
      <span className="strip-db mono">{db}</span>
      <div className="strip-buttons">
        {p.onMute && (
          <button className={`ms ${p.mute ? 'mute-on' : ''}`} aria-pressed={!!p.mute} aria-label={`静音 ${p.name}`} onClick={p.onMute}>
            M
          </button>
        )}
        {p.onSolo && (
          <button className={`ms ${p.solo ? 'solo-on' : ''}`} aria-pressed={!!p.solo} aria-label={`独奏 ${p.name}`} onClick={p.onSolo}>
            S
          </button>
        )}
      </div>
      {p.onExport && (
        <button className="strip-export" title="导出这一轨（Flex 之后的，16 位 WAV）" onClick={p.onExport}>
          导出
        </button>
      )}
      <span className="strip-name" style={{ borderTopColor: p.color }} title={p.name}>
        {p.name}
      </span>
    </div>
  )
}

const panLabel = (p: number) => (Math.abs(p) < 0.01 ? 'C' : p < 0 ? `L${Math.round(-p * 100)}` : `R${Math.round(p * 100)}`)
