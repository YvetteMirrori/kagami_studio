import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { barAtBeat, beatOf, formatBarBeat } from '../daw/grid'
import { selectBars } from '../daw/ops'
import { placement } from '../daw/regions'
import { useSession } from '../daw/sessionContext'

/** 空工程 / 极短工程时，滚轮至少能滚到这里，免得只有一个位置可选 */
const MIN_BAR_SPAN = 64
/** 滚轮每一格的高度（px）。和 CSS 里的 .bar-wheel-item 必须一致 */
const WHEEL_ITEM_H = 32

/**
 * 底部状态栏：左边是操作提示 / 进度（可取消），右边是按小节选择。
 *
 * 改数字就**立刻生效**（没有单独的「确认」按钮）：
 * 敲数字、点 ▾/▴、滚轮滑到哪一格，都会当场重新选一次区间。
 * selectBars 只是写一个 ui.range，很轻，一帧内连着调也没问题。
 */
export default function StatusBar() {
  const s = useSession()
  const { status, ui, doc } = s
  const [from, setFrom] = useState('1')
  const [to, setTo] = useState('8')
  const [wheelOpen, setWheelOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ left: number; bottom: number; width: number } | null>(null)
  const frameRef = useRef<HTMLDivElement>(null)

  // 普通提示 8 秒后淡出；出错、进行中、带按钮的保留
  useEffect(() => {
    if (!status || status.busy || status.error || status.actions?.length) return
    const timer = setTimeout(() => s.setStatus(null), 8000)
    return () => clearTimeout(timer)
  }, [status, s])

  // 打开滚轮时量一次外框的位置：popup 要贴着它、同宽、向上长
  useLayoutEffect(() => {
    if (!wheelOpen) return
    const r = frameRef.current?.getBoundingClientRect()
    if (!r) return
    setAnchor({ left: r.left, bottom: window.innerHeight - r.top + 6, width: r.width })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wheelOpen])

  const range = ui.range
  const bars = range ? barAtBeat(doc.meters, range.end - 1e-6).bar - barAtBeat(doc.meters, range.start).bar + 1 : 0

  /** 滚轮上限：跟着工程实际长度走，空工程给 MIN_BAR_SPAN */
  const maxBar = useMemo(() => {
    let end = 0
    for (const t of doc.tracks) for (const r of t.regions) end = Math.max(end, placement(s.ctx, r).t1)
    if (end <= 0) return MIN_BAR_SPAN
    return Math.max(MIN_BAR_SPAN, barAtBeat(doc.meters, beatOf(doc, end)).bar + 1)
  }, [doc, s.ctx])

  const clampFrom = (n: number) => Math.max(1, Math.round(n) || 1)
  const a = clampFrom(Number(from))
  const b = clampFrom(Number(to))

  /**
   * 唯一的入口：改两个数字 + 立刻选区。
   * 没有「确认」这一步 —— 敲、点、滑都应该当场看到编排区里的选区跟着动。
   */
  const setRange = (nf: number, nt: number) => {
    const ff = clampFrom(nf)
    const tt = clampFrom(nt)
    setFrom(String(ff))
    setTo(String(tt))
    if (doc.tracks.length) selectBars(s, ff, tt)
  }

  /** 改起始时不能越过结束，改结束时不能退到起始前面 */
  const step = (which: 'from' | 'to', delta: number) => {
    if (which === 'from') setRange(Math.max(1, Math.min(b, a + delta)), b)
    else setRange(a, Math.max(a, b + delta))
  }

  return (
    <div className="statusbar">
      <div className={`status-text ${status?.error ? 'error' : ''}`} role="status">
        {status?.busy && <span className="spinner" />}
        <span className="status-msg">{status?.text ?? '就绪'}</span>
        {status?.progress !== undefined && (
          <span className="progress">
            <span style={{ width: `${Math.round(status.progress * 100)}%` }} />
          </span>
        )}
        {status?.actions?.map((a) => (
          <button key={a.label} title={a.title} onClick={a.run}>
            {a.label}
          </button>
        ))}
        {status?.cancel && <button onClick={status.cancel}>取消</button>}
        {(status?.error || !!status?.actions?.length) && <button onClick={() => s.setStatus(null)}>{status?.dismiss ?? '知道了'}</button>}
      </div>

      <div className="status-right">
        {/*
          状态文字放在「小节」控件**左边**。
          它的字数会变（未选择 / 选中 N 个片段 / 选区 2.1 – 8.1 …），
          放右边会把那组高频点击的按钮推来推去；放左边以后按钮组的右边缘固定。
        */}
        <span className="sel-info">
          {range && range.end > range.start
            ? `选区 ${formatBarBeat(doc.meters, range.start)} – ${formatBarBeat(doc.meters, range.end)}（${bars} 小节，${range.trackIds.length} 轨）`
            : ui.selected.length
              ? `选中 ${ui.selected.length} 个片段`
              : '未选择'}
        </span>

        <div
          className={`bar-select ${doc.tracks.length ? '' : 'empty'}`}
          title={
            doc.tracks.length
              ? '按小节选区：选中这几个小节（所有轨），然后可以剪切、拷贝、删除、重复、设为循环'
              : '导入音频后才能按小节选区'
          }
        >
          <span className="bar-label">小节</span>
          {/* 外框把「起 – 止」这两组括在一起，说明它们是一个整体 */}
          <div className="bar-frame" ref={frameRef}>
            <Spin
              value={from}
              onStep={(d) => step('from', d)}
              onChange={(v) => setRange(Number(v) || 1, b)}
              label="起始小节"
            />
            <span className="bar-dash">–</span>
            <Spin value={to} onStep={(d) => step('to', d)} onChange={(v) => setRange(a, Number(v) || a)} label="结束小节" />
          </div>
          <button
            type="button"
            className={`bar-wheel-btn ${wheelOpen ? 'on' : ''}`}
            onClick={() => setWheelOpen((v) => !v)}
            title="滚轮快速选小节"
            aria-label="滚轮快速选小节"
            aria-expanded={wheelOpen}
          >
            ⇕
          </button>
        </div>
      </div>

      {/*
        滚轮：贴在外框正上方、和外框同宽，向上长。
        两个滚轮各管一个数字，中间那一格是当前值（强调色），其余变淡。
      */}
      {wheelOpen && anchor && (
        <>
          <div className="bar-wheel-catch" onClick={() => setWheelOpen(false)} />
          <div
            className="bar-wheel-pop"
            role="dialog"
            aria-label="按小节选区"
            style={{ left: anchor.left, bottom: anchor.bottom, width: anchor.width }}
          >
            <Wheel value={a} min={1} max={maxBar} label="起始小节" onChange={(n) => setRange(n, Math.max(n, b))} />
            <span className="bar-wheel-sep" aria-hidden="true">
              –
            </span>
            <Wheel value={Math.min(b, maxBar)} min={1} max={maxBar} label="结束小节" onChange={(n) => setRange(Math.min(n, a), n)} />
          </div>
        </>
      )}
    </div>
  )
}

