import { useLayoutEffect, useRef, useState } from 'react'
import { engine, usePlayhead, usePlaying } from '../audio/engine'
import { clampBpm } from '../audio/metronome'
import { barAtBeat, barAverageTempo, beatOf, formatPosition, formatTime } from '../daw/grid'
import { averageBpm, currentGroup, setBpm, setTranspose, TRANSPOSE_RANGE } from '../daw/ops'
import { useSession } from '../daw/sessionContext'
import type { Snap } from '../daw/types'
import { sc, useKeyPlatform } from './keys'
import { keyName, transposeText } from './music'
import { IconFlat, IconLoop, IconMetronome, IconPause, IconPlay, IconSharp, IconSkipStart, IconStop } from './icons'
import { runOneClick } from './tasks'
import { useFontSize } from './theme'

const SNAPS: { value: Snap; label: string }[] = [
  { value: 'bar', label: '小节' },
  { value: 'beat', label: '拍' },
  { value: 'half', label: '1/2 拍' },
  { value: 'quarter', label: '1/4 拍' },
  { value: 'eighth', label: '1/8 拍' },
  { value: 'sixteenth', label: '1/16 拍' },
  { value: 'eighthT', label: '1/8 三连' },
  { value: 'sixteenthT', label: '1/16 三连' },
  { value: 'off', label: '不吸附' },
]

