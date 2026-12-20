import { appIconSrc, useAppIcon, useTheme } from './theme'

/**
 * 应用标记（menubar 左上角、文件菜单顶部、「关于」里都用它）。
 *
 * 图标有两版，用户在「个性化」里挑；浅色主题下螃蟹会换成蓝紫色版本，
 * 否则浅灰的螃蟹放在白底上几乎看不见。具体映射见 theme.ts 的 appIconSrc()。
 */
export default function AppMark({ className = '' }: { className?: string }) {
  const { theme } = useTheme()
  const { icon } = useAppIcon()
  return (
    <img
      className={`app-mark ${className} ${icon}`}
      src={appIconSrc(icon, theme)}
      alt=""
      draggable={false}
    />
  )
}
