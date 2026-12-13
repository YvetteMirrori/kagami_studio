import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { IconCaretRight } from './icons'

/** 二级菜单里的一项：只有一个动作，不再嵌套。 */
export interface SubItem {
  label: string
  /** 左侧图标（内联 SVG）。设置类菜单用它做一眼区分 */
  icon?: ReactNode
  disabled?: boolean
  action: () => void
}

export type MenuItem =
  | { separator: true }
  | {
      label: string
      shortcut?: string
      disabled?: boolean
      checked?: boolean
      action?: () => void
      /** 菜单打开时按这个键直接选 */
      key?: string
      /** 左侧图标（内联 SVG） */
      icon?: ReactNode
      /** 有它就在右侧展开二级菜单；此时 action 不用给 */
      submenu?: SubItem[]
      /** 判别字段：让 TS 能把两种条目区分开（运行时不用） */
      separator?: undefined
    }

/** 关闭动画时长（要和 daw.css 里 .menu.closing 的动画对得上） */
const CLOSE_MS = 110

/**
 * 右键菜单 / 下拉菜单：点外面或按 Esc 关掉。
 *
 * 关的时候要先播完退场动画再卸载，所以内部维护一个 closing 状态：
 * 所有关闭路径都走 close()，延时后才真正调用外部的 onClose。
 *
 * 二级菜单（submenu）用 pointerenter 展开、渲染成主菜单内部的兄弟元素：
 * 放在里面是为了让「点外面关闭」的命中判断（ref.contains）把它一起算进去，
 * 否则点子菜单项会先触发一次关闭。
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
  const [sub, setSub] = useState<{ items: SubItem[]; left: number; top: number } | null>(null)
  const timer = useRef<number | null>(null)
  const subTimer = useRef<number | null>(null)

  const close = useCallback(() => {
    if (timer.current !== null) return
    setClosing(true)
    timer.current = window.setTimeout(onClose, CLOSE_MS)
  }, [onClose])

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      if (subTimer.current !== null) window.clearTimeout(subTimer.current)
    },
    [],
  )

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
      const it = items.find((x) => !x.separator && !x.submenu && x.key && x.key === e.key.toLowerCase())
      if (it && !it.separator && !it.disabled && it.action) {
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

  /** 悬停在带 submenu 的条目上时展开；延时一点再关，方便斜着划过去 */
  const openSub = (list: SubItem[], el: HTMLElement) => {
    if (subTimer.current !== null) {
      window.clearTimeout(subTimer.current)
      subTimer.current = null
    }
    const r = el.getBoundingClientRect()
    setSub({ items: list, left: r.right - 4, top: r.top - 4 })
  }
  const scheduleCloseSub = () => {
    if (subTimer.current !== null) window.clearTimeout(subTimer.current)
    subTimer.current = window.setTimeout(() => setSub(null), 180)
  }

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
      {items.map((it, i) => {
        if (it.separator) return <div key={i} className="menu-sep" />
        const hasSub = !!it.submenu?.length
        return (
          <button
            key={i}
            role="menuitem"
            className={`menu-item ${hasSub ? 'has-sub' : ''}`}
            disabled={it.disabled}
            onPointerEnter={(e) => {
              if (hasSub) openSub(it.submenu!, e.currentTarget)
              else scheduleCloseSub()
            }}
            onClick={(e) => {
              // 带二级菜单的条目：鼠标靠悬停展开，触摸没有悬停，点一下也要能展开
              if (hasSub) {
                openSub(it.submenu!, e.currentTarget)
                return
              }
              close()
              it.action?.()
            }}
          >
            <span className="menu-check">{it.checked ? '✓' : ''}</span>
            {it.icon !== undefined && <span className="menu-icon">{it.icon}</span>}
            <span className="menu-label">{it.label}</span>
            {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
            {hasSub && (
              <span className="menu-arrow">
                <IconCaretRight size={10} />
              </span>
            )}
          </button>
        )
      })}

      {sub && (
        <div
          className="menu menu-sub"
          role="menu"
          style={{ left: sub.left, top: sub.top }}
          onPointerEnter={() => {
            if (subTimer.current !== null) {
              window.clearTimeout(subTimer.current)
              subTimer.current = null
            }
          }}
          onPointerLeave={scheduleCloseSub}
        >
          {sub.items.map((s, i) => (
            <button
              key={i}
              role="menuitem"
              className="menu-item"
              disabled={s.disabled}
              onClick={() => {
                close()
                s.action()
              }}
            >
              <span className="menu-check" />
              {s.icon !== undefined && <span className="menu-icon">{s.icon}</span>}
              <span className="menu-label">{s.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  )
}
