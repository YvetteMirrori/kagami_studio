import type WaveSurfer from 'wavesurfer.js'
import type { Meter } from '../audio/metronome'
import { beatAt, beatTime, type TempoModel } from '../audio/tempoModel'

export const MIN_ZOOM = 10
export const MAX_ZOOM = 400

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** 波形颜色：打开的轨用主题色，关掉的轨变灰 */
export const waveColor = (on: boolean) => cssVar(on ? '--wave' : '--wave-off')

/** 叠在波形上的一层（跟着缩放和滚动） */
export function overlay(zIndex: string): HTMLDivElement {
  const el = document.createElement('div')
  // overflow hidden：最后一个小节编号不能伸出波形，否则这条轨能比别的轨多滚一点，对不齐
  Object.assign(el.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden', zIndex })
  return el
}

/** 播放头：一条竖线，放进 overlay 里 */
export function playheadLine(): HTMLDivElement {
  const line = document.createElement('div')
  Object.assign(line.style, { position: 'absolute', top: '0', bottom: '0', width: '2px', background: cssVar('--text') })
  return line
}

/** 在波形里画按项目速度的小节标尺（会跟着缩放和滚动）；labels 为 false 时只画线 */
export function drawRuler(layer: HTMLElement, model: TempoModel, meter: Meter, duration: number, zoom: number, labels = true) {
  layer.replaceChildren()
  if (!duration) return
  const muted = cssVar('--muted')
  const first = Math.ceil(beatAt(model, meter, 0) - 1e-6)
  const last = Math.floor(beatAt(model, meter, duration))
  // 小节太窄时隔几个小节才标一个编号，避免重叠
  const barPx = (beatTime(model, meter, meter.beatsPerBar) - beatTime(model, meter, 0)) * zoom
  const labelEvery = Math.max(1, Math.ceil(28 / Math.max(barPx, 1)))
  for (let n = first; n <= last && n - first < 20000; n++) {
    const t = beatTime(model, meter, n)
    const left = `${(t / duration) * 100}%`
    const inBar = ((n % meter.beatsPerBar) + meter.beatsPerBar) % meter.beatsPerBar
    const bar = Math.floor(n / meter.beatsPerBar) + 1
    if (!labels && inBar !== 0) continue
    const line = document.createElement('div')
    Object.assign(line.style, {
      position: 'absolute',
      left,
      top: '0',
      width: '1px',
      height: inBar === 0 ? '100%' : '6px',
      background: muted,
      opacity: inBar === 0 ? (labels ? '0.45' : '0.3') : '0.6',
    })
    layer.appendChild(line)
    if (labels && inBar === 0 && (bar - 1) % labelEvery === 0) {
      const label = document.createElement('div')
      label.textContent = String(bar)
      Object.assign(label.style, {
        position: 'absolute',
        left,
        top: '0',
        paddingLeft: '3px',
        fontSize: '10px',
        lineHeight: '12px',
        color: muted,
        fontFamily: 'system-ui, sans-serif',
      })
      layer.appendChild(label)
    }
  }
}

/**
 * 让几条波形一起滚动：主音轨是基准，其他轨跟着它；手动滚动其他轨时，主音轨也跟过去（再带动其余各轨）。
 * 程序自己设的滚动位置会记下来，滚动事件回来时认出是"回声"就不再传，避免互相拉扯。
 */
export class ScrollSync {
  private main: WaveSurfer | null = null
  private readonly lanes = new Set<WaveSurfer>()
  /** 这个时间（performance.now）之前其他轨的滚动不算手动（例如缩放时） */
  private quietUntil = 0
  private expected = new WeakMap<WaveSurfer, number>()

  /** 设定主音轨（null 表示主音轨没了） */
  setMain(ws: WaveSurfer | null) {
    this.main = ws
  }

  addLane(ws: WaveSurfer) {
    this.lanes.add(ws)
  }

  removeLane(ws: WaveSurfer) {
    this.lanes.delete(ws)
  }

  /** 接下来一小段时间内其他轨的滚动只对齐主音轨（缩放时用） */
  hush(ms: number) {
    this.quietUntil = performance.now() + ms
  }

  private set(ws: WaveSurfer, left: number) {
    if (Math.abs(ws.getScroll() - left) <= 1) return
    this.expected.set(ws, left)
    ws.setScroll(left)
  }

  /** 主音轨滚动了（不管是谁滚的）：其他轨都跟上 */
  fromMain(left: number) {
    for (const lane of this.lanes) this.set(lane, left)
  }

  /** 某条轨滚动了：如果是手动滚的，主音轨跟过去；quiet 表示这条轨正在载入或重画，只把它对齐回主音轨 */
  fromLane(lane: WaveSurfer, left: number, quiet: boolean) {
    const expected = this.expected.get(lane)
    if (expected !== undefined && Math.abs(expected - left) <= 1) {
      this.expected.delete(lane)
      return
    }
    if (quiet || performance.now() < this.quietUntil) this.align(lane)
    else if (this.main) this.set(this.main, left)
  }

  /** 把某条轨对齐到主音轨 */
  align(lane: WaveSurfer) {
    if (this.main) this.set(lane, this.main.getScroll())
  }
}
