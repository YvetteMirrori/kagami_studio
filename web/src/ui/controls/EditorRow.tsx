import type { ReactNode } from 'react'

export interface EditorRowProps {
  children: ReactNode
  /** 追加类名，例如工具栏行的 `toolbar-row` */
  className?: string
}

/**
 * 编辑器里的一行控件（`.ed-row`）。
 *
 * 它和设置里的 `Row` 不是一回事：`Row` 会额外包一层 `.ctl-row-body` 并输出
 * `.ctl-row-center`，那是设置面板的结构；编辑器里的 `.ed-row` 是子元素直接平铺。
 * 为了迁移后 DOM 和 class 不变，这里只输出原来的容器。
 */
export function EditorRow({ children, className = '' }: EditorRowProps) {
  return <div className={`ed-row ${className}`.trim()}>{children}</div>
}
