import { useEffect, useRef, useState } from 'react'
import type { AudioClip } from '../audio/clip'
import {
  activeMarkers,
  createFlex,
  detectOnsets,
  hasChanges,
  quantize,
  resetFlex,
  type FlexState,
} from '../audio/flex'
import type { Meter } from '../audio/metronome'
import type { TempoModel } from '../audio/tempoModel'
import './FlexControls.css'

interface Props {
  clip: AudioClip
  model: TempoModel
  meter: Meter
  on: boolean
  onToggle: (on: boolean) => void
  flex: FlexState | null
  onFlexChange: (flex: FlexState) => void
  /** 正在渲染 Flex 之后的音频 */
  rendering: boolean
  renderError: string | null
}

/** 灵敏度滑块 0~100 ↔ 强度阈值（越灵敏，阈值越低，标记越多） */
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
const AMOUNTS = [100, 75, 50]

/** Flex（瞬变分析）：检测瞬变 → 拖动标记 / 量化到网格，音频按标记拉伸 */
export default function FlexControls(props: Props) {
  const { clip, model, meter, on, onToggle, flex, onFlexChange, rendering, renderError } = props
  const [detecting, setDetecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [grid, setGrid] = useState(2)
  const [amount, setAmount] = useState(100)
  const abortRef = useRef<AbortController | null>(null)

  // 换片段或离开页面时取消正在进行的检测
  useEffect(
    () => () => {
      abortRef.current?.abort()
      setDetecting(false)
    },
    [clip],
  )

  const detect = async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setDetecting(true)
    setError(null)
    try {
      const onsets = await detectOnsets(clip.buffer, controller.signal)
      if (!controller.signal.aborted) onFlexChange(createFlex(onsets, clip.buffer.duration))
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message)
    } finally {
      if (abortRef.current === controller) setDetecting(false)
    }
  }

  const toggle = () => {
    onToggle(!on)
    if (!on && !flex) void detect()
  }

  const count = flex ? activeMarkers(flex).length : 0
  const status = detecting
    ? '正在检测瞬变…'
    : rendering
      ? '正在渲染…'
      : flex
        ? `${count} 个标记${hasChanges(flex) ? ' · 已改动' : ''}`
        : ''

  return (
    <div className="flex-controls">
      <div className="flex-row">
        <button className={`flex-toggle ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={toggle}>
          Flex {on ? '开' : '关'}
        </button>
        {on && <span className="flex-status">{status}</span>}
        {on && flex && (
          <>
            <label className="slider-label">
              灵敏度
              <input
                type="range"
                min={0}
                max={100}
                value={toSensitivity(flex.threshold)}
                onChange={(e) => onFlexChange({ ...flex, threshold: toThreshold(Number(e.target.value)) })}
              />
            </label>
            <span className="flex-group">
              <select value={grid} onChange={(e) => setGrid(Number(e.target.value))} aria-label="量化网格">
                {GRIDS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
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
              <button onClick={() => onFlexChange(quantize(flex, model, meter, grid, amount / 100))}>量化到网格</button>
            </span>
            <button onClick={() => onFlexChange(resetFlex(flex))} disabled={!hasChanges(flex)}>
              复原
            </button>
            <button onClick={() => void detect()} disabled={detecting}>
              重新检测
            </button>
          </>
        )}
      </div>
      {on && flex && (
        <p className="hint">
          拖动橙色标记来移动瞬变，两边的音频会跟着拉伸或压缩；双击波形加标记，双击标记删除。量化按项目速度的网格。关掉 Flex
          会播放原始音频，标记会保留。
        </p>
      )}
      {(error || renderError) && <p className="error">{error ?? renderError}</p>}
    </div>
  )
}
