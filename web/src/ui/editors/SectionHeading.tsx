import { useState, type ReactNode } from 'react'
import { useSession } from '../../daw/sessionContext'
import { sectionHelp, type HelpEntry } from './editorHelp'

/**
 * 小节标题 + 右边挂一个「?」。
 *
 * 点「?」就地展开这一段说明（不是浮层）——编辑器的滚动容器是 overflow:auto，
 * 绝对定位的浮层会被裁掉；而且平板上就地展开更容易点、也不用处理「点别处关闭」。
 *
 * helpId 没注册时只渲染标题，不显示按钮。
 */
export function SectionHeading({
  children,
  helpId,
  actions,
}: {
  children: ReactNode
  helpId?: string
  /** 标题右侧的操作按钮 */
  actions?: ReactNode
}) {
  const s = useSession()
  const [open, setOpen] = useState(false)
  const entry = helpId ? sectionHelp(helpId, s) : null

  return (
    <>
      <h3 className="ed-head">
        <span className="ed-head-title">{children}</span>
        {entry && (
          <button
            className={`ed-help-btn ${open ? 'on' : ''}`}
            aria-expanded={open}
            aria-label="这一节的说明"
            title="这一节的说明"
            onClick={() => setOpen((v) => !v)}
          >
            ?
          </button>
        )}
        {actions !== undefined && <span className="ed-head-actions">{actions}</span>}
      </h3>
      {entry && open && <HelpBody entry={entry} />}
    </>
  )
}

/**
 * 没有 `<h3>` 的小节（目前只有「和弦」的工具栏）用的独立按钮。
 */
export function InlineHelp({ helpId }: { helpId: string }) {
  const s = useSession()
  const [open, setOpen] = useState(false)
  const entry = sectionHelp(helpId, s)
  if (!entry) return null
  return (
    <>
      <button
        className={`ed-help-btn ${open ? 'on' : ''}`}
        aria-expanded={open}
        aria-label="这一节的说明"
        title="这一节的说明"
        onClick={() => setOpen((v) => !v)}
      >
        ?
      </button>
      {open && <HelpBody entry={entry} />}
    </>
  )
}

function HelpBody({ entry }: { entry: HelpEntry }) {
  const paras = Array.isArray(entry.body) ? entry.body : [entry.body]
  return (
    <div className="ed-help">
      {entry.title && <strong>{entry.title}</strong>}
      {paras.map((t, i) => (
        <p key={i}>{t}</p>
      ))}
    </div>
  )
}
