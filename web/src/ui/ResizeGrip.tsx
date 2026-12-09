import { useRef } from 'react'

/**
 * 按住拖动的调节手柄。
 *
 * 放在页签旁边：检查器那条竖着拖改宽度，调音台那条横着拖改高度。
 * 用 pointer 事件 + setPointerCapture，这样手指滑出按钮范围也还能继续拖。
 *
 * touch-action: none 是必须的，否则安卓会把拖动当成滚动，手柄收了事件就断了。
 */
export function ResizeGrip({
  axis,
  title,
  value,
  onChange,
}: {
  /** x = 横向拖（改宽度）；y = 纵向拖（改高度） */
  axis: 'x' | 'y'
  title: string
  /** 开始拖时的当前值 */
  value: number
  onChange: (next: number) => void
}) {
  const drag = useRef<{ start: number; base: number } | null>(null)

  return (
    <button
      type="button"
      className={`resize-grip grip-${axis}`}
      title={title}
      aria-label={title}
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { start: axis === 'x' ? e.clientX : e.clientY, base: value }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const cur = axis === 'x' ? e.clientX : e.clientY
        // 检查器在左：往右拖 → 变宽（+）
        // 调音台在下：往上拖 → 变高（clientY 变小，所以要取负）
        onChange(axis === 'x' ? d.base + (cur - d.start) : d.base - (cur - d.start))
      }}
      onPointerUp={(e) => {
        drag.current = null
        e.currentTarget.releasePointerCapture(e.pointerId)
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
    >
      <span className="resize-grip-dots" aria-hidden="true" />
    </button>
  )
}
