import { useState } from 'react'
import { engine } from '../../audio/engine'
import { clampBpm } from '../../audio/metronome'
import { buildTempo, suggestTempoFactor, suggestTempoMode, type TempoMode } from '../../audio/tempoModel'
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
  setBpm,
  setTempo,
  shiftGrid,
  toFixedTempo,
  toTempoTrack,
} from '../../daw/ops'
import { useSession } from '../../daw/sessionContext'
import { EditorForm, EditorRow, Panel, Stat, StatGrid } from '../controls'
import { useKeyPlatform } from '../keys'
import { run } from '../tasks'

const FACTORS = [
  { value: 0.5, label: '÷2' },
  { value: 1, label: '原速' },
  { value: 2, label: '×2' },
]

/** 速度与拍子：自动识别 + 手动调整（BPM、×2 / ÷2、挪网格、设小节首拍、拍号和拍号变化） */
export default function TempoEditor() {
  // 订阅快捷键平台设置：变更时重渲染，sc() 的文案才会跟着更新
  useKeyPlatform()
  const s = useSession()
  const { doc } = s
  const g = currentGroup(s)
  const [round, setRound] = useState(true)
  const [bpmDraft, setBpmDraft] = useState<string | null>(null)
  const [newMeter, setNewMeter] = useState({ bar: '', beats: '3' })
  const a = g?.analysis ?? null
  /** 用户点过 原速 / ÷2 / ×2 后记下来（连同当时的分析结果）；重新识别后自动回到建议值 */
  const [factorPick, setFactorPick] = useState<{ analysis: typeof a; value: number } | null>(null)
  /** 用户点过 恒速 / 跟随拍点 后记下来；没点过时按识别结果自动选 */
  const [modePick, setModePick] = useState<{ analysis: typeof a; value: TempoMode } | null>(null)
  const factor = factorPick && factorPick.analysis === a ? factorPick.value : a ? suggestTempoFactor(a) : 1
  const mode: TempoMode = modePick && modePick.analysis === a ? modePick.value : a ? suggestTempoMode(a, factor) : 'constant'
  const built = a ? buildTempo(a, factor, '', { beatUnit: doc.beatUnit, mode }) : null
  // 和实际应用后的速度用同一份结果（恒速 BPM 或速度轨道平均值）
  const detected = built ? (built.model.kind === 'fixed' ? built.model.bpm : (built.model.average * 4) / doc.beatUnit) : null
  const meterGuess = built?.beatsPerBar ?? null
  const isTrack = doc.tempo.kind === 'track'

  const commitBpm = () => {
    if (bpmDraft === null) return
    const v = Number(bpmDraft)
    setBpmDraft(null)
    if (!Number.isFinite(v) || !bpmDraft.trim()) return
    setBpm(s, clampBpm(v))
  }

  const playheadBar = Math.max(0, barAtBeat(doc.meters, beatOf(doc, engine.seconds)).bar)

  return (
    <EditorForm columns>
      <Panel title={<>速度识别{g && <span className="accent-text">：{g.name}</span>}</>} helpId="tempo.detect">
        <EditorRow>
          <button disabled={!g} onClick={() => g && void run(s, () => analyzeTempo(s, g))}>
            {a ? '重新识别' : '识别速度（Beat This!）'}
          </button>
          {a && (
            <span className="muted">
              {a.beats.length} 拍 · {a.device === 'cuda' ? '显卡' : 'CPU'} {a.elapsed.toFixed(1)} 秒
            </span>
          )}
        </EditorRow>
        {a && (
          <>
            <StatGrid>
              <Stat label="平均速度" value={detected?.toFixed(1) ?? '—'} />
              <Stat label="估计拍号" value={meterGuess ? `${meterGuess}/${doc.beatUnit}` : '—'} />
            </StatGrid>
            <EditorRow>
              <span className="label">速度模式</span>
              <span className="seg">
                <button className={mode === 'constant' ? 'on' : ''} onClick={() => setModePick({ analysis: a, value: 'constant' })}>
                  恒速
                </button>
                <button className={mode === 'follow' ? 'on' : ''} onClick={() => setModePick({ analysis: a, value: 'follow' })}>
                  跟随拍点
                </button>
              </span>
            </EditorRow>
            <EditorRow>
              <span className="label">速度倍数</span>
              <span className="seg">
                {FACTORS.map((f) => (
                  <button key={f.value} className={factor === f.value ? 'on' : ''} onClick={() => setFactorPick({ analysis: a, value: f.value })}>
                    {f.label}
                  </button>
                ))}
              </span>
            </EditorRow>
            <EditorRow>
              <button className="primary" onClick={() => g && applyDetectedTempo(s, g, factor, true, mode)}>
                {mode === 'constant' ? '应用为项目速度（恒速）' : '应用为速度轨道（跟随这首歌）'}
              </button>
            </EditorRow>
            <EditorRow>
              <button className="primary" onClick={() => g && alignToGrid(s, g, factor, round, mode)}>
                用平均速度对齐（{detected ? (round ? Math.round(detected) : detected.toFixed(1)) : '—'} BPM）
              </button>
              <label>
                <input type="checkbox" checked={round} onChange={(e) => setRound(e.target.checked)} />
                取整
              </label>
            </EditorRow>
          </>
        )}
      </Panel>

      <Panel title="项目速度（手动）" helpId="tempo.manual">
        <EditorRow>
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
            <button className="value-btn mono" title="点击修改" onClick={() => setBpmDraft(String(Math.round(averageBpm(doc) * 100) / 100))}>
              {averageBpm(doc).toFixed(2)} BPM{isTrack ? '（平均）' : ''}
            </button>
          )}
        </EditorRow>
        <EditorRow>
          <button onClick={() => scaleTempo(s, 2)} title="速度翻倍：每拍拆分为两拍">
            速度 ×2
          </button>
          <button onClick={() => scaleTempo(s, 0.5)} title="速度减半：两拍合并为一拍">
            速度 ÷2
          </button>
          <button onClick={() => shiftGrid(s, -1)} title="小节线整体前移一拍（第 1 拍提前）">
            ← 网格挪 1 拍
          </button>
          <button onClick={() => shiftGrid(s, 1)} title="小节线整体后移一拍">
            网格挪 1 拍 →
          </button>
        </EditorRow>
        <EditorRow>
          <button onClick={() => setDownbeatAt(s, engine.seconds)} title="将播放头附近的拍设为小节第 1 拍（重拍）">
            把播放头处设为小节首拍
          </button>
          {isTrack ? (
            <button onClick={() => toFixedTempo(s, true)}>转为固定速度（平均，取整）</button>
          ) : (
            <button onClick={() => toTempoTrack(s)} title="转为速度轨道后，可在编排区速度轨上逐拍拖动">
              转为速度轨道（逐拍调整）
            </button>
          )}
        </EditorRow>
      </Panel>

      <Panel title="拍号" helpId="tempo.meter">
        <EditorRow>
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
            onChange={(e) => setTempo(s, doc.tempo, { beatUnit: Number(e.target.value), rebase: true })}
          >
            {[2, 4, 8, 16].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </EditorRow>
        <div className="meter-list">
          {doc.meters.slice(1).map((m) => (
            <EditorRow key={m.bar}>
              <span className="mono">第 {m.bar + 1} 小节起</span>
              <select value={m.beatsPerBar} aria-label={`第 ${m.bar + 1} 小节的拍数`} onChange={(e) => setMeterAt(s, m.bar, Number(e.target.value))}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}/{doc.beatUnit}
                  </option>
                ))}
              </select>
              <button onClick={() => removeMeterAt(s, m.bar)}>删除</button>
            </EditorRow>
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
            aria-label="起始小节"
            onChange={(e) => setNewMeter({ ...newMeter, bar: e.target.value })}
          />
          <span>小节起换成</span>
          <input type="number" min={1} max={16} value={newMeter.beats} aria-label="每小节几拍" onChange={(e) => setNewMeter({ ...newMeter, beats: e.target.value })} />
          <span>/{doc.beatUnit}</span>
          <button type="submit">添加拍号变化</button>
        </form>
      </Panel>
    </EditorForm>
  )
}
