import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

import { useTheme } from './theme'

/** 元素的大小（ResizeObserver） */
export function useSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return size
}

/**
 * 在 canvas 上画图：按设备像素比放大，尺寸跟着父元素；deps 变了就重画。
 * draw 拿到的是 CSS 像素坐标的 context。
 */
export function useCanvas(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drawRef = useRef(draw)
  // canvas 的颜色是从 CSS 变量读的，切主题时 CSS 变了但 deps 没变，
  // 所以把主题本身也当成依赖，逼一次重画
  const { theme } = useTheme()
  useLayoutEffect(() => {
    drawRef.current = draw
  })
  const [size, setSize] = useState({ w: 0, h: 0 })

  useLayoutEffect(() => {
    const c = ref.current
    const parent = c?.parentElement
    if (!c || !parent) return
    const update = () => setSize({ w: parent.clientWidth, h: parent.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(parent)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const c = ref.current
    if (!c || size.w === 0 || size.h === 0) return
    const dpr = Math.min(2, devicePixelRatio || 1)
    if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) {
      c.width = Math.round(size.w * dpr)
      c.height = Math.round(size.h * dpr)
      c.style.width = `${size.w}px`
      c.style.height = `${size.h}px`
    }
    const g = c.getContext('2d')
    if (!g) return
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, size.w, size.h)
    drawRef.current(g, size.w, size.h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, theme, ...deps])

  return ref
}

/** 颜色加透明度：#rrggbb → rgba */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}
