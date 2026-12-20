import type { ReactNode } from 'react'

export interface EditorFormProps {
  children: ReactNode
  /** 多列布局：速度与拍子页用 `.editor-form.columns` */
  columns?: boolean
  /** 追加类名 */
  className?: string
}

/**
 * 编辑器根容器（`.editor-form`）。
 *
 * Flex / 节拍器 / 速度与拍子三页都用它；内边距、区块间距都挂在 `.editor-form` 上，
 * 收敛到一处以后，调整编辑器整体留白不用逐页改。
 */
export function EditorForm({ children, columns = false, className = '' }: EditorFormProps) {
  return <div className={`editor-form ${columns ? 'columns' : ''} ${className}`.trim()}>{children}</div>
}
