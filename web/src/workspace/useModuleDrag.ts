/**
 * 模块拖拽手势：按住模块页签旁的握把，拖到当前窗口边缘松手，把模块交给该方向
 * 相邻的在线设备。坐标完全在窗口内，不依赖 OS 光标跨窗口。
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
  targetId: string | null
  targetName: string
  inferred: boolean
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

  function computeDrag(moduleId: ModuleId, x: number, y: number): ModuleDragInfo {
    const current = argsRef.current
    const label = moduleLabel(moduleId)
    const edge = edgeDirection(x, y, window.innerWidth, window.innerHeight)
    let targetId: string | null = null
    let targetName = ''
    let inferred = false
    if (edge && current.workspace && current.selfId) {
      const candidate = directionCandidate(current.workspace, current.selfId, edge)
      if (candidate) {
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
      targetId,
      targetName,
      inferred,
    }
  }

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const start = startRef.current
      if (!start || ev.pointerId !== start.pointerId) return
      const moved = !!dragRef.current || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) >= DRAG_THRESHOLD
      if (!moved) return
      setBoth(computeDrag(start.moduleId, ev.clientX, ev.clientY))
    }
    const onUp = (ev: PointerEvent) => {
      const start = startRef.current
      if (!start || ev.pointerId !== start.pointerId) return
      const moved = !!dragRef.current || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) >= DRAG_THRESHOLD
      const finalDrag = moved ? computeDrag(start.moduleId, ev.clientX, ev.clientY) : null
      startRef.current = null
      setBoth(null)
      if (finalDrag && finalDrag.edge && finalDrag.targetId) {
        argsRef.current.moveModule(finalDrag.moduleId, finalDrag.targetId, finalDrag.edge, finalDrag.inferred)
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
    event.preventDefault()
    event.stopPropagation()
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