export default function ControlBar() {
  // 订阅快捷键平台设置：变更时重渲染，sc() 的文案才会跟着更新
  useKeyPlatform()
  const s = useSession()
  const { doc, ui, setUi } = s
  const group = currentGroup(s)
  const playing = usePlaying()
  const t = usePlayhead()
  const beat = beatOf(doc, t)
  const { beatsPerBar } = barAtBeat(doc.meters, beat)
  const [bpmDraft, setBpmDraft] = useState<string | null>(null)
  const taps = useRef<number[]>([])

  /*
   * 中间那段是横向可滑的。字体调大以后按钮会放不下，光靠手指滑没有可见的提示，
   * 所以在它底边画一条可拖的滚动条：只有真的溢出时才出现。
   */
  const scrollRef = useRef<HTMLDivElement>(null)
  const font = useFontSize()
  const [hbar, setHbar] = useState<{ show: boolean; w: number; left: number }>({ show: false, w: 0, left: 0 })
  const hdrag = useRef<{ startX: number; startLeft: number } | null>(null)

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => {
      const overflow = el.scrollWidth - el.clientWidth
      if (overflow <= 1) {
        setHbar({ show: false, w: 0, left: 0 })
        return
      }
      // 滑块的宽度按可见比例算，太窄时给个下限免得点不中
      const w = Math.max(48, (el.clientWidth / el.scrollWidth) * el.clientWidth)
      const left = (el.scrollLeft / overflow) * Math.max(0, el.clientWidth - w)
      setHbar({ show: true, w, left })
    }
    // 等一帧：字体变化后浏览器要重新排版，立刻量会拿到旧宽度
    const raf = requestAnimationFrame(update)
    el.addEventListener('scroll', update, { passive: true })
    /*
     * 容器自己的尺寸不变、但内容变宽（字号变了 / 按钮增减）时，
     * 只观察容器是收不到通知的 —— 所以每个子元素也一起观察。
     * 少了这一步，启动时第一次量错（字体还没加载完）就会一直错下去，
     * 表现为明明没溢出、底下那条滑块却一直挂着。
     */
    const ro = new ResizeObserver(update)
    ro.observe(el)
    for (const child of Array.from(el.children)) ro.observe(child)
    /*
     * 兜底再量一次：WebView 冷启动时字体是异步加载的，第一帧量到的是
     * 排版之前的临时宽度，而之后尺寸可能刚好落在 ResizeObserver 的
     * 观察间隙里没触发。定时补一枪最省事。
     */
    const settle = setTimeout(update, 600)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(settle)
      el.removeEventListener('scroll', update)
      ro.disconnect()
    }
    // font.font 变了说明根字号换了，溢出情况跟着变
  }, [font.font])

  const bpmNow = barAverageTempo(doc, t)
  const following = doc.tempo.kind === 'track'

  const commitBpm = () => {
    if (bpmDraft === null) return
    const v = Number(bpmDraft)
    setBpmDraft(null)
    if (!Number.isFinite(v) || bpmDraft.trim() === '') return
    const bpm = clampBpm(v)
    if (doc.tempo.kind === 'track') s.setStatus({ text: `项目速度已改为固定 ${bpm} BPM（原为速度轨道，可撤销）` })
    setBpm(s, bpm)
  }

  /** 敲击测速：最近几次敲击的平均间隔；超过 2 秒没敲重新计 */
  const tap = () => {
    const now = performance.now()
    const list = taps.current.filter((x) => now - x < 2000)
    list.push(now)
    taps.current = list.slice(-6)
    if (taps.current.length >= 2) {
      const l = taps.current
      setBpm(s, clampBpm(Math.round(60000 / ((l[l.length - 1] - l[0]) / (l.length - 1)))), 'tap')
    }
  }

  return (
    <div className="control-bar" role="toolbar" aria-label="控制条">
      <div className="cb-group transport">
        {/* 图标用内联 SVG 而不是 ⏮ ■ ▶ ⟲ ♩：那几个 Unicode 字符在 Ubuntu 上
            要么没有字体覆盖（⏮ 直接变缺字方块），要么落到 DejaVu 等宽字体，
            和 Windows 的 Segoe UI Symbol 完全不是一回事。见 ui/icons.tsx。 */}
        <button title="回到开头（Enter）" aria-label="回到开头" onClick={() => engine.seek(0)}>
          <IconSkipStart />
        </button>
        <button title="停止" aria-label="停止" onClick={() => engine.stop()}>
          <IconStop />
        </button>
        <button className={`play ${playing ? 'on' : ''}`} title="播放 / 暂停（空格）" aria-label={playing ? '暂停' : '播放'} onClick={() => void engine.toggle()}>
          {playing ? <IconPause /> : <IconPlay />}
        </button>
        <button
          className={ui.cycleOn ? 'on cycle' : ''}
          title="循环（C）：在标尺上拖出循环范围"
          aria-label="循环"
          aria-pressed={ui.cycleOn}
          onClick={() => setUi((u) => ({ cycleOn: !u.cycleOn, cycle: u.cycle ?? defaultCycle(beat, beatsPerBar) }))}
        >
          <IconLoop />
        </button>
        <button
          className={!doc.click.mute ? 'on' : ''}
          title="节拍器（K）"
          aria-label="节拍器"
          aria-pressed={!doc.click.mute}
          onClick={() => s.dispatch({ type: 'patch', patch: { click: { ...doc.click, mute: !doc.click.mute } } })}
        >
          <IconMetronome />
        </button>
      </div>

      <div className="lcd" aria-label="显示屏">
        <div className="lcd-cell big" title="小节.拍.十六分">
          <span className="lcd-value mono">{formatPosition(doc.meters, beat)}</span>
          <span className="lcd-label">小节</span>
        </div>
        <div className="lcd-cell" title="时间">
          <span className="lcd-value mono">{formatTime(t)}</span>
          <span className="lcd-label">时间</span>
        </div>
        <div className="lcd-cell tempo" title={following ? '速度跟随片段（可变）；双击改成固定速度' : '双击修改速度'}>
          {bpmDraft !== null ? (
            <input
              autoFocus
              className="lcd-input mono"
              aria-label="速度 BPM"
              value={bpmDraft}
              onChange={(e) => setBpmDraft(e.target.value)}
              onBlur={commitBpm}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitBpm()
                if (e.key === 'Escape') setBpmDraft(null)
                e.stopPropagation()
              }}
            />
          ) : (
            <span className="lcd-value mono" onDoubleClick={() => setBpmDraft(String(Math.round(averageBpm(doc) * 100) / 100))}>
              {bpmNow.toFixed(1)}
            </span>
          )}
          <span className="lcd-label">{following ? 'BPM · 跟随' : 'BPM'}</span>
        </div>
        <div className="lcd-cell" title="当前小节的拍号">
          <span className="lcd-value mono">
            {beatsPerBar}/{doc.beatUnit}
          </span>
          <span className="lcd-label">拍号</span>
        </div>
        <div
          className={`lcd-cell key-cell ${doc.transpose ? 'shifted' : ''}`}
          title={`调性（由和弦识别得出）。♭ / ♯ 升降调：整首歌的音高改变，速度与节拍器不变，导出同样应用移调${
            doc.transpose && doc.key ? `。原调 ${keyName(doc.key)}，现在${transposeText(doc.transpose)}` : ''
          }`}
        >
          <span className="lcd-key-row">
            <button className="lcd-btn" disabled={doc.transpose <= -TRANSPOSE_RANGE} onClick={() => setTranspose(s, doc.transpose - 1)} aria-label="降半音" title="降半音">
              <IconFlat />
            </button>
            <span className="lcd-value">{doc.key ? keyName(doc.key, doc.transpose) : '—'}</span>
            <button className="lcd-btn" disabled={doc.transpose >= TRANSPOSE_RANGE} onClick={() => setTranspose(s, doc.transpose + 1)} aria-label="升半音" title="升半音">
              <IconSharp />
            </button>
          </span>
          {doc.transpose ? (
            <button
              className="lcd-label lcd-reset"
              onClick={() => setTranspose(s, 0)}
              title={`当前${transposeText(doc.transpose)}，点击此处还原为原调`}
              aria-label={`移调 ${doc.transpose > 0 ? '+' : ''}${doc.transpose} 个半音，点击还原`}
            >
              {doc.transpose > 0 ? '+' : ''}
              {doc.transpose} · 还原
            </button>
          ) : (
            <span className="lcd-label">调</span>
          )}
        </div>
      </div>

      {/*
        中间这一段是可横向滑动的「次要功能区」。
        走带、位置显示、吸附固定在两边常驻；其余（扒歌、缩放、检查器…）滑一下就能找到。
      */}
      <div className="cb-scroll-wrap">
        <div className="cb-scroll" ref={scrollRef}>
        <div className="cb-group">
          <button
            className="primary one-click"
            disabled={!group || !!s.status?.busy}
            onClick={() => group && void runOneClick(s, group.id)}
            title="一键扒歌：识别速度并设为项目速度（网格与节拍器随之同步），再分离为六轨（人声、鼓、贝斯、吉他、钢琴、其他），最后基于人声分轨识别人声音高线"
          >
            一键扒歌
          </button>
          <button onClick={tap} title="跟随歌曲敲击，测出速度（设为固定速度）">
            敲击测速
          </button>
        </div>
      {/* 工具按钮已经搬到菜单栏的快速功能区（用户可自定义），这里不再重复一遍 */}

        <div className="cb-group">
          <button
            className={ui.flexView ? 'on flex' : ''}
            title={`显示 Flex（${sc('mod+f')}）：轨道头上出现 Flex 开关，片段上显示瞬变标记`}
            onClick={() => setUi((u) => ({ flexView: !u.flexView }))}
          >
            Flex
          </button>
        </div>

        <div className="cb-group" role="group" aria-label="缩放">
          <button title="缩小（-）" onClick={() => setUi((u) => ({ zoom: Math.max(2, u.zoom / 1.25) }))}>
            −
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(zoomToSlider(ui.zoom))}
            onChange={(e) => setUi({ zoom: sliderToZoom(Number(e.target.value)) })}
            aria-label="缩放"
            title={`横向缩放（${sc('mod')} + 滚轮，或双指捏合）`}
          />
          <button title="放大（+）" onClick={() => setUi((u) => ({ zoom: Math.min(800, u.zoom * 1.25) }))}>
            +
          </button>
        </div>

        </div>

        {/*
          底边拖动条：字体放大后中间这段放不下时出现，按住可以横向拖。
          不溢出时整条不显示，也不吃点击。
        */}
        <div className={`cb-hbar ${hbar.show ? 'on' : ''}`} aria-hidden={!hbar.show}>
          <div
            className="cb-hbar-thumb"
            style={{ width: hbar.w, transform: `translateX(${hbar.left}px)` }}
            onPointerDown={(e) => {
              e.preventDefault()
              e.currentTarget.setPointerCapture(e.pointerId)
              hdrag.current = { startX: e.clientX, startLeft: hbar.left }
            }}
            onPointerMove={(e) => {
              const d = hdrag.current
              const el = scrollRef.current
              if (!d || !el) return
              const track = el.clientWidth - hbar.w
              if (track <= 0) return
              const nextLeft = Math.max(0, Math.min(track, d.startLeft + (e.clientX - d.startX)))
              el.scrollLeft = (nextLeft / track) * (el.scrollWidth - el.clientWidth)
            }}
            onPointerUp={(e) => {
              hdrag.current = null
              e.currentTarget.releasePointerCapture(e.pointerId)
            }}
            onPointerCancel={() => {
              hdrag.current = null
            }}
          />
        </div>
      </div>

      <div className="cb-group right">
        <label className="cb-label">
          吸附
          <select value={ui.snap} onChange={(e) => setUi({ snap: e.target.value as Snap })} aria-label="吸附">
            {SNAPS.map((x) => (
              <option key={x.value} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  )
}

const defaultCycle = (beat: number, perBar: number) => {
  const start = Math.max(0, Math.floor(beat / perBar) * perBar)
  return { start, end: start + perBar * 4 }
}

// 缩放滑块按对数：每秒 2 ~ 800 像素
const zoomToSlider = (z: number) => (Math.log(z / 2) / Math.log(400)) * 100
const sliderToZoom = (v: number) => 2 * Math.pow(400, v / 100)
