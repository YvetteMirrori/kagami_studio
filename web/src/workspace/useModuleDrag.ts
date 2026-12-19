/**
 * 模块拖拽手势：
 * - 拖动时浮层会显示在线设备的卡片，松手到卡片上即可移交（鼠标和触屏通用，触屏首选）。
 * - 鼠标/触控笔还可以继续拖到当前窗口边缘，按已摆好的方向交给相邻设备。
 * - 触屏不做物理边缘判定，避免 Android 系统边缘手势抢走触摸或触发 pointercancel。
 */

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

import { MODULE_IDS, moduleLabel, type ModuleId } from './moduleIds'
import {
  directionCandidate,
  edgeDirection,
  type WorkspaceDirection,
  type WorkspaceState,
} from './workspace'

export interface ModuleDragInfo {
  moduleId: ModuleId
  label: string
  pointerId: number
  x: number
  y: number
  edge: WorkspaceDirection | null
  /** 当前落点：设备卡片 / 窗口边缘 / 尚未命中目标 */
  dropMode: 'card' | 'edge' | null
  targetId: string | null
  targetName: string
  inferred: boolean
  pointerType: string
}

interface ModuleDragArgs {
  workspace: WorkspaceState | null
  selfId: string | null
  enabled: boolean
  moveModule: (moduleId: ModuleId, targetDeviceId: string, direction: WorkspaceDirection | undefined, inferLayout: boolean) => boolean
}

interface StartPointer {
  moduleId: ModuleId
  pointerId: number
  x: number
  y: number
}

const DRAG_THRESHOLD = 6

export function useModuleDrag(args: ModuleDragArgs): {
  drag: ModuleDragInfo | null
  startDrag: (moduleId: string, event: ReactPointerEvent<HTMLElement>) => void
} {
  const argsRef = useRef(args)
  useLayoutEffect(() => {
    argsRef.current = args
  })
  const [drag, setDrag] = useState<ModuleDragInfo | null>(null)
  const dragRef = useRef<ModuleDragInfo | null>(null)
  const startRef = useRef<StartPointer | null>(null)

  function setBoth(next: ModuleDragInfo | null): void {
    dragRef.current = next
    setDrag(next)
  }

  function computeDrag(moduleId: ModuleId, x: number, y: number, pointerType: string): ModuleDragInfo {
    const current = argsRef.current
    const label = moduleLabel(moduleId)
    const edge = pointerType === 'touch' ? null : edgeDirection(x, y, window.innerWidth, window.innerHeight)
    let dropMode: ModuleDragInfo['dropMode'] = null
    let targetId: string | null = null
    let targetName = ''
    let inferred = false

    // 先看指针下面有没有浮层里的设备卡片。设备卡片是安全的拖放目标，
    // 触屏不需要把手指拖到会被系统手势拦截的屏幕物理边缘。
    if (current.workspace && current.selfId && typeof document !== 'undefined') {
      const hit = document.elementFromPoint(x, y)?.closest('[data-module-drop-device]')
      const cardId = hit?.getAttribute('data-module-drop-device') || ''
      const device = current.workspace.devices.find((d) => d.id === cardId && d.id !== current.selfId && d.online && d.canReceive)
      if (device) {
        dropMode = 'card'
        targetId = device.id
        targetName = device.name
      }
    }

    // 鼠标/触控笔兼容原有的窗口边缘拖拽；触屏只走设备卡片。
    if (!targetId && edge && current.workspace && current.selfId) {
      const candidate = directionCandidate(current.workspace, current.selfId, edge)
      if (candidate) {
        dropMode = 'edge'
        targetId = candidate.deviceId
        inferred = candidate.inferred
        targetName = current.workspace.devices.find((d) => d.id === candidate.deviceId)?.name || candidate.deviceId
      }
    }
    return {
      moduleId,
      label,
      pointerId: startRef.current?.pointerId ?? -1,
      x,
      y,
      edge,
      dropMode,
      targetId,
      targetName,
      inferred,
      pointerType,
    }
  }

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const start = startRef.current
      if (!start || ev.pointerId !== start.pointerId) return
      const moved = !!dragRef.current || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) >= DRAG_THRESHOLD
      if (!moved) return
      setBoth(computeDrag(start.moduleId, ev.clientX, ev.clientY, ev.pointerType))
    }
    const onUp = (ev: PointerEvent) => {
      const start = startRef.current
      if (!start || ev.pointerId !== start.pointerId) return
      const moved = !!dragRef.current || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) >= DRAG_THRESHOLD
      const finalDrag = moved ? computeDrag(start.moduleId, ev.clientX, ev.clientY, ev.pointerType) : null
      startRef.current = null
      setBoth(null)
      if (finalDrag && finalDrag.targetId && finalDrag.dropMode) {
        const edge = finalDrag.dropMode === 'edge' ? finalDrag.edge ?? undefined : undefined
        argsRef.current.moveModule(finalDrag.moduleId, finalDrag.targetId, edge, finalDrag.dropMode === 'edge' && finalDrag.inferred)
      }
    }
    const onCancel = (ev: PointerEvent) => {
      const start = startRef.current
      if (!start || ev.pointerId !== start.pointerId) return
      startRef.current = null
      setBoth(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
    // computeDrag 只读取 argsRef / startRef，事件监听只需注册一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function startDrag(moduleId: string, event: ReactPointerEvent<HTMLElement>): void {
    if (!argsRef.current.enabled) return
    if (!MODULE_IDS.includes(moduleId as ModuleId)) return
    if (!event.isPrimary) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    // 是否 preventDefault 由调用方决定：握把需要阻止点击，整页签的鼠标拖拽则保留点击选中。
    startRef.current = {
      moduleId: moduleId as ModuleId,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    }
    setBoth(null)
  }

  return { drag, startDrag }
}
