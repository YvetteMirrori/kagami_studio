/**
 * 主机模式：启动协同网关、连接 WebSocket、发布工程快照、广播走带、执行平板发来的
 * 走带命令并轮询配对/设备列表。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { engine } from '../audio/engine'
import { useSession } from '../daw/sessionContext'
import { documentName } from '../project/document'
import { projectFileName, saveProject } from '../project/projectFile'
import { isNativeApp } from '../platform/saveFile'
import { MODULE_IDS, type ModuleId } from '../workspace/modules'
import { applyDocDeltaOps, docFieldPatch, sanitizeDocDeltaOps } from '../workspace/sessionSync'
import {
  WORKSPACE_STORAGE_KEY,
  inferDevicePosition,
  layoutPresetDevices,
  mergeWorkspaceDevices,
  normalizeStoredWorkspace,
  workspaceContentEqual,
  type WorkspaceDirection,
  type WorkspaceLayoutPreset,
  type WorkspacePeer,
  type WorkspaceState,
} from '../workspace/workspace'
import { uploadBytes } from './blobs'
import { CollabSocket } from './client'
import { makeDeviceInfo, platformLabel } from './device'
import { hostEnabledPreference, isBrowserGuest, readGuestConfig, setHostEnabledPreference } from './flags'
import {
  addComputeNode as apiAddComputeNode,
  approvePair as apiApprovePair,
  configureHostUsb as apiConfigureHostUsb,
  denyPair as apiDenyPair,
  fetchHostGatewayStatus,
  fetchHostState,
  fetchMainHealth,
  removeComputeNode as apiRemoveComputeNode,
  revokeDevice as apiRevokeDevice,
  rotatePairing as apiRotatePairing,
  updateDevicePermissions as apiUpdateDevicePermissions,
  startHostGateway,
  stopHostGateway,
} from './hostApi'
import type {
  ControlCommand,
  DeviceInfo,
  GatewayMessage,
  HostStartInfo,
  HostState,
  TransportState,
  WelcomePayload,
} from './protocol'

export type HostSyncState = 'idle' | 'syncing' | 'synced' | 'error'

export interface HostCollabState {
  desired: boolean
  info: HostStartInfo | null
  connected: boolean
  busy: boolean
  error: string | null
  gateway: HostState | null
  peers: number
  sync: HostSyncState
  rttMs: number | null
  /** 跨设备模块工作区：设备虚拟布局、各模块归属；主机是权威端 */
  workspace: WorkspaceState | null
}

export interface HostCollabActions {
  start: () => Promise<void>
  stop: () => Promise<void>
  rotatePairing: () => Promise<void>
  approve: (requestId: string, permissions?: string[]) => Promise<void>
  deny: (requestId: string) => Promise<void>
  revoke: (deviceId: string) => Promise<void>
  /** 随时调整已配对设备权限（例如允许/取消编辑），在线设备立即生效 */
  setDevicePermissions: (deviceId: string, permissions: string[]) => Promise<void>
  addNode: (name: string, url: string) => Promise<boolean>
  removeNode: (nodeId: string) => Promise<boolean>
  configureUsb: () => Promise<void>
  refresh: () => Promise<void>
  /** 主机侧拖动：把主机当前持有的模块移到目标设备（首次可推断目标设备所在方向） */
  moveModule: (moduleId: ModuleId, targetDeviceId: string, direction?: WorkspaceDirection, inferLayout?: boolean) => boolean
  /** 主机召回任意模块（含离线/远端设备上的模块） */
  recallModule: (moduleId: ModuleId) => void
  /** 手动摆放设备卡片（虚拟桌面坐标） */
  setDevicePosition: (deviceId: string, x: number, y: number) => boolean
  /** 给设备起一个固定显示名（布局、目标提示和模块归属都用它） */
  renameDevice: (deviceId: string, name: string) => boolean
  /** 横排/竖排预设，或恢复默认布局；只移动卡片、不改模块归属 */
  applyLayoutPreset: (preset: WorkspaceLayoutPreset) => boolean
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** 读取本机缓存的主机工作区；缓存不存在或属于另一台主机时返回 null。 */
function readLocalWorkspace(hostId: string, hostName: string): WorkspaceState | null {
  try {
    const raw = JSON.parse(localStorage.getItem(WORKSPACE_STORAGE_KEY) || 'null') as unknown
    if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { devices?: unknown }).devices)) return null
    const list = (raw as { devices: unknown[] }).devices
    if (
      !list.some(
        (d) =>
          d &&
          typeof d === 'object' &&
          (d as { id?: unknown }).id === hostId &&
          (d as { kind?: unknown }).kind === 'host',
      )
    ) {
      return null
    }
    return normalizeStoredWorkspace(raw, hostId, hostName)
  } catch {
    return null
  }
}

