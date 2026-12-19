/**
 * 平板/远端查看模式：配对、连接主机、加载主机工程快照、把主机走带状态同步到本地
 * 播放引擎，并把平板上的播放/暂停/定位命令发给主机。
 *
 * 主机工程只作为当前页面的远端副本存在；autosave 的 guest 守卫由 flags.ts 负责，
 * 断开时清掉配置并刷新页面，恢复平板本机原来的工程。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { engine } from '../audio/engine'
import { useSession } from '../daw/sessionContext'
import type { Doc } from '../daw/types'
import { openProjectFile } from '../project/projectFile'
import { diffDocFields, sanitizeDocFieldPatch, type ValueDelta } from '../workspace/sessionSync'
import { normalizeStoredWorkspace, type WorkspaceDirection, type WorkspaceState } from '../workspace/workspace'
import { downloadBytes } from './blobs'
import { CollabSocket, fetchPairStatus, normalizeHostUrl, requestPairing } from './client'
import { makeDeviceInfo } from './device'
import { clearGuestConfig, isBrowserGuest, readGuestConfig, saveGuestConfig, setGuestActive, type GuestConfig } from './flags'
import type { ControlCommand, GatewayMessage, SessionSnapshot, TransportState, WelcomePayload } from './protocol'

export type GuestStatus = 'idle' | 'pairing' | 'pending' | 'connecting' | 'connected' | 'error'

export interface GuestCollabState {
  /** 当前页面是否是主机工程的远端副本（配对成功后才为 true） */
  mode: boolean
  config: GuestConfig | null
  status: GuestStatus
  connected: boolean
  sessionLoaded: boolean
  error: string | null
  pending: string | null
  hostName: string | null
  hostOnline: boolean
  hostCapabilities: Record<string, unknown>
  permissions: string[]
  transport: TransportState | null
  rttMs: number | null
  /** 主机发布的工作区（设备虚拟布局和模块归属） */
  workspace: WorkspaceState | null
  /** 是否有本机产生、尚未被主机确认的工程修改 */
  syncing: boolean
  /** 正在下载/应用一份新的主机工程快照 */
  snapshotLoading: boolean
}

export interface GuestCollabActions {
  pair: (rawUrl: string, code: string) => Promise<void>
  cancelPairing: () => void
  disconnect: () => Promise<void>
  sendControl: (command: ControlCommand) => boolean
  /** 请求主机把本机持有的模块移到目标设备（拖到窗口边缘松手时调用） */
  requestModuleMove: (moduleId: string, targetDeviceId: string, direction?: WorkspaceDirection, inferLayout?: boolean) => boolean
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))
const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

