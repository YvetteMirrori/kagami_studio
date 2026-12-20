import type { ReactNode } from 'react'

/**
 * 快速功能区的图标。
 *
 * 为什么全用 SVG 而不是 ↖ ⬚ ✂ 这类字形：这些字符的笔画天生很细、各家字体的
 * 粗细和比例还不一样，平板上放大之后不是看不清就是显得单薄；SVG 可以自己定
 * 线宽（统一 2）和留白，和「撤销 / 重做」那两个保持同一套观感。
 *
 * 统一 24×24 画布、stroke=currentColor，颜色跟着按钮文字色走。
 */
function Svg({ children, fill = false }: { children: ReactNode; fill?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}

/** 选择：箭头光标（实心，最好认） */
export const IconPointer = () => (
  <Svg fill>
    <path d="M6 2.6v16.2l4.3-3.9 2.7 5.9 2.8-1.3-2.7-5.8 5.8-.6z" />
  </Svg>
)

/** 框选：虚线矩形 */
export const IconMarquee = () => (
  <Svg>
    <rect x="3.5" y="3.5" width="17" height="17" rx="1.6" strokeDasharray="3.4 2.6" />
  </Svg>
)

/** 全选：角标注记 + 中间实体 */
export const IconSelectAll = () => (
  <Svg>
    <rect x="7.5" y="7.5" width="9" height="9" rx="1.2" />
    <path d="M3.5 7.5V4.6a1.1 1.1 0 0 1 1.1-1.1H7.5M16.5 3.5h2.9a1.1 1.1 0 0 1 1.1 1.1v2.9M20.5 16.5v2.9a1.1 1.1 0 0 1-1.1 1.1h-2.9M7.5 20.5H4.6a1.1 1.1 0 0 1-1.1-1.1v-2.9" />
  </Svg>
)

/** 剪切：剪刀 */
export const IconCut = () => (
  <Svg>
    <circle cx="6" cy="18" r="2.4" />
    <circle cx="6" cy="6" r="2.4" />
    <path d="M8.2 16.6 20 6.4M8.2 7.4 20 17.6" />
  </Svg>
)

/** 拷贝：两张叠起来的纸 */
export const IconCopy = () => (
  <Svg>
    <rect x="8.8" y="8.8" width="11.6" height="11.6" rx="1.8" />
    <path d="M15.2 6.2V5.4A1.6 1.6 0 0 0 13.6 3.8H5.4A1.6 1.6 0 0 0 3.8 5.4v8.2a1.6 1.6 0 0 0 1.6 1.6h.8" />
  </Svg>
)

/** 粘贴：带夹子的剪贴板 */
export const IconPaste = () => (
  <Svg>
    <path d="M9 5H6.6A1.6 1.6 0 0 0 5 6.6v13A1.6 1.6 0 0 0 6.6 21h10.8a1.6 1.6 0 0 0 1.6-1.6v-13A1.6 1.6 0 0 0 17.4 5H15" />
    <rect x="9" y="2.8" width="6" height="4.4" rx="1.2" />
    <path d="M9 12.5h6M9 16.5h3.6" />
  </Svg>
)

/** 删除：垃圾桶 */
export const IconDelete = () => (
  <Svg>
    <path d="M3.8 6.4h16.4M9.4 6.4V4.6a1.1 1.1 0 0 1 1.1-1.1h3a1.1 1.1 0 0 1 1.1 1.1v1.8" />
    <path d="M6.3 6.4v12.7A1.9 1.9 0 0 0 8.2 21h7.6a1.9 1.9 0 0 0 1.9-1.9V6.4" />
    <path d="M10.2 10.6v6M13.8 10.6v6" />
  </Svg>
)

/** 切开：虚线在中间，两侧断开 */
export const IconSplit = () => (
  <Svg>
    <path d="M12 2.8v18.4" strokeDasharray="2.6 2.6" />
    <path d="M3.6 7.6h5.2M15.2 7.6h5.2M3.6 16.4h5.2M15.2 16.4h5.2" />
  </Svg>
)

/** 重复：一张纸 + 右上角的加号 */
export const IconDuplicate = () => (
  <Svg>
    <rect x="3.6" y="3.6" width="11" height="11" rx="1.8" />
    <path d="M10.6 20.4h7.8a2 2 0 0 0 2-2v-7.8" />
    <path d="M17 12.6v4.6M14.7 15h4.6" />
  </Svg>
)

/** 保存：向下装进托盘 */
export const IconSave = () => (
  <Svg>
    <path d="M12 3.4v11.4" />
    <path d="M7.6 10.6 12 15l4.4-4.4" />
    <path d="M4 16.6v1.9A2.1 2.1 0 0 0 6.1 20.6h11.8A2.1 2.1 0 0 0 20 18.5v-1.9" />
  </Svg>
)

/** 循环：首尾相接的箭头 */
export const IconCycle = () => (
  <Svg>
    <path d="M4.2 12a7.8 7.8 0 0 1 13.3-5.5L20.4 9" />
    <path d="M20.4 4.6V9h-4.4" />
    <path d="M19.8 12a7.8 7.8 0 0 1-13.3 5.5L3.6 15" />
    <path d="M3.6 19.4V15h4.4" />
  </Svg>
)

/** 节拍器：三角外壳 + 摆锤 */
export const IconMetronome = () => (
  <Svg>
    <path d="M9.4 3.4h5.2l4.2 17.2H5.2z" />
    <path d="M7.6 14.6h8.8" />
    <path d="M12 16.8 16.4 7.2" />
  </Svg>
)

/** 调音台：几根推子 */
export const IconMixer = () => (
  <Svg>
    <path d="M6 3.6v16.8M12 3.6v16.8M18 3.6v16.8" />
    <rect x="4" y="8" width="4" height="3.4" rx="1" fill="currentColor" stroke="none" />
    <rect x="10" y="13.4" width="4" height="3.4" rx="1" fill="currentColor" stroke="none" />
    <rect x="16" y="6" width="4" height="3.4" rx="1" fill="currentColor" stroke="none" />
  </Svg>
)

/** 检查器：侧栏 + 内容块 */
export const IconInspector = () => (
  <Svg>
    <rect x="3.4" y="4" width="17.2" height="16" rx="2" />
    <path d="M9.6 4v16" />
    <path d="M12.6 8.6h4.8M12.6 12h4.8M12.6 15.4h3" />
  </Svg>
)

/** 放大：放大镜 + 加号 */
export const IconZoomIn = () => (
  <Svg>
    <circle cx="10.6" cy="10.6" r="6.6" />
    <path d="M15.6 15.6 21 21" />
    <path d="M10.6 7.8v5.6M7.8 10.6h5.6" />
  </Svg>
)

/** 缩小：放大镜 + 减号 */
export const IconZoomOut = () => (
  <Svg>
    <circle cx="10.6" cy="10.6" r="6.6" />
    <path d="M15.6 15.6 21 21" />
    <path d="M7.8 10.6h5.6" />
  </Svg>
)

/**
 * 剪刀工具（模式）：剪刀 + 一条虚线剪切线。
 * 和「剪切」（纯剪刀，把片段挪进剪贴板）区分开 —— 这个工具是「在点的地方把片段切开」。
 */
export const IconToolScissors = () => (
  <Svg>
    <circle cx="6.2" cy="17.4" r="2.2" />
    <circle cx="6.2" cy="6.6" r="2.2" />
    <path d="M8.1 16.4 15 11.6M8.1 7.6 15 12.4" />
    <path d="M18 3.4v17.2" strokeDasharray="2.4 2.4" />
  </Svg>
)

/** 胶水：两段各自完整、中间被接缝连起来（不是「加号」，也不是「减号」） */
export const IconGlue = () => (
  <Svg>
    <path d="M3.4 6.6h6.2v10.8H3.4z" />
    <path d="M14.4 17.4h6.2V6.6h-6.2" />
    <path d="M11.4 12h1.2" strokeDasharray="1.2 1.4" />
  </Svg>
)

/** 橡皮擦：斜放的橡皮块 + 底下的擦痕 */
export const IconEraser = () => (
  <Svg>
    <path d="M9.6 20.4h10.8" />
    <path d="M13.6 4.2 4.8 13a1.6 1.6 0 0 0 0 2.3l3.9 3.9a1.6 1.6 0 0 0 2.3 0l8.8-8.8a1.6 1.6 0 0 0 0-2.3l-3.9-3.9a1.6 1.6 0 0 0-2.3 0z" />
    <path d="M10.2 7.6 17.4 14.8" />
  </Svg>
)
/** 撤销：逆时针弧线 + 左上箭头（各家软件通用的样子） */
export const IconUndo = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 5 3 11 9 11" />
    <path d="M4.6 16.5a8 8 0 1 0 1.9-9.9L3 11" />
  </svg>
)

/** 重做：把撤销的弧线左右镜像 */
export const IconRedo = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="21 5 21 11 15 11" />
    <path d="M19.4 16.5a8 8 0 1 1-1.9-9.9L21 11" />
  </svg>
)