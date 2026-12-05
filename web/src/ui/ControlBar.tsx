import { useRef, useState } from 'react'
import { engine, usePlayhead, usePlaying } from '../audio/engine'
import { clampBpm } from '../audio/metronome'
import { barAtBeat, beatOf, formatPosition, formatTime, tempoAtTime } from '../daw/grid'
import { averageBpm, currentGroup, setBpm, setTranspose, TRANSPOSE_RANGE } from '../daw/ops'
import { useSession } from '../daw/sessionContext'
import type { Snap } from '../daw/types'
import { keyName, transposeText } from './music'
import { runOneClick } from './tasks'
import { TOOLS } from './tools'

const SNAPS: { value: Snap; label: string }[] = [
  { value: 'bar', label: '小节' },
  { value: 'beat', label: '拍' },
  { value: 'half', label: '1/2 拍' },
  { value: 'quarter', label: '1/4 拍' },
  { value: 'off', label: '不吸附' },
]

export default function ControlBar() {
  const s = useSession()
  const { doc, ui, setUi } = s
  const group = currentGroup(s)
  const playing = usePlaying()
  const t = usePlayhead()
  const beat = beatOf(doc, t)
  const { beatsPerBar } = barAtBeat(doc.meters, beat)
  const [bpmDraft, setBpmDraft] = useState<string | null>(null)
  const taps = useRef<number[]>([])

  const bpmNow = tempoAtTime(doc, t)
  const following = doc.tempo.kind === 'track'

  const commitBpm = () => {
    if (bpmDraft === null) return
    const v = Number(bpmDraft)
    setBpmDraft(null)
    if (!Number.isFinite(v) || bpmDraft.trim() === '') return
    const bpm = clampBpm(v)
    if (doc.tempo.kind === 'track') s.setStatus({ text: `项目速度改成固定 ${bpm} BPM（原来是速度轨道，可以撤销）` })
    setBpm(s, bpm)
  }

  /** 敲击测速：最近几次敲击的平均间隔；超过 2 秒没敲重新计 */
  const tap = () => {
    const now = performance.now()
    const list = taps.current.filter((x) => now - x < 2000)
    list.push(now)
    taps.current = list.slice(-6)
    if (taps.current.length >= 2) {
      const l = taps.current
      setBpm(s, clampBpm(Math.round(60000 / ((l[l.length - 1] - l[0]) / (l.length - 1)))), 'tap')
    }
  }

  return (
    <div className="control-bar" role="toolbar" aria-label="控制条">
      <div className="cb-group transport">
        <button title="回到开头（Enter）" aria-label="回到开头" onClick={() => engine.seek(0)}>
          ⏮
        </button>
        <button title="停止" aria-label="停止" onClick={() => engine.stop()}>
          ■
        </button>
        <button className={`play ${playing ? 'on' : ''}`} title="播放 / 暂停（空格）" aria-label="播放" onClick={() => void engine.toggle()}>
          ▶
        </button>
        <button
          className={ui.cycleOn ? 'on cycle' : ''}
          title="循环（C）：在标尺上拖出循环范围"
          aria-label="循环"
          aria-pressed={ui.cycleOn}
          onClick={() => setUi((u) => ({ cycleOn: !u.cycleOn, cycle: u.cycle ?? defaultCycle(beat, beatsPerBar) }))}
        >
          ⟲
        </button>
        <button
          className={!doc.click.mute ? 'on' : ''}
          title="节拍器（K）"
          aria-label="节拍器"
          aria-pressed={!doc.click.mute}
          onClick={() => s.dispatch({ type: 'patch', patch: { click: { ...doc.click, mute: !doc.click.mute } } })}
        >
          ♩
        </button>
      </div>

      <div className="lcd" aria-label="显示屏">
        <div className="lcd-cell big" title="小节.拍.十六分">
          <span className="lcd-value mono">{formatPosition(doc.meters, beat)}</span>
          <span className="lcd-label">小节</span>
        </div>
        <div className="lcd-cell" title="时间">
          <span className="lcd-value mono">{formatTime(t)}</span>
          <span className="lcd-label">时间</span>
        </div>
        <div className="lcd-cell tempo" title={following ? '速度跟随片段（可变）；双击改成固定速度' : '双击修改速度'}>
          {bpmDraft !== null ? (
            <input
              autoFocus
              className="lcd-input mono"
              aria-label="速度 BPM"
              value={bpmDraft}
              onChange={(e) => setBpmDraft(e.target.value)}
              onBlur={commitBpm}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitBpm()
                if (e.key === 'Escape') setBpmDraft(null)
                e.stopPropagation()
              }}
            />
          ) : (
            <span className="lcd-value mono" onDoubleClick={() => setBpmDraft(String(Math.round(averageBpm(doc) * 100) / 100))}>
              {bpmNow.toFixed(1)}
            </span>
          )}
          <span className="lcd-label">{following ? 'BPM · 跟随' : 'BPM'}</span>
        </div>
        <div className="lcd-cell" title="当前小节的拍号">
          <span className="lcd-value mono">
            {beatsPerBar}/{doc.beatUnit}
          </span>
          <span className="lcd-label">拍号</span>
        </div>
        <div
          className={`lcd-cell key-cell ${doc.transpose ? 'shifted' : ''}`}
          title={`调性（和弦识别得出）。♭ / ♯ 升降调：整首歌的音高变、速度不变，节拍器不变，导出也会移调${
            doc.transpose && doc.key ? `。原调 ${keyName(doc.key)}，现在${transposeText(doc.transpose)}` : ''
          }`}
        >
          <span className="lcd-key-row">
            <button className="lcd-btn" disabled={doc.transpose <= -TRANSPOSE_RANGE} onClick={() => setTranspose(s, doc.transpose - 1)} aria-label="降半音" title="降半音">
              ♭
            </button>
            <span className="lcd-value">{doc.key ? keyName(doc.key, doc.transpose) : '—'}</span>
            <button className="lcd-btn" disabled={doc.transpose >= TRANSPOSE_RANGE} onClick={() => setTranspose(s, doc.transpose + 1)} aria-label="升半音" title="升半音">
              ♯
            </button>
          </span>
          {doc.transpose ? (
            <button className="lcd-label lcd-reset" onClick={() => setTranspose(s, 0)} title="回到原调">
              移调 {doc.transpose > 0 ? '+' : ''}
              {doc.transpose} · 还原
            </button>
          ) : (
            <span className="lcd-label">调</span>
          )}
        </div>
      </div>

      <div className="cb-group">
        <button
          className="primary one-click"
          disabled={!group || !!s.status?.busy}
          onClick={() => group && void runOneClick(s, group.id)}
          title="一键扒歌：识别速度并设为项目速度（网格和节拍器跟着歌走），再分成六轨（人声、鼓、贝斯、吉他、钢琴、其他），最后用人声分轨识别人声音高线"
        >
          一键扒歌
        </button>
        <button onClick={tap} title="跟着歌敲几下，测出速度（改成固定速度）">
          敲击测速
        </button>
      </div>

      <div className="cb-group" role="group" aria-label="工具">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            className={`tool-btn ${ui.tool === t.id ? 'on' : ''}`}
            title={`${t.label}（T 打开工具菜单后按 ${t.key.toUpperCase()}）：${t.hint}`}
            aria-label={t.label}
            aria-pressed={ui.tool === t.id}
            onClick={() => setUi({ tool: t.id })}
          >
            {t.icon}
          </button>
        ))}
        <label className="cb-label">
          吸附
          <select value={ui.snap} onChange={(e) => setUi({ snap: e.target.value as Snap })} aria-label="吸附">
            {SNAPS.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <button
          className={ui.flexView ? 'on flex' : ''}
          title="显示 Flex（⌘F）：轨道头上出现 Flex 开关，片段上显示瞬变标记"
          onClick={() => setUi((u) => ({ flexView: !u.flexView }))}
        >
          Flex
        </button>
      </div>

      <div className="cb-group right">
        <button title="缩小（-）" onClick={() => setUi((u) => ({ zoom: Math.max(2, u.zoom / 1.25) }))}>
          −
        </button>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(zoomToSlider(ui.zoom))}
          onChange={(e) => setUi({ zoom: sliderToZoom(Number(e.target.value)) })}
          aria-label="缩放"
          title="横向缩放（⌘/Ctrl + 滚轮）"
        />
        <button title="放大（+）" onClick={() => setUi((u) => ({ zoom: Math.min(800, u.zoom * 1.25) }))}>
          +
        </button>
        <button className={ui.inspector ? 'on' : ''} title="检查器（I）" onClick={() => setUi((u) => ({ inspector: !u.inspector }))}>
          检查器
        </button>
        <button
          className={ui.editorOpen && ui.editor === 'mixer' ? 'on' : ''}
          title="调音台（X）"
          onClick={() => setUi((u) => (u.editorOpen && u.editor === 'mixer' ? { editorOpen: false } : { editorOpen: true, editor: 'mixer' }))}
        >
          调音台
        </button>
        <button
          className={ui.editorOpen && ui.editor !== 'mixer' ? 'on' : ''}
          title="编辑器（E）"
          onClick={() => setUi((u) => (u.editorOpen && u.editor !== 'mixer' ? { editorOpen: false } : { editorOpen: true, editor: u.editor === 'mixer' ? 'flex' : u.editor }))}
        >
          编辑器
        </button>
      </div>
    </div>
  )
}

const defaultCycle = (beat: number, perBar: number) => {
  const start = Math.max(0, Math.floor(beat / perBar) * perBar)
  return { start, end: start + perBar * 4 }
}

// 缩放滑块按对数：每秒 2 ~ 800 像素
const zoomToSlider = (z: number) => (Math.log(z / 2) / Math.log(400)) * 100
const sliderToZoom = (v: number) => 2 * Math.pow(400, v / 100)
