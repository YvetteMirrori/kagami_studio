import { useState, type ReactNode } from 'react'

import type { Session } from '../daw/sessionContext'
import { useKeyPlatform } from './keys'
import { QUICK_ACTIONS, realActions, titleOf } from './quickActions'
import {
  APP_ICONS,
  FONT_SIZES,
  appIconSrc,
  useAppIcon,
  useFontSize,
  useTheme,
  type Theme,
} from './theme'
import { themePack } from './themes'

/** 菜单栏右侧的按钮区（不含前面的竖线分隔，那条由 MenuBar 自己画） */
export function QuickBar({ ids, s }: { ids: string[]; s: Session }) {
  // 订阅快捷键平台设置：变更时重渲染，sc() 的文案才会跟着更新
  useKeyPlatform()
  // 按 QUICK_ACTIONS 的固定顺序渲染，用户勾选的顺序不影响排列
  const shown = QUICK_ACTIONS.filter((a) => ids.includes(a.id))
  return (
    <>
      {shown.map((a) => {
        if (a.id.startsWith('sep')) {
          return <span key={a.id} className="quick-sep" />
        }
        const usable = a.enabled ? a.enabled(s) : true
        const active = a.active ? a.active(s) : false
        return (
          <button
            key={a.id}
            className={`quick-btn ${a.icon ? 'icon' : ''}${active ? ' on' : ''}`}
            title={titleOf(a)}
            aria-label={a.label}
            disabled={!usable}
            onPointerDown={(e) => {
              e.preventDefault()
              if (!usable) return
              a.run(s)
            }}
          >
            {a.icon ?? a.label}
          </button>
        )
      })}
    </>
  )
}

/** 个性化设置对话框 */
export function QuickConfig({
  ids,
  onToggle,
  onReset,
  onClose,
  theme,
  onTheme,
}: {
  ids: string[]
  onToggle: (id: string) => void
  onReset: () => void
  onClose: () => void
  theme: Theme
  onTheme: (t: Theme) => void
}) {
  const font = useFontSize()
  const appIcon = useAppIcon()
  const { themes } = useTheme()
  // 分区折叠状态：快速功能区最长（16 项），默认收起；字号 / 主题常用，默认展开
  const [openSec, setOpenSec] = useState<Record<string, boolean>>({
    quick: false,
    font: true,
    theme: true,
    icon: true,
  })
  const toggleSec = (id: string) => setOpenSec((o) => ({ ...o, [id]: !o[id] }))

  return (
    <div className="quick-cfg-mask" onPointerDown={onClose}>
      <div className="quick-cfg" onPointerDown={(e) => e.stopPropagation()}>
        <div className="quick-cfg-head">
          <span>个性化</span>
          <button className="quick-cfg-x" title="关闭" onPointerDown={onClose}>
            ×
          </button>
        </div>

        <div className="quick-cfg-body">
        <Section id="quick" title="快速功能区" count={`${ids.length}/${realActions.length}`} open={openSec.quick} onToggle={() => toggleSec('quick')}>
        <div className="quick-cfg-hint">
          勾选的按钮会显示在菜单栏右侧、竖线 <b>|</b> 之后。
        </div>
        <div className="quick-cfg-list">
          {realActions.map((a) => (
            <label key={a.id} className="quick-cfg-row">
              <input
                type="checkbox"
                checked={ids.includes(a.id)}
                onChange={() => onToggle(a.id)}
              />
              <span className="quick-cfg-label">{a.label}</span>
              <span className="quick-cfg-title">{titleOf(a)}</span>
            </label>
          ))}
        </div>
        </Section>
        <Section id="font" title="字号" open={openSec.font} onToggle={() => toggleSec('font')}>
        <div className="quick-cfg-fonts">
          {FONT_SIZES.map((f) => (
            <button
              key={f.id}
              className={`quick-font ${font.font === f.id ? 'on' : ''}`}
              title={f.hint}
              onPointerDown={() => font.setFont(f.id)}
            >
              <span className="quick-font-sample" style={{ fontSize: `${f.px}px` }}>
                小节 1.1.1
              </span>
              <span className="quick-font-label">
                {f.label} · {f.px}px
              </span>
            </button>
          ))}
        </div>

        </Section>
        <Section id="theme" title="主题" open={openSec.theme} onToggle={() => toggleSec('theme')}>
        <div className="quick-cfg-themes">
          {themes.map((t) => {
            // 自定义主题没有对应的 .quick-theme-swatch.<id> 样式，用包里的两个颜色画个渐变
            const tk = themePack(t.id)?.tokens
            const swatch = tk
              ? { background: `linear-gradient(135deg, ${tk['--bg1'] ?? '#313238'} 0 50%, ${tk['--accent'] ?? '#8f74ff'} 50% 100%)` }
              : undefined
            return (
              <button
                key={t.id}
                className={`quick-theme ${theme === t.id ? 'on' : ''}`}
                title={t.hint}
                onPointerDown={() => onTheme(t.id)}
              >
                <span className={`quick-theme-swatch ${t.id}`} style={swatch} />
                <span className="quick-theme-label">{t.label}</span>
                <span className="quick-theme-hint">{t.hint}</span>
              </button>
            )
          })}
        </div>

        </Section>
        <Section id="icon" title="应用图标" open={openSec.icon} onToggle={() => toggleSec('icon')}>
        <div className="quick-cfg-fonts">
          {APP_ICONS.map((ic) => (
            <button
              key={ic.id}
              className={`quick-font app-icon-opt ${appIcon.icon === ic.id ? 'on' : ''}`}
              title={ic.hint}
              onPointerDown={() => appIcon.setIcon(ic.id)}
            >
              <img className="app-icon-preview" src={appIconSrc(ic.id, theme)} alt="" draggable={false} />
              <span className="quick-font-label">{ic.label}</span>
            </button>
          ))}
        </div>
        <div className="quick-cfg-hint">
          此图标用于菜单栏左上角、「文件」菜单顶部和「关于」窗口；平板设备上还会同步为桌面图标。
          小螃蟹图标在浅色主题下会切换为蓝紫色版本。切换桌面图标时，系统会短暂返回桌面，
          重新点击图标即可。
        </div>
        </Section>
        {/* 快捷键写法已移到「设置 → 快捷键」 */}
        {/* 音高模型已移到「设置 → 音高模型」 */}
        {/* 测试与日志已移到「设置 → 测试与日志」 */}
        </div>
        <div className="quick-cfg-foot">
          <button className="quick-cfg-btn" onPointerDown={onReset}>
            恢复默认
          </button>
          <button className="quick-cfg-btn primary" onPointerDown={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * 个性化面板里的一个可折叠分区。
 *
 * 整块面板原来是一条长列表，快速功能区那 16 个勾选框把字号 / 主题挤到很下面。
 * 现在每块都能折叠，最长的那个默认收起，打开面板第一眼看到的是常用项。
 */
function Section({
  title,
  count,
  open,
  onToggle,
  children,
}: {
  id: string
  title: string
  count?: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div className={`quick-sec ${open ? 'open' : ''}`}>
      <button className="quick-sec-head" onClick={onToggle} title={open ? '收起' : '展开'}>
        <span className="quick-sec-caret">{open ? '▾' : '▸'}</span>
        <span className="quick-sec-title">{title}</span>
        {count && <span className="quick-sec-count">{count}</span>}
      </button>
      {open && <div className="quick-sec-body">{children}</div>}
    </div>
  )
}
