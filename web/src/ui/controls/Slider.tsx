import type { ReactNode } from 'react'

export interface SliderProps {
  min: number
  max: number
  step?: number
  value: number
  onChange: (value: number) => void
  /** 左上角标题，例如「内存上限」 */
  label?: ReactNode
  /** 右上角当前值，例如「8 GB」 */
  valueText?: ReactNode
  /** 两端刻度说明 */
  scaleMin?: ReactNode
  scaleMax?: ReactNode
  /** 滑块下方的操作按钮 */
  actions?: ReactNode
  /** 次要说明 */
  hint?: ReactNode
  disabled?: boolean
  className?: string
}

/**
 * 带标题、当前值、两端刻度的滑块。
 *
 * 结构就是原来的 `.mem-field` / `.mem-field-head` / `.mem-value` / `.mem-scale`，
 * 提取出来是因为「带数值显示的滑块」在设置里出现了多次，且每次都手拼同一套结构。
 */
export function Slider({
  min,
  max,
  step = 1,
  value,
  onChange,
  label,
  valueText,
  scaleMin,
  scaleMax,
  actions,
  hint,
  disabled = false,
  className = '',
}: SliderProps) {
  return (
    <div className={`mem-field ${disabled ? 'off' : ''} ${className}`.trim()}>
      {(label !== undefined || valueText !== undefined) && (
        <div className="mem-field-head">
          <span>{label}</span>
          {valueText !== undefined && <span className="mem-value">{valueText}</span>}
        </div>
      )}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {(scaleMin !== undefined || scaleMax !== undefined) && (
        <div className="mem-scale">
          <span>{scaleMin}</span>
          <span>{scaleMax}</span>
        </div>
      )}
      {hint !== undefined && <p className="ctl-hint">{hint}</p>}
      {actions !== undefined && <div className="mem-actions">{actions}</div>}
    </div>
  )
}
