/** 主机模式：经由本机主后端启动网关，以及用 host token 访问网关 REST。 */

import { apiUrl } from '../apiBase'
import { gatewayRequest } from './client'
import type { ComputeNode, HostStartInfo, HostState, PairingInfo, UsbSetupResult } from './protocol'

async function mainJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(apiUrl(path), init)
  } catch {
    throw new Error('无法连接本机后端，请确认 Kagami Studio 已启动')
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const body = (await res.json()) as { detail?: unknown }
      if (typeof body.detail === 'string' && body.detail) detail = body.detail
    } catch {
      /* ignore */
    }
    throw new Error(detail)
  }
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

export async function fetchHostGatewayStatus(): Promise<HostStartInfo> {
  return mainJson<HostStartInfo>('/api/collab/host/status')
}

export async function startHostGateway(name: string): Promise<HostStartInfo> {
  return mainJson<HostStartInfo>('/api/collab/host/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export async function stopHostGateway(): Promise<void> {
  await mainJson<unknown>('/api/collab/host/stop', { method: 'POST' })
}

/** 手动重新为当前 USB 设备配置 adb reverse（主机开启期间可用）。 */
export async function configureHostUsb(): Promise<UsbSetupResult> {
  return mainJson<UsbSetupResult>('/api/collab/host/usb/configure', { method: 'POST' })
}

export async function fetchMainHealth(): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(apiUrl('/api/health'))
    if (!res.ok) return null
    return (await res.json()) as Record<string, unknown>
  } catch {
    return null
  }
}

export async function fetchHostState(baseUrl: string, token: string): Promise<HostState> {
  return gatewayRequest<HostState>(baseUrl, '/api/collab/host/state', { token })
}

export async function rotatePairing(baseUrl: string, token: string): Promise<PairingInfo> {
  return gatewayRequest<PairingInfo>(baseUrl, '/api/collab/host/pairing/rotate', { method: 'POST', token })
}

export async function approvePair(baseUrl: string, token: string, requestId: string, permissions?: string[]): Promise<void> {
  await gatewayRequest(baseUrl, `/api/collab/host/pair/${encodeURIComponent(requestId)}/approve`, {
    method: 'POST',
    token,
    body: { permissions: permissions ?? null },
  })
}

export async function denyPair(baseUrl: string, token: string, requestId: string): Promise<void> {
  await gatewayRequest(baseUrl, `/api/collab/host/pair/${encodeURIComponent(requestId)}/deny`, {
    method: 'POST',
    token,
  })
}

export async function updateDevicePermissions(baseUrl: string, token: string, deviceId: string, permissions: string[]): Promise<void> {
  await gatewayRequest(baseUrl, `/api/collab/host/devices/${encodeURIComponent(deviceId)}`, {
    method: 'PATCH',
    token,
    body: { permissions },
  })
}

export async function revokeDevice(baseUrl: string, token: string, deviceId: string): Promise<void> {
  await gatewayRequest(baseUrl, `/api/collab/host/devices/${encodeURIComponent(deviceId)}`, {
    method: 'DELETE',
    token,
  })
}

/** 添加一台远端 Kagami 主后端作为计算节点；返回添加后的节点列表。 */
export async function addComputeNode(baseUrl: string, token: string, name: string, url: string): Promise<ComputeNode[]> {
  const res = await gatewayRequest<{ nodes: ComputeNode[] }>(baseUrl, '/api/collab/host/nodes', {
    method: 'POST',
    token,
    body: { name, url },
  })
  return res.nodes
}

export async function removeComputeNode(baseUrl: string, token: string, nodeId: string): Promise<ComputeNode[]> {
  const res = await gatewayRequest<{ nodes: ComputeNode[] }>(baseUrl, `/api/collab/host/nodes/${encodeURIComponent(nodeId)}`, {
    method: 'DELETE',
    token,
  })
  return res.nodes
}
