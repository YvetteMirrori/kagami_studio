import type { ReactNode } from 'react'

import type { ControlSize } from './Button'

export interface SegmentedOption<T extends string | number> {
  value: T
  label: ReactNode
  /** 第二行小字（例如快捷键示例、说明） */
  sublabel?: ReactNode
  /** 悬停提示 */
  title?: string
  disabled?: boolean
}

export interface SegmentedProps<T extends string | number> {
  options: SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  size?: ControlSize
  /** 撑满可用宽度（默认就是，和原来的 quick-cfg-seg 一致） */
  block?: boolean
  className?: string
  /** 无障碍名称：屏幕阅读器读到的这组按钮是干什么的 */
  ariaLabel?: string
}

/**
 * 分段选择器。
 *
 * 界面上「标准 / 高质量 / 六轨」「拍 / 小节 / 第几拍」这类多选一都是同一个结构：
 * 一排等宽按钮，选中项高亮。以前每个地方各写一遍 map + className 拼接。
 *
 * 样式沿用 `.quick-cfg-seg` + `.quick-key`，视觉不变。
 */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  size = 'md',
  block = true,
  className = '',
  ariaLabel,
}: SegmentedProps<T>) {
  const cls = ['quick-cfg-seg', block && 'ctl-block', size === 'sm' && 'ctl-sm', className]
    .filter(Boolean)
    .join(' ')
  return (
    <div className={cls} role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={`quick-key ${value === o.value ? 'on' : ''}`}
          aria-pressed={value === o.value}
          title={o.title}
          disabled={o.disabled}
          onPointerDown={() => onChange(o.value)}
        >
          <span className="quick-key-main">{o.label}</span>
          {o.sublabel !== undefined && <span className="quick-key-sample">{o.sublabel}</span>}
        </button>
      ))}
    </div>
  )
}
