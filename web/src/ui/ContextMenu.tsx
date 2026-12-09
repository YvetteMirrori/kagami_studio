import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export type MenuItem =
  | { label: string; shortcut?: string; disabled?: boolean; checked?: boolean; action: () => void; separator?: undefined; /** 菜单打开时按这个键直接选 */ key?: string }
  | { separator: true }

/** 关闭动画时长（要和 daw.css 里 .menu.closing 的动画对得上） */
const CLOSE_MS = 110

/**
 * 右键菜单 / 下拉菜单：点外面或按 Esc 关掉。
 *
 * 关的时候要先播完退场动画再卸载，所以内部维护一个 closing 状态：
 * 所有关闭路径都走 close()，延时后才真正调用外部的 onClose。
 */
export default function ContextMenu({
  x,
  y,
  items,
  onClose,
  header,
}: {
  x: number
  y: number
  items: MenuItem[]
  onClose: () => void
  /** 顶部品牌区（只有主菜单用），渲染在条目上方，带一条分隔线 */
  header?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const [closing, setClosing] = useState(false)
  const timer = useRef<number | null>(null)

  const close = useCallback(() => {
    if (timer.current !== null) return
    setClosing(true)
    timer.current = window.setTimeout(onClose, CLOSE_MS)
  }, [onClose])

  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current) }, [])

  // 别超出窗口
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({ x: Math.min(x, innerWidth - r.width - 4), y: Math.min(y, innerHeight - r.height - 4) })
  }, [x, y])

  useEffect(() => {
    const away = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return
      close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close()
      const it = items.find((x) => !x.separator && x.key && x.key === e.key.toLowerCase())
      if (it && !it.separator && !it.disabled) {
        e.preventDefault()
        e.stopPropagation()
        close()
        it.action()
      }
    }
    // 等这次点击结束再监听，不然打开菜单的那一下会马上关掉它
    const t = setTimeout(() => {
      window.addEventListener('pointerdown', away, true)
      window.addEventListener('blur', close)
    })
    window.addEventListener('keydown', onKey, true)
    return () => {
      clearTimeout(t)
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [close, items])

  return createPortal(
    <div
      className={`menu ${closing ? 'closing' : ''}`}
      role="menu"
      ref={ref}
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {header && (
        <>
          <div className="menu-brand">{header}</div>
          <div className="menu-sep" />
        </>
      )}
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
              close()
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
