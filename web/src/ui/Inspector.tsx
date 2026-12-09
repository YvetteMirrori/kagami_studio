import { useState } from 'react'
import { isFollowing } from '../daw/follow'
import { barAtBeat, formatPosition } from '../daw/grid'
import { currentGroup, setFlexOn, setRegionSource } from '../daw/ops'
import { placement } from '../daw/regions'
import { useSession } from '../daw/sessionContext'

/**
 * 检查器（I）：精确编辑**一个片段**。
 *
 * 精简过一次。原来这里还显示名称 / 时间线位置 / 结束 / 长度、音量、静音独奏、
 * 速度和拍号、以及一个和轨道段按钮改同一个对象的 Flex 下拉 —— 这些在
 * 轨道头、调音台、LCD、时间线上都已经有了，占掉 45% 的高度还把「项目」段挤出可视区。
 *
 * 现在只留三类：
 *   1. 源内起止（srcStart / srcEnd）—— **只有这个面板能看到、也只有这里能改**
 *   2. 时长与时间线位置 —— 改裁剪时用来确认落在哪
 *   3. Flex 当前状态（只读）+ 轨道的 Flex 开关和声像
 */
export default function Inspector() {
  const s = useSession()
  const { doc, ui } = s
  const track = doc.tracks.find((t) => t.id === ui.currentTrack) ?? null
  const group = currentGroup(s)
  const region = ui.selected.length === 1 ? doc.tracks.flatMap((t) => t.regions).find((r) => r.id === ui.selected[0]) : undefined
  const regionGroup = region ? doc.groups[doc.sources[region.sourceId]?.groupId ?? ''] : undefined
  const p = region ? placement(s.ctx, region) : null
  const lengthBars = p ? barAtBeat(doc.meters, p.b1).bar - barAtBeat(doc.meters, p.b0).bar : 0
  const regionId = region?.id

  // 输入框用草稿：边打字边 dispatch 会互相打架（数字每敲一位都会重新夹紧）
  const [draft, setDraft] = useState<{ id: string; a: string; b: string } | null>(null)
  /*
   * 草稿带上是哪个片段的 id：选区一变，旧草稿的 id 就对不上，natural 失效。
   * 以前用 useEffect 在 regionId 变化时 setDraft(null)，那会多渲染一轮
   * （eslint 的 set-state-in-effect 就是在说这个）。
   */

  const liveDraft = draft && draft.id === (regionId ?? '') ? draft : null

  const shown =
    liveDraft ?? (region ? { a: region.srcStart.toFixed(2), b: region.srcEnd.toFixed(2) } : { a: '', b: '' })

  const commit = () => {
    const d = liveDraft
    setDraft(null)
    if (!d || !region) return
    const a = Number(d.a)
    const b = Number(d.b)
    if (!Number.isFinite(a) || !Number.isFinite(b)) return
    setRegionSource(s, region.id, { srcStart: a, srcEnd: b })
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') commit()
    if (e.key === 'Escape') setDraft(null)
    e.stopPropagation()
  }

  const sourceDur = region ? region.srcEnd - region.srcStart : 0
  const flexState = !regionGroup ? null : !regionGroup.flexOn ? '关' : isFollowing(regionGroup) ? '跟随速度' : '手动'

  return (
    <aside className="inspector" aria-label="检查器">
      <section className="insp-section">
        <h4>片段</h4>
        {region && p ? (
          <dl className="insp-grid">
            <dt>源内起点</dt>
            <dd className="insp-src">
              <input
                className="insp-num mono"
                type="number"
                step="0.01"
                min="0"
                aria-label="源内起点（秒）"
                value={shown.a}
                onChange={(e) => setDraft({ id: regionId ?? '', a: e.target.value, b: shown.b })}
                onBlur={commit}
                onKeyDown={onKey}
              />
              <span className="unit">秒</span>
            </dd>

            <dt>源内终点</dt>
            <dd className="insp-src">
              <input
                className="insp-num mono"
                type="number"
                step="0.01"
                min="0"
                aria-label="源内终点（秒）"
                value={shown.b}
                onChange={(e) => setDraft({ id: regionId ?? '', a: shown.a, b: e.target.value })}
                onBlur={commit}
                onKeyDown={onKey}
              />
              <span className="unit">秒</span>
            </dd>

            <dt>时长</dt>
            <dd className="mono" title={`时间线上 ${(p.t1 - p.t0).toFixed(2)} 秒，约 ${lengthBars} 小节${regionGroup?.flexOn ? `；源内 ${sourceDur.toFixed(2)} 秒` : ''}`}>
              {(p.t1 - p.t0).toFixed(2)} 秒
              {regionGroup?.flexOn && Math.abs(sourceDur - (p.t1 - p.t0)) > 0.01 && (
                <span className="muted"> → {sourceDur.toFixed(2)}</span>
              )}
            </dd>

            <dt>时间线</dt>
            <dd className="mono">{formatPosition(doc.meters, p.b0)}</dd>

            <dt>Flex</dt>
            <dd className="insp-flex-badge">{flexState ?? '—'}</dd>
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
            <label className="insp-pan">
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
              <span className="mono">{track.pan === 0 ? 'C' : track.pan > 0 ? `R${Math.round(track.pan * 100)}` : `L${Math.round(-track.pan * 100)}`}</span>
            </label>
          </>
        ) : (
          <p className="muted">点一条轨</p>
        )}
      </section>
    </aside>
  )
}
