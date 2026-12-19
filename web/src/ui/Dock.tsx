import type { PointerEvent, ReactNode } from 'react'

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
  /** 模块页签：按住页签旁的手柄拖到窗口边缘，把模块移到另一台设备 */
  onTabDragStart?: (id: string, event: PointerEvent<HTMLElement>) => void
  children: ReactNode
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
            const tab = (
              <button
                key={onTabDragStart ? undefined : t.id}
                role="tab"
                aria-selected={on}
                className={`side-tab side-bottom ${on ? 'on' : ''}`}
                title={on ? `收起${t.label}` : `打开${t.label}`}
                onClick={() => onSelect(t.id)}
              >
                <span>{t.label}</span>
              </button>
            )
            if (!onTabDragStart) return tab
            return (
              <span className="module-tab-wrap" key={t.id}>
                {tab}
                <button
                  type="button"
                  className="module-tab-grip"
                  aria-label={`拖动${t.label}到另一台设备`}
                  title="按住拖到窗口边缘，把模块移动到另一台设备"
                  onPointerDown={(e) => {
                    e.preventDefault()
                    onTabDragStart(t.id, e)
                  }}
                >
                  ⠿
                </button>
              </span>
            )
          })}
        </div>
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
