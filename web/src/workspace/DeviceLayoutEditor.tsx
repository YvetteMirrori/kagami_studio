/**
 * 主机设置里的「设备布局」：把每台设备的窗口卡片摆成实物相对位置，
 * 作为模块拖到窗口边缘时的目标方向依据。布局存在主机本地，并实时广播给访客。
 */

import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

import { useCollab } from '../collab/context'
import { MODULE_IDS, moduleLabel } from './moduleIds'
import { modulesOwnedBy, type WorkspaceDevice } from './workspace'

interface CardDrag {
  deviceId: string
  pointerId: number
  startX: number
  startY: number
  dx: number
  dy: number
  origX: number
  origY: number
  scale: number
}

export default function DeviceLayoutEditor() {
  const { host } = useCollab()
  const workspace = host.state.workspace
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const [drag, setDrag] = useState<CardDrag | null>(null)
  const [editingName, setEditingName] = useState<{ deviceId: string; value: string } | null>(null)
  const renameCancelRef = useRef(false)

  const bounds = useMemo(() => {
    const devices = workspace?.devices ?? []
    const minX = Math.min(0, ...devices.map((d) => d.x))
    const minY = Math.min(0, ...devices.map((d) => d.y))
    const maxX = Math.max(1, ...devices.map((d) => d.x + d.w))
    const maxY = Math.max(1, ...devices.map((d) => d.y + d.h))
    const padX = Math.max(240, (maxX - minX) * 0.18)
    const padY = Math.max(180, (maxY - minY) * 0.22)
    return { x: minX - padX, y: minY - padY, w: maxX - minX + padX * 2, h: maxY - minY + padY * 2 }
  }, [workspace])

  if (!workspace) return null

  function beginDrag(event: ReactPointerEvent<HTMLDivElement>, device: WorkspaceDevice): void {
    if (device.kind === 'host') return
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    event.preventDefault()
    event.stopPropagation()
    ;(event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId)
    setDrag({
      deviceId: device.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dx: 0,
      dy: 0,
      origX: device.x,
      origY: device.y,
      scale: rect.width / bounds.w,
    })
  }

  function moveDrag(event: ReactPointerEvent<HTMLDivElement>): void {
    if (!drag || event.pointerId !== drag.pointerId) return
    setDrag({ ...drag, dx: event.clientX - drag.startX, dy: event.clientY - drag.startY })
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>): void {
    if (!drag || event.pointerId !== drag.pointerId) return
    const nextX = Math.round(drag.origX + drag.dx / drag.scale)
    const nextY = Math.round(drag.origY + drag.dy / drag.scale)
    const id = drag.deviceId
    setDrag(null)
    if (nextX !== drag.origX || nextY !== drag.origY) host.actions.setDevicePosition(id, nextX, nextY)
  }

  function cancelDrag(event: ReactPointerEvent<HTMLDivElement>): void {
    if (!drag || event.pointerId !== drag.pointerId) return
    setDrag(null)
  }

  function startRename(event: { preventDefault(): void; stopPropagation(): void }, device: WorkspaceDevice): void {
    event.preventDefault()
    event.stopPropagation()
    renameCancelRef.current = false
    setEditingName({ deviceId: device.id, value: device.name })
  }

  function commitRename(): void {
    if (renameCancelRef.current) {
      renameCancelRef.current = false
      setEditingName(null)
      return
    }
    const editing = editingName
    if (!editing) return
    const clean = editing.value.trim()
    setEditingName(null)
    const device = workspace?.devices.find((d) => d.id === editing.deviceId)
    if (device && clean && clean !== device.name) host.actions.renameDevice(editing.deviceId, clean)
  }

  return (
    <div className="layout-editor">
      <p className="collab-hint">
        拖动设备卡片，摆成窗口在桌面上的实际相对位置（例如平板在电脑左侧就放到左边；主机固定在原点）。之后在任意设备按住模块页签旁的 ⠿ 手柄，把模块拖到目标设备卡片（鼠标/触控笔也可以继续拖到窗口边缘）松手即可；右击或长按页签也能直接选择目标设备。布局会保存在主机并同步到网关，换一台电脑或浏览器打开主机也能恢复；也可用下面的布局预设一键排列，或恢复默认。手动摆过位置后，方向只按摆好的相对位置判断；还没手动摆过时，如果只有一台其它设备，朝某个空边缘拖拽会让主机自动记住它在那个方向（首次拖拽自动推断）。设备卡片上的名字可以点击「改名」修改，会用于布局、目标卡片和模块归属。
      </p>
      <div className="layout-presets" role="group" aria-label="布局预设">
        <span>布局预设</span>
        <button type="button" className="layout-recall" onClick={() => host.actions.applyLayoutPreset('row')}>
          横排
        </button>
        <button type="button" className="layout-recall" onClick={() => host.actions.applyLayoutPreset('column')}>
          竖排
        </button>
        <button
          type="button"
          className="layout-recall"
          title="设备卡片回到默认位置（保留设备名称和模块归属）"
          onClick={() => host.actions.applyLayoutPreset('default')}
        >
          恢复默认布局
        </button>
      </div>
      <div
        className="layout-canvas"
        ref={canvasRef}
        style={{ aspectRatio: `${bounds.w} / ${bounds.h}` }}
      >
        <div className="layout-grid" aria-hidden />
        {workspace.devices.map((device) => {
          const active = drag?.deviceId === device.id
          const dx = active ? drag.dx : 0
          const dy = active ? drag.dy : 0
          const owned = modulesOwnedBy(workspace, device.id)
          const left = ((device.x - bounds.x) / bounds.w) * 100
          const top = ((device.y - bounds.y) / bounds.h) * 100
          const width = (device.w / bounds.w) * 100
          const height = (device.h / bounds.h) * 100
          return (
            <div
              key={device.id}
              className={`layout-device ${device.kind} ${device.online ? 'online' : 'offline'} ${active ? 'dragging' : ''}`}
              style={{
                left: `${left}%`,
                top: `${top}%`,
                width: `${width}%`,
                height: `${height}%`,
                transform: `translate(${dx}px, ${dy}px)`,
              }}
              onPointerDown={(e) => beginDrag(e, device)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={cancelDrag}
            >
              <div className="layout-device-head">
                <span className={`collab-dot ${device.online ? 'on' : ''}`} />
                {editingName?.deviceId === device.id ? (
                  <input
                    className="layout-device-name-input"
                    aria-label={`设备名称：${device.name}`}
                    autoFocus
                    value={editingName.value}
                    onChange={(e) => setEditingName({ deviceId: device.id, value: e.target.value })}
                    onPointerDown={(e) => e.stopPropagation()}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        e.currentTarget.blur()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        e.stopPropagation()
                        renameCancelRef.current = true
                        e.currentTarget.blur()
                      }
                    }}
                  />
                ) : (
                  <>
                    <strong>{device.name}</strong>
                    <button
                      type="button"
                      className="layout-rename"
                      title="修改设备显示名称"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        startRename(e, device)
                      }}
                    >
                      改名
                    </button>
                  </>
                )}
                <span className="layout-device-kind">{device.kind === 'host' ? '本机主机' : device.online ? '在线' : '离线'}</span>
              </div>
              <div className="layout-device-meta">
                {device.kind === 'host'
                  ? '模块默认停靠在这里 · 固定原点'
                  : device.online
                    ? device.canEdit
                      ? '在线 · 可接收模块与编辑'
                      : '在线 · 没有编辑权限，不能接收模块'
                    : device.canEdit
                      ? '离线 · 模块保留归属，等待重连'
                      : '离线 · 没有编辑权限，模块已归还主机'}
              </div>
              <div className="layout-device-modules">
                {owned.length === 0 ? (
                  <span className="layout-device-empty">没有模块</span>
                ) : (
                  owned.map((id) => (
                    <span className="layout-module-chip" key={id}>
                      {moduleLabel(id)}
                    </span>
                  ))
                )}
              </div>
            </div>
          )
        })}
      </div>
      <div className="layout-module-list">
        <div className="collab-subtitle">模块归属</div>
        {MODULE_IDS.map((id) => {
          const ownerId = workspace.modules[id]
          const owner = workspace.devices.find((d) => d.id === ownerId)
          const isHost = ownerId === workspace.devices.find((d) => d.kind === 'host')?.id
          return (
            <div className="layout-module-row" key={id}>
              <span>{moduleLabel(id)}</span>
              <span className="layout-module-owner">{owner ? owner.name : '未知设备'}</span>
              {!isHost && (
                <button type="button" className="layout-recall" onClick={() => host.actions.recallModule(id)}>
                  召回主机
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
