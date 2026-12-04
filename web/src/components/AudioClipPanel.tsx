import { useEffect, useMemo, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { decodeAudioFile, formatClock, waveformBlob, type AudioClip } from '../audio/clip'
import { isProjectFile } from '../project/projectFile'
import { engine, usePlayhead, usePlaying } from '../audio/engine'
import { activeMarkers, addMarker, isMoved, moveMarker, removeMarker, type FlexState } from '../audio/flex'
import { clickTrack, envelopeOf } from '../audio/lanes'
import type { Meter, StepLevel } from '../audio/metronome'
import { STEM_LABELS, type StemId } from '../audio/stems'
import type { BeatAnalysis } from '../audio/tempo'
import type { TempoModel } from '../audio/tempoModel'
import FlexControls from './FlexControls'
import WaveLane from './WaveLane'
import { cssVar, drawRuler, MAX_ZOOM, MIN_ZOOM, overlay, playheadLine, ScrollSync, waveColor } from './waveform'
import './AudioClipPanel.css'

interface Props {
  model: TempoModel
  meter: Meter
  clip: AudioClip | null
  onClipChange: (clip: AudioClip | null) => void
  /** 拖进来 / 选中的是 .kagami 工程文件时调用 */
  onProjectFile?: (file: File) => Promise<void>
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
  /** 节拍器的步进图案，节拍器轨道按它画 */
  pattern: StepLevel[]
  /** 每条轨是否打开：click（节拍器）、mix（主音轨）、各分轨 */
  trackOn: Record<string, boolean>
  onTrackToggle: (id: string) => void
  /** 分轨的波形（分完轨才有），显示在主音轨下面 */
  stemLanes: { id: StemId; buffer: AudioBuffer }[] | null
  /** 波形下面的其他控件（分轨） */
  children?: React.ReactNode
}

/** 翻页时播放线回到左边，离左边缘留多少像素 */
const PAGE_MARGIN = 24
const CATCH_KEY = 'kagami.catch'
const CENTER_KEY = 'kagami.scrollInPlay'

/** 每条轨左边的开关按钮：按下（主题色）= 这一轨在响 */
function TrackToggle({ label, on, onClick, title }: { label: string; on: boolean; onClick: () => void; title?: string }) {
  return (
    <button className={`track-toggle ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={onClick} title={title ?? (on ? `关掉${label}` : `打开${label}`)}>
      {label}
    </button>
  )
}

export default function AudioClipPanel(props: Props) {
  const { model, meter, clip, onClipChange, onProjectFile, analysis, playBuffer, flexOn, onFlexToggle, flex, onFlexChange } = props
  const { pattern, trackOn, onTrackToggle, stemLanes } = props
  const containerRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null)
  const flexRegionsRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null)
  // 波形事件里要用到最新的 Flex 状态和时长
  const latest = useRef({ flex, onFlexChange, duration: 0, srcDuration: 0, mixOn: true })
  const rulerRef = useRef<HTMLDivElement | null>(null)
  const playheadRef = useRef<HTMLDivElement | null>(null)

  const [ready, setReady] = useState(false)
  const [zoom, setZoom] = useState(MIN_ZOOM)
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
  // 节拍器轨道、各分轨跟着主音轨一起滚动
  const [sync] = useState(() => new ScrollSync())
  const mixOn = !!trackOn.mix
  const clickData = useMemo(() => (duration ? clickTrack(model, meter, pattern, duration) : null), [model, meter, pattern, duration])

  const srcDuration = clip?.buffer.duration ?? 0
  useEffect(() => {
    latest.current = { flex, onFlexChange, duration, srcDuration, mixOn }
  }, [flex, onFlexChange, duration, srcDuration, mixOn])

  // 有片段时创建波形。wavesurfer 只负责画波形和接收点击，播放由项目引擎负责
  useEffect(() => {
    if (!clip || !containerRef.current) return
    const color = waveColor(latest.current.mixOn)
    const ws = WaveSurfer.create({
      container: containerRef.current,
      height: 140,
      waveColor: color,
      progressColor: color,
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
    rulerRef.current = overlay('4')
    const head = overlay('5')
    playheadRef.current = playheadLine()
    head.appendChild(playheadRef.current)
    ws.getWrapper().append(rulerRef.current, head)
    sync.setMain(ws)

    const subs = [
      ws.on('load', () => setReady(false)),
      ws.on('ready', () => setReady(true)),
      ws.on('interaction', (t) => {
        engine.seek(t)
        setSuspended(false)
      }),
      // 播放中波形被滚动了、而且不是程序自己滚的 → 用户在手动看别处，暂时不跟随
      ws.on('scroll', (_start, _end, left) => {
        sync.fromMain(left)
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
      sync.setMain(null)
      ws.destroy()
      wsRef.current = null
      regionsRef.current = null
      flexRegionsRef.current = null
      rulerRef.current = null
      playheadRef.current = null
      setReady(false)
    }
  }, [clip, sync])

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
    // 缩放会顺带改滚动位置，不算手动滚动
    scrollRef.current.ignoreUntil = performance.now() + 300
    sync.hush(300)
    wsRef.current?.zoom(zoom)
  }, [ready, zoom, sync])

  // 主音轨关掉时波形变灰
  useEffect(() => {
    if (!ready) return
    scrollRef.current.ignoreUntil = performance.now() + 300
    const color = waveColor(mixOn)
    wsRef.current?.setOptions({ waveColor: color, progressColor: color })
  }, [ready, mixOn])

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

  const seekFromLane = (t: number) => {
    engine.seek(t)
    setSuspended(false)
  }

  const loadFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setLoading(true)
    if (onProjectFile && isProjectFile(file)) {
      try {
        await onProjectFile(file)
        setZoom(MIN_ZOOM)
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setLoading(false)
      }
      return
    }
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
        {clip && <span className="hint">点击任意一轨跳转；点左边的轨名开关这一轨；可以直接把新文件拖进来替换</span>}
      </header>
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aac,.kagami"
        hidden
        onChange={(e) => {
          void loadFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      {!clip && (
        <button className="dropzone" onClick={() => fileInputRef.current?.click()} disabled={loading}>
          <strong>{loading ? '正在解码…' : '把音频文件拖到这里，或点击选择'}</strong>
          <span>支持 WAV / MP3 / M4A / FLAC / OGG，也可以拖入 .kagami 工程文件</span>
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

          <div className="tracks">
            <div className="track">
              <TrackToggle label="节拍器" on={!!trackOn.click} onClick={() => onTrackToggle('click')} />
              <WaveLane
                data={clickData}
                height={36}
                zoom={zoom}
                seconds={seconds}
                on={!!trackOn.click}
                sync={sync}
                onSeek={seekFromLane}
                model={model}
                meter={meter}
                label="节拍器"
              />
            </div>
            <div className="track">
              <TrackToggle label="主音轨" on={mixOn} onClick={() => onTrackToggle('mix')} />
              <div className={`waveform ${mixOn ? '' : 'is-off'}`} ref={containerRef} />
            </div>
            {stemLanes?.map((lane) => (
              <div className="track" key={lane.id}>
                <TrackToggle
                  label={STEM_LABELS[lane.id]}
                  on={!!trackOn[lane.id]}
                  onClick={() => onTrackToggle(lane.id)}
                />
                <WaveLane
                  data={envelopeOf(lane.buffer)}
                  height={64}
                  zoom={zoom}
                  seconds={seconds}
                  on={!!trackOn[lane.id]}
                  sync={sync}
                  onSeek={seekFromLane}
                  model={model}
                  meter={meter}
                  label={STEM_LABELS[lane.id]}
                />
              </div>
            ))}
          </div>

          <div className="clip-controls">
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

          {props.children}
        </>
      )}

      {error && <p className="error">{error}</p>}
    </section>
  )
}
