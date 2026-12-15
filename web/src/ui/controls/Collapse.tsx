import { useId, useState, type ReactNode } from 'react'

export interface CollapseProps {
  /** 折叠标题（例如「更多设置」） */
  title: ReactNode
  defaultOpen?: boolean
  children: ReactNode
  className?: string
}

/**
 * 编辑器里的可折叠附加区（「更多设置」这类）。
 *
 * 和「个性化」面板里的 `.quick-sec` 是同一种交互：标题行 + 箭头，点一下展开 /
 * 收起。默认收起，只留常用项；详细说明放在「?」里。
 */
export function Collapse({ title, defaultOpen = false, children, className = '' }: CollapseProps) {
  const [open, setOpen] = useState(defaultOpen)
  const bodyId = useId()
  return (
    <div className={`ctl-collapse ${open ? 'open' : ''} ${className}`.trim()}>
      <button
        type="button"
        className="ctl-collapse-head"
        aria-expanded={open}
        aria-controls={bodyId}
        title={open ? '收起' : '展开'}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ctl-collapse-caret" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <span className="ctl-collapse-title">{title}</span>
      </button>
      {open && (
        <div className="ctl-collapse-body" id={bodyId}>
          {children}
        </div>
      )}
    </div>
  )
}
