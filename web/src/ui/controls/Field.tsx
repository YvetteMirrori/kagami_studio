import type { ReactNode } from 'react'

export interface FieldProps {
  label: ReactNode
  children: ReactNode
  /** 控件下方的小字说明 */
  hint?: ReactNode
  /** 右侧状态/数值 */
  extra?: ReactNode
  disabled?: boolean
  className?: string
}

/**
 * 一个表单项：标签 + 控件 +（可选）说明。
 *
 * 和 `Row` 的区别：`Row` 是横向一行（标签在左、控件在右），
 * `Field` 是纵向一块（标签在上、控件在下），适合宽度较大或需要说明的控件。
 */
export function Field({ label, children, hint, extra, disabled = false, className = '' }: FieldProps) {
  return (
    <div className={`ctl-field ${disabled ? 'ctl-disabled' : ''} ${className}`.trim()}>
      <div className="ctl-field-head">
        <span className="ctl-field-label">{label}</span>
        {extra !== undefined && <span className="ctl-field-extra">{extra}</span>}
      </div>
      <div className="ctl-field-body">{children}</div>
      {hint !== undefined && <p className="ctl-hint">{hint}</p>}
    </div>
  )
}
