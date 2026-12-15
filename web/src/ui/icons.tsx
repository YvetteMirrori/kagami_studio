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
/* ---- 设置：一级菜单里每个分项一个图标 ---- */
/*
 * 同样是内联 SVG：菜单项在不同系统上的字体差异会让 Unicode 符号走形，
 * 而这些图标是「设置」的第一眼识别物，走形尤其明显。
 */

/** 语言：地球 + 经线 */
export function IconGlobe({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="5.8" />
      <path d="M2.2 8h11.6" />
      <path d="M8 2.2c1.6 1.7 2.4 3.7 2.4 5.8s-.8 4.1-2.4 5.8c-1.6-1.7-2.4-3.7-2.4-5.8S6.4 3.9 8 2.2z" />
    </svg>
  )
}

/** 快捷键：键盘 */
export function IconKeyboard({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1.6" y="4" width="12.8" height="8" rx="1.6" />
      <path d="M3.6 6.6h.9M6 6.6h.9M8.4 6.6h.9M10.8 6.6h.9" />
      <path d="M3.6 9.2h.9M10.8 9.2h.9" />
      <path d="M6 9.2h4" />
    </svg>
  )
}

/** 音高模型：波形 */
export function IconWave({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1.8 8h1.4" />
      <path d="M5 4.4v7.2" />
      <path d="M8 1.9v12.2" />
      <path d="M11 5.6v4.8" />
      <path d="M12.8 8h1.4" />
    </svg>
  )
}

/** 内存：芯片 */
export function IconChip({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="4" width="8" height="8" rx="1.4" />
      <path d="M6.4 1.8v2.2M9.6 1.8v2.2M6.4 12v2.2M9.6 12v2.2" />
      <path d="M1.8 6.4h2.2M1.8 9.6h2.2M12 6.4h2.2M12 9.6h2.2" />
    </svg>
  )
}

/** 测试与日志：烧瓶 */
export function IconFlask({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6.3 2.2v3.9L2.9 12.2a1.1 1.1 0 0 0 .95 1.6h8.3a1.1 1.1 0 0 0 .95-1.6L9.7 6.1V2.2" />
      <path d="M5.3 2.2h5.4" />
      <path d="M4.3 9.6h7.4" />
    </svg>
  )
}

/**
 * 设置总入口：齿轮。
 *
 * 不用「一整圈锯齿多边形」的画法 —— 16px 下那些锯齿会糊成一团。
 * 改成外环 + 8 根短齿 + 中心小圆：笔画少、每个齿之间有清晰间隙，
 * 14px 时仍然认得出是齿轮。
 */
export function IconGear({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="4.2" />
      <circle cx="8" cy="8" r="1.8" />
      <path d="M8 1.1v1.5M8 13.4v1.5M1.1 8h1.5M13.4 8h1.5" />
      <path d="M3.12 3.12l1.06 1.06M11.82 11.82l1.06 1.06M12.88 3.12l-1.06 1.06M4.18 11.82l-1.06 1.06" />
    </svg>
  )
}
/** 外观：调色板。三滴颜料 + 一个拇指孔，比「画刷」在 14px 下更容易认 */
export function IconPalette({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 1.6c3.5 0 6.4 2.6 6.4 5.8 0 1.6-1.2 2.6-2.7 2.6h-1.3c-.9 0-1.6.7-1.6 1.6 0 .5.2.9.5 1.3.3.4.4.8.4 1.2 0 .9-.7 1.5-1.7 1.5C4.5 15.6 1.6 12.6 1.6 8.6S4.5 1.6 8 1.6z" />
      <circle cx="5.4" cy="6.4" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="8.6" cy="5.2" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="11.2" cy="7.4" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** 功能包：拼图块 */
export function IconPuzzle({ size = 14 }: IconProps) {
  return (
    <svg {...base(size)} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.3 5.6h2.1a1.35 1.35 0 1 1 2.35-1.05V5.6h2.4v2.1a1.35 1.35 0 1 0 1.15 2.4h1.3v2.3h-2.4a1.35 1.35 0 1 0-2.45 1.15V14H2.3z" />
    </svg>
  )
}
