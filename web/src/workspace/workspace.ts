/**
 * 跨设备工作区模型（纯函数）。
 *
 * 每台设备的窗口在同一个「虚拟桌面」坐标系里有一张卡片；模块有唯一归属设备。
 * 本文件只处理布局/归属/方向推断，不碰 React 和网络，便于测试。
 */

import { MODULE_IDS, type ModuleId } from './moduleIds'

export type WorkspaceDirection = 'left' | 'right' | 'top' | 'bottom'

export interface WorkspaceDevice {
  id: string
  name: string
  kind: 'host' | 'guest'
  online: boolean
  /** 该设备是否拥有 edit 权限（与在线状态无关；离线但仍有编辑权限的设备保留模块归属） */
  canEdit: boolean
  /** 该设备当前是否允许接收模块（主机，或在线且拥有 edit 权限的访客） */
  canReceive: boolean
  /** 主机是否给这台设备改过名字；改过的名字不会被设备 hello 上报的通用名覆盖 */
  nameCustom: boolean
  /** 虚拟桌面里的卡片坐标与尺寸 */
  x: number
  y: number
  w: number
  h: number
}

export interface WorkspaceState {
  revision: number
  devices: WorkspaceDevice[]
  /** 模块 → 归属设备 id */
  modules: Record<ModuleId, string>
  /** 主机是否手动摆过设备卡片；手动摆过之后不再用“朝空边缘拖拽”自动推断位置 */
  layoutManual: boolean
}

export const CARD_WIDTH = 720
export const CARD_HEIGHT = 450
export const CARD_GAP = 140
export const WORKSPACE_STORAGE_KEY = 'kagami.collab.workspace'

export const DIRECTION_LABELS: Record<WorkspaceDirection, string> = {
  left: '左侧',
  right: '右侧',
  top: '上方',
  bottom: '下方',
}

export function defaultModuleOwners(hostId: string): Record<ModuleId, string> {
  return Object.fromEntries(MODULE_IDS.map((id) => [id, hostId])) as Record<ModuleId, string>
}

export function defaultWorkspace(hostId: string, hostName: string): WorkspaceState {
  return {
    revision: 0,
    devices: [
      {
        id: hostId,
        name: hostName || '电脑主机',
        kind: 'host',
        online: true,
        canEdit: true,
        canReceive: true,
        nameCustom: false,
        x: 0,
        y: 0,
        w: CARD_WIDTH,
        h: CARD_HEIGHT,
      },
    ],
    modules: defaultModuleOwners(hostId),
    layoutManual: false,
  }
}

export function modulesOwnedBy(workspace: WorkspaceState | null, deviceId: string | null | undefined): ModuleId[] {
  if (!workspace || !deviceId) return []
  return MODULE_IDS.filter((id) => workspace.modules[id] === deviceId)
}

export function findDevice(workspace: WorkspaceState, deviceId: string): WorkspaceDevice | undefined {
  return workspace.devices.find((d) => d.id === deviceId)
}

export type WorkspaceLayoutPreset = 'row' | 'column' | 'default'

/**
 * 布局预设：主机固定在原点，访客按当前顺序横排或竖排在主机旁边。
 * default 把尺寸/位置也恢复默认，调用方同时把 layoutManual 设回 false。
 */
export function layoutPresetDevices(devices: WorkspaceDevice[], preset: WorkspaceLayoutPreset): WorkspaceDevice[] {
  const hostIndex = devices.findIndex((d) => d.kind === 'host')
  const ordered = hostIndex >= 0 ? [devices[hostIndex], ...devices.filter((_, index) => index !== hostIndex)] : devices
  return ordered.map((device, index) => {
    const base = { ...device, w: CARD_WIDTH, h: CARD_HEIGHT }
    if (device.kind === 'host') return { ...base, x: 0, y: 0 }
    if (preset === 'column') return { ...base, x: 0, y: index * (CARD_HEIGHT + CARD_GAP) }
    return { ...base, x: index * (CARD_WIDTH + CARD_GAP), y: 0 }
  })
}

export function nextAutoPosition(devices: WorkspaceDevice[]): { x: number; y: number } {
  if (devices.length === 0) return { x: 0, y: 0 }
  const right = Math.max(...devices.map((d) => d.x + d.w))
  const top = Math.min(...devices.map((d) => d.y))
  return { x: right + CARD_GAP, y: top }
}

function center(device: WorkspaceDevice): { x: number; y: number } {
  return { x: device.x + device.w / 2, y: device.y + device.h / 2 }
}

/**
 * 从 source 设备朝某个窗口边缘方向找目标设备。
 * 优先用已保存的布局选最接近的方向邻居；如果只有一个可接收的其它设备且布局里
 * 没有任何设备在该方向，则推断那台设备就在这个方向（首次拖拽自动推断布局用）。
 */
