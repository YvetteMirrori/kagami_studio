/**
 * 走带按钮的图标。
 *
 * 为什么不用字符：原来是 `⏮ ■ ▶ ⟲ ♩` 这几个 Unicode 字符，在 Windows 上
 * 由 Segoe UI Symbol 渲染，看着是一套图标；到了 Ubuntu，
 *    · U+23EE（⏮）**没有任何字体覆盖**，直接显示成缺字方块；
 *    · U+25A0/25B6/2669 落到 DejaVu Sans Mono（等宽字体），粗细和宽度都不一样；
 *    · U+27F2（⟲）落到 DejaVu Sans。
 * 结果就是同一排按钮在两个系统上完全不是一回事。
 *
 * 内联 SVG 不依赖系统字体，任何平台都一模一样。
 * 颜色统一用 currentColor，跟着按钮的 color（包括 .on 状态）走。
 */

interface IconProps {
  size?: number
}

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 16 16',
  'aria-hidden': true as const,
  focusable: 'false' as const,
})

/** 回到开头：竖线 + 左三角 */
export function IconSkipStart({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="currentColor">
      <rect x="2.5" y="3" width="1.7" height="10" rx="0.4" />
      <path d="M13.4 3.5a.5.5 0 0 0-.75-.43L5.9 7.57a.5.5 0 0 0 0 .86l6.75 4.5a.5.5 0 0 0 .75-.43z" />
    </svg>
  )
}

/** 停止：圆角方块 */
export function IconStop({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="currentColor">
      <rect x="3.4" y="3.4" width="9.2" height="9.2" rx="1.4" />
    </svg>
  )
}

/** 播放：三角 */
export function IconPlay({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="currentColor">
      <path d="M4.9 3.3a.6.6 0 0 0-.9.52v8.36a.6.6 0 0 0 .9.52l7.2-4.18a.6.6 0 0 0 0-1.04z" />
    </svg>
  )
}

/** 暂停：两条竖杠（播放中时用它，比「三角变色」更明确） */
export function IconPause({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="currentColor">
      <rect x="4" y="3.2" width="3.1" height="9.6" rx="0.8" />
      <rect x="8.9" y="3.2" width="3.1" height="9.6" rx="0.8" />
    </svg>
  )
}

/** 循环：带箭头的圆弧 */
export function IconLoop({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.1 8a5.1 5.1 0 1 1-1.9-3.95" />
      <path d="M13.4 2.7v3.2h-3.2" />
    </svg>
  )
}

/** 节拍器：梯形外壳 + 摆杆 */
export function IconMetronome({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6.1 2.8h3.8l2.5 10.4H3.6z" />
      <path d="M7.6 12.4 10.9 5" />
    </svg>
  )
}

/** 降号 ♭：竖杆 + 圆腹。原来是 U+266D，各系统字体形状不同 */
export function IconFlat({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="currentColor">
      <path d="M7.3 2.3a.85.85 0 0 0-1.7 0v9.9c0 .62.63 1.01 1.17.74l2.85-1.34a2.9 2.9 0 0 0 1.62-2.6v-.5c0-.78-.7-1.35-1.46-1.17-.34.08-.67.2-.98.36L8.6 9.24V2.3z" />
    </svg>
  )
}

/** 升号 ♯：两条竖线 + 两条横线。原来是 U+266F */
export function IconSharp({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round">
      <path d="M6.2 2.9v10.2M9.9 2.9v10.2" />
      <path d="M3.4 6.1h9.2M3.4 9.9h9.2" />
    </svg>
  )
}

/** 折叠箭头（收起时朝右） */
export function IconCaretRight({ size = 12 }: IconProps) {
  return (
    <svg {...base(size)} fill="currentColor">
      <path d="M6.1 3.4a.5.5 0 0 0-.75.43v8.34a.5.5 0 0 0 .75.43l6.3-4.17a.5.5 0 0 0 0-.86z" />
    </svg>
  )
}

/** 折叠箭头（展开时朝下） */
export function IconCaretDown({ size = 12 }: IconProps) {
  return (
    <svg {...base(size)} fill="currentColor">
      <path d="M3.4 6.1a.5.5 0 0 0 .43.75h8.34a.5.5 0 0 0 .43-.75l-4.17-6.3a.5.5 0 0 0-.86 0z" transform="rotate(180 8 8)" />
    </svg>
  )
}