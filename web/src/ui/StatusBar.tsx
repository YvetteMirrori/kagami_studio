import { useEffect, useState } from 'react'
import { barAtBeat, formatBarBeat } from '../daw/grid'
import { selectBars } from '../daw/ops'
import { useSession } from '../daw/sessionContext'

/** 底部状态栏：左边是操作提示 / 进度（可取消），右边是按小节选择和当前选区 */
export default function StatusBar() {
  const s = useSession()
  const { status, ui, doc } = s
  const [from, setFrom] = useState('1')
  const [to, setTo] = useState('8')

  // 普通提示 8 秒后淡出；出错、进行中、带按钮的保留
  useEffect(() => {
    if (!status || status.busy || status.error || status.actions?.length) return
    const timer = setTimeout(() => s.setStatus(null), 8000)
    return () => clearTimeout(timer)
  }, [status, s])

  const range = ui.range
  const bars = range ? barAtBeat(doc.meters, range.end - 1e-6).bar - barAtBeat(doc.meters, range.start).bar + 1 : 0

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
        <form
          className="bar-select"
          onSubmit={(e) => {
            e.preventDefault()
            const a = Math.round(Number(from))
            const b = Math.round(Number(to))
            if (Number.isFinite(a) && Number.isFinite(b) && a >= 1 && b >= 1) selectBars(s, a, b)
          }}
          title="按小节选区：选中这几个小节（所有轨），然后可以剪切、拷贝、删除、重复、设为循环"
        >
          小节
          <input type="number" min={1} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="起始小节" />–
          <input type="number" min={1} value={to} onChange={(e) => setTo(e.target.value)} aria-label="结束小节" />
          <button type="submit" disabled={!doc.tracks.length}>
            选择
          </button>
        </form>
        <span className="sel-info">
          {range && range.end > range.start
            ? `选区 ${formatBarBeat(doc.meters, range.start)} – ${formatBarBeat(doc.meters, range.end)}（${bars} 小节，${range.trackIds.length} 轨）`
            : ui.selected.length
              ? `选中 ${ui.selected.length} 个片段`
              : '未选择'}
        </span>
      </div>
    </div>
  )
}
