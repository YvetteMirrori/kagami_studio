/**
 * 表头列：左边是固定宽度的轨道头（名字、静音 / 独奏、Flex 开关、颜色条，
 * 具体由 TrackHeader 画），右边接同一条轨的泳道。
 *
 * 头和在同一个组件里，是因为两半必须同高（ROW_H）—— 拆开写迟早会有一边算错。
 */
import { useSession } from '../../daw/sessionContext'
import type { Track } from '../../daw/types'
import type { MenuItem } from '../ContextMenu'
import TrackHeader from '../TrackHeader'
import { TrackLane } from './TrackLane'
import { ROW_H, type View } from './shared'

export function TrackRow({
  track,
  index,
  view,
  onMenu,
}: {
  track: Track
  index: number
  view: View
  onMenu: (e: React.MouseEvent, extra?: MenuItem[]) => void
}) {
  const { ui } = useSession()
  return (
    <div className={`arr-row track-row ${ui.currentTrack === track.id ? 'current' : ''}`} style={{ height: ROW_H }}>
      <TrackHeader track={track} index={index} />
      <TrackLane track={track} row={index} view={view} onMenu={onMenu} />
    </div>
  )
}

/** 全局轨（和弦 / 歌词 / 速度 / 拍号）的表头格子；extra 是右侧的状态说明 */
export function GlobalHead({ label, extra }: { label: string; extra?: string }) {
  return (
    <div className="arr-head global-head">
      {label}
      {extra && <span className="muted">{extra}</span>}
    </div>
  )
}

/** 标尺左上角的空格子：显示轨数 */
export function CornerHead({ count }: { count: number }) {
  return (
    <div className="arr-head corner">
      <span className="muted">{count} 条轨</span>
    </div>
  )
}
