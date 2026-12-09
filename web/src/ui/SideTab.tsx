/**
 * 贴在主区域边缘的小页签。
 *
 * 原来检查器和调音台是**常驻面板**：检查器占左边 220px，调音台占下面一大块。
 * 它们其实不是每时每刻都要看的，却一直挤压编排区（平板上尤其明显）。
 * 改成：边缘留一个小页签，点一下面板**浮在内容上面**，关掉布局就还回来。
 */
export function SideTab({
  side,
  label,
  open,
  onToggle,
}: {
  side: 'left' | 'bottom'
  label: string
  open: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      className={`side-tab side-${side} ${open ? 'on' : ''}`}
      aria-pressed={open}
      aria-label={label}
      title={`${open ? '收起' : '打开'}${label}`}
      onClick={onToggle}
    >
      <span>{label}</span>
    </button>
  )
}
