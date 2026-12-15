/**
 * 编排区：标尺（循环范围）、和弦轨、速度轨、拍号轨，下面是音轨和片段。
 * 横轴是时间（秒），小节线按项目速度和拍号画；所有编辑按吸附设置对齐到小节 / 拍。
 *
 * 这里只做装配：视口（滚动 / 缩放）、上下文菜单和整体布局。
 * 具体的绘制与手势在 ./arrange/ 里，按标尺 / 表头 / 泳道 / 交互分开：
 *   Ruler        标尺、小节线、标记带、播放线
 *   TrackHeaders 表头列与音轨行（头 + 泳道）
 *   Lanes        和弦 / 歌词 / 拍号三条全局轨
 *   TempoLane    速度轨
 *   TrackLane    片段泳道
 *   interaction  拖拽 / 框选 / 命中测试，以及跨轨共享的预览状态
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { engine, usePlaying } from '../audio/engine'
import { beatOf, snapBeat } from '../daw/grid'
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  pasteAt,
  splitAt,
  splitRange,
} from '../daw/ops'
import { placement } from '../daw/regions'
import { useSession } from '../daw/sessionContext'
import MascotStage from '../mascots/MascotStage'
import { useSize } from './canvas'
import ContextMenu, { type MenuItem } from './ContextMenu'
import { InlineHelp } from './editors/SectionHeading'
import { sc, useKeyPlatform } from './keys'
import { useTouchGestures, useWheelZoom } from './arrange/interaction'
import { ChordLane, LyricsLane, SignatureLane } from './arrange/Lanes'
import { Ruler, Playhead } from './arrange/Ruler'
import { HEAD_W, type View } from './arrange/shared'
import { TempoLane } from './arrange/TempoLane'
import { CornerHead, GlobalHead, TrackRow } from './arrange/TrackHeaders'

// 原来这个文件自己导出 HEAD_W，挪进 arrange/shared 之后照旧从这里转出去
export { HEAD_W } from './arrange/shared'

export default function Arrange() {
  // 订阅快捷键平台设置：变更时重渲染，sc() 的文案才会跟着更新
  useKeyPlatform()
  const s = useSession()
  const { doc, ui, setUi } = s
  const lanesRef = useRef<HTMLDivElement>(null)
  const { width } = useSize(lanesRef)
  const laneW = Math.max(0, width - HEAD_W)
  const [scrollT, setScrollT] = useState(-0.5)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const zoom = ui.zoom
  const view: View = useMemo(
    () => ({ scrollT, zoom, width: laneW, x: (t) => (t - scrollT) * zoom, t: (px) => scrollT + px / zoom }),
    [scrollT, zoom, laneW],
  )

  const projectLen = useMemo(() => {
    let end = 30
    for (const t of doc.tracks) for (const r of t.regions) end = Math.max(end, placement(s.ctx, r).t1)
    return end
  }, [doc.tracks, s.ctx])

  // —— 播放线：视图的刷新靠 viewRef，播放头自己按帧改样式（见 ./arrange/Ruler）——
  const viewRef = useRef(view)
  useLayoutEffect(() => {
    viewRef.current = view
  })
  const playing = usePlaying()

  // —— 滚轮：Ctrl 缩放（以鼠标为中心）；横向滚动；竖向交给音轨区 ——
  useWheelZoom(lanesRef, viewRef, setUi, setScrollT)

  const openMenuAt = (x: number, y: number, extra: MenuItem[] = []) => {
    const at = snapBeat(doc.meters, beatOf(doc, engine.seconds), ui.snap)
    const hasSel = ui.selected.length > 0 || (!!ui.range && ui.range.end > ui.range.start)
    setMenu({
      x,
      y,
      items: [
        ...extra,
        { label: '剪切', shortcut: sc('mod+x'), disabled: !hasSel, action: () => cutSelection(s) },
        { label: '拷贝', shortcut: sc('mod+c'), disabled: !hasSel, action: () => void copySelection(s) },
        { label: '粘贴到播放头', shortcut: sc('mod+v'), disabled: !s.clipboard, action: () => pasteAt(s, at) },
        { label: '插入粘贴（后面的内容后移）', shortcut: sc('mod+shift+v'), disabled: !s.clipboard, action: () => pasteAt(s, at, true) },
        { label: '删除', shortcut: sc('backspace'), disabled: !hasSel, action: () => deleteSelection(s) },
        { label: '删除并前移（波纹删除）', shortcut: sc('shift+backspace'), disabled: !ui.range, action: () => deleteSelection(s, true) },
        { label: '重复', shortcut: sc('mod+d'), disabled: !hasSel, action: () => duplicateSelection(s) },
        { separator: true },
        { label: '在播放头处切开', shortcut: sc('mod+t'), action: () => splitAt(s, at) },
        { label: '按选区两端切开', disabled: !ui.range, action: () => splitRange(s) },
        { label: '将选区设为循环', disabled: !ui.range, action: () => ui.range && setUi({ cycle: { start: ui.range.start, end: ui.range.end }, cycleOn: true }) },
      ],
    })
  }

  /*
   * 触摸手势的 useEffect 是「挂载时绑一次」的，但 openMenuAt 会读 doc / ui / s。
   * 直接把它写进依赖数组会导致每次渲染都重新绑事件（很贵）。
   * 用 ref 存最新版本，effect 里通过 ref 调用 —— 既能拿到最新状态，又不用重绑。
   */
  const openMenuAtRef = useRef(openMenuAt)
  // 在 effect 里更新，而不是渲染期间直接赋值：渲染期写 ref 在并发渲染 / 严格模式下
  // 会被重复执行，可能读到半成品（oxlint 的 react(refs) 就是在说这个）。
  // 不写依赖数组 = 每次渲染后同步一次，正好是「最新版本」语义。
  useEffect(() => {
    openMenuAtRef.current = openMenuAt
  })

  const openMenu = (e: React.MouseEvent, extra: MenuItem[] = []) => {
    e.preventDefault()
    openMenuAt(e.clientX, e.clientY, extra)
  }

  // 触摸手势（双指缩放 / 平移、单指长按弹菜单）：细节见 ./arrange/interaction
  useTouchGestures(lanesRef, viewRef, setUi, setScrollT, openMenuAtRef)

  // 横向滚动条
  const scrollbarRef = useRef<HTMLDivElement>(null)
  const scrollingRef = useRef(false)
  useLayoutEffect(() => {
    const el = scrollbarRef.current
    if (!el || scrollingRef.current) return
    el.scrollLeft = Math.max(0, (scrollT + 2) * zoom)
  }, [scrollT, zoom])

  return (
    <div className="arrange" ref={lanesRef}>
      <div className="arr-row ruler-row">
        <CornerHead count={doc.tracks.length} />
        <Ruler view={view} />
      </div>
      {ui.globalTracks && (
        <>
          <div className="arr-row global chord-row">
            <GlobalHead label="和弦" />
            <ChordLane view={view} />
          </div>
          <div className="arr-row global lyrics-row">
            <GlobalHead label="歌词" />
            <LyricsLane view={view} />
          </div>
          <div className="arr-row global tempo-row">
            <GlobalHead label="速度" extra={doc.tempo.kind === 'track' ? '跟随片段' : '固定'} />
            <TempoLane view={view} />
          </div>
          <div className="arr-row global sig-row">
            <GlobalHead label="拍号" />
            <SignatureLane view={view} />
          </div>
        </>
      )}
      <div className="tracks" onContextMenu={(e) => openMenu(e)}>
        {doc.tracks.map((t, i) => (
          <TrackRow key={t.id} track={t} index={i} view={view} onMenu={openMenu} />
        ))}
        {doc.tracks.length === 0 && (
          <div className="empty-hint">
            将音频拖入窗口，或使用「文件 → 导入音频」
            <InlineHelp helpId="arrange.empty" />
          </div>
        )}
        <div className="stage">
          <div className="arr-head stage-head" />
          <MascotStage on={ui.mascots} />
        </div>
      </div>
      <div className="arr-row hscroll-row">
        <div className="arr-head" />
        <div
          className="hscroll"
          ref={scrollbarRef}
          onScroll={(e) => {
            scrollingRef.current = true
            setScrollT(e.currentTarget.scrollLeft / zoom - 2)
            requestAnimationFrame(() => (scrollingRef.current = false))
          }}
        >
          <div style={{ width: (projectLen + 60) * zoom + laneW, height: 1 }} />
        </div>
      </div>
      <Playhead viewRef={viewRef} playing={playing} setScrollT={setScrollT} />
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}
