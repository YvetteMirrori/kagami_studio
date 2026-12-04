import { MIN_DB } from '../audio/mixer'
import { isFollowing } from '../daw/follow'
import { barAtBeat, formatPosition } from '../daw/grid'
import { currentGroup, setFlexOn, setFollow } from '../daw/ops'
import { placement } from '../daw/regions'
import { useSession } from '../daw/sessionContext'

/** 检查器（I，同 Logic）：选中片段的位置、长度、「Flex 和跟随」；当前轨的 Flex 和通道 */
export default function Inspector() {
  const s = useSession()
  const { doc, ui } = s
  const track = doc.tracks.find((t) => t.id === ui.currentTrack) ?? null
  const group = currentGroup(s)
  const region = ui.selected.length === 1 ? doc.tracks.flatMap((t) => t.regions).find((r) => r.id === ui.selected[0]) : undefined
  const regionGroup = region ? doc.groups[doc.sources[region.sourceId]?.groupId ?? ''] : undefined
  const p = region ? placement(s.ctx, region) : null
  const lengthBars = p ? barAtBeat(doc.meters, p.b1).bar - barAtBeat(doc.meters, p.b0).bar : 0

  return (
    <aside className="inspector" aria-label="检查器">
      <section className="insp-section">
        <h4>片段{ui.selected.length > 1 ? `（选中 ${ui.selected.length} 个）` : ''}</h4>
        {region && p && regionGroup ? (
          <dl className="insp-grid">
            <dt>名称</dt>
            <dd title={doc.sources[region.sourceId]?.name}>{doc.sources[region.sourceId]?.name.replace(/\.[^.]+$/, '')}</dd>
            <dt>位置</dt>
            <dd className="mono">{formatPosition(doc.meters, p.b0)}</dd>
            <dt>结束</dt>
            <dd className="mono">{formatPosition(doc.meters, p.b1)}</dd>
            <dt>长度</dt>
            <dd className="mono">
              {(p.t1 - p.t0).toFixed(2)} 秒 · 约 {lengthBars} 小节
            </dd>
            <dt>Flex 和跟随</dt>
            <dd>
              <select
                value={!regionGroup.flexOn ? 'off' : isFollowing(regionGroup) ? 'follow' : 'flex'}
                aria-label="Flex 和跟随"
                onChange={(e) => {
                  const v = e.target.value
                  if (v === 'off') setFlexOn(s, regionGroup, false)
                  else if (v === 'follow') {
                    if (regionGroup.flexOn) setFollow(s, regionGroup, true)
                    else setFlexOn(s, regionGroup, true)
                  }
                  else setFollow(s, regionGroup, false)
                }}
              >
                <option value="off">关</option>
                <option value="follow">开（跟随速度）</option>
                <option value="flex">开（不跟随，只手动调）</option>
              </select>
            </dd>
          </dl>
        ) : (
          <p className="muted">{ui.selected.length > 1 ? '选一个片段查看详情' : '点一个片段'}</p>
        )}
      </section>

      <section className="insp-section">
        <h4>轨道：{track?.name ?? '—'}</h4>
        {track && group ? (
          <>
            <div className="insp-row">
              <button className={group.flexOn ? 'on flex' : ''} aria-pressed={group.flexOn} onClick={() => setFlexOn(s, group, !group.flexOn)}>
                Flex {group.flexOn ? '开' : '关'}
              </button>
              <span className="muted">{group.flexOn ? (isFollowing(group) ? '跟随速度 · 复音' : '手动 · 复音') : '原始音频'}</span>
            </div>
            <p className="hint">
              Flex 打开后，这首歌（连同它的分轨）跟着速度轨走：在速度轨上拖动、改 BPM，它就变快变慢，音高不变。
            </p>
            <div className="insp-strip">
              <label>
                音量
                <input
                  type="range"
                  min={MIN_DB}
                  max={6}
                  step={0.5}
                  value={track.volume}
                  aria-label="检查器音量"
                  onChange={(e) => s.dispatch({ type: 'track', id: track.id, patch: { volume: Number(e.target.value) }, coalesce: `vol-${track.id}` })}
                  onDoubleClick={() => s.dispatch({ type: 'track', id: track.id, patch: { volume: 0 } })}
                />
                <span className="mono">{track.volume <= MIN_DB ? '-∞' : track.volume.toFixed(1)}</span>
              </label>
              <label>
                声像
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.02}
                  value={track.pan}
                  aria-label="检查器声像"
                  onChange={(e) => s.dispatch({ type: 'track', id: track.id, patch: { pan: Number(e.target.value) }, coalesce: `pan-${track.id}` })}
                  onDoubleClick={() => s.dispatch({ type: 'track', id: track.id, patch: { pan: 0 } })}
                />
              </label>
              <div className="insp-row">
                <button className={`ms ${track.mute ? 'mute-on' : ''}`} onClick={() => s.dispatch({ type: 'track', id: track.id, patch: { mute: !track.mute } })}>
                  M
                </button>
                <button className={`ms ${track.solo ? 'solo-on' : ''}`} onClick={() => s.dispatch({ type: 'track', id: track.id, patch: { solo: !track.solo } })}>
                  S
                </button>
              </div>
            </div>
          </>
        ) : (
          <p className="muted">点一条轨</p>
        )}
      </section>

      <section className="insp-section">
        <h4>项目</h4>
        <dl className="insp-grid">
          <dt>速度</dt>
          <dd>{doc.tempo.kind === 'fixed' ? `固定 ${doc.tempo.bpm} BPM` : `速度轨道（平均 ${((doc.tempo.average * 4) / doc.beatUnit).toFixed(1)}）`}</dd>
          <dt>拍号</dt>
          <dd>
            {doc.meters.map((m) => `${m.beatsPerBar}/${doc.beatUnit}${m.bar ? `@${m.bar + 1}` : ''}`).join('，')}
          </dd>
        </dl>
      </section>
    </aside>
  )
}
