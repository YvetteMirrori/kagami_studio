import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { decodeAudioFile, formatClock, type AudioClip } from '../audio/clip'
import { engine, usePlayhead } from '../audio/engine'
import type { Meter } from '../audio/metronome'
import type { BeatAnalysis } from '../audio/tempo'
import { beatAt, beatTime, type TempoModel } from '../audio/tempoModel'
import './AudioClipPanel.css'

interface Props {
  model: TempoModel
  meter: Meter
  clip: AudioClip | null
  onClipChange: (clip: AudioClip | null) => void
  /** 速度分析结果：在波形上画检测到的拍点 */
  analysis: BeatAnalysis | null
}

const MIN_ZOOM = 10
const MAX_ZOOM = 400

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** 在波形里画按项目速度的小节标尺（会跟着缩放和滚动），以及播放头 */
function drawRuler(layer: HTMLElement, model: TempoModel, meter: Meter, duration: number, zoom: number) {
  layer.replaceChildren()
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
    const line = document.createElement('div')
    Object.assign(line.style, {
      position: 'absolute',
      left,
      top: '0',
      width: '1px',
      height: inBar === 0 ? '100%' : '6px',
      background: muted,
      opacity: inBar === 0 ? '0.45' : '0.6',
    })
    layer.appendChild(line)
    if (inBar === 0 && (bar - 1) % labelEvery === 0) {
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

export default function AudioClipPanel({ model, meter, clip, onClipChange, analysis }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null)
  const rulerRef = useRef<HTMLDivElement | null>(null)
  const playheadRef = useRef<HTMLDivElement | null>(null)

  const [ready, setReady] = useState(false)
  const [zoom, setZoom] = useState(MIN_ZOOM)
  const [clipVolume, setClipVolume] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const seconds = usePlayhead()

  // 有片段时创建波形；片段变了就重建。wavesurfer 只负责画波形和接收点击，播放由项目引擎负责
  useEffect(() => {
    if (!clip || !containerRef.current) return
    const ws = WaveSurfer.create({
      container: containerRef.current,
      height: 140,
      waveColor: cssVar('--wave'),
      progressColor: cssVar('--wave'),
      cursorWidth: 0,
      normalize: true,
      minPxPerSec: MIN_ZOOM,
      autoScroll: false,
    })
    ws.setMuted(true)
    wsRef.current = ws
    regionsRef.current = ws.registerPlugin(RegionsPlugin.create())

    const overlay = (z: string) => {
      const el = document.createElement('div')
      Object.assign(el.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: z })
      return el
    }
    const subs = [
      ws.on('ready', () => {
        const wrapper = ws.getWrapper()
        rulerRef.current = overlay('4')
        const head = overlay('5')
        const line = document.createElement('div')
        Object.assign(line.style, { position: 'absolute', top: '0', bottom: '0', width: '2px', background: cssVar('--text') })
        head.appendChild(line)
        playheadRef.current = line
        wrapper.append(rulerRef.current, head)
        setReady(true)
      }),
      ws.on('interaction', (t) => engine.seek(t)),
      ws.on('error', () => setError('这个文件无法显示波形，换一个格式试试（WAV / MP3 / M4A / FLAC / OGG）')),
    ]
    void ws.loadBlob(clip.file).catch(() => {})
    return () => {
      subs.forEach((unsub) => unsub())
      ws.destroy()
      wsRef.current = null
      regionsRef.current = null
      rulerRef.current = null
      playheadRef.current = null
      setReady(false)
    }
  }, [clip])

  // 小节标尺：按项目速度（固定或跟随片段）画，跟随片段时小节线会落在检测到的拍点上
  useEffect(() => {
    if (!ready || !clip || !rulerRef.current) return
    drawRuler(rulerRef.current, model, meter, clip.buffer.duration, zoom)
  }, [ready, clip, model, meter, zoom])

  useEffect(() => {
    if (ready) wsRef.current?.zoom(zoom)
  }, [ready, zoom])

  useEffect(() => {
    engine.setClipVolume(clipVolume)
  }, [clipVolume])

  // 播放头：跟着项目位置走，走出可见范围就自动滚动
  useEffect(() => {
    const ws = wsRef.current
    const head = playheadRef.current
    if (!ready || !ws || !head || !clip) return
    const duration = clip.buffer.duration
    head.style.left = `${(Math.min(seconds, duration) / duration) * 100}%`
    head.style.display = seconds > duration ? 'none' : 'block'
    const px = (seconds / duration) * ws.getWrapper().scrollWidth
    const scroll = ws.getScroll()
    const width = ws.getWidth()
    if (seconds <= duration && (px < scroll || px > scroll + width - 20)) ws.setScroll(Math.max(0, px - width * 0.1))
  }, [ready, clip, seconds])

  // 检测到的拍点：普通拍是淡色细线，小节首拍用主色
  useEffect(() => {
    const regions = regionsRef.current
    if (!regions || !ready) return
    regions.clearRegions()
    if (!analysis) return
    const beatColor = cssVar('--beat-marker')
    const downbeatColor = cssVar('--accent')
    const downbeats = new Set(analysis.downbeats.map((t) => t.toFixed(3)))
    for (const t of analysis.beats) {
      regions.addRegion({
        start: t,
        color: downbeats.has(t.toFixed(3)) ? downbeatColor : beatColor,
        drag: false,
        resize: false,
      })
    }
  }, [ready, analysis])

  const loadFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setLoading(true)
    try {
      onClipChange(await decodeAudioFile(file))
      setZoom(MIN_ZOOM)
    } catch {
      setError(`无法解码「${file.name}」，请确认它是音频文件（WAV / MP3 / M4A / FLAC / OGG）`)
    } finally {
      setLoading(false)
    }
  }

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    void loadFile(e.dataTransfer.files[0])
  }

  return (
    <section
      className={`panel clip-panel ${dragOver ? 'drag-over' : ''}`}
      aria-label="音频片段"
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <header className="panel-header">
        <h2>音频片段</h2>
        {clip && <span className="hint">点击波形跳转；可以直接把新文件拖进来替换</span>}
      </header>
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aac"
        hidden
        onChange={(e) => {
          void loadFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      {!clip && (
        <button className="dropzone" onClick={() => fileInputRef.current?.click()} disabled={loading}>
          <strong>{loading ? '正在解码…' : '把音频文件拖到这里，或点击选择'}</strong>
          <span>支持 WAV / MP3 / M4A / FLAC / OGG</span>
        </button>
      )}

      {clip && (
        <>
          <div className="clip-info">
            <span className="clip-name" title={clip.name}>
              {clip.name}
            </span>
            <span>{formatClock(clip.buffer.duration)}</span>
            <span>{clip.buffer.numberOfChannels === 1 ? '单声道' : `${clip.buffer.numberOfChannels} 声道`}</span>
          </div>

          <div className="waveform" ref={containerRef} />

          <div className="clip-controls">
            <label className="slider-label">
              片段音量
              <input type="range" min={-40} max={6} value={clipVolume} onChange={(e) => setClipVolume(Number(e.target.value))} />
            </label>
            <label className="zoom">
              缩放
              <input
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                disabled={!ready}
              />
            </label>
            <button onClick={() => fileInputRef.current?.click()} disabled={loading}>
              {loading ? '正在解码…' : '更换文件'}
            </button>
            <button onClick={() => onClipChange(null)}>移除</button>
          </div>
        </>
      )}

      {error && <p className="error">{error}</p>}
    </section>
  )
}
