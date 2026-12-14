/**
 * 编排区各模块共用的坐标与绘制基元。
 *
 * 标尺和各条 lane 画的是同一条时间轴：小节线、拍线、刻度必须严丝合缝地对上，
 * 所以「时间 ↔ 像素」的换算（View）和网格绘制只留一份，谁也别自己另算一套。
 */
import { barAtBeat, barsInRange, timeOf } from '../../daw/grid'
import type { Session } from '../../daw/sessionContext'
import { cssVar } from '../theme'

/** 左侧轨道头的宽度：lane 的 x=0 从这里开始，所有像素换算都要先让出它 */
export const HEAD_W = 210
/** 音轨行高：轨道头和泳道必须同高，所以只留这一份 */
export const ROW_H = 66
/** 片段左右边缘的拖拽热区宽度 */
export const EDGE = 6

/** 时间轴视图：t 是秒，x 是 lane 内的像素（不含左侧表头） */
export interface View {
  scrollT: number
  zoom: number
  width: number
  x: (t: number) => number
  t: (px: number) => number
}

/**
 * canvas 的配色。
 *
 * 绘制发生在 <canvas> 上，CSS 变量管不到，所以每次绘制时主动从 CSS 变量读一遍。
 * 主题切换时 useCanvas 会把 theme 当依赖重画，于是这里读到的自然就是新的一套颜色。
 */
export function cv() {
  return {
    lane: cssVar('--cv-lane', '#202125'),
    laneAlt: cssVar('--cv-lane-alt', '#1d1e22'),
    ruler: cssVar('--cv-ruler', '#26272c'),
    grid: cssVar('--cv-grid', 'rgba(255,255,255,0.10)'),
    gridWeak: cssVar('--cv-grid-weak', 'rgba(255,255,255,0.04)'),
    text: cssVar('--cv-text', '#c9cad0'),
    textDim: cssVar('--cv-text-dim', '#6f7178'),
    line: cssVar('--cv-line', 'rgba(255,255,255,0.08)'),
    ink: cssVar('--cv-ink', '#ffffff'),
    // 和弦 / 歌词文字在两种主题下要用不同的深浅，否则浅底上看不清
    chordText: cssVar('--cv-chord-text', '#e8e2ff'),
    lyricsText: cssVar('--cv-lyrics-text', '#f6e3e8'),
  }
}

/** 只取「墨色」：波形、选中描边这些需要和背景反差的线条用 */
export function cvInk() {
  return cssVar('--cv-ink', '#ffffff')
}

export function drawGrid(g: CanvasRenderingContext2D, s: Session, v: View, h: number, strong?: string, weak?: string) {
  const c = cv()
  const strongLine = strong ?? c.grid
  const weakLine = weak ?? c.gridWeak
  const { doc } = s
  const bars = barsInRange(doc, v.t(0), v.t(v.width))
  const barPx = bars.length > 1 ? v.x(bars[1].time) - v.x(bars[0].time) : 999
  const every = barPx < 14 ? 8 : barPx < 28 ? 4 : barPx < 50 ? 2 : 1
  for (const b of bars) {
    const x = Math.round(v.x(b.time)) + 0.5
    if (b.bar % every === 0) {
      g.fillStyle = strongLine
      g.fillRect(x, 0, 1, h)
    }
    if (barPx > 60) {
      const per = barAtBeat(doc.meters, b.beat).beatsPerBar
      for (let k = 1; k < per; k++) {
        g.fillStyle = weakLine
        g.fillRect(Math.round(v.x(timeOf(doc, b.beat + k))) + 0.5, 0, 1, h)
      }
    }
  }
  return { bars, every }
}

/** 圆角矩形：只建路径，填还是描边由调用方决定 */
export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2))
}
