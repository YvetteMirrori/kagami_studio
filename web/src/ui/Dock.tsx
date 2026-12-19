import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'

import { ResizeGrip } from './ResizeGrip'
import { SideTab } from './SideTab'

/**
 * 可停靠面板（Dock）的公共外壳。
 *
 * 目前有两处：左侧「检查器」和底部「编辑器」。之前两者的页签、拖动手柄、开关逻辑
 * 各写了一遍，差别只在方向：
 *
 *   left    面板 + 竖页签轨（在 .main-row 里和编排区并排）
 *   bottom  页签排贴在面板上沿（浮在编排区底边），面板在 .main-row 下面占高度
 *
 * 新增面板只要在 App 里放一个 `<Dock …>`，不用再抄一遍页签 / 手柄 / 开关。
 * 尺寸仍然由调用方传入（panelSize 那套 localStorage 偏好），Dock 自己不存状态。
 */

export interface DockTab {
  id: string
  label: string
}

export interface RemoteDockTab extends DockTab {
  /** 模块当前归属的设备显示名 */
  deviceName: string
  deviceOnline: boolean
}

export interface DockProps {
  side: 'left' | 'bottom'
  open: boolean
  /** 页签列表；左侧通常只有一个 */
  tabs: DockTab[]
  /** 当前选中的页签 id；单页签可省略 */
  active?: string
  /** 点页签（多页签时传被点中的 id）—— 是否「再点一下收起」由调用方决定 */
  onSelect: (id: string) => void
  /** 拖动改尺寸时的当前值（px） */
  size: number
  onResize: (next: number) => void
  resizeTitle: string
  /** 面板容器的 class，沿用既有样式名（inspector / editor-pane） */
  panelClass?: string
  /** 面板的无障碍名称 */
  ariaLabel?: string
  /**
   * 模块页签开始拖拽：按住握把，或鼠标按住整页签。
   * 是否阻止默认点击由调用方/Dock 内部分别处理。
   */
  onTabDragStart?: (id: string, event: PointerEvent<HTMLElement>) => void
  /** 模块页签的“移动到设备…”菜单：右击、触屏长按、握把按 Enter 都会打开 */
  onTabMenu?: (id: string, x: number, y: number) => void
  /** 其它设备上的模块（主机底部栏用来提示归属、离线等待和召回入口） */
  remoteTabs?: RemoteDockTab[]
  onRemoteSelect?: (id: string, event: MouseEvent<HTMLButtonElement>) => void
  children: ReactNode
}

interface ModuleBottomTabProps {
  tab: DockTab
  on: boolean
  onSelect: (id: string) => void
  onDragStart?: (id: string, event: PointerEvent<HTMLElement>) => void
  onMenu?: (id: string, x: number, y: number) => void
}

/**
 * 底部模块页签。
 * - 鼠标：按整页签或握把都可以拖模块；不拖动时点击仍然选中/收起。
 * - 触屏：握把是拖拽手柄（足够大，放在安全区域内拖动到设备卡片）；长按页签
 *   打开“移动到设备…”菜单，不依赖会和系统返回手势冲突的窗口边缘。
 */
