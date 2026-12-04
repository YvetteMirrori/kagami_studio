import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import TimelinePlugin from 'wavesurfer.js/dist/plugins/timeline.esm.js'
import { beatSeconds, decodeAudioFile, formatBarsBeats, formatClock, type AudioClip } from '../audio/clip'
import type { Meter } from '../audio/metronome'
import type { BeatAnalysis } from '../audio/tempo'
import './AudioClipPanel.css'

interface Props {
  tempo: number
  meter: Meter
  clip: AudioClip | null
  onClipChange: (clip: AudioClip | null) => void
  /** 速度分析结果：在波形上画拍点（小节首拍更醒目） */
  analysis: BeatAnalysis | null
  /** 外部请求跳转（例如点击速度曲线）；n 每次递增，保证同一时间也能重复跳 */
  seekRequest: { time: number; n: number } | null
}

const MIN_ZOOM = 10
const MAX_ZOOM = 400

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export default function AudioClipPanel({ tempo, meter, clip, onClipChange, analysis, seekRequest }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const timelineRef = useRef<ReturnType<typeof TimelinePlugin.create> | null>(null)
  const regionsRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null)

  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [zoom, setZoom] = useState(MIN_ZOOM)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)

  // 有片段时创建波形；片段变了就重建
  useEffect(() => {
    if (!clip || !containerRef.current) return
    const ws = WaveSurfer.create({
      container: containerRef.current,
      height: 140,
      waveColor: cssVar('--wave'),
      progressColor: cssVar('--accent'),
      cursorColor: cssVar('--text'),
      cursorWidth: 1,
      normalize: true,
      minPxPerSec: MIN_ZOOM,
      dragToSeek: true,
    })
    wsRef.current = ws
    regionsRef.current = ws.registerPlugin(RegionsPlugin.create())
    const subs = [
      ws.on('ready', () => setReady(true)),
      ws.on('play', () => setPlaying(true)),
      ws.on('pause', () => setPlaying(false)),
      ws.on('finish', () => setPlaying(false)),
      ws.on('timeupdate', (t) => setTime(t)),
      ws.on('error', () => setError('这个文件无法播放，换一个格式试试（WAV / MP3 / M4A / FLAC / OGG）')),
    ]
    void ws.loadBlob(clip.file).catch(() => {})
    return () => {
      subs.forEach((unsub) => unsub())
      ws.destroy()
      wsRef.current = null
      timelineRef.current = null
      regionsRef.current = null
      setReady(false)
      setPlaying(false)
      setTime(0)
    }
  }, [clip])

  // 时间轴按项目速度和拍号画小节线：每拍一个刻度，每小节一个编号
  useEffect(() => {
    const ws = wsRef.current
    if (!ws || !ready) return
    timelineRef.current?.destroy()
    const beat = beatSeconds(tempo, meter)
    const bar = beat * meter.beatsPerBar
    timelineRef.current = ws.registerPlugin(
      TimelinePlugin.create({
        insertPosition: 'beforebegin',
        height: 22,
        timeInterval: beat,
        primaryLabelSpacing: meter.beatsPerBar,
        // 关掉按秒数取模的标签规则，只用上面按刻度数的规则
        primaryLabelInterval: 1e9,
        secondaryLabelInterval: 1e9,
        formatTimeCallback: (s) => String(Math.round(s / bar) + 1),
        style: { color: cssVar('--muted') },
      }),
    )
  }, [ready, tempo, meter])

  useEffect(() => {
    if (ready) wsRef.current?.zoom(zoom)
  }, [ready, zoom])

  // 拍点标记：普通拍是淡色细线，小节首拍用主色。
  // 不标小节号，免得和上面按项目速度画的标尺编号混淆；检测到的小节号在速度分析的提示和表格里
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

  useEffect(() => {
    if (seekRequest && ready) wsRef.current?.setTime(seekRequest.time)
  }, [seekRequest, ready])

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

  const fileInput = (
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
  )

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
        {clip && <span className="hint">可以直接把新文件拖进来替换</span>}
      </header>
      {fileInput}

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
            <button className="play-small" onClick={() => void wsRef.current?.playPause()} disabled={!ready}>
              {playing ? '❚❚ 暂停' : '▶ 播放'}
            </button>
            <button onClick={() => wsRef.current?.setTime(0)} disabled={!ready} aria-label="回到开头">
              ⏮
            </button>
            <span className="position" aria-live="off">
              <span title="分:秒">{formatClock(time)}</span>
              <span title="小节.拍（按项目速度）">{formatBarsBeats(time, tempo, meter)}</span>
            </span>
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