export function directionCandidate(
  workspace: WorkspaceState,
  sourceId: string,
  direction: WorkspaceDirection,
): { deviceId: string; inferred: boolean } | null {
  const source = findDevice(workspace, sourceId)
  if (!source) return null
  const others = workspace.devices.filter((d) => d.id !== sourceId && d.online && d.canReceive)
  if (others.length === 0) return null
  const sc = center(source)
  let best: { deviceId: string; score: number } | null = null
  for (const target of others) {
    const tc = center(target)
    const dx = tc.x - sc.x
    const dy = tc.y - sc.y
    let inDirection = false
    if (direction === 'right') inDirection = dx > 0 && dx >= Math.abs(dy) * 0.6
    else if (direction === 'left') inDirection = dx < 0 && -dx >= Math.abs(dy) * 0.6
    else if (direction === 'bottom') inDirection = dy > 0 && dy >= Math.abs(dx) * 0.6
    else inDirection = dy < 0 && -dy >= Math.abs(dx) * 0.6
    if (!inDirection) continue
    const score = Math.hypot(dx, dy)
    if (!best || score < best.score) best = { deviceId: target.id, score }
  }
  if (best) return { deviceId: best.deviceId, inferred: false }
  if (others.length === 1 && !workspace.layoutManual) return { deviceId: others[0].id, inferred: true }
  return null
}

/** 首次拖拽推断：把目标设备移动到 source 的指定方向一侧。 */
export function inferDevicePosition(
  workspace: WorkspaceState,
  sourceId: string,
  targetId: string,
  direction: WorkspaceDirection,
): WorkspaceDevice[] {
  const source = findDevice(workspace, sourceId)
  const target = findDevice(workspace, targetId)
  if (!source || !target || source.id === target.id) return workspace.devices
  const gap = CARD_GAP
  // 主机卡片固定在原点：如果推断出来的目标主机在 guest 的某个方向，改为把 guest
  // 搬到主机的相反一侧，效果相同且主机位置不变。
  if (target.kind === 'host' && source.kind !== 'host') {
    let sx = source.x
    let sy = source.y
    if (direction === 'right') {
      sx = target.x - source.w - gap
      sy = target.y
    } else if (direction === 'left') {
      sx = target.x + target.w + gap
      sy = target.y
    } else if (direction === 'bottom') {
      sx = target.x
      sy = target.y - source.h - gap
    } else {
      sx = target.x
      sy = target.y + target.h + gap
    }
    return workspace.devices.map((d) => (d.id === sourceId ? { ...d, x: sx, y: sy } : d))
  }
  let x = target.x
  let y = target.y
  if (direction === 'right') {
    x = source.x + source.w + gap
    y = source.y
  } else if (direction === 'left') {
    x = source.x - target.w - gap
    y = source.y
  } else if (direction === 'bottom') {
    x = source.x
    y = source.y + source.h + gap
  } else {
    x = source.x
    y = source.y - target.h - gap
  }
  return workspace.devices.map((d) => (d.id === targetId ? { ...d, x, y } : d))
}

/** 指针靠近窗口边缘时返回对应方向；底边收紧，避免从底部页签开始拖动时误判。 */
export function edgeDirection(x: number, y: number, width: number, height: number): WorkspaceDirection | null {
  const options: { direction: WorkspaceDirection; distance: number; max: number }[] = [
    { direction: 'left', distance: x, max: 48 },
    { direction: 'right', distance: width - x, max: 48 },
    { direction: 'top', distance: y, max: 48 },
    { direction: 'bottom', distance: height - y, max: 14 },
  ]
  options.sort((a, b) => a.distance - b.distance)
  return options[0].distance <= options[0].max ? options[0].direction : null
}

export interface WorkspacePeer {
  id: string
  name: string
  online: boolean
  permissions: string[]
}

/**
 * 把网关里的已配对设备合并进工作区：保留已有卡片坐标和自定义名字，新设备排在右边。
 * 离线设备不清空模块归属（重连后自动恢复）；只有设备被移除或失去 edit 权限时
 * 才把模块归还主机。返回的新对象不含 revision 自增，由调用方决定是否递增。
 */
