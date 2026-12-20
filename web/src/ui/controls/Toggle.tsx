import type { ReactNode } from 'react'

export interface ToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  /** 右侧补充说明 */
  hint?: ReactNode
  disabled?: boolean
  className?: string
}

/**
 * 单个开关（复选框）。
 *
 * 界面上有十几处「一个 checkbox + 一段文字」，每处都手写
 * `<label class="mem-toggle"><input type="checkbox" …/><span>…</span></label>`。
 */
export function Toggle({ checked, onChange, label, hint, disabled = false, className = '' }: ToggleProps) {
  return (
    <label className={`mem-toggle ${disabled ? 'off' : ''} ${className}`.trim()}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
      {hint !== undefined && <span className="ctl-hint-inline">{hint}</span>}
    </label>
  )
}
