import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { decodeAudioFile, formatClock, waveformBlob, type AudioClip } from '../audio/clip'
import { engine, usePlayhead, usePlaying } from '../audio/engine'
import { activeMarkers, addMarker, isMoved, moveMarker, removeMarker, type FlexState } from '../audio/flex'
import type { Meter } from '../audio/metronome'
import type { BeatAnalysis } from '../audio/tempo'
import { beatAt, beatTime, type TempoModel } from '../audio/tempoModel'
import FlexControls from './FlexControls'
import './AudioClipPanel.css'

interface Props {
  model: TempoModel
  meter: Meter
  clip: AudioClip | null
  onClipChange: (clip: AudioClip | null) => void
  /** 速度分析结果：在波形上画检测到的拍点（已经按 Flex 挪过位置） */
  analysis: BeatAnalysis | null
  /** 实际播放的音频：原始片段，或 Flex 之后的音频 */
  playBuffer: AudioBuffer | null
  flexOn: boolean
  onFlexToggle: (on: boolean) => void
  flex: FlexState | null
  onFlexChange: (flex: FlexState) => void
  flexRendering: boolean
  flexError: string | null
}

const MIN_ZOOM = 10
const MAX_ZOOM = 400
/** 翻页时播放线回到左边，离左边缘留多少像素 */
const PAGE_MARGIN = 24
const CATCH_KEY = 'kagami.catch'
const CENTER_KEY = 'kagami.scrollInPlay'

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

