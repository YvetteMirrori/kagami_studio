/** 协同协议类型（与 server/app/collab 的 REST / WebSocket 字段对应）。 */

export const COLLAB_PROTOCOL = 1
export const COLLAB_CHUNK_SIZE = 4 * 1024 * 1024

export type CollabRole = 'host' | 'guest'
export type CollabPermission = 'view' | 'control' | 'upload' | 'edit' | 'compute'

export interface DeviceInfo {
  id: string
  name: string
  platform: string
  appVersion: string
  capabilities: Record<string, unknown>
}

export interface PairingInfo {
  code: string
  expiresAt: number
  expiresInMs: number
}

export interface PendingPairRequest {
  requestId: string
  device: DeviceInfo
  createdAt: number
  expiresAt: number
}

export interface DeviceSummary {
  id: string
  name: string
  platform: string
  appVersion: string
  capabilities: Record<string, unknown>
  permissions: string[]
  online: boolean
  pairedAt: number | null
  lastSeen: number | null
}

export interface SessionSnapshot {
  revision: number
  title: string
  project: {
    blob: string
    size: number
    name: string
  }
  updatedAt: number
}

export interface TransportState {
  playing: boolean
  seconds: number
  cycle: { start: number; end: number } | null
  cycleOn: boolean
  hostTime?: number
}

export interface ComputeNode {
  id: string
  name: string
  kind: 'host' | 'node'
  url: string | null
  online: boolean
  capabilities: Record<string, unknown>
  tasks: string[]
}

export interface HostState {
  protocol: number
  hostId: string
  hostName: string
  hostConnected: boolean
  hostCapabilities?: Record<string, unknown>
  nodes?: ComputeNode[]
  pairing: PairingInfo
  pending: PendingPairRequest[]
  devices: DeviceSummary[]
  session: SessionSnapshot | null
  transport: TransportState | null
  /** 网关持久保存的最近一次主机工作区（布局/模块归属）；主机可据此恢复 */
  workspace?: unknown
  serverTime: number
}

/** 主后端 /api/collab/host/status 与 /start 的返回。 */
/** 主后端识别到的可供访客连接的地址（局域网 / 热点 / Tailscale / 其它）。 */
export interface HostAddress {
  url: string
  ip: string
  kind: 'lan' | 'hotspot' | 'tailscale' | 'other' | string
  label: string
}

export interface UsbDeviceInfo {
  serial: string
  state: string
  reversed: boolean
  error: string | null
}

/** 主机启动时自动尝试 adb reverse 的结果（没有 adb 也不影响主机运行）。 */
export interface UsbSetupResult {
  available: boolean
  adb: string | null
  ports: number[]
  devices: UsbDeviceInfo[]
  error: string | null
}

export interface DiscoveryStatus {
  running: boolean
  port: number
  error: string | null
  service?: string
  targets?: string[]
}

export interface HostStartInfo {
  running: boolean
  hostId?: string
  hostName?: string
  port?: number
  bind?: string
  hostToken?: string
  localUrl?: string
  lanUrls?: string[]
  addresses?: HostAddress[]
  usb?: UsbSetupResult
  discovery?: DiscoveryStatus
  dataDir?: string
}

export interface PairStartResponse {
  requestId: string
  status: 'pending'
  hostName?: string
}

export interface PairStatusResponse {
  requestId: string
  status: 'pending' | 'approved' | 'denied' | 'expired'
  host?: { id: string; name: string }
  token?: string
  deviceId?: string
  permissions?: string[]
}

export interface WelcomePayload {
  protocol: number
  role: CollabRole
  host: { id: string; name: string }
  deviceId: string
  permissions: string[]
  session: SessionSnapshot | null
  transport: TransportState | null
  hostOnline: boolean
  hostCapabilities?: Record<string, unknown>
  peers?: { id: string; name: string; platform: string }[]
  pairing?: PairingInfo
  /** 主机 welcome 中携带的持久工作区；访客不依赖它（会单独请求 workspace.state） */
  workspace?: unknown
  serverTime?: number
}

export interface ControlCommand {
  action: 'play' | 'pause' | 'stop' | 'toggle' | 'seek' | 'setCycle'
  seconds?: number
  cycle?: { start: number; end: number } | null
  cycleOn?: boolean
}

export interface GatewayMessage {
  v?: number
  type: string
  id?: string
  payload?: unknown
  /** 网关转发访客消息时附带的发送设备 id */
  from?: string
  code?: string
  message?: string
}

export interface JobRecord {
  id: string
  task: string
  inputs: Record<string, string>
  params: Record<string, unknown>
  target: string | null
  deviceId: string
  requestedBy: string
  state: 'queued' | 'running' | 'done' | 'error' | 'cancelled'
  phase: string
  progress: number
  error: string | null
  result: Record<string, unknown> | null
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
}
