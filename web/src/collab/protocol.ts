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
  serverTime: number
}

/** 主后端 /api/collab/host/status 与 /start 的返回。 */
export interface HostStartInfo {
  running: boolean
  hostId?: string
  hostName?: string
  port?: number
  bind?: string
  hostToken?: string
  localUrl?: string
  lanUrls?: string[]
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
