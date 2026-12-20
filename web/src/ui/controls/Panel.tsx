import type { ReactNode } from 'react'

import { SectionHeading } from '../editors/SectionHeading'

/**
 * 编辑器面板的骨架。
 *
 * 9 个编辑器原本各自手写这套结构：
 *
 *   <section className="ed-section">
 *     <SectionHeading helpId="…">标题</SectionHeading>
 *     …内容…
 *   </section>
 *
 * 结构一样、class 一样、连「右侧操作按钮」的位置也一样，只是散在 9 个文件里。
 * 收敛到这里以后，改面板外观（间距、标题字号、帮助按钮位置）只改一处。
 */

export interface PanelProps {
  title: ReactNode
  /** 挂到「?」上的说明条目 id（见 editors/editorHelp.ts）；不传就不显示问号 */
  helpId?: string
  /** 标题右侧的操作（按钮、分段选择等） */
  actions?: ReactNode
  children: ReactNode
  className?: string
}

export function Panel({ title, helpId, actions, children, className = '' }: PanelProps) {
  return (
    <section className={`ed-section ${className}`.trim()}>
      <SectionHeading helpId={helpId} actions={actions}>
        {title}
      </SectionHeading>
      {children}
    </section>
  )
}

/** 一组统计数字（平均速度、估计拍号这类） */
export function StatGrid({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`stats ${className}`.trim()}>{children}</div>
}

export function Stat({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  )
}

export type EmptyStateVariant = 'editor' | 'mixer' | 'pitch' | 'section'

/**
 * 空态的标签和 class。
 *
 * 三个编辑器历史上各用一套独立 class（mixer-empty / pitch-empty / sec-empty），
 * 它们不是 `.editor-empty` 的修饰类，直接加过去会带上默认的 padding；段落页的
 * `.sec-empty` 还是 `<p>`（行高和外边距依赖这个标签）。所以按变体写死，保证
 * 迁移后渲染出的标签和 class 与手写时完全一致。
 */
const EMPTY_STATE: Record<EmptyStateVariant, { as: 'div' | 'p'; className: string }> = {
  editor: { as: 'div', className: 'editor-empty' },
  mixer: { as: 'div', className: 'mixer-empty' },
  pitch: { as: 'div', className: 'pitch-empty' },
  section: { as: 'p', className: 'sec-empty' },
}

export interface EmptyStateProps {
  children: ReactNode
  /** 空态样式变体；默认是编辑器通用的 `.editor-empty` */
  variant?: EmptyStateVariant
}

/** 面板里的空态：还没有数据时给一句「点哪里能出数据」 */
export function EmptyState({ children, variant = 'editor' }: EmptyStateProps) {
  const { as: Tag, className } = EMPTY_STATE[variant]
  return <Tag className={className}>{children}</Tag>
}

/** 行内说明文字 */
export function Hint({ children }: { children: ReactNode }) {
  return <p className="hint">{children}</p>
}
