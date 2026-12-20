/** 内容寻址 blob 的分块上传/下载（浏览器端）。 */

import { normalizeHostUrl, responseError } from './client'
import { COLLAB_CHUNK_SIZE } from './protocol'

export interface BlobUploadResult {
  sha: string
  size: number
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource)
  const out = new Uint8Array(digest)
  let text = ''
  for (let i = 0; i < out.length; i++) text += out[i].toString(16).padStart(2, '0')
  return text
}

function auth(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
}

async function fetchOrThrow(url: string, init: RequestInit): Promise<Response> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new Error('无法连接主机，请检查地址和网络')
  }
  if (!res.ok) throw await responseError(res)
  return res
}

/**
 * 分块上传一份字节；如果主机已经有同哈希 blob 就什么也不传。
 * 分块默认同时传 2 块，避免占满 Wi-Fi 或阻塞控制消息。
 */
export async function uploadBytes(
  baseUrl: string,
  token: string,
  bytes: Uint8Array,
  onProgress?: (progress: number) => void,
): Promise<BlobUploadResult> {
  const base = normalizeHostUrl(baseUrl)
  const sha = await sha256Hex(bytes)
  const head = await fetch(`${base}/api/collab/blobs/${sha}`, { method: 'HEAD', headers: auth(token) })
  if (head.ok) {
    onProgress?.(1)
    return { sha, size: bytes.byteLength }
  }
  if (head.status !== 404) throw await responseError(head)

  const total = Math.ceil(bytes.byteLength / COLLAB_CHUNK_SIZE)
  // 上次上传中断时服务端已经留了部分分块：查询后跳过，实现断点续传
  let already: Set<number> = new Set()
  try {
    const statusRes = await fetch(`${base}/api/collab/blobs/${sha}/chunks`, { method: 'GET', headers: auth(token) })
    if (statusRes.ok) {
      const status = (await statusRes.json()) as { received?: unknown }
      if (Array.isArray(status.received)) already = new Set(status.received.filter((n): n is number => typeof n === 'number'))
    }
  } catch {
    /* 旧版本网关没有分块状态接口：退回从头上传，分块写入是幂等的 */
  }
  let next = 0
  let done = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++
      if (index >= total) return
      if (already.has(index)) {
        done += 1
        onProgress?.(done / total)
        continue
      }
      const start = index * COLLAB_CHUNK_SIZE
      const part = bytes.slice(start, Math.min(bytes.byteLength, start + COLLAB_CHUNK_SIZE))
      await fetchOrThrow(`${base}/api/collab/blobs/${sha}/chunks/${index}`, {
        method: 'PUT',
        headers: auth(token),
        body: part,
      })
      done += 1
      onProgress?.(done / total)
    }
  }
  const concurrency = Math.min(2, Math.max(1, total))
  await Promise.all(Array.from({ length: concurrency }, () => worker()))

  const res = await fetch(`${base}/api/collab/blobs/${sha}/complete`, {
    method: 'POST',
    headers: { ...auth(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ size: bytes.byteLength }),
  })
  if (!res.ok) throw await responseError(res)
  return { sha, size: bytes.byteLength }
}

export async function downloadBytes(baseUrl: string, token: string, sha: string): Promise<Uint8Array<ArrayBuffer>> {
  const base = normalizeHostUrl(baseUrl)
  const res = await fetchOrThrow(`${base}/api/collab/blobs/${encodeURIComponent(sha)}`, {
    method: 'GET',
    headers: auth(token),
  })
  return new Uint8Array(await res.arrayBuffer())
}

export async function headBlob(baseUrl: string, token: string, sha: string): Promise<{ size: number } | null> {
  const base = normalizeHostUrl(baseUrl)
  const res = await fetch(`${base}/api/collab/blobs/${encodeURIComponent(sha)}`, { method: 'HEAD', headers: auth(token) })
  if (res.status === 404) return null
  if (!res.ok) throw await responseError(res)
  return { size: Number(res.headers.get('X-Blob-Size') || '0') }
}
