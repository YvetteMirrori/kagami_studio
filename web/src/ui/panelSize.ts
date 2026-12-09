import { useCallback, useEffect, useState } from 'react'

/**
 * 检查器宽度 / 下方编辑区高度——用户可以拖动手柄自己调。
 *
 * 存在 localStorage（每台设备各自记），不跟着工程走：
 * 这是「这块屏幕怎么摆」的偏好，不是文档内容。
 */

const KEY = 'kagami.panelSize'

/** 检查器宽度的上下限。下限要能放下「源内起点 2.00 秒」这一行不被压碎 */
export const INSP_MIN = 180
export const INSP_MAX = 520

/** 下方编辑区高度：下限留一行内容，上限留出编排区 */
export const BOTTOM_MIN = 110
export const BOTTOM_MAX = 560

interface PanelSize {
  inspW: number
  bottomH: number
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** 默认调音台高度：和原来 CSS 里的 min(46vh, 380px) 对齐 */
function defaultBottomH(): number {
  return clamp(Math.round(window.innerHeight * 0.46), BOTTOM_MIN, 380)
}

function defaults(): PanelSize {
  return { inspW: 240, bottomH: defaultBottomH() }
}

function load(): PanelSize {
  const d = defaults()
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return d
    const p = JSON.parse(raw) as Partial<PanelSize>
    return {
      inspW: clamp(Number(p.inspW) || d.inspW, INSP_MIN, INSP_MAX),
      bottomH: clamp(Number(p.bottomH) || d.bottomH, BOTTOM_MIN, BOTTOM_MAX),
    }
  } catch {
    return d
  }
}

export function usePanelSize() {
  const [size, setSize] = useState<PanelSize>(load)

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(size))
    } catch {
      // 隐私模式写不进去，忽略
    }
  }, [size])

  const resizeInsp = useCallback((w: number) => {
    setSize((s) => ({ ...s, inspW: Math.round(clamp(w, INSP_MIN, INSP_MAX)) }))
  }, [])

  const resizeBottom = useCallback((h: number) => {
    setSize((s) => ({ ...s, bottomH: Math.round(clamp(h, BOTTOM_MIN, BOTTOM_MAX)) }))
  }, [])

  return { ...size, resizeInsp, resizeBottom }
}
