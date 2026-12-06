/** 「保存更改？」这类对话框（内容由 project/document.ts 的 askUser 给） */
import { useEffect } from 'react'
import { useAsk } from '../project/document'

export default function AskDialog() {
  const ask = useAsk()
  useEffect(() => {
    if (!ask) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') ask.resolve(ask.buttons[ask.buttons.length - 1].id)
      else if (e.key === 'Enter') ask.resolve((ask.buttons.find((b) => b.primary) ?? ask.buttons[0]).id)
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [ask])
  if (!ask) return null
  return (
    <div className="ask-backdrop" onPointerDown={(e) => e.target === e.currentTarget && ask.resolve(ask.buttons[ask.buttons.length - 1].id)}>
      <div className="ask-dialog" role="dialog" aria-modal="true" aria-labelledby="ask-title">
        <div className="ask-title" id="ask-title">
          {ask.title}
        </div>
        <div className="ask-message">{ask.message}</div>
        <div className="ask-buttons">
          {ask.buttons.map((b) => (
            <button key={b.id} className={b.primary ? 'primary' : ''} autoFocus={b.primary} onClick={() => ask.resolve(b.id)}>
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
