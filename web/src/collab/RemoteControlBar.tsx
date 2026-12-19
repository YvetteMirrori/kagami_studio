/**
 * 平板作为远端时替换本机控制条：所有走带按钮只向主机发命令，本机播放只跟随主机
 * 广播的状态，不在本地产生"另一套"走带。
 */

import * as Tone from 'tone'

import { usePlayhead, usePlaying } from '../audio/engine'
import { barAtBeat, barAverageTempo, beatOf, formatPosition, formatTime } from '../daw/grid'
import { useSession } from '../daw/sessionContext'
import { IconLoop, IconPause, IconPlay, IconSkipStart, IconStop } from '../ui/icons'
import { useCollab } from './context'

export default function RemoteControlBar({
  stageAvailable = false,
  stageActive = false,
  onToggleStage,
  compact = false,
}: {
  /** 访客拥有远端模块时，可在「模块工作台」与「主机编排」之间切换 */
  stageAvailable?: boolean
  stageActive?: boolean
  onToggleStage?: () => void
  /** 手机面板外壳：折成两行、隐藏设置提示，按钮文案更短 */
  compact?: boolean
} = {}) {
  const { guest } = useCollab()
  const { state, actions } = guest
  const s = useSession()
  const playing = usePlaying()
  const t = usePlayhead()
  const beat = beatOf(s.doc, t)
  const { beatsPerBar } = barAtBeat(s.doc.meters, beat)
  const canControl = state.connected && state.sessionLoaded && state.hostOnline && state.permissions.includes('control')
  const bpm = barAverageTempo(s.doc, t)

  const send = (command: Parameters<typeof actions.sendControl>[0], unlock = true) => {
    if (!canControl) return
    if (unlock) void Tone.start().catch(() => {})
    actions.sendControl(command)
  }

  const toggleCycle = () => {
    const cycle = state.transport?.cycle ?? defaultCycle(beat, beatsPerBar)
    send({ action: 'setCycle', cycle, cycleOn: !state.transport?.cycleOn })
  }

  let subtitle: string
  if (state.status === 'connecting') subtitle = '正在连接主机…'
  else if (state.status === 'error') subtitle = state.error || '连接出错'
  else if (state.status === 'pairing' || state.status === 'pending') subtitle = '等待主机批准…'
  else if (!state.connected) subtitle = '连接已断开，正在重连…'
  else if (!state.hostOnline) subtitle = '主机离线，等待主机重新上线…'
  else if (state.snapshotLoading) subtitle = state.sessionLoaded ? '正在更新主机工程…' : '正在载入主机工程…'
  else if (!state.sessionLoaded) subtitle = '正在载入主机工程…'
  else subtitle = state.syncing ? '远端控制 · 正在同步模块修改…' : '远端控制 · 已同步'
  const hostOnline = !!state.hostOnline && state.connected
  const cycleOn = !!state.transport?.cycleOn
  const toggleLabel = stageActive ? (compact ? '主机编排' : '查看主机编排') : compact ? '返回面板' : '返回模块工作台'
  const transportButtons = (
    <>
      <button
        title="主机回到开头"
        aria-label="主机回到开头"
        disabled={!canControl}
        onClick={() => send({ action: 'seek', seconds: 0 })}
      >
        <IconSkipStart />
      </button>
      <button title="停止主机" aria-label="停止主机" disabled={!canControl} onClick={() => send({ action: 'stop' })}>
        <IconStop />
      </button>
      <button
        className={`play ${playing ? 'on' : ''}`}
        title="主机播放 / 暂停"
        aria-label={playing ? '暂停主机' : '播放主机'}
        disabled={!canControl}
        onClick={() => send({ action: 'toggle' })}
      >
        {playing ? <IconPause /> : <IconPlay />}
      </button>
      <button
        className={cycleOn ? 'on cycle' : ''}
        title="主机循环：在当前范围/小节处开启或关闭"
        aria-label="主机循环"
        aria-pressed={cycleOn}
        disabled={!canControl}
        onClick={toggleCycle}
      >
        <IconLoop />
      </button>
    </>
  )
  const statusBlock = (
    <div className="cb-group remote-status">
      <span className={`collab-dot ${hostOnline ? 'on' : ''}`} />
      <div className="remote-host">
        <div className="remote-host-name">{state.hostName || '主机'}</div>
        <div className={`remote-host-sub ${state.status === 'error' ? 'err' : ''}`} aria-live="polite">
          {subtitle}
        </div>
      </div>
    </div>
  )
  const lcd = (
    <div className="lcd" aria-label="主机位置">
      <div className="lcd-cell big" title="主机小节.拍.十六分">
        <span className="lcd-value mono">{formatPosition(s.doc.meters, beat)}</span>
        <span className="lcd-label">主机位置</span>
      </div>
      {!compact && (
        <div className="lcd-cell" title="主机时间">
          <span className="lcd-value mono">{formatTime(t)}</span>
          <span className="lcd-label">时间</span>
        </div>
      )}
      <div className="lcd-cell tempo" title="主机工程速度">
        <span className="lcd-value mono">{bpm.toFixed(1)}</span>
        <span className="lcd-label">BPM · 远端</span>
      </div>
    </div>
  )
  const toggleButton =
    stageAvailable && onToggleStage ? (
      <button
        type="button"
        className="remote-stage-toggle"
        title={stageActive ? '查看主机编排（只读预览）' : '返回模块面板工作台'}
        onClick={onToggleStage}
      >
        {toggleLabel}
      </button>
    ) : null

  if (compact) {
    return (
      <div className="control-bar remote-control-bar remote-control-compact" role="toolbar" aria-label="远端主机控制">
        <div className="remote-compact-row">
          {statusBlock}
          {toggleButton}
        </div>
        <div className="remote-compact-row remote-compact-row-main">
          <div className="cb-group transport">{transportButtons}</div>
          {lcd}
        </div>
      </div>
    )
  }

  return (
    <div className="control-bar remote-control-bar" role="toolbar" aria-label="远端主机控制">
      {statusBlock}
      <div className="cb-group transport">{transportButtons}</div>
      {lcd}
      <div className="cb-group right remote-hint">
        <span className="remote-edit-hint">
          {state.permissions.includes('edit') ? '远端跟随主机工程 · 可编辑收到的模块' : '只读跟随主机工程'}
        </span>
        <span className="remote-hint-more">控制与配对在「设置 → 多设备协同」</span>
      </div>
      {toggleButton}
    </div>
  )
}

const defaultCycle = (beat: number, perBar: number) => {
  const start = Math.max(0, Math.floor(beat / perBar) * perBar)
  return { start, end: start + perBar * 4 }
}
