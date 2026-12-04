import { useState } from 'react'
import { engine } from '../../audio/engine'
import { clampBpm } from '../../audio/metronome'
import { averageBpm as detectedAverage } from '../../audio/tempo'
import { buildTrack } from '../../audio/tempoModel'
import { barAtBeat, beatOf } from '../../daw/grid'
import {
  alignToGrid,
  analyzeTempo,
  applyDetectedTempo,
  averageBpm,
  currentGroup,
  removeMeterAt,
  scaleTempo,
  setDownbeatAt,
  setMeterAt,
  setTempo,
  shiftGrid,
  toFixedTempo,
  toTempoTrack,
} from '../../daw/ops'
import { useSession } from '../../daw/sessionContext'
import { run } from '../tasks'

const FACTORS = [
  { value: 0.5, label: '÷2' },
  { value: 1, label: '原速' },
  { value: 2, label: '×2' },
]

/** 速度与拍子：自动识别 + 手动调整（BPM、×2 / ÷2、挪网格、设小节首拍、拍号和拍号变化） */
export default function TempoEditor() {
  const s = useSession()
  const { doc } = s
  const g = currentGroup(s)
  const [factor, setFactor] = useState(1)
  const [round, setRound] = useState(true)
  const [bpmDraft, setBpmDraft] = useState<string | null>(null)
  const [newMeter, setNewMeter] = useState({ bar: '', beats: '3' })
  const a = g?.analysis ?? null
  const detected = a ? detectedAverage(a.beats, factor) : null
  const built = a ? buildTrack(a, factor, '') : null
  const meterGuess = built?.beatsPerBar ?? null
  const isTrack = doc.tempo.kind === 'track'

  const commitBpm = () => {
    if (bpmDraft === null) return
    const v = Number(bpmDraft)
    setBpmDraft(null)
    if (!Number.isFinite(v) || !bpmDraft.trim()) return
    const bpm = clampBpm(v)
    setTempo(s, doc.tempo.kind === 'fixed' ? { ...doc.tempo, bpm } : { kind: 'fixed', bpm, offset: doc.tempo.beats[doc.tempo.anchor] })
  }

  const playheadBar = Math.max(0, barAtBeat(doc.meters, beatOf(doc, engine.seconds)).bar)

  return (
    <div className="editor-form columns">
      <section className="ed-section">
        <h3>速度识别{g && <span className="accent-text">：{g.name}</span>}</h3>
        <div className="ed-row">
          <button disabled={!g} onClick={() => g && void run(s, () => analyzeTempo(s, g))}>
            {a ? '重新识别' : '识别速度（Beat This!）'}
          </button>
          {a && (
            <span className="muted">
              {a.beats.length} 拍 · {a.device === 'cuda' ? '显卡' : 'CPU'} {a.elapsed.toFixed(1)} 秒
            </span>
          )}
        </div>
        {a && (
          <>
            <div className="stats">
              <div>
                <span className="stat-label">平均速度</span>
                <span className="stat-value">{detected?.toFixed(1) ?? '—'}</span>
              </div>
              <div>
                <span className="stat-label">估计拍号</span>
                <span className="stat-value">{meterGuess ? `${meterGuess}/${doc.beatUnit}` : '—'}</span>
              </div>
            </div>
            <div className="ed-row">
              <span className="label">速度倍数</span>
              <span className="seg">
                {FACTORS.map((f) => (
                  <button key={f.value} className={factor === f.value ? 'on' : ''} onClick={() => setFactor(f.value)}>
                    {f.label}
                  </button>
                ))}
              </span>
              <span className="hint">模型偶尔把速度听成一半或两倍，用这个修正</span>
            </div>
            <div className="ed-row">
              <button className="primary" onClick={() => g && applyDetectedTempo(s, g, factor)}>
                应用为速度轨道（跟随这首歌）
              </button>
            </div>
            <div className="ed-row">
              <button className="primary" onClick={() => g && alignToGrid(s, g, factor, round)}>
                用平均速度对齐（{detected ? (round ? Math.round(detected) : detected.toFixed(1)) : '—'} BPM）
              </button>
              <label>
                <input type="checkbox" checked={round} onChange={(e) => setRound(e.target.checked)} />
                取整
              </label>
            </div>
            <p className="hint">「对齐」会把歌的每一拍用 Flex 拉到固定网格上，并跟随项目速度：之后改 BPM，整首歌跟着变速。</p>
          </>
        )}
      </section>

      <section className="ed-section">
        <h3>项目速度（手动）</h3>
        <div className="ed-row">
          <span className="label">{isTrack ? '速度轨道（可变）' : '固定速度'}</span>
          {bpmDraft !== null ? (
            <input
              type="number"
              autoFocus
              value={bpmDraft}
              aria-label="BPM"
              onChange={(e) => setBpmDraft(e.target.value)}
              onBlur={commitBpm}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitBpm()
                if (e.key === 'Escape') setBpmDraft(null)
                e.stopPropagation()
              }}
            />
          ) : (
            <button className="value-btn mono" title="点一下修改" onClick={() => setBpmDraft(String(Math.round(averageBpm(doc) * 100) / 100))}>
              {averageBpm(doc).toFixed(2)} BPM{isTrack ? '（平均）' : ''}
            </button>
          )}
        </div>
        <div className="ed-row">
          <button onClick={() => scaleTempo(s, 2)} title="速度翻倍：每拍变成两拍">
            速度 ×2
          </button>
          <button onClick={() => scaleTempo(s, 0.5)} title="速度减半：两拍并成一拍">
            速度 ÷2
          </button>
          <button onClick={() => shiftGrid(s, -1)} title="小节线整体往前挪一拍（第 1 拍提前）">
            ← 网格挪 1 拍
          </button>
          <button onClick={() => shiftGrid(s, 1)} title="小节线整体往后挪一拍">
            网格挪 1 拍 →
          </button>
        </div>
        <div className="ed-row">
          <button onClick={() => setDownbeatAt(s, engine.seconds)} title="播放头附近的那一拍当成小节的第 1 拍（重拍）">
            把播放头处设为小节首拍
          </button>
          {isTrack ? (
            <button onClick={() => toFixedTempo(s, true)}>转为固定速度（平均，取整）</button>
          ) : (
            <button onClick={() => toTempoTrack(s)} title="转成速度轨道后，可以在编排区的速度轨上一拍一拍地拖">
              转为速度轨道（逐拍调整）
            </button>
          )}
        </div>
        <p className="hint">
          {isTrack
            ? '速度轨上：拖白色竖线微调某一拍，双击加一拍，按住 Option / Alt 点拍点删掉。'
            : '速度轨上上下拖动也能改速度。要逐拍调整（歌曲本身忽快忽慢），先转为速度轨道。'}
          这些操作都能 ⌘Z 撤销；没开「跟随速度」的音频保持原位，只是网格变了。
        </p>
      </section>

      <section className="ed-section">
        <h3>拍号</h3>
        <div className="ed-row">
          <span className="label">基本拍号</span>
          <select
            value={doc.meters[0].beatsPerBar}
            aria-label="每小节几拍"
            onChange={(e) => setMeterAt(s, 0, Number(e.target.value))}
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          /
          <select
            value={doc.beatUnit}
            aria-label="以几分音符为一拍"
            onChange={(e) => setTempo(s, doc.tempo, undefined, Number(e.target.value))}
          >
            {[2, 4, 8, 16].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="meter-list">
          {doc.meters.slice(1).map((m) => (
            <div className="ed-row" key={m.bar}>
              <span className="mono">第 {m.bar + 1} 小节起</span>
              <select value={m.beatsPerBar} aria-label={`第 ${m.bar + 1} 小节的拍数`} onChange={(e) => setMeterAt(s, m.bar, Number(e.target.value))}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}/{doc.beatUnit}
                  </option>
                ))}
              </select>
              <button onClick={() => removeMeterAt(s, m.bar)}>删除</button>
            </div>
          ))}
        </div>
        <form
          className="ed-row"
          onSubmit={(e) => {
            e.preventDefault()
            const bar = Math.round(Number(newMeter.bar || playheadBar + 1)) - 1
            const n = Math.round(Number(newMeter.beats))
            if (bar >= 1 && n >= 1 && n <= 16) setMeterAt(s, bar, n)
            setNewMeter({ ...newMeter, bar: '' })
          }}
        >
          <span>从第</span>
          <input
            type="number"
            min={2}
            placeholder={String(playheadBar + 1)}
            value={newMeter.bar}
            aria-label="从第几小节"
            onChange={(e) => setNewMeter({ ...newMeter, bar: e.target.value })}
          />
          <span>小节起换成</span>
          <input type="number" min={1} max={16} value={newMeter.beats} aria-label="每小节几拍" onChange={(e) => setNewMeter({ ...newMeter, beats: e.target.value })} />
          <span>/{doc.beatUnit}</span>
          <button type="submit">添加拍号变化</button>
        </form>
        <p className="hint">也可以在编排区的拍号轨上双击某个小节来改。拍号只改变小节线，不移动音频。</p>
      </section>
    </div>
  )
}
