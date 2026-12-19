/** 协同网关 HTTP 请求 + WebSocket 连接（不含 React 状态）。 */

import type { CollabRole, DeviceInfo, GatewayMessage, PairStartResponse, PairStatusResponse } from './protocol'

export function normalizeHostUrl(input: string): string {
  let raw = input.trim()
  if (!raw) throw new Error('请输入主机地址')
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `http://${raw}`
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('主机地址格式不正确')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('主机地址只支持 http:// 或 https://')
  return `${url.protocol}//${url.host}`
}

export function wsEndpoint(baseUrl: string): string {
  const url = new URL(normalizeHostUrl(baseUrl))
  return `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}/ws`
}

function apiBase(baseUrl: string): string {
  return normalizeHostUrl(baseUrl)
}

export async function responseError(res: Response): Promise<Error> {
  let detail = `HTTP ${res.status}`
  try {
    const body = (await res.json()) as { detail?: unknown; message?: unknown; error?: unknown }
    const value = body.detail ?? body.message ?? body.error
    if (typeof value === 'string' && value) detail = value
  } catch {
    /* 不是 JSON */
  }
  return new Error(detail)
}

export interface GatewayRequestOptions {
  method?: string
  token?: string
  body?: unknown
  signal?: AbortSignal
}

/** 带 Bearer token 的 JSON 请求。失败时抛出带服务端 detail 的 Error。 */
export async function gatewayRequest<T>(baseUrl: string, path: string, options: GatewayRequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {}
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  let body: string | undefined
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }
  let res: Response
  try {
    res = await fetch(apiBase(baseUrl) + path, {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: options.signal,
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new Error('无法连接主机，请检查地址和网络')
  }
  if (!res.ok) throw await responseError(res)
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

// ── 配对 / 网关查询 ──

export async function requestPairing(baseUrl: string, code: string, device: DeviceInfo): Promise<PairStartResponse> {
  return gatewayRequest<PairStartResponse>(baseUrl, '/api/collab/pair', {
    method: 'POST',
    body: { code, device },
  })
}

export async function fetchPairStatus(baseUrl: string, requestId: string): Promise<PairStatusResponse> {
  return gatewayRequest<PairStatusResponse>(baseUrl, `/api/collab/pair/${encodeURIComponent(requestId)}`)
}

// ── WebSocket 连接 ──

export interface CollabSocketOptions {
  baseUrl: string
  token: string
  device: DeviceInfo
  role: CollabRole
  onMessage: (message: GatewayMessage) => void
  onOpen?: () => void
  onClose?: (event: { code: number; reason: string }) => void
  onRtt?: (ms: number) => void
}

/**
 * 一条自动发送 hello 的 WebSocket。重连由上层负责：上层知道主机 token 是否要重新
 * 从主后端取、设备是否已被撤销，比一个通用重连器更清楚何时该放弃。
 */
export class CollabSocket {
  private ws: WebSocket | null = null
  private pingTimer: number | null = null
  private gotWelcome = false
  private readonly options: CollabSocketOptions

  constructor(options: CollabSocketOptions) {
    this.options = options
  }

  connect(): void {
    this.gotWelcome = false
    this.stopPing()
    let ws: WebSocket
    try {
      ws = new WebSocket(wsEndpoint(this.options.baseUrl))
    } catch {
      this.options.onClose?.({ code: 1006, reason: 'invalid url' })
      return
    }
    this.ws = ws
    ws.onopen = () => {
      if (this.ws !== ws) return
      this.send({
        v: 1,
        type: 'hello',
        token: this.options.token,
        device: this.options.device,
      })
      this.options.onOpen?.()
    }
    ws.onmessage = (event) => {
      if (this.ws !== ws) return
      let message: GatewayMessage
      try {
        message = JSON.parse(String(event.data)) as GatewayMessage
      } catch {
        return
      }
      if (message.type === 'welcome') {
        this.gotWelcome = true
        this.startPing()
      } else if (message.type === 'pong') {
        const payload = message.payload as { t?: unknown } | undefined
        if (typeof payload?.t === 'number') this.options.onRtt?.(Math.max(0, performance.now() - payload.t))
      }
      this.options.onMessage(message)
    }
    ws.onerror = () => {
      /* 错误后浏览器会触发 close，由 onclose 统一处理 */
    }
    ws.onclose = (event) => {
      if (this.ws !== ws) return
      this.ws = null
      this.stopPing()
      this.options.onClose?.({ code: event.code, reason: event.reason })
    }
  }

  get connected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN && this.gotWelcome
  }

  send(message: Record<string, unknown>): boolean {
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    try {
      ws.send(JSON.stringify(message))
      return true
    } catch {
      return false
    }
  }

  close(): void {
    this.stopPing()
    const ws = this.ws
    this.ws = null
    if (!ws) return
    ws.onopen = null
    ws.onmessage = null
    ws.onerror = null
    ws.onclose = null
    try {
      ws.close(1000)
    } catch {
      /* ignore */
    }
  }

  private startPing(): void {
    this.stopPing()
    this.pingTimer = window.setInterval(() => {
      this.send({ v: 1, type: 'ping', payload: { t: performance.now() } })
    }, 10000)
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }
}