export function useGuestCollab(): { state: GuestCollabState; actions: GuestCollabActions } {
  const session = useSession()
  const sessionRef = useRef(session)
  useLayoutEffect(() => {
    sessionRef.current = session
  })

  const initialConfig = readGuestConfig()
  const [config, setConfig] = useState<GuestConfig | null>(initialConfig)
  const [status, setStatus] = useState<GuestStatus>(initialConfig ? 'connecting' : 'idle')
  const [connected, setConnected] = useState(false)
  const [sessionLoaded, setSessionLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [hostName, setHostName] = useState<string | null>(initialConfig?.hostName ?? null)
  const [hostOnline, setHostOnline] = useState(true)
  const [hostCapabilities, setHostCapabilities] = useState<Record<string, unknown>>({})
  const [permissions, setPermissions] = useState<string[]>([])
  const [transport, setTransport] = useState<TransportState | null>(null)
  const [rttMs, setRttMs] = useState<number | null>(null)
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [snapshotLoading, setSnapshotLoading] = useState(false)

  const configRef = useRef<GuestConfig | null>(config)
  const statusRef = useRef<GuestStatus>(status)
  const connectedRef = useRef(false)
  const loadedRef = useRef(false)
  const hostOnlineRef = useRef(true)
  const permissionsRef = useRef<string[]>([])
  const transportRef = useRef<TransportState | null>(null)
  const socketRef = useRef<CollabSocket | null>(null)
  const genRef = useRef(0)
  const manualRef = useRef(false)
  const fatalRef = useRef(false)
  const reconnectTimerRef = useRef<number | null>(null)
  const reconnectAttemptRef = useRef(0)
  const pairGenRef = useRef(0)
  const pendingRef = useRef<string | null>(null)
  const autoInitRef = useRef(false)
  const latestSnapshotRef = useRef<SessionSnapshot | null>(null)
  const snapshotChainRef = useRef<Promise<void>>(Promise.resolve())
  const appliedBlobRef = useRef<string | null>(null)
  const syncingRef = useRef(false)
  const syncAgainRef = useRef(false)
  const applyingRemoteRef = useRef(false)
  const pendingOpsRef = useRef<Record<string, { version: number; delta: ValueDelta }[]>>({})
  const pendingVersionsRef = useRef<Record<string, number>>({})
  const lastSentVersionRef = useRef<Record<string, number>>({})
  const docPatchTimerRef = useRef<number | null>(null)
  const docPatchSeqRef = useRef(0)

  function setGuestStatus(next: GuestStatus): void {
    statusRef.current = next
    setStatus(next)
  }

  function clearReconnectTimer(): void {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current)
      reconnectTimerRef.current = null
    }
  }

  function refreshSyncing(): void {
    setSyncing(Object.values(pendingOpsRef.current).some((entries) => entries.length > 0))
  }

  function clearGuestPendingDocFields(): void {
    if (docPatchTimerRef.current !== null) {
      window.clearTimeout(docPatchTimerRef.current)
      docPatchTimerRef.current = null
    }
    pendingOpsRef.current = {}
    pendingVersionsRef.current = {}
    lastSentVersionRef.current = {}
    setSyncing(false)
  }

  function flushGuestDocPatch(): void {
    if (!connectedRef.current || !configRef.current) return
    if (!permissionsRef.current.includes('edit')) return
    const pending = pendingOpsRef.current
    const delta: Record<string, ValueDelta[]> = {}
    const versions: Record<string, number> = {}
    const marks: Record<string, number> = {}
    for (const [field, entries] of Object.entries(pending)) {
      const lastSent = lastSentVersionRef.current[field] || 0
      const unsent = entries.filter((entry) => entry.version > lastSent)
      if (unsent.length === 0) continue
      delta[field] = unsent.map((entry) => entry.delta)
      const maxVersion = unsent[unsent.length - 1].version
      versions[field] = maxVersion
      marks[field] = maxVersion
    }
    if (Object.keys(delta).length === 0) return
    docPatchSeqRef.current += 1
    const id = `doc-${Date.now().toString(36)}-${docPatchSeqRef.current}`
    const sent =
      socketRef.current?.send({ v: 1, type: 'session.doc.patch', id, payload: { delta, versions } }) ?? false
    if (sent) {
      // 只有发送成功才记下“已发出”的版本；重连时会清空这份记录并重发所有未确认增量。
      for (const [field, version] of Object.entries(marks)) lastSentVersionRef.current[field] = version
    }
  }

  function scheduleGuestDocPatchFlush(): void {
    if (docPatchTimerRef.current !== null) return
    docPatchTimerRef.current = window.setTimeout(() => {
      docPatchTimerRef.current = null
      flushGuestDocPatch()
    }, 30)
  }

  /** 主机/其它设备广播的顶层字段补丁：本地未确认的字段不被覆盖，等本机补丁到主机后再确认。 */
  function handleHostDocPatch(message: GatewayMessage): void {
    const payload =
      message.payload && typeof message.payload === 'object' && !Array.isArray(message.payload)
        ? (message.payload as Record<string, unknown>)
        : {}
    const current = sessionRef.current
    const fields = sanitizeDocFieldPatch(payload.fields, current.doc)
    const keys = Object.keys(fields)
    if (keys.length === 0) return
    const origin = typeof payload.origin === 'string' ? payload.origin : ''
    const self = configRef.current?.deviceId || ''
    const apply: Record<string, unknown> = {}
    const versionsRaw =
      payload.versions && typeof payload.versions === 'object' && !Array.isArray(payload.versions)
        ? (payload.versions as Record<string, unknown>)
        : {}
    if (origin && self && origin === self) {
      // 自己发出的补丁被主机确认：清掉版本不超过确认版本的 pending 增量。
      // 如果这一字段还有更新的本地修改，就暂时不采用主机值；否则采用主机的完整
      // 字段（里面已经合并了主机并发修改和本次访客修改）。
      for (const key of keys) {
        const raw = versionsRaw[key]
        const ackVersion = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
        const entries = pendingOpsRef.current[key]
        if (entries && ackVersion !== null) {
          const remaining = entries.filter((entry) => entry.version > ackVersion)
          if (remaining.length > 0) pendingOpsRef.current[key] = remaining
          else delete pendingOpsRef.current[key]
        }
        if (!pendingOpsRef.current[key] || pendingOpsRef.current[key].length === 0) apply[key] = fields[key]
      }
      if (Object.keys(apply).length > 0) current.applyRemoteDocPatch(apply as Partial<Doc>)
      if (Array.isArray(payload.conflicts) && payload.conflicts.length > 0) {
        current.setStatus({
          text: '部分远端修改未应用到主机（目标可能已被其它设备删除或替换）',
          error: true,
        })
      }
      refreshSyncing()
      if (Object.keys(pendingOpsRef.current).length > 0) scheduleGuestDocPatchFlush()
      return
    }
    // 其它设备/主机的广播：本地尚未确认的顶层字段保留本地乐观值；等主机确认后
    // 再采用主机回显的完整字段，避免把正在输入/拖动的字段瞬间回滚。
    for (const key of keys) {
      if (pendingOpsRef.current[key]?.length) continue
      apply[key] = fields[key]
    }
    if (Object.keys(apply).length > 0) current.applyRemoteDocPatch(apply as Partial<Doc>)
  }

  function requestGuestSync(): void {
    if (syncingRef.current) {
      syncAgainRef.current = true
      return
    }
    syncingRef.current = true
    void (async () => {
      try {
        do {
          syncAgainRef.current = false
          const state = transportRef.current
          if (state && loadedRef.current) await applyGuestPlayback(state)
        } while (syncAgainRef.current)
      } finally {
        syncingRef.current = false
      }
    })()
  }

  async function applyGuestPlayback(state: TransportState): Promise<void> {
    const current = sessionRef.current
    const ui = current.ui
    const cycle = state.cycle && state.cycle.end > state.cycle.start ? { start: state.cycle.start, end: state.cycle.end } : null
    const cycleOn = !!state.cycleOn && !!cycle
    if (JSON.stringify(ui.cycle) !== JSON.stringify(cycle) || ui.cycleOn !== cycleOn) {
      current.setUi({ cycle, cycleOn })
    }
    try {
      if (state.playing) {
        if (!engine.playing) {
          engine.seek(Math.max(0, state.seconds))
          // 自动播放策略可能让 Tone.start() 挂起；不阻塞后续状态合并
          await Promise.race([
            engine.play(),
            new Promise<void>((resolve) => window.setTimeout(resolve, 800)),
          ])
        } else {
          const drift = engine.heardSeconds - state.seconds
          if (Math.abs(drift) > 0.8) engine.seek(Math.max(0, state.seconds))
        }
      } else {
        if (engine.playing) engine.pause()
        if (Math.abs(engine.seconds - state.seconds) > 0.05) engine.seek(Math.max(0, state.seconds))
      }
    } catch {
      /* 浏览器暂时不允许播放：等用户点按音频解锁后下一轮状态再对齐 */
    }
  }

  async function doApplySnapshot(snapshot: SessionSnapshot): Promise<void> {
    const cfg = configRef.current
    if (!cfg) return
    setSnapshotLoading(true)
    try {
      setError(null)
      const bytes = await downloadBytes(cfg.hostUrl, cfg.token, snapshot.project.blob)
      if (latestSnapshotRef.current?.project.blob !== snapshot.project.blob) return
      if (configRef.current !== cfg) return
      try {
        engine.pause()
      } catch {
        /* 引擎还没启动过 */
      }
      loadedRef.current = false
      setSessionLoaded(false)
      const file = new File([bytes], snapshot.project.name || 'host.kagami', { type: 'application/zip' })
      applyingRemoteRef.current = true
      try {
        await openProjectFile(sessionRef.current.latest(), file)
      } finally {
        applyingRemoteRef.current = false
      }
      if (configRef.current !== cfg) return
      clearGuestPendingDocFields()
      appliedBlobRef.current = snapshot.project.blob
      loadedRef.current = true
      setSessionLoaded(true)
      // 工程刚 dispatch 进 React state，等引擎的 setTracks effect 跑完再跟上主机走带
      window.setTimeout(() => {
        if (loadedRef.current) requestGuestSync()
      }, 150)
    } finally {
      setSnapshotLoading(false)
    }
  }

  function queueGuestSnapshot(snapshot: SessionSnapshot | null | undefined): void {
    if (!snapshot?.project?.blob) return
    latestSnapshotRef.current = snapshot
    snapshotChainRef.current = snapshotChainRef.current
      .then(async () => {
        if (latestSnapshotRef.current?.project.blob !== snapshot.project.blob) return
        if (loadedRef.current && appliedBlobRef.current === snapshot.project.blob) return
        await doApplySnapshot(snapshot)
      })
      .catch((err) => {
        if (latestSnapshotRef.current?.project.blob === snapshot.project.blob) {
          setError(`加载主机工程失败：${messageOf(err)}`)
        }
      })
  }

  async function handleGuestMessage(message: GatewayMessage): Promise<void> {
    if (message.type === 'welcome') {
      const welcome = message.payload as WelcomePayload | undefined
      if (!welcome || welcome.role !== 'guest') return
      connectedRef.current = true
      setConnected(true)
      setGuestStatus('connected')
      reconnectAttemptRef.current = 0
      setError(null)
      const online = !!welcome.hostOnline
      hostOnlineRef.current = online
      setHostOnline(online)
      const perms = Array.isArray(welcome.permissions) ? welcome.permissions : []
      permissionsRef.current = perms
      setPermissions(perms)
      if (welcome.host?.name) setHostName(welcome.host.name)
      if (welcome.hostCapabilities && typeof welcome.hostCapabilities === 'object') {
        setHostCapabilities(welcome.hostCapabilities)
      }
      queueGuestSnapshot(welcome.session)
      // 重连时把断开前尚未确认的本地编辑全部重发（即使之前标记过已发送）；
      // 再向主机要最新模块工作区。
      lastSentVersionRef.current = {}
      flushGuestDocPatch()
      socketRef.current?.send({ v: 1, type: 'workspace.request', id: `ws-${Date.now().toString(36)}`, payload: {} })
      if (welcome.transport) {
        transportRef.current = welcome.transport
        setTransport(welcome.transport)
        requestGuestSync()
      }
      return
    }
    if (message.type === 'session.snapshot') {
      queueGuestSnapshot(message.payload as SessionSnapshot)
      return
    }
    if (message.type === 'workspace.state') {
      if (message.payload && typeof message.payload === 'object' && !Array.isArray(message.payload)) {
        const cfg = configRef.current
        const next = normalizeStoredWorkspace(message.payload, cfg?.hostId || 'host', cfg?.hostName || '电脑主机')
        setWorkspace(next)
      }
      return
    }
    if (message.type === 'session.doc.patch') {
      handleHostDocPatch(message)
      return
    }
    if (message.type === 'transport.state') {
      const next = message.payload as TransportState
      if (!next || typeof next.seconds !== 'number') return
      transportRef.current = next
      setTransport(next)
      requestGuestSync()
      return
    }
    if (message.type === 'permissions.state') {
      const payload = message.payload as { permissions?: unknown } | undefined
      const perms = Array.isArray(payload?.permissions) ? payload.permissions.filter((p): p is string => typeof p === 'string') : []
      permissionsRef.current = perms
      setPermissions(perms)
      if (perms.includes('edit')) scheduleGuestDocPatchFlush()
      return
    }
    if (message.type === 'host.status') {
      const payload = message.payload as { online?: unknown } | undefined
      const online = !!payload?.online
      hostOnlineRef.current = online
      setHostOnline(online)
      if (!online) {
        try {
          if (engine.playing) engine.pause()
        } catch {
          /* ignore */
        }
      }
      return
    }
    if (message.type === 'error') {
      const code = message.code
      const text = message.message || '协同主机返回错误'
      if (code === 'E_AUTH' || code === 'E_REVOKED') {
        fatalRef.current = true
        connectedRef.current = false
        setConnected(false)
        setError(text)
        setGuestStatus('error')
        try {
          if (engine.playing) engine.pause()
        } catch {
          /* ignore */
        }
      } else {
        setError(text)
      }
    }
  }

  function connectGuest(target: GuestConfig): void {
    manualRef.current = false
    fatalRef.current = false
    const gen = ++genRef.current
    const old = socketRef.current
    socketRef.current = null
    old?.close()
    connectedRef.current = false
    setConnected(false)
    setGuestStatus('connecting')
    const device = makeDeviceInfo(undefined, target.deviceId)
    const socket = new CollabSocket({
      baseUrl: target.hostUrl,
      token: target.token,
      device,
      role: 'guest',
      onMessage: (message) => {
        if (gen === genRef.current) void handleGuestMessage(message)
      },
      onClose: () => {
        if (gen === genRef.current) handleGuestClose()
      },
      onRtt: (ms) => setRttMs(Math.round(ms)),
    })
    socketRef.current = socket
    socket.connect()
  }

  function scheduleGuestReconnect(): void {
    if (manualRef.current || fatalRef.current || !configRef.current) return
    if (reconnectTimerRef.current !== null) return
    const attempt = reconnectAttemptRef.current++
    const delay = Math.min(8000, 600 * 2 ** Math.min(attempt, 4))
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null
      if (manualRef.current || fatalRef.current || !configRef.current) return
      connectGuest(configRef.current)
    }, delay)
  }

  function handleGuestClose(): void {
    connectedRef.current = false
    setConnected(false)
    socketRef.current = null
    if (manualRef.current || fatalRef.current || !configRef.current) return
    setGuestStatus('connecting')
    scheduleGuestReconnect()
  }

  async function pollPairing(url: string, requestId: string, deviceId: string, pollGen: number): Promise<void> {
    const deadline = Date.now() + 10 * 60 * 1000
    let failures = 0
    while (pollGen === pairGenRef.current && Date.now() < deadline) {
      try {
        const result = await fetchPairStatus(url, requestId)
        failures = 0
        if (pollGen !== pairGenRef.current) return
        if (result.status === 'pending') {
          await sleep(700)
          continue
        }
        if (result.status === 'approved') {
          if (!result.token) throw new Error('主机没有返回设备令牌')
          const cfg: GuestConfig = {
            hostUrl: url,
            token: result.token,
            deviceId: result.deviceId || deviceId,
            hostName: result.host?.name,
            hostId: result.host?.id,
          }
          pendingRef.current = null
          setPending(null)
          saveGuestConfig(cfg)
          setGuestActive(true)
          if (isBrowserGuest()) {
            // 邀请码已兑换成设备 token，清掉地址栏里的配对码，避免刷新/断开后重复自动配对
            try {
              window.history.replaceState(null, '', window.location.pathname)
            } catch {
              /* ignore */
            }
          }
          latestSnapshotRef.current = null
          appliedBlobRef.current = null
          loadedRef.current = false
          setSessionLoaded(false)
          transportRef.current = null
          setTransport(null)
          snapshotChainRef.current = Promise.resolve()
          configRef.current = cfg
          setConfig(cfg)
          setHostName(cfg.hostName ?? null)
          connectGuest(cfg)
          return
        }
        // denied / expired
        setError(result.status === 'denied' ? '主机拒绝了配对请求' : '配对请求已过期，请重新获取配对码')
        pendingRef.current = null
        setPending(null)
        setGuestStatus('error')
        return
      } catch (err) {
        failures += 1
        if (failures >= 4) {
          if (pollGen === pairGenRef.current) {
            setError(messageOf(err))
            pendingRef.current = null
            setPending(null)
            setGuestStatus('error')
          }
          return
        }
        await sleep(1000)
      }
    }
    if (pollGen === pairGenRef.current) {
      setError('等待主机批准超时，请重试')
      pendingRef.current = null
      setPending(null)
      setGuestStatus('error')
    }
  }

  async function pair(rawUrl: string, code: string): Promise<void> {
    const pollGen = ++pairGenRef.current
    clearReconnectTimer()
    setError(null)
    setPending(null)
    pendingRef.current = null
    setGuestStatus('pairing')
    let url: string
    try {
      url = normalizeHostUrl(rawUrl)
    } catch (err) {
      setError(messageOf(err))
      setGuestStatus('error')
      return
    }
    const device = makeDeviceInfo()
    try {
      const request = await requestPairing(url, code.trim(), device)
      if (pollGen !== pairGenRef.current) return
      pendingRef.current = request.requestId
      setPending(request.requestId)
      setGuestStatus('pending')
      if (request.hostName) setHostName(request.hostName)
      void pollPairing(url, request.requestId, device.id, pollGen)
    } catch (err) {
      if (pollGen === pairGenRef.current) {
        setError(messageOf(err))
        setGuestStatus('error')
      }
    }
  }

  function cancelPairing(): void {
    pairGenRef.current += 1
    pendingRef.current = null
    setPending(null)
    setError(null)
    if (!configRef.current) setGuestStatus('idle')
  }

  async function disconnect(): Promise<void> {
    manualRef.current = true
    fatalRef.current = true
    pairGenRef.current += 1
    clearReconnectTimer()
    genRef.current += 1
    const socket = socketRef.current
    socketRef.current = null
    socket?.close()
    try {
      if (engine.playing) engine.pause()
    } catch {
      /* ignore */
    }
    configRef.current = null
    latestSnapshotRef.current = null
    appliedBlobRef.current = null
    loadedRef.current = false
    clearGuestPendingDocFields()
    setWorkspace(null)
    clearGuestConfig()
    // 故意不把 guestActive 置回 false：紧接着的 beforeunload 必须跳过自动保存，
    // 否则主机工程会覆盖平板本机原来的自动保存。刷新后模块重新初始化，配置已清空，
    // 新的页面会按本机工程正常恢复。
    setConfig(null)
    setConnected(false)
    connectedRef.current = false
    setSessionLoaded(false)
    setGuestStatus('idle')
    setPending(null)
    pendingRef.current = null
    setError(null)
    transportRef.current = null
    setTransport(null)
    setPermissions([])
    permissionsRef.current = []
    setHostName(null)
    hostOnlineRef.current = true
    setHostOnline(true)
    setHostCapabilities({})
    if (isBrowserGuest()) {
      try {
        window.history.replaceState(null, '', window.location.pathname)
      } catch {
        /* ignore */
      }
    }
    // 刷新后 autosave 才会从平板本机工程恢复；远端副本从未写入本机自动保存
    window.location.reload()
  }

  function sendControl(command: ControlCommand): boolean {
    const socket = socketRef.current
    if (!socket || !connectedRef.current) {
      setError('主机当前不在线')
      return false
    }
    if (!permissionsRef.current.includes('control')) {
      setError('这台设备没有控制主机的权限')
      return false
    }
    const opId = `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const sent = socket.send({ v: 1, type: 'control.command', id: opId, payload: command })
    if (!sent) setError('发送控制命令失败，请检查连接')
    return sent
  }

  function requestModuleMove(moduleId: string, targetDeviceId: string, direction?: WorkspaceDirection, inferLayout = false): boolean {
    const socket = socketRef.current
    if (!socket || !connectedRef.current) {
      setError('主机当前不在线')
      return false
    }
    if (!permissionsRef.current.includes('control')) {
      setError('这台设备没有移动模块的权限')
      return false
    }
    const opId = `mod-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const sent = socket.send({
      v: 1,
      type: 'workspace.move',
      id: opId,
      payload: { moduleId, targetDeviceId, direction, inferLayout },
    })
    if (!sent) setError('发送移动模块请求失败，请检查连接')
    return sent
  }

  // 远端模块里的原生编辑操作先在本机乐观执行；把变化的顶层字段当成补丁发给主机。
  // 主机确认（origin = 本机 + versions）后清除对应字段的待确认标记。
  useEffect(() => {
    return sessionRef.current.subscribeDocChanges((prev, next) => {
      if (applyingRemoteRef.current) return
      if (!configRef.current || !connectedRef.current || !loadedRef.current) return
      if (!permissionsRef.current.includes('edit')) return
      const changes = diffDocFields(prev, next)
      const keys = Object.keys(changes)
      if (keys.length === 0) return
      for (const key of keys) {
        const version = (pendingVersionsRef.current[key] || 0) + 1
        pendingVersionsRef.current[key] = version
        const list = pendingOpsRef.current[key] || []
        list.push({ version, delta: changes[key] })
        pendingOpsRef.current[key] = list
      }
      refreshSyncing()
      scheduleGuestDocPatchFlush()
    })
  }, [])

  // 如果上次以远端模式退出（页面刷新/重新打开），自动恢复连接
  useEffect(() => {
    if (autoInitRef.current) return
    autoInitRef.current = true
    const cfg = readGuestConfig()
    if (!cfg) return
    setGuestActive(true)
    configRef.current = cfg
    // 初始 state 已经由 readGuestConfig() 填好，这里只延后发起连接，避免 effect 内同步 setState
    window.setTimeout(() => {
      if (configRef.current === cfg) connectGuest(cfg)
    }, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return {
    state: {
      mode: !!config,
      config,
      status,
      connected,
      sessionLoaded,
      error,
      pending,
      hostName,
      hostOnline,
      hostCapabilities,
      permissions,
      transport,
      rttMs,
      workspace,
      syncing,
      snapshotLoading,
    },
    actions: { pair, cancelPairing, disconnect, sendControl, requestModuleMove },
  }
}