/** 网关存储的工作区不合法时返回 null，避免把坏数据覆盖到本机。 */
function serverWorkspace(raw: unknown, hostId: string, hostName: string): WorkspaceState | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { devices?: unknown }).devices)) return null
  return normalizeStoredWorkspace(raw, hostId, hostName)
}

export function useHostCollab(): { state: HostCollabState; actions: HostCollabActions } {
  const session = useSession()
  const sessionRef = useRef(session)
  useLayoutEffect(() => {
    sessionRef.current = session
  })

  const [desired, setDesired] = useState(false)
  const [info, setInfo] = useState<HostStartInfo | null>(null)
  const [connected, setConnected] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [gateway, setGateway] = useState<HostState | null>(null)
  const [peers, setPeers] = useState(0)
  const [sync, setSync] = useState<HostSyncState>('idle')
  const [rttMs, setRttMs] = useState<number | null>(null)
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null)

  const desiredRef = useRef(false)
  const infoRef = useRef<HostStartInfo | null>(null)
  const connectedRef = useRef(false)
  const peersRef = useRef(0)
  const gatewayRef = useRef<HostState | null>(null)
  const socketRef = useRef<CollabSocket | null>(null)
  const genRef = useRef(0)
  const reconnectTimerRef = useRef<number | null>(null)
  const reconnectAttemptRef = useRef(0)
  const stoppingRef = useRef(false)
  const startingRef = useRef(false)
  const lastTransportRef = useRef<(TransportState & { sentAt: number }) | null>(null)
  const publishingRef = useRef(false)
  const publishAgainRef = useRef(false)
  const revisionRef = useRef(0)
  const autoInitRef = useRef(false)
  const workspaceRef = useRef<WorkspaceState | null>(null)
  const guestDocOriginRef = useRef<{
    deviceId: string
    versions: Record<string, number>
    id?: string
    /** 本次访客补丁涉及的顶层字段；即使最终值没有变化也要回显确认，让访客清 pending */
    keys: string[]
    /** 无法应用的部分（例如目标 id 已被删除），随确认回显给源设备提示 */
    conflicts: string[]
  } | null>(null)

  function clearReconnectTimer(): void {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current)
      reconnectTimerRef.current = null
    }
  }

  async function makeHostDevice(target: HostStartInfo): Promise<DeviceInfo> {
    const device = makeDeviceInfo(target.hostName || `${platformLabel()} 主机`)
    // 主机端额外上报主后端健康状态（GPU / CUDA / ONNX），供多机任务路由选择节点
    const health = await fetchMainHealth()
    if (health) device.capabilities = { ...device.capabilities, server: health }
    return device
  }

  function sendHostTransport(force = false, override?: { cycle: TransportState['cycle']; cycleOn: boolean }): void {
    const socket = socketRef.current
    if (!socket || !connectedRef.current) return
    try {
      const current = sessionRef.current
      const ui = current.ui
      const playing = engine.playing
      const seconds = Math.max(0, playing ? engine.heardSeconds : engine.seconds)
      const cycle = override ? override.cycle : ui.cycle
      const cycleOn = override ? override.cycleOn : ui.cycleOn
      const cleanCycle = cycle && cycle.end > cycle.start ? { start: cycle.start, end: cycle.end } : null
      const next: TransportState = {
        playing,
        seconds,
        cycle: cleanCycle,
        cycleOn: !!cycleOn && !!cleanCycle,
        hostTime: Date.now() / 1000,
      }
      const now = performance.now()
      const last = lastTransportRef.current
      const elapsed = last ? (now - last.sentAt) / 1000 : 0
      const expected = last ? (last.playing ? last.seconds + elapsed : last.seconds) : -1
      const drift = Math.abs(expected - seconds)
      const cycleChanged = last ? JSON.stringify(last.cycle) !== JSON.stringify(cleanCycle) || last.cycleOn !== next.cycleOn : true
      const changed =
        force ||
        !last ||
        last.playing !== next.playing ||
        cycleChanged ||
        (!next.playing && drift > 0.05) ||
        (next.playing && (drift > 0.35 || now - last.sentAt > 500))
      if (!changed) return
      if (socket.send({ v: 1, type: 'transport.state', payload: next })) {
        lastTransportRef.current = { ...next, sentAt: now }
      }
    } catch {
      /* 播放引擎尚未初始化等极端情况：等下一轮心跳 */
    }
  }

  // ── 跨设备模块工作区（主机权威） ──
  function sendWorkspaceState(): void {
    const ws = workspaceRef.current
    if (!ws || !connectedRef.current) return
    socketRef.current?.send({ v: 1, type: 'workspace.state', payload: ws })
  }

  function commitWorkspace(next: WorkspaceState): void {
    workspaceRef.current = next
    setWorkspace(next)
    try {
      localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(next))
    } catch {
      /* 存不了就只在本次会话生效 */
    }
  }

  function isWorkspaceDirection(value: unknown): value is WorkspaceDirection {
    return value === 'left' || value === 'right' || value === 'top' || value === 'bottom'
  }

  function moveModuleInternal(
    sourceId: string,
    moduleId: ModuleId,
    targetDeviceId: string,
    direction: WorkspaceDirection | undefined,
    inferLayout: boolean,
    allowAnyOwner: boolean,
  ): boolean {
    const base = workspaceRef.current
    if (!base) return false
    if (!MODULE_IDS.includes(moduleId)) return false
    const owner = base.modules[moduleId]
    if (!allowAnyOwner && owner !== sourceId) return false
    if (owner === targetDeviceId) return true
    const target = base.devices.find((d) => d.id === targetDeviceId)
    const source = base.devices.find((d) => d.id === sourceId)
    if (!target || !target.online || !target.canReceive || !source) return false
    const devices = inferLayout && direction ? inferDevicePosition(base, sourceId, targetDeviceId, direction) : base.devices
    commitWorkspace({
      ...base,
      revision: base.revision + 1,
      devices,
      modules: { ...base.modules, [moduleId]: targetDeviceId },
    })
    return true
  }

  function moveModule(moduleId: ModuleId, targetDeviceId: string, direction?: WorkspaceDirection, inferLayout = false): boolean {
    const hostId = infoRef.current?.hostId || workspaceRef.current?.devices.find((d) => d.kind === 'host')?.id
    if (!hostId) return false
    return moveModuleInternal(hostId, moduleId, targetDeviceId, direction, inferLayout, false)
  }

  function recallModule(moduleId: ModuleId): void {
    const hostId = infoRef.current?.hostId || workspaceRef.current?.devices.find((d) => d.kind === 'host')?.id
    if (!hostId) return
    moveModuleInternal(hostId, moduleId, hostId, undefined, false, true)
  }

  function setDevicePosition(deviceId: string, x: number, y: number): boolean {
    const base = workspaceRef.current
    if (!base || !Number.isFinite(x) || !Number.isFinite(y)) return false
    const device = base.devices.find((d) => d.id === deviceId)
    if (!device || device.kind === 'host') return false
    commitWorkspace({
      ...base,
      revision: base.revision + 1,
      layoutManual: true,
      devices: base.devices.map((d) => (d.id === deviceId ? { ...d, x, y } : d)),
    })
    return true
  }

  function renameDevice(deviceId: string, name: string): boolean {
    const base = workspaceRef.current
    if (!base) return false
    const clean = name.trim().slice(0, 40)
    if (!clean) return false
    const device = base.devices.find((d) => d.id === deviceId)
    if (!device) return false
    commitWorkspace({
      ...base,
      revision: base.revision + 1,
      devices: base.devices.map((d) => (d.id === deviceId ? { ...d, name: clean, nameCustom: true } : d)),
    })
    return true
  }

  function applyLayoutPreset(preset: WorkspaceLayoutPreset): boolean {
    const base = workspaceRef.current
    if (!base) return false
    commitWorkspace({
      ...base,
      revision: base.revision + 1,
      layoutManual: preset !== 'default',
      devices: layoutPresetDevices(base.devices, preset),
    })
    return true
  }

  function handleGuestWorkspaceMove(message: GatewayMessage): void {
    const from = typeof message.from === 'string' ? message.from : ''
    const payload = message.payload && typeof message.payload === 'object' ? (message.payload as Record<string, unknown>) : {}
    const moduleId = typeof payload.moduleId === 'string' ? (payload.moduleId as ModuleId) : null
    const targetDeviceId = typeof payload.targetDeviceId === 'string' ? payload.targetDeviceId : ''
    if (!from || !moduleId || !targetDeviceId) return
    const direction = isWorkspaceDirection(payload.direction) ? payload.direction : undefined
    moveModuleInternal(from, moduleId, targetDeviceId, direction, payload.inferLayout === true, false)
  }

  function docVersions(raw: unknown, keys: string[]): Record<string, number> {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
    const versions: Record<string, number> = {}
    for (const key of keys) {
      const value = source[key]
      versions[key] = typeof value === 'number' && Number.isFinite(value) ? value : 0
    }
    return versions
  }

  function handleGuestDocPatch(message: GatewayMessage): void {
    const from = typeof message.from === 'string' ? message.from : ''
    if (!from) return
    const payload = message.payload && typeof message.payload === 'object' && !Array.isArray(message.payload)
      ? (message.payload as Record<string, unknown>)
      : {}
    const current = sessionRef.current
    const ops = sanitizeDocDeltaOps(payload.delta, current.doc)
    const keys = Object.keys(ops)
    if (keys.length === 0) return
    const applied = applyDocDeltaOps(current.doc, ops)
    // 即使所有增量都没有造成实际变化，也换一份顶层对象触发监听器，向源设备回显确认。
    const nextDoc = applied.doc === current.doc ? { ...current.doc } : applied.doc
    guestDocOriginRef.current = {
      deviceId: from,
      versions: docVersions(payload.versions, keys),
      id: typeof message.id === 'string' ? message.id : undefined,
      keys,
      conflicts: applied.conflicts.slice(0, 20),
    }
    try {
      current.dispatch({ type: 'remoteDoc', doc: nextDoc })
    } finally {
      guestDocOriginRef.current = null
    }
  }

  async function openHostSocket(target: HostStartInfo): Promise<void> {
    const gen = ++genRef.current
    const old = socketRef.current
    socketRef.current = null
    old?.close()
    setConnected(false)
    connectedRef.current = false
    lastTransportRef.current = null
    setRttMs(null)
    if (!target.localUrl || !target.hostToken) throw new Error('协同网关返回的信息不完整')

    let device: DeviceInfo
    try {
      device = await makeHostDevice(target)
    } catch {
      device = makeDeviceInfo(target.hostName || `${platformLabel()} 主机`)
    }
    if (gen !== genRef.current || !desiredRef.current) return

    const socket = new CollabSocket({
      baseUrl: target.localUrl,
      token: target.hostToken,
      device,
      role: 'host',
      onMessage: (message) => {
        if (gen === genRef.current) void handleHostMessage(message)
      },
      onClose: () => {
        if (gen === genRef.current) handleHostClose()
      },
      onRtt: (ms) => setRttMs(Math.round(ms)),
    })
    socketRef.current = socket
    socket.connect()
  }

  async function handleHostMessage(message: GatewayMessage): Promise<void> {
    if (message.type === 'welcome') {
      const welcome = message.payload as WelcomePayload | undefined
      if (!welcome || welcome.role !== 'host') return
      connectedRef.current = true
      setConnected(true)
      reconnectAttemptRef.current = 0
      setError(null)
      const count = Array.isArray(welcome.peers) ? welcome.peers.length : 0
      peersRef.current = count
      setPeers(count)
      // 网关保存过工作区时优先恢复它（例如换了浏览器/清了本地缓存）；本机离线期间
      // 产生的更高 revision 布局仍然优先，连接后会推给网关。
      const hostId = infoRef.current?.hostId || welcome.host?.id
      const hostName = infoRef.current?.hostName || welcome.host?.name || '电脑主机'
      const stored = hostId ? serverWorkspace(welcome.workspace, hostId, hostName) : null
      const local = hostId ? (workspaceRef.current ?? readLocalWorkspace(hostId, hostName)) : null
      if (stored && (!local || stored.revision >= local.revision)) {
        workspaceRef.current = stored
        setWorkspace(stored)
        try {
          localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(stored))
        } catch {
          /* 存不了就每次连上网关时再恢复 */
        }
      }
      sendHostTransport(true)
      return
    }
    if (message.type === 'peer.state') {
      const payload = message.payload as { count?: unknown } | undefined
      const count = typeof payload?.count === 'number' ? payload.count : 0
      peersRef.current = count
      setPeers(count)
      return
    }
    if (message.type === 'control.command') {
      void applyRemoteControl(message.payload as ControlCommand | undefined)
      return
    }
    if (message.type === 'workspace.request') {
      sendWorkspaceState()
      return
    }
    if (message.type === 'workspace.move') {
      handleGuestWorkspaceMove(message)
      return
    }
    if (message.type === 'session.doc.patch') {
      handleGuestDocPatch(message)
      return
    }
    if (message.type === 'error') {
      const code = message.code
      if (code === 'E_HOST_REPLACED') {
        setError('主机连接被另一台设备打开的主机模式替换')
      } else {
        setError(message.message || '协同主机发生错误')
      }
    }
  }

  async function applyRemoteControl(command: ControlCommand | undefined): Promise<void> {
    if (!command || typeof command !== 'object') return
    const current = sessionRef.current
    try {
      if (command.action === 'play') {
        await engine.play()
      } else if (command.action === 'pause') {
        engine.pause()
      } else if (command.action === 'stop') {
        engine.stop()
      } else if (command.action === 'toggle') {
        await engine.toggle()
      } else if (command.action === 'seek') {
        engine.seek(Math.max(0, Number(command.seconds) || 0))
      } else if (command.action === 'setCycle') {
        const cycle =
          command.cycle && Number.isFinite(command.cycle.start) && Number.isFinite(command.cycle.end) && command.cycle.end > command.cycle.start
            ? { start: Math.max(0, command.cycle.start), end: command.cycle.end }
            : null
        const cycleOn = !!command.cycleOn && !!cycle
        current.setUi({ cycle, cycleOn })
        sendHostTransport(true, { cycle, cycleOn })
        return
      } else {
        return
      }
      sendHostTransport(true)
    } catch (err) {
      setError(`执行走带操作失败：${messageOf(err)}`)
      sendHostTransport(true)
    }
  }

  function scheduleHostReconnect(): void {
    if (!desiredRef.current || stoppingRef.current) return
    if (reconnectTimerRef.current !== null) return
    const attempt = reconnectAttemptRef.current++
    const delay = Math.min(8000, 500 * 2 ** Math.min(attempt, 4))
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null
      void reconnectHost()
    }, delay)
  }

  async function reconnectHost(): Promise<void> {
    if (!desiredRef.current || stoppingRef.current) return
    try {
      let next = await fetchHostGatewayStatus()
      if (!desiredRef.current || stoppingRef.current) return
      if (!next.running) {
        next = await startHostGateway(`${platformLabel()} 主机`)
      }
      if (!next.running || !next.localUrl || !next.hostToken) throw new Error('协同网关没有正常启动')
      infoRef.current = next
      setInfo(next)
      await openHostSocket(next)
    } catch (err) {
      setError(messageOf(err))
      scheduleHostReconnect()
    }
  }

  function handleHostClose(): void {
    connectedRef.current = false
    setConnected(false)
    socketRef.current = null
    if (!desiredRef.current || stoppingRef.current) return
    scheduleHostReconnect()
  }

  async function start(): Promise<void> {
    if (startingRef.current) return
    if (isNativeApp()) {
      setError('平板端请使用「连接主机」，不能在平板上开启主机模式')
      return
    }
    startingRef.current = true
    setBusy(true)
    setError(null)
    stoppingRef.current = false
    clearReconnectTimer()
    try {
      if (readGuestConfig()) throw new Error('当前处于远端查看模式，请先断开主机连接')
      let next = await fetchHostGatewayStatus()
      if (!next.running) next = await startHostGateway(`${platformLabel()} 主机`)
      if (!next.running || !next.localUrl || !next.hostToken) throw new Error('协同网关没有正常启动，请检查端口是否被占用')
      desiredRef.current = true
      setDesired(true)
      setHostEnabledPreference(true)
      infoRef.current = next
      setInfo(next)
      setSync('idle')
      reconnectAttemptRef.current = 0
      await openHostSocket(next)
    } catch (err) {
      setError(messageOf(err))
      desiredRef.current = false
      setDesired(false)
      setHostEnabledPreference(false)
    } finally {
      startingRef.current = false
      setBusy(false)
    }
  }

  async function stop(): Promise<void> {
    stoppingRef.current = true
    clearReconnectTimer()
    desiredRef.current = false
    setDesired(false)
    setHostEnabledPreference(false)
    genRef.current += 1
    const socket = socketRef.current
    socketRef.current = null
    socket?.close()
    connectedRef.current = false
    setConnected(false)
    infoRef.current = null
    setInfo(null)
    gatewayRef.current = null
    setGateway(null)
    peersRef.current = 0
    setPeers(0)
    setSync('idle')
    setError(null)
    setRttMs(null)
    lastTransportRef.current = null
    reconnectAttemptRef.current = 0
    try {
      await stopHostGateway()
    } catch (err) {
      setError(`关闭协同网关失败：${messageOf(err)}`)
    } finally {
      stoppingRef.current = false
    }
  }

  async function publishProject(): Promise<void> {
    if (!connectedRef.current || peersRef.current <= 0) return
    if (publishingRef.current) {
      publishAgainRef.current = true
      return
    }
    const socket = socketRef.current
    const hostInfo = infoRef.current
    if (!socket || !hostInfo?.localUrl || !hostInfo.hostToken) return
    publishingRef.current = true
    setSync('syncing')
    try {
      const current = sessionRef.current.latest()
      const blob = await saveProject(current, true)
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const uploaded = await uploadBytes(hostInfo.localUrl, hostInfo.hostToken, bytes)
      if (!connectedRef.current || socketRef.current !== socket) {
        publishAgainRef.current = true
        return
      }
      const revision = ++revisionRef.current
      const sent = socket.send({
        v: 1,
        type: 'session.publish',
        payload: {
          revision,
          title: documentName(current),
          project: { blob: uploaded.sha, size: uploaded.size, name: projectFileName(current) },
        },
      })
      if (sent) setSync('synced')
      else publishAgainRef.current = true
    } catch (err) {
      setSync('error')
      setError(`同步工程到平板失败：${messageOf(err)}`)
    } finally {
      publishingRef.current = false
      if (publishAgainRef.current) {
        publishAgainRef.current = false
        if (connectedRef.current && peersRef.current > 0 && desiredRef.current) {
          window.setTimeout(() => void publishProject(), 300)
        }
      }
    }
  }

  async function refreshGateway(showError = false): Promise<void> {
    const hostInfo = infoRef.current
    if (!hostInfo?.localUrl || !hostInfo.hostToken) return
    try {
      const next = await fetchHostState(hostInfo.localUrl, hostInfo.hostToken)
      if (infoRef.current !== hostInfo) return
      gatewayRef.current = next
      setGateway(next)
    } catch (err) {
      if (showError) setError(messageOf(err))
    }
  }

  async function rotatePairing(): Promise<void> {
    const hostInfo = infoRef.current
    if (!hostInfo?.localUrl || !hostInfo.hostToken) return
    try {
      await apiRotatePairing(hostInfo.localUrl, hostInfo.hostToken)
      await refreshGateway(true)
    } catch (err) {
      setError(messageOf(err))
    }
  }

  async function approve(requestId: string, permissions?: string[]): Promise<void> {
    const hostInfo = infoRef.current
    if (!hostInfo?.localUrl || !hostInfo.hostToken) return
    try {
      await apiApprovePair(hostInfo.localUrl, hostInfo.hostToken, requestId, permissions)
      await refreshGateway(true)
    } catch (err) {
      setError(messageOf(err))
    }
  }

  async function deny(requestId: string): Promise<void> {
    const hostInfo = infoRef.current
    if (!hostInfo?.localUrl || !hostInfo.hostToken) return
    try {
      await apiDenyPair(hostInfo.localUrl, hostInfo.hostToken, requestId)
      await refreshGateway(true)
    } catch (err) {
      setError(messageOf(err))
    }
  }

  async function setDevicePermissions(deviceId: string, permissions: string[]): Promise<void> {
    const hostInfo = infoRef.current
    if (!hostInfo?.localUrl || !hostInfo.hostToken) return
    try {
      await apiUpdateDevicePermissions(hostInfo.localUrl, hostInfo.hostToken, deviceId, permissions)
      await refreshGateway(true)
    } catch (err) {
      setError(messageOf(err))
    }
  }

  async function revoke(deviceId: string): Promise<void> {
    const hostInfo = infoRef.current
    if (!hostInfo?.localUrl || !hostInfo.hostToken) return
    try {
      await apiRevokeDevice(hostInfo.localUrl, hostInfo.hostToken, deviceId)
      await refreshGateway(true)
    } catch (err) {
      setError(messageOf(err))
    }
  }

  async function addNode(name: string, url: string): Promise<boolean> {
    const hostInfo = infoRef.current
    if (!hostInfo?.localUrl || !hostInfo.hostToken) return false
    try {
      await apiAddComputeNode(hostInfo.localUrl, hostInfo.hostToken, name, url)
      await refreshGateway(true)
      return true
    } catch (err) {
      setError(messageOf(err))
      return false
    }
  }

  async function removeNode(nodeId: string): Promise<boolean> {
    const hostInfo = infoRef.current
    if (!hostInfo?.localUrl || !hostInfo.hostToken) return false
    try {
      await apiRemoveComputeNode(hostInfo.localUrl, hostInfo.hostToken, nodeId)
      await refreshGateway(true)
      return true
    } catch (err) {
      setError(messageOf(err))
      return false
    }
  }

  async function configureUsb(): Promise<void> {
    try {
      const usb = await apiConfigureHostUsb()
      const hostInfo = infoRef.current
      if (hostInfo) {
        const next = { ...hostInfo, usb }
        infoRef.current = next
        setInfo(next)
      }
    } catch (err) {
      setError(messageOf(err))
    }
  }

  const refresh = () => refreshGateway(true)

  // 自动启动上次打开的主机模式（平板有 guest 配置或浏览器访客页面时不会触发）
  useEffect(() => {
    if (autoInitRef.current) return
    autoInitRef.current = true
    if (readGuestConfig() || isBrowserGuest()) return
    if (!isNativeApp() && hostEnabledPreference()) {
      // 推迟到 effect 之后启动，避免在 effect 内同步触发一串 setState
      window.setTimeout(() => void start(), 0)
    }
    // 只在首次挂载初始化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 主机状态轮询（配对码/待批准设备/设备列表）
  useEffect(() => {
    if (!desired || !info?.localUrl || !info.hostToken) return
    let alive = true
    const tick = async () => {
      try {
        const next = await fetchHostState(info.localUrl!, info.hostToken!)
        if (!alive) return
        gatewayRef.current = next
        setGateway(next)
      } catch {
        /* 网关可能正在重启，连接管理会负责重连 */
      }
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 1200)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [desired, info?.localUrl, info?.hostToken])

  // 本地工程编辑 → 顶层字段补丁广播给所有访客；访客编辑经主机应用后也走这里
  // （带 origin = 发送设备 id + versions，供源设备清除待确认字段）。
  useEffect(() => {
    return sessionRef.current.subscribeDocChanges((prev, next) => {
      if (!connectedRef.current || peersRef.current <= 0) return
      const fields = docFieldPatch(prev, next)
      const origin = guestDocOriginRef.current
      if (origin) {
        // 访客补丁涉及的字段一律回显主机当前权威值（即使语义上没有变化），
        // 源设备据此清除 pending 版本并吸收主机并发修改。
        const currentDoc = next as unknown as Record<string, unknown>
        for (const key of origin.keys) {
          if (!(key in fields) && key in currentDoc) fields[key] = currentDoc[key]
        }
      }
      if (Object.keys(fields).length === 0) return
      const payload: Record<string, unknown> = {
        fields,
        origin: origin ? origin.deviceId : infoRef.current?.hostId || 'host',
      }
      const message: Record<string, unknown> = { v: 1, type: 'session.doc.patch', payload }
      if (origin) {
        payload.versions = origin.versions
        if (origin.conflicts.length > 0) payload.conflicts = origin.conflicts
        if (origin.id) message.id = origin.id
      }
      socketRef.current?.send(message)
    })
  }, [])

  // 工作区初始化 / 设备列表合并：设备坐标保留，离线或被撤销编辑权限的设备归还模块。
  useEffect(() => {
    const hostId = info?.hostId
    if (!hostId) return
    const hostName = info?.hostName || '电脑主机'
    const stored = serverWorkspace(gateway?.workspace, hostId, hostName)
    let base = workspaceRef.current
    if (!base || !base.devices.some((d) => d.id === hostId && d.kind === 'host')) {
      const local = readLocalWorkspace(hostId, hostName)
      base = stored && (!local || stored.revision >= local.revision) ? stored : normalizeStoredWorkspace(local, hostId, hostName)
      workspaceRef.current = base
      setWorkspace(base)
    } else if (stored && stored.revision > base.revision) {
      // 主机在别处连上网关后保存了更新的布局：以更高 revision 的网关状态为准。
      base = stored
      workspaceRef.current = base
      setWorkspace(base)
    }
    // 网关设备列表还没取回来时不能拿空列表做合并，否则页面刷新/启动的瞬间会把
    // 本机缓存里的设备和模块归属全部当成“已移除”。等第一次 host_state 到达后再合并。
    if (!gateway) return
    const peerList: WorkspacePeer[] = gateway.devices
      ? gateway.devices.map((d) => ({ id: d.id, name: d.name, online: d.online, permissions: d.permissions }))
      : []
    const merged = mergeWorkspaceDevices(base, hostId, hostName, peerList)
    if (!workspaceContentEqual(base, merged)) {
      commitWorkspace({ ...merged, revision: base.revision + 1 })
    }
  }, [info?.hostId, info?.hostName, gateway])

  // 主机是工作区权威：连接/访客变化/布局变化后把最新状态推给所有访客
  useEffect(() => {
    if (!connected || !workspace) return
    sendWorkspaceState()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, peers, workspace])

  // 走带状态广播：播放/暂停/定位后立即发，播放中周期校正；暂停时本地 seek 也会被发现
  useEffect(() => {
    if (!connected) return
    sendHostTransport(true)
    const timer = window.setInterval(() => sendHostTransport(false), 250)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected])

  // 有平板在线时，工程快照用于初始加入/重连和音频内容变化（doc 编辑走实时字段补丁）；
  // 访客数量变化（连接/断开/重连）时也重新发布一次，让重连设备拿到最新工程。
  useEffect(() => {
    if (!connected || peers <= 0) return
    const timer = window.setTimeout(() => void publishProject(), 1200)
    return () => window.clearTimeout(timer)
    // publishProject 每渲染都会新建，不放进依赖；buffers/peers 变化才是触发条件
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, peers, session.buffers])

  return {
    state: { desired, info, connected, busy, error, gateway, peers, sync, rttMs, workspace },
    actions: { start, stop, rotatePairing, approve, deny, revoke, setDevicePermissions, addNode, removeNode, configureUsb, refresh, moveModule, recallModule, setDevicePosition, renameDevice, applyLayoutPreset },
  }
}
