import type { ReactNode } from 'react'

import { InlineHelp } from '../editors/SectionHeading'

export interface BlockProps {
  /** 小节标题 */
  title: ReactNode
  /** 标题右侧的数量 / 状态说明（`.hint`） */
  hint?: ReactNode
  /** 挂到「?」上的说明条目 id（见 editors/editorHelp.ts）；不传就不显示问号 */
  helpId?: string
  /** 标题行最右侧的操作（例如 `.sec-add` 按钮） */
  actions?: ReactNode
  /** 追加类名，例如「现在」那一块的 `.sec-now` */
  className?: string
  children: ReactNode
}

/**
 * 段落页的小节骨架（`.sec-block`）。
 *
 * 它的标题是 `<header class="sec-head">` + `<h3>`，帮助按钮直接跟在标题后面，
 * 和 `Panel` 的 `.ed-section` + `SectionHeading` 不是同一套 DOM；硬套 Panel 会
 * 改变结构和样式，所以单独保留一个对应 `.sec-block` 的骨架。
 *
 * `hint` / `helpId` / `actions` 不传时不渲染对应节点，和原来手写的一样。
 */
export function Block({ title, hint, helpId, actions, className = '', children }: BlockProps) {
  return (
    <section className={`sec-block ${className}`.trim()}>
      <header className="sec-head">
        <h3>{title}</h3>
        {hint !== undefined && <span className="hint">{hint}</span>}
        {helpId !== undefined && <InlineHelp helpId={helpId} />}
        {actions}
      </header>
      {children}
    </section>
  )
}
