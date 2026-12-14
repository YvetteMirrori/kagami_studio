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

/** 面板里的空态：还没有数据时给一句「点哪里能出数据」 */
export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="editor-empty">{children}</div>
}

/** 行内说明文字 */
export function Hint({ children }: { children: ReactNode }) {
  return <p className="hint">{children}</p>
}
