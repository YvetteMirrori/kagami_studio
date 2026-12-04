import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export type MenuItem =
  | { label: string; shortcut?: string; disabled?: boolean; checked?: boolean; action: () => void; separator?: undefined; /** 菜单打开时按这个键直接选 */ key?: string }
  | { separator: true }

/** 右键菜单 / 下拉菜单：点外面或按 Esc 关掉 */
export default function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })

  // 别超出窗口
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({ x: Math.min(x, innerWidth - r.width - 4), y: Math.min(y, innerHeight - r.height - 4) })
  }, [x, y])

  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return onClose()
      const it = items.find((x) => !x.separator && x.key && x.key === e.key.toLowerCase())
      if (it && !it.separator && !it.disabled) {
        e.preventDefault()
        e.stopPropagation()
        onClose()
        it.action()
      }
    }
    // 等这次点击结束再监听，不然打开菜单的那一下会马上关掉它
    const timer = setTimeout(() => {
      window.addEventListener('pointerdown', close, true)
      window.addEventListener('blur', onClose)
    })
    window.addEventListener('keydown', onKey, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose, items])

  return createPortal(
    <div className="menu" role="menu" ref={ref} style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        it.separator ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={i}
            role="menuitem"
            className="menu-item"
            disabled={it.disabled}
            onClick={() => {
              onClose()
              it.action()
            }}
          >
            <span className="menu-check">{it.checked ? '✓' : ''}</span>
            <span className="menu-label">{it.label}</span>
            {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  )
}
