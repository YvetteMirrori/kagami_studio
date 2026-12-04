import { useState } from 'react'
import { activeMarkers, isMoved, resetFlex } from '../../audio/flex'
import { isFollowing } from '../../daw/follow'
import { currentGroup, detectFlex, quantizeFlex, setFlexOn, setFollow } from '../../daw/ops'
import { useSession } from '../../daw/sessionContext'
import { run } from '../tasks'

const MAX_THRESHOLD = 0.6
const MIN_THRESHOLD = 0.02
const toThreshold = (s: number) => MAX_THRESHOLD - (s / 100) * (MAX_THRESHOLD - MIN_THRESHOLD)
const toSensitivity = (t: number) => Math.round(((MAX_THRESHOLD - t) / (MAX_THRESHOLD - MIN_THRESHOLD)) * 100)

const GRIDS = [
  { value: 1, label: '拍' },
  { value: 2, label: '半拍' },
  { value: 3, label: '三连音' },
  { value: 4, label: '1/4 拍' },
]
const AMOUNTS = [100, 75, 50, 25]

/** Flex 编辑：瞬变检测、灵敏度、量化、复原、跟随项目速度。标记在编排区的片段上拖 */
export default function FlexEditor() {
  const s = useSession()
  const g = currentGroup(s)
  const [grid, setGrid] = useState(1)
  const [amount, setAmount] = useState(100)
  if (!g) return <div className="editor-empty">先导入音频。Flex 按音频组工作：主音轨和它的分轨用同一套 Flex。</div>
  const flex = g.flex
  const active = flex ? activeMarkers(flex) : []
  const moved = active.filter(isMoved).length
  const patch = (p: Partial<typeof g>, coalesce?: string) => s.dispatch({ type: 'group', id: g.id, patch: p, coalesce })

  return (
    <div className="editor-form">
      <section className="ed-section">
        <h3>
          Flex：<span className="accent-text">{g.name}</span>
          {s.rendering.has(g.id) && <span className="tag busy">渲染中…</span>}
          {isFollowing(g) && <span className="tag ok">跟随速度</span>}
        </h3>
        <div className="ed-row">
          <button className={g.flexOn ? 'on flex' : ''} onClick={() => setFlexOn(s, g, !g.flexOn)} aria-pressed={g.flexOn}>
            Flex {g.flexOn ? '开' : '关'}
          </button>
          <button onClick={() => void run(s, () => detectFlex(s, g))}>{flex ? '重新检测瞬变' : '检测瞬变'}</button>
          <button className={s.ui.flexView ? 'on' : ''} onClick={() => s.setUi((u) => ({ flexView: !u.flexView }))}>
            在片段上显示标记
          </button>
          {flex && (
            <span className="muted">
              {active.length} 个标记 · {moved} 个已移动
            </span>
          )}
        </div>
        <p className="hint">
          和 Logic 一样：打开 Flex，这首歌（连同分轨）就跟随速度轨，在速度轨上拖动或改 BPM，它就变快变慢，音高不变。
          瞬变标记用来手动微调：打开「在片段上显示标记」（⌘F）后，在编排区拖动橙色竖线移动瞬变，两边的音频会变速不变调地拉伸或压缩；双击片段加标记，按住 Option / Alt 点标记删除。
          主音轨和分轨一起变。
        </p>
      </section>

      {flex && (
        <section className="ed-section">
          <h3>灵敏度与量化</h3>
          <div className="ed-row">
            <label>
              灵敏度
              <input
                type="range"
                min={0}
                max={100}
                value={toSensitivity(flex.threshold)}
                onChange={(e) => patch({ flex: { ...flex, threshold: toThreshold(Number(e.target.value)) } }, 'flex-threshold')}
                aria-label="灵敏度"
              />
            </label>
            <select value={grid} onChange={(e) => setGrid(Number(e.target.value))} aria-label="量化网格">
              {GRIDS.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
            <select value={amount} onChange={(e) => setAmount(Number(e.target.value))} aria-label="量化强度">
              {AMOUNTS.map((a) => (
                <option key={a} value={a}>
                  强度 {a}%
                </option>
              ))}
            </select>
            <button onClick={() => quantizeFlex(s, g, grid, amount / 100)}>量化到网格</button>
            <button disabled={!moved} onClick={() => patch({ flex: resetFlex(flex) })}>
              复原
            </button>
          </div>
        </section>
      )}

      {g.flexOn && (
        <section className="ed-section">
          <h3>跟随项目速度（变速）</h3>
          <div className="ed-row">
            <button className={isFollowing(g) ? 'on' : ''} aria-pressed={isFollowing(g)} onClick={() => setFollow(s, g, !isFollowing(g))}>
              {isFollowing(g) ? '跟随速度：开' : '跟随速度：关'}
            </button>
            <span className="hint">
              开（默认）：音频按拍绑定在网格上，改速度就跟着变。关：只保留手动拖的瞬变标记，不跟随速度（Logic 片段检查器里的「Flex 和跟随」）。
              想把忽快忽慢的歌拉成稳定的速度，用「速度与拍子 → 用平均速度对齐」。
            </span>
          </div>
        </section>
      )}
    </div>
  )
}
