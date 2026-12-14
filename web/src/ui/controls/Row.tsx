import type { ReactNode } from 'react'

export interface RowProps {
  /** 行首标签；省略就是纯控件行 */
  label?: ReactNode
  children: ReactNode
  /** 行尾说明 */
  hint?: ReactNode
  /** 控件垂直方向的对齐；控件较高时用 start */
  align?: 'center' | 'start'
  className?: string
}

/**
 * 一行：左边标签、右边控件。
 *
 * 对应编辑器里的 `.ed-row` 和设置里的 `.quick-cfg-row` —— 两者结构相同，
 * 只是历史上各写了一遍。
 */
export function Row({ label, children, hint, align = 'center', className = '' }: RowProps) {
  return (
    <div className={`ed-row ctl-row-${align} ${className}`.trim()}>
      {label !== undefined && <span className="ctl-row-label">{label}</span>}
      <div className="ctl-row-body">{children}</div>
      {hint !== undefined && <span className="ctl-hint-inline">{hint}</span>}
    </div>
  )
}