export default function AudioClipPanel(props: Props) {
  const { model, meter, clip, onClipChange, analysis, playBuffer, flexOn, onFlexToggle, flex, onFlexChange } = props
  const containerRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null)
  const flexRegionsRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null)
  // 波形事件里要用到最新的 Flex 状态和时长
  const latest = useRef({ flex, onFlexChange, duration: 0, srcDuration: 0 })
  const rulerRef = useRef<HTMLDivElement | null>(null)
  const playheadRef = useRef<HTMLDivElement | null>(null)

  const [ready, setReady] = useState(false)
  const [zoom, setZoom] = useState(MIN_ZOOM)
  const [clipVolume, setClipVolume] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const seconds = usePlayhead()
  const playing = usePlaying()
  // 跟随播放（像 Logic Pro 的 Catch）：catchOn 是按钮开关；播放中手动拖动 / 滚动波形会暂时脱离跟随（suspended），
  // 下次开始播放、点击波形跳转或再点一下按钮就恢复
  const [catchOn, setCatchOn] = useState(() => localStorage.getItem(CATCH_KEY) !== 'off')
  const [centered, setCentered] = useState(() => localStorage.getItem(CENTER_KEY) === 'on')
  const [suspended, setSuspended] = useState(false)
  const following = catchOn && !suspended
  // 区分"程序自己滚的"和"用户手动滚的"
  const scrollRef = useRef({ lastSet: 0, ignoreUntil: 0, playing: false, ready: false })
  const duration = playBuffer?.duration ?? 0

  const srcDuration = clip?.buffer.duration ?? 0
  useEffect(() => {
    latest.current = { flex, onFlexChange, duration, srcDuration }
  }, [flex, onFlexChange, duration, srcDuration])

  // 有片段时创建波形。wavesurfer 只负责画波形和接收点击，播放由项目引擎负责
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
    const flexRegions = ws.registerPlugin(RegionsPlugin.create())
    flexRegionsRef.current = flexRegions

    // 小节标尺和播放头叠在波形上（跟着缩放和滚动）
    const overlay = (z: string) => {
      const el = document.createElement('div')
      Object.assign(el.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: z })
      return el
    }
    rulerRef.current = overlay('4')
    const head = overlay('5')
    const line = document.createElement('div')
    Object.assign(line.style, { position: 'absolute', top: '0', bottom: '0', width: '2px', background: cssVar('--text') })
    head.appendChild(line)
    playheadRef.current = line
    ws.getWrapper().append(rulerRef.current, head)

    const subs = [
      ws.on('load', () => setReady(false)),
      ws.on('ready', () => setReady(true)),
      ws.on('interaction', (t) => {
        engine.seek(t)
        setSuspended(false)
      }),
      // 播放中波形被滚动了、而且不是程序自己滚的 → 用户在手动看别处，暂时不跟随
      ws.on('scroll', (_start, _end, left) => {
        const st = scrollRef.current
        if (!st.playing || !st.ready || performance.now() < st.ignoreUntil) return
        if (Math.abs(left - st.lastSet) > 2) setSuspended(true)
      }),
      ws.on('error', () => setError('这个文件无法显示波形，换一个格式试试（WAV / MP3 / M4A / FLAC / OGG）')),
      // Flex 标记：拖完松手时更新位置（超出范围会被限制回来）
      flexRegions.on('region-updated', (region) => {
        const { flex: f, onFlexChange: change } = latest.current
        if (f) change(moveMarker(f, Number(region.id), region.start))
      }),
      // 双击标记删除；双击空白处加标记
      flexRegions.on('region-double-clicked', (region, e) => {
        e.stopPropagation()
        const { flex: f, onFlexChange: change } = latest.current
        if (f) change(removeMarker(f, Number(region.id)))
      }),
      ws.on('dblclick', (x) => {
        const { flex: f, onFlexChange: change, duration: d, srcDuration } = latest.current
        if (f) change(addMarker(f, x * d, srcDuration))
      }),
    ]
    return () => {
      subs.forEach((unsub) => unsub())
      ws.destroy()
      wsRef.current = null
      regionsRef.current = null
      flexRegionsRef.current = null
      rulerRef.current = null
      playheadRef.current = null
      setReady(false)
    }
  }, [clip])

  // 载入要显示的音频：原始文件，或者 Flex 之后的音频（临时编码成小 WAV）
  useEffect(() => {
    const ws = wsRef.current
    if (!ws || !clip || !playBuffer) return
    let cancelled = false
    const load = playBuffer === clip.buffer ? Promise.resolve(clip.file as Blob) : waveformBlob(playBuffer)
    void load.then((blob) => (cancelled ? undefined : ws.loadBlob(blob))).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [clip, playBuffer])

  // 小节标尺：按项目速度（固定或跟随片段）画，跟随片段时小节线会落在检测到的拍点上
  useEffect(() => {
    if (!ready || !clip || !rulerRef.current) return
    drawRuler(rulerRef.current, model, meter, duration, zoom)
  }, [ready, clip, model, meter, duration, zoom])

  useEffect(() => {
    if (!ready) return
    scrollRef.current.ignoreUntil = performance.now() + 300 // 缩放会顺带改滚动位置，不算手动滚动
    wsRef.current?.zoom(zoom)
  }, [ready, zoom])

  useEffect(() => {
    scrollRef.current.playing = playing
    scrollRef.current.ready = ready
  }, [playing, ready])

  // 每次从停止变成播放，都重新跟随
  useEffect(() => {
    let was = engine.playing
    return engine.onState(() => {
      if (engine.playing && !was) setSuspended(false)
      was = engine.playing
    })
  }, [])

  useEffect(() => {
    localStorage.setItem(CATCH_KEY, catchOn ? 'on' : 'off')
    localStorage.setItem(CENTER_KEY, centered ? 'on' : 'off')
  }, [catchOn, centered])

  useEffect(() => {
    engine.setClipVolume(clipVolume)
  }, [clipVolume])

  // 播放头：跟着项目位置走。跟随打开时（规则同 Logic Pro）：
  // - 默认翻页：播放线走到右边缘，整页翻过去，播放线回到左边
  // - 居中滚动（Logic 的 Scroll in Play）：播放线走到中间后停在中间，波形往后滚
  // - 暂停时只在播放线不在视野里（例如跳转了）才滚过去
  useEffect(() => {
    const ws = wsRef.current
    const head = playheadRef.current
    if (!ready || !ws || !head || !clip) return
    head.style.left = `${(Math.min(seconds, duration) / duration) * 100}%`
    head.style.display = seconds > duration ? 'none' : 'block'
    const px = (seconds / duration) * ws.getWrapper().scrollWidth
    const scroll = ws.getScroll()
    const width = ws.getWidth()
    if (seconds > duration || !following) return
    const scrollTo = (x: number) => {
      ws.setScroll(Math.max(0, x))
      scrollRef.current.lastSet = ws.getScroll()
    }
    if (playing && centered) scrollTo(px - width / 2)
    else if (px < scroll || px > scroll + width - 20) scrollTo(playing ? px - PAGE_MARGIN : px - width * 0.1)
  }, [ready, clip, seconds, duration, playing, following, centered])

  // 检测到的拍点：普通拍是淡色细线，小节首拍用主色。Flex 打开时隐藏，避免和 Flex 标记混在一起
  useEffect(() => {
    const regions = regionsRef.current
    if (!regions || !ready) return
    regions.clearRegions()
    if (!analysis || flexOn) return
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
  }, [ready, analysis, flexOn])

  // Flex 标记：橙色竖线，顶上有个小把手，可以左右拖。没动过的半透明，动过的不透明
  useEffect(() => {
    const regions = flexRegionsRef.current
    if (!regions || !ready) return
    regions.clearRegions()
    if (!flexOn || !flex) return
    const solid = cssVar('--flex')
    const faint = `color-mix(in srgb, ${solid} 45%, transparent)`
    for (const m of activeMarkers(flex)) {
      const color = isMoved(m) ? solid : faint
      // 竖线只有 2px 宽，不好点；外面套一个 12px 宽的透明区域，拖动、双击都更容易点中
      const hitZone = document.createElement('div')
      Object.assign(hitZone.style, { position: 'absolute', top: '0', height: '100%', left: '-6px', width: '12px' })
      const handle = document.createElement('div')
      Object.assign(handle.style, {
        position: 'absolute',
        top: '0',
        left: '2px',
        width: '8px',
        height: '10px',
        borderRadius: '0 0 3px 3px',
        background: color,
      })
      hitZone.appendChild(handle)
      const region = regions.addRegion({ id: String(m.id), start: m.dst, color, drag: true, resize: false, content: hitZone })
      if (region.element) Object.assign(region.element.style, { cursor: 'ew-resize', zIndex: '6' })
    }
  }, [ready, flexOn, flex])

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
            <button
              className={`catch ${following ? 'is-on' : ''}`}
              aria-pressed={following}
              onClick={() => {
                if (following) setCatchOn(false)
                else {
                  setCatchOn(true)
                  setSuspended(false)
                }
              }}
              title="播放时波形跟着播放线走。播放中手动拖动 / 滚动波形会暂时停止跟随，下次播放或点击波形时恢复"
            >
              跟随
            </button>
            <label className="center-toggle" title="打开：播放线走到中间后停在中间，波形往后滚。关闭：走到右边缘时整页翻过去">
              <input type="checkbox" checked={centered} onChange={(e) => setCentered(e.target.checked)} />
              居中滚动
            </label>
            <button onClick={() => fileInputRef.current?.click()} disabled={loading}>
              {loading ? '正在解码…' : '更换文件'}
            </button>
            <button onClick={() => onClipChange(null)}>移除</button>
          </div>

          <FlexControls
            clip={clip}
            model={model}
            meter={meter}
            on={flexOn}
            onToggle={onFlexToggle}
            flex={flex}
            onFlexChange={onFlexChange}
            rendering={props.flexRendering}
            renderError={props.flexError}
          />
        </>
      )}

      {error && <p className="error">{error}</p>}
    </section>
  )
}