function ModuleBottomTab({ tab, on, onSelect, onDragStart, onMenu }: ModuleBottomTabProps) {
  const pressRef = useRef<{ pointerId: number; x: number; y: number; timer: number; long: boolean } | null>(null)
  const suppressClickRef = useRef(false)

  function clearPress(): void {
    const press = pressRef.current
    if (press) {
      window.clearTimeout(press.timer)
      pressRef.current = null
    }
  }

  useEffect(() => {
    return () => {
      const press = pressRef.current
      if (press) window.clearTimeout(press.timer)
    }
  }, [])

  function handlePointerDown(e: PointerEvent<HTMLButtonElement>): void {
    suppressClickRef.current = false
    if (e.pointerType === 'mouse') {
      if (!onDragStart || e.button !== 0 || !e.isPrimary) return
      // 整页签鼠标拖拽，不 preventDefault，保持点击选中可用。
      onDragStart(tab.id, e)
      return
    }
    // 触屏/触控笔：长按页签打开目标设备菜单；拖动由大握把负责，避免和横向滚动冲突。
    if (!onMenu || !e.isPrimary) return
    clearPress()
    const pointerId = e.pointerId
    const x = e.clientX
    const y = e.clientY
    const timer = window.setTimeout(() => {
      const press = pressRef.current
      if (press && press.pointerId === pointerId) press.long = true
    }, 450)
    pressRef.current = { pointerId, x, y, timer, long: false }
  }

  function handlePointerMove(e: PointerEvent<HTMLButtonElement>): void {
    const press = pressRef.current
    if (!press || press.pointerId !== e.pointerId || press.long) return
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) clearPress()
  }

  function finishPress(e: PointerEvent<HTMLButtonElement>, openMenu: boolean): void {
    const press = pressRef.current
    if (!press || press.pointerId !== e.pointerId) return
    const long = press.long
    clearPress()
    if (long && openMenu && onMenu) {
      suppressClickRef.current = true
      onMenu(tab.id, press.x, press.y)
    }
  }

  function handleClick(e: MouseEvent<HTMLButtonElement>): void {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      e.preventDefault()
      e.stopPropagation()
      return
    }
    onSelect(tab.id)
  }

  function handleContextMenu(e: MouseEvent<HTMLButtonElement>): void {
    if (!onMenu) return
    e.preventDefault()
    e.stopPropagation()
    clearPress()
    // 触屏长按有时会先派发 contextmenu 再补一个 click；吞掉紧随其后的点击，
    // 下一次 pointerdown 会重置这个标记，不影响之后的正常点击。
    suppressClickRef.current = true
    onMenu(tab.id, e.clientX, e.clientY)
  }

  function handleGripKeyDown(e: KeyboardEvent<HTMLButtonElement>): void {
    if (!onMenu) return
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    onMenu(tab.id, rect.left, rect.bottom)
  }

  const title = on ? `收起${tab.label}` : `打开${tab.label}`

  return (
    <span className="module-tab-wrap">
      <button
        type="button"
        role="tab"
        aria-selected={on}
        className={`side-tab side-bottom ${on ? 'on' : ''}`}
        title={title}
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPress(e, true)}
        onPointerCancel={(e) => finishPress(e, false)}
        onContextMenu={handleContextMenu}
      >
        <span>{tab.label}</span>
      </button>
      {onDragStart && (
        <button
          type="button"
          className="module-tab-grip"
          aria-label={`移动${tab.label}到另一台设备`}
          title={onMenu ? '按住拖到设备卡片或窗口边缘；按 Enter 打开“移动到设备”菜单' : '按住拖到设备卡片或窗口边缘'}
          onPointerDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onDragStart(tab.id, e)
          }}
          onKeyDown={handleGripKeyDown}
        >
          ⠿
        </button>
      )}
    </span>
  )
}

export function Dock({
  side,
  open,
  tabs,
  active,
  onSelect,
  size,
  onResize,
  resizeTitle,
  panelClass = '',
  ariaLabel,
  onTabDragStart,
  onTabMenu,
  remoteTabs = [],
  onRemoteSelect,
  children,
}: DockProps) {
  // 单页签不传 active 时默认就是它
  const current = active ?? tabs[0]?.id
  const cls = `dock-panel ${panelClass}`.trim()

  if (side === 'left') {
    return (
      <>
        {open && (
          <aside className={cls} aria-label={ariaLabel}>
            {children}
          </aside>
        )}
        <div className="side-rail side-rail-left">
          {tabs.map((t) => (
            <SideTab
              key={t.id}
              side="left"
              label={t.label}
              open={open && current === t.id}
              onToggle={() => onSelect(t.id)}
            />
          ))}
          {open && <ResizeGrip axis="x" title={resizeTitle} value={size} onChange={onResize} />}
        </div>
      </>
    )
  }

  return (
    <div className="dock dock-bottom">
      <div className="bottom-tabs">
        <div className="bottom-tab-list" role="tablist" aria-label={ariaLabel}>
          {tabs.map((t) => {
            const on = open && current === t.id
            if (onTabDragStart || onTabMenu) {
              return <ModuleBottomTab key={t.id} tab={t} on={on} onSelect={onSelect} onDragStart={onTabDragStart} onMenu={onTabMenu} />
            }
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={on}
                className={`side-tab side-bottom ${on ? 'on' : ''}`}
                title={on ? `收起${t.label}` : `打开${t.label}`}
                onClick={() => onSelect(t.id)}
              >
                <span>{t.label}</span>
              </button>
            )
          })}
        </div>
        {remoteTabs.length > 0 && (
          <div className="remote-module-list" role="group" aria-label="其它设备上的模块">
            {remoteTabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`side-tab side-bottom remote-module-tab ${t.deviceOnline ? '' : 'offline'}`}
                title={`${t.label} 在「${t.deviceName}」${t.deviceOnline ? '（在线）' : '（离线，等待重连；点击可召回）'}`}
                aria-label={`${t.label}，在「${t.deviceName}」${t.deviceOnline ? '在线' : '离线'}；打开移动/召回菜单`}
                onClick={(e) => onRemoteSelect?.(t.id, e)}
              >
                <span>{t.label}</span>
                <span className="remote-module-device">
                  {t.deviceName}
                  {!t.deviceOnline && ' · 离线'}
                </span>
              </button>
            ))}
          </div>
        )}
        {open && <ResizeGrip axis="y" title={resizeTitle} value={size} onChange={onResize} />}
      </div>
      {open && (
        <section className={cls} aria-label={ariaLabel}>
          {children}
        </section>
      )}
    </div>
  )
}
