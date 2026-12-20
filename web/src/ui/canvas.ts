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

/**
 * 颜色加透明度。
 *
 * **必须走 rgbOf**：原来直接 `parseInt(hex.slice(1), 16)`，只认 `#rrggbb`。
 * 而 `--cv-ink` 在深色主题里是 **`#fff`**（三位缩写），那条路径会把 0x0fff
 * 拆成 (0, 15, 255) —— 于是 `alpha(cvInk(), 0.62)` 画出来的波形是**纯蓝**
 * （rgba(0,15,255,0.62)）而不是白色。用户反馈"波形那个群青色根本看不清"
 * 就是这里。
 */
export function alpha(hex: string, a: number): string {
  const c = rgbOf(hex)
  if (!c) return hex
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`
}

/** #rrggbb / #rgb / rgb(r,g,b) / rgba(...) → [r, g, b]；解析不了返回 null */
function rgbOf(value: string): [number, number, number] | null {
  const v = value.trim()
  const m = v.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])]
  let h = v
  if (h.startsWith('#')) h = h.slice(1)
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
  if (!/^[0-9a-f]{6}$/i.test(h)) return null
  const n = parseInt(h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** WCAG 相对亮度 */
export function luminance(rgb: [number, number, number]): number {
  const f = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2])
}

export function contrast(a: [number, number, number], b: [number, number, number]): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/**
 * 片段底色：深色主题下保证轨道色和泳道背景分得开。
 *
 * 为什么需要：原来固定用 0.32 的透明度。深色主题下泳道是 #202125，
 * 混出来的实际亮度只比背景高一点点 —— 青/蓝/紫这类颜色最惨（蓝色对亮度的
 * 贡献只有 7%）。实测 #6c8fd9（贝斯那条）混出来对比度只有 **1.65 : 1**，
 * 基本糊成一片；黄色 #d9a441 有 1.91 : 1 看着还行 —— 所以问题不是"全都太暗"，
 * 而是"蓝/紫/粉格外看不清"。
 *
 * 做法（只对深色主题）：
 *  1. 从 baseAlpha 开始，对比度不够就往上涨（上限 maxAlpha），
 *     取第一个达到 minContrast 的值 —— 相当于"把颜色压得更实"；
 *  2. 涨到上限还不够（颜色本身太暗），再把颜色往白里提，最多提 60%。
 *
 * **浅色主题原样返回。** 试过在浅色底上用同一套逻辑，结果所有颜色都顶到
 * 上限 0.62 也才 1.5~2.0 —— 浅底上"更实"不等于"更清楚"，要改得往深里调，
 * 那是另一件事，不做在同一个函数里瞎猜。
 *
 * @param color      轨道色
 * @param lane       泳道背景色
 * @param baseAlpha  期望的透明度
 * @param minContrast 最低对比度。WCAG 正文要 4.5，但这是大面积色块不是正文，
 *                    2.2 已经能把颜色和背景分开了。
 * @param maxAlpha   透明度上限，太实会盖住波形
 */
export function clipFill(
  color: string,
  lane: string,
  baseAlpha: number,
  minContrast = 2.2,
  maxAlpha = 0.62,
): string {
  const c = rgbOf(color)
  const bg = rgbOf(lane)
  // 解析不了（主题变量是渐变/关键字之类）就退回原来的行为，别把界面画坏
  if (!c || !bg) return alpha(color.startsWith('#') ? color : '#888888', baseAlpha)
  // 浅色主题不动
  if (luminance(bg) >= 0.5) return alpha(color, baseAlpha)

  const at = (rgb: [number, number, number], a: number) => {
    const mixed: [number, number, number] = [
      bg[0] + (rgb[0] - bg[0]) * a,
      bg[1] + (rgb[1] - bg[1]) * a,
      bg[2] + (rgb[2] - bg[2]) * a,
    ]
    return contrast(mixed, bg)
  }

  // 第 1 步：加实
  for (let a = baseAlpha; a <= maxAlpha + 1e-6; a += 0.02) {
    if (at(c, a) >= minContrast) return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a.toFixed(2)})`
  }
  // 第 2 步：颜色本身太暗，往白里提
  for (let t = 0.05; t <= 0.6 + 1e-6; t += 0.05) {
    const lifted: [number, number, number] = [
      Math.round(c[0] + (255 - c[0]) * t),
      Math.round(c[1] + (255 - c[1]) * t),
      Math.round(c[2] + (255 - c[2]) * t),
    ]
    if (at(lifted, maxAlpha) >= minContrast) {
      return `rgba(${lifted[0]}, ${lifted[1]}, ${lifted[2]}, ${maxAlpha})`
    }
  }
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${maxAlpha})`
}