export function mergeWorkspaceDevices(base: WorkspaceState, hostId: string, hostName: string, peers: WorkspacePeer[]): WorkspaceState {
  const previous = new Map(base.devices.map((d) => [d.id, d]))
  const hostPrev = previous.get(hostId)
  const devices: WorkspaceDevice[] = [
    {
      id: hostId,
      name: hostPrev?.nameCustom ? hostPrev.name : hostName || hostPrev?.name || '电脑主机',
      kind: 'host',
      online: true,
      canEdit: true,
      canReceive: true,
      nameCustom: hostPrev?.nameCustom === true,
      x: hostPrev?.x ?? 0,
      y: hostPrev?.y ?? 0,
      w: hostPrev?.w ?? CARD_WIDTH,
      h: hostPrev?.h ?? CARD_HEIGHT,
    },
  ]
  for (const peer of peers) {
    if (!peer || !peer.id || peer.id === hostId) continue
    const prev = previous.get(peer.id)
    let x = prev?.x
    let y = prev?.y
    if (x === undefined || y === undefined) {
      const pos = nextAutoPosition(devices)
      x = pos.x
      y = pos.y
    }
    const online = Boolean(peer.online)
    const canEdit = Array.isArray(peer.permissions) && peer.permissions.includes('edit')
    devices.push({
      id: peer.id,
      name: (prev?.nameCustom ? prev.name : peer.name || prev?.name || peer.id).slice(0, 128),
      kind: 'guest',
      online,
      canEdit,
      canReceive: online && canEdit,
      nameCustom: prev?.nameCustom === true,
      x,
      y,
      w: prev?.w ?? CARD_WIDTH,
      h: prev?.h ?? CARD_HEIGHT,
    })
  }
  const modules = { ...base.modules }
  for (const id of MODULE_IDS) {
    const owner = modules[id]
    const device = devices.find((d) => d.id === owner)
    if (!device || (device.id !== hostId && !device.canEdit)) modules[id] = hostId
  }
  return { revision: base.revision, layoutManual: base.layoutManual, devices, modules }
}

export function workspaceContentEqual(a: WorkspaceState, b: WorkspaceState): boolean {
  if (a.layoutManual !== b.layoutManual) return false
  if (a.devices.length !== b.devices.length) return false
  if (MODULE_IDS.some((id) => a.modules[id] !== b.modules[id])) return false
  for (let i = 0; i < a.devices.length; i++) {
    const x = a.devices[i]
    const y = b.devices[i]
    if (
      x.id !== y.id ||
      x.name !== y.name ||
      x.kind !== y.kind ||
      x.online !== y.online ||
      x.canEdit !== y.canEdit ||
      x.canReceive !== y.canReceive ||
      x.nameCustom !== y.nameCustom ||
      x.x !== y.x ||
      x.y !== y.y ||
      x.w !== y.w ||
      x.h !== y.h
    ) {
      return false
    }
  }
  return true
}

/** 读取 localStorage 里保存的工作区并按当前主机兜底；设备坐标/模块归属不合法时回退。 */
export function normalizeStoredWorkspace(raw: unknown, hostId: string, hostName: string): WorkspaceState {
  const base = defaultWorkspace(hostId, hostName)
  if (!raw || typeof raw !== 'object') return base
  const value = raw as Partial<WorkspaceState>
  const devices: WorkspaceDevice[] = []
  if (Array.isArray(value.devices)) {
    for (const item of value.devices) {
      if (!item || typeof item !== 'object') continue
      const d = item as Partial<WorkspaceDevice>
      if (typeof d.id !== 'string' || !d.id || typeof d.name !== 'string') continue
      if (![d.x, d.y, d.w, d.h].every((n) => typeof n === 'number' && Number.isFinite(n))) continue
      if (d.w! <= 0 || d.h! <= 0) continue
      if (devices.some((existing) => existing.id === d.id)) continue
      devices.push({
        id: d.id,
        name: d.name.slice(0, 128) || d.id,
        kind: d.kind === 'guest' ? 'guest' : 'host',
        online: d.kind === 'guest' ? Boolean(d.online) : true,
        canEdit: d.kind === 'guest' ? (typeof d.canEdit === 'boolean' ? d.canEdit : Boolean(d.canReceive)) : true,
        canReceive: d.kind === 'guest' ? Boolean(d.online) && (typeof d.canEdit === 'boolean' ? d.canEdit : Boolean(d.canReceive)) : true,
        nameCustom: d.kind === 'guest' ? d.nameCustom === true : d.nameCustom === true,
        x: d.x!,
        y: d.y!,
        w: d.w!,
        h: d.h!,
      })
    }
  }
  if (!devices.some((d) => d.id === hostId)) devices.unshift(base.devices[0])
  const modules = defaultModuleOwners(hostId)
  if (value.modules && typeof value.modules === 'object') {
    for (const id of MODULE_IDS) {
      const owner = (value.modules as Record<string, unknown>)[id]
      if (typeof owner === 'string' && owner) modules[id] = owner
    }
  }
  for (const id of MODULE_IDS) {
    if (!devices.some((d) => d.id === modules[id])) modules[id] = hostId
  }
  return {
    revision: typeof value.revision === 'number' && Number.isFinite(value.revision) ? Math.max(0, Math.floor(value.revision)) : 0,
    layoutManual: value.layoutManual === true,
    devices,
    modules,
  }
}
