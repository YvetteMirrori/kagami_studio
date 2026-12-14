import type { ReactNode } from 'react'

export interface SectionProps {
  title: ReactNode
  /** 标题下的一段说明 */
  hint?: ReactNode
  /** 标题右侧的操作（按钮、分段选择等） */
  actions?: ReactNode
  children?: ReactNode
  className?: string
}

/**
 * 设置面板里的一段。
 *
 * 结构对应原来的 `.mem-sec` / `.mem-sec-title` / `.mem-sec-hint` ——
 * `Settings.tsx` 里这段骨架重复了 15 次，全部靠手写 div。
 */
export function Section({ title, hint, actions, children, className = '' }: SectionProps) {
  return (
    <section className={`mem-sec ${className}`.trim()}>
      <div className="ctl-section-head">
        <div className="mem-sec-title">{title}</div>
        {actions !== undefined && <div className="ctl-section-actions">{actions}</div>}
      </div>
      {hint !== undefined && <p className="mem-sec-hint">{hint}</p>}
      {children}
    </section>
  )
}
