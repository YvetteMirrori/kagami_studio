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
}

export interface HostCollabActions {
  start: () => Promise<void>
  stop: () => Promise<void>
  rotatePairing: () => Promise<void>
  approve: (requestId: string, permissions?: string[]) => Promise<void>
  deny: (requestId: string) => Promise<void>
  revoke: (deviceId: string) => Promise<void>
  addNode: (name: string, url: string) => Promise<boolean>
  removeNode: (nodeId: string) => Promise<boolean>
  configureUsb: () => Promise<void>
  refresh: () => Promise<void>
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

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

  // 走带状态广播：播放/暂停/定位后立即发，播放中周期校正；暂停时本地 seek 也会被发现
  useEffect(() => {
    if (!connected) return
    sendHostTransport(true)
    const timer = window.setInterval(() => sendHostTransport(false), 250)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected])

  // 有平板在线时，工程/音频变化后防抖发布新的工程快照
  useEffect(() => {
    if (!connected || peers <= 0) return
    const timer = window.setTimeout(() => void publishProject(), 1200)
    return () => window.clearTimeout(timer)
    // publishProject 每渲染都会新建，不放进依赖；doc/buffers 变化才是触发条件
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, peers, session.doc, session.buffers])

  return {
    state: { desired, info, connected, busy, error, gateway, peers, sync, rttMs },
    actions: { start, stop, rotatePairing, approve, deny, revoke, addNode, removeNode, configureUsb, refresh },
  }
}