/** 数字输入 + 左右两个箭头：按一下 ±1，立刻生效 */
function Spin({
  value,
  onStep,
  onChange,
  label,
}: {
  value: string
  onStep: (delta: number) => void
  onChange: (v: string) => void
  label: string
}) {
  return (
    <div className="bar-spin">
      <button type="button" className="bar-step" onClick={() => onStep(-1)} aria-label={`${label}减一`} title="减一小节">
        ▾
      </button>
      <input
        type="number"
        min={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // 本来就是即时生效的，回车只需要收起键盘
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        aria-label={label}
      />
      <button type="button" className="bar-step" onClick={() => onStep(1)} aria-label={`${label}加一`} title="加一小节">
        ▴
      </button>
    </div>
  )
}

/**
 * 竖向滚轮：原生滚动 + scroll-snap，中间那一格就是选中的值。
 *
 * 为什么不用 pointer 自己算拖动：安卓上原生的惯性滚动和吸附手感已经很好了，
 * 自己实现反而要做动量、回弹、边界，而且容易和页面滚动打架。
 */
function Wheel({
  value,
  min,
  max,
  label,
  onChange,
}: {
  value: number
  min: number
  max: number
  label: string
  onChange: (n: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [center, setCenter] = useState(value)
  /** 区分「自己在滚」和「外面把值改了」：前者不要回写 scrollTop */
  const selfScroll = useRef(false)
  const nums = useMemo(() => Array.from({ length: max - min + 1 }, (_, i) => min + i), [min, max])

  // 打开时滚到当前值（列表上下各垫一格，所以第 i 项的 scrollTop 正好是 i * 格高）
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.scrollTop = (value - min) * WHEEL_ITEM_H
    setCenter(value)
    // 只在一开始滚一次，后面由用户拖动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /*
   * 值被**外面**改动时（比如滚起始轮越过结束，结束被推着一起变），
   * 要把自己的滚动位置跟上，否则会显示 11 实际状态是 4，彻底脱节。
   */
  useEffect(() => {
    if (selfScroll.current) {
      selfScroll.current = false
      return
    }
    const el = ref.current
    if (!el) return
    const target = (value - min) * WHEEL_ITEM_H
    if (Math.abs(el.scrollTop - target) > 2) {
      el.scrollTop = target
      setCenter(value)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, min])

  const handleScroll = () => {
    const el = ref.current
    if (!el) return
    const n = min + Math.round(el.scrollTop / WHEEL_ITEM_H)
    if (n < min || n > max || n === center) return
    selfScroll.current = true
    setCenter(n)
    onChange(n)
  }

  return (
    <div className="bar-wheel" ref={ref} onScroll={handleScroll} role="listbox" aria-label={label}>
      {/* 上下垫一格，首尾也能滚到中间 */}
      <div className="bar-wheel-pad" aria-hidden="true" />
      {nums.map((n) => (
        <div key={n} role="option" aria-selected={n === center} className={`bar-wheel-item ${n === center ? 'on' : ''}`}>
          {n}
        </div>
      ))}
      <div className="bar-wheel-pad" aria-hidden="true" />
    </div>
  )
}
