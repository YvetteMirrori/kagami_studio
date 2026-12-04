import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import type { LaneData } from '../audio/lanes'
import type { Meter } from '../audio/metronome'
import type { TempoModel } from '../audio/tempoModel'
import { drawRuler, overlay, playheadLine, waveColor, type ScrollSync } from './waveform'

interface Props {
  data: LaneData | null
  height: number
  zoom: number
  /** 播放位置（秒） */
  seconds: number
  /** 这一轨是否打开（关掉时波形变灰） */
  on: boolean
  sync: ScrollSync
  onSeek: (seconds: number) => void
  model: TempoModel
  meter: Meter
  label: string
}

/** 重画、载入之后这么久之内，这条轨的滚动只对齐主音轨，不算手动滚动 */
const QUIET_MS = 300

/** 主音轨下面（或上面）的一条只读波形：和主音轨同步滚动、缩放，有自己的播放头，点击跳转 */
export default function WaveLane({ data, height, zoom, seconds, on, sync, onSeek, model, meter, label }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const rulerRef = useRef<HTMLDivElement | null>(null)
  const headRef = useRef<HTMLDivElement | null>(null)
  const quietUntil = useRef(0)
  const latest = useRef({ onSeek, zoom, on })
  const [ready, setReady] = useState(false)

  useEffect(() => {
    latest.current = { onSeek, zoom, on }
  }, [onSeek, zoom, on])

  useEffect(() => {
    if (!containerRef.current) return
    const color = waveColor(latest.current.on)
    const ws = WaveSurfer.create({
      container: containerRef.current,
      height,
      waveColor: color,
      progressColor: color,
      cursorWidth: 0,
      normalize: false,
      minPxPerSec: latest.current.zoom,
      autoScroll: false,
      autoCenter: false,
      hideScrollbar: true,
    })
    ws.setMuted(true)
    wsRef.current = ws
    rulerRef.current = overlay('4')
    const head = overlay('5')
    headRef.current = playheadLine()
    head.appendChild(headRef.current)
    ws.getWrapper().append(rulerRef.current, head)
    sync.addLane(ws)

    const hush = () => {
      quietUntil.current = performance.now() + QUIET_MS
    }
    const subs = [
      ws.on('load', () => {
        hush()
        setReady(false)
      }),
      ws.on('ready', () => {
        hush()
        setReady(true)
        sync.align(ws)
      }),
      ws.on('redraw', () => {
        hush()
        sync.align(ws)
      }),
      ws.on('interaction', (t) => latest.current.onSeek(t)),
      ws.on('scroll', (_start, _end, left) => sync.fromLane(ws, left, performance.now() < quietUntil.current)),
    ]
    return () => {
      subs.forEach((unsub) => unsub())
      sync.removeLane(ws)
      ws.destroy()
      wsRef.current = null
      rulerRef.current = null
      headRef.current = null
      setReady(false)
    }
  }, [sync, height])

  // 载入波形数据（不需要真正的音频文件，直接给画图用的采样值）
  useEffect(() => {
    const ws = wsRef.current
    if (!ws || !data) return
    void ws.load('', [data.peaks], data.duration).catch(() => {})
  }, [data])

  useEffect(() => {
    if (!ready) return
    quietUntil.current = performance.now() + QUIET_MS
    wsRef.current?.zoom(zoom)
  }, [ready, zoom])

  useEffect(() => {
    if (!ready) return
    quietUntil.current = performance.now() + QUIET_MS
    const color = waveColor(on)
    wsRef.current?.setOptions({ waveColor: color, progressColor: color })
  }, [ready, on])

  useEffect(() => {
    if (!ready || !data || !rulerRef.current) return
    drawRuler(rulerRef.current, model, meter, data.duration, zoom, false)
  }, [ready, data, model, meter, zoom])

  useEffect(() => {
    const head = headRef.current
    if (!ready || !head || !data) return
    head.style.left = `${(Math.min(seconds, data.duration) / data.duration) * 100}%`
    head.style.display = seconds > data.duration ? 'none' : 'block'
  }, [ready, seconds, data])

  return <div className={`lane ${on ? '' : 'is-off'}`} ref={containerRef} aria-label={`${label}波形`} />
}
