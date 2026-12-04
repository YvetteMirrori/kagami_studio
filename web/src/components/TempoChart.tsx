import { useEffect, useRef, useState } from 'react'
import { formatClock } from '../audio/clip'
import { barAt, type TempoPoint } from '../audio/tempo'

interface Props {
  points: TempoPoint[]
  average: number | null
  duration: number
  downbeats: number[]
  /** 点击图表时跳到这个时间 */
  onSeek?: (time: number) => void
}

const HEIGHT = 200
const PAD = { top: 12, right: 12, bottom: 26, left: 44 }

/** 取整齐的刻度（1、2、5 × 10ⁿ） */
function niceStep(range: number, target: number): number {
  const raw = range / target
  const pow = 10 ** Math.floor(Math.log10(raw))
  const n = raw / pow
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * pow
}

/** 速度曲线：阶梯线（每拍的速度保持到下一拍），虚线是平均速度，悬停显示数值 */
export default function TempoChart({ points, average, duration, downbeats, onSeek }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  if (points.length === 0) return null

  const values = points.map((p) => p.bpm)
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  if (hi - lo < 4) {
    const mid = (hi + lo) / 2
    lo = mid - 2
    hi = mid + 2
  }
  const step = niceStep(hi - lo, 4)
  lo = Math.floor(lo / step) * step
  hi = Math.ceil(hi / step) * step
  const yTicks: number[] = []
  for (let v = lo; v <= hi + 1e-9; v += step) yTicks.push(Math.round(v * 100) / 100)

  const plotW = width - PAD.left - PAD.right
  const plotH = HEIGHT - PAD.top - PAD.bottom
  const x = (t: number) => PAD.left + (t / duration) * plotW
  const y = (bpm: number) => PAD.top + (1 - (bpm - lo) / (hi - lo)) * plotH

  const xStep = niceStep(duration, Math.max(2, Math.floor(plotW / 90)))
  const xTicks: number[] = []
  for (let t = 0; t <= duration + 1e-9; t += xStep) xTicks.push(t)

  // 阶梯线：每个点水平延伸到下一个点
  let d = ''
  points.forEach((p, i) => {
    const nextT = i + 1 < points.length ? points[i + 1].time : Math.min(duration, p.time + 60 / p.bpm)
    d += `${i === 0 ? 'M' : 'L'}${x(p.time).toFixed(1)},${y(p.bpm).toFixed(1)}H${x(nextT).toFixed(1)}`
  })

  const indexAt = (clientX: number) => {
    const rect = wrapRef.current!.getBoundingClientRect()
    const t = ((clientX - rect.left - PAD.left) / plotW) * duration
    let best = 0
    for (let i = 0; i < points.length; i++) {
      if (points[i].time <= t) best = i
      else break
    }
    return best
  }

  const hp = hover !== null ? points[hover] : null
  const tooltipLeft = hp ? Math.min(Math.max(x(hp.time), 70), width - 70) : 0

  return (
    <div className="tempo-chart" ref={wrapRef}>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`速度曲线，${Math.round(lo)} 到 ${Math.round(hi)} BPM`}
        onPointerMove={(e) => setHover(indexAt(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => onSeek?.(points[indexAt(e.clientX)].time)}
        style={{ cursor: onSeek ? 'pointer' : 'default' }}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
            <text className="axis-label" x={PAD.left - 6} y={y(v)} dy="0.35em" textAnchor="end">
              {Number.isInteger(v) ? v : v.toFixed(1)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} className="axis-label" x={x(t)} y={HEIGHT - 8} textAnchor="middle">
            {formatClock(t).replace(/\.\d+$/, '')}
          </text>
        ))}
        {average !== null && average >= lo && average <= hi && (
          <g>
            <line className="avg-line" x1={PAD.left} x2={width - PAD.right} y1={y(average)} y2={y(average)} />
            <text className="avg-label" x={width - PAD.right - 4} y={y(average) - 5} textAnchor="end">
              平均 {average.toFixed(1)}
            </text>
          </g>
        )}
        <path className="tempo-line" d={d} />
        {hp && (
          <g>
            <line className="crosshair" x1={x(hp.time)} x2={x(hp.time)} y1={PAD.top} y2={PAD.top + plotH} />
            <circle className="hover-dot" cx={x(hp.time)} cy={y(hp.bpm)} r={4} />
          </g>
        )}
      </svg>
      {hp && (
        <div className="chart-tooltip" style={{ left: tooltipLeft }}>
          <strong>{hp.bpm.toFixed(1)} BPM</strong>
          <span>
            {barAt(hp.time, downbeats) > 0 ? `第 ${barAt(hp.time, downbeats)} 小节 · ` : '弱起 · '}
            {formatClock(hp.time)}
          </span>
        </div>
      )}
    </div>
  )
}
