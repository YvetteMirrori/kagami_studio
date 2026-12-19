/**
 * 把协同（主机/访客）的工作区状态翻译成当前页面能看到的模块集合与移动动作。
 */

import { useCollab } from '../collab/context'
import { MODULE_IDS, type ModuleId } from './moduleIds'
import { modulesOwnedBy, type WorkspaceDirection, type WorkspaceState } from './workspace'

export interface ModuleWorkspaceView {
  workspace: WorkspaceState | null
  selfId: string | null
  /** 本机应显示的模块（主机/访客模式下由主机工作区决定；单机模式显示全部） */
  visibleModules: ModuleId[]
  isGuest: boolean
  /** 当前是否可以在本机工作区里拖动模块 */
  canDrag: boolean
  moveModule: (moduleId: ModuleId, targetDeviceId: string, direction: WorkspaceDirection | undefined, inferLayout: boolean) => boolean
}

export function useModuleWorkspace(): ModuleWorkspaceView {
  const collab = useCollab()
  const guestActive = collab.guest.state.mode
  const hostActive = collab.host.state.desired
  const isGuest = guestActive
  const hostId = collab.host.state.info?.hostId ?? null
  const guestId = collab.guest.state.config?.deviceId ?? null
  const selfId = isGuest ? guestId : hostActive ? hostId : null
  const workspace = isGuest ? collab.guest.state.workspace : hostActive ? collab.host.state.workspace : null

  let visibleModules: ModuleId[]
  if (!isGuest && !hostActive) {
    visibleModules = MODULE_IDS
  } else if (isGuest) {
    visibleModules = modulesOwnedBy(workspace, selfId)
  } else {
    // 主机模式刚启动、工作区还没对齐时先保留全部模块，避免短暂空白
    visibleModules = workspace ? modulesOwnedBy(workspace, selfId) : MODULE_IDS
  }

  const canDrag =
    !!workspace &&
    !!selfId &&
    (isGuest ? collab.guest.state.connected : collab.host.state.connected) &&
    workspace.devices.some((d) => d.id !== selfId && d.online && d.canReceive)

  function moveModule(moduleId: ModuleId, targetDeviceId: string, direction: WorkspaceDirection | undefined, inferLayout: boolean): boolean {
    if (isGuest) return collab.guest.actions.requestModuleMove(moduleId, targetDeviceId, direction, inferLayout)
    return collab.host.actions.moveModule(moduleId, targetDeviceId, direction, inferLayout)
  }

  return { workspace, selfId, visibleModules, isGuest, canDrag, moveModule }
}
