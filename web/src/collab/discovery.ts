/** 平板原生端：搜索同一局域网内正在开启主机模式的 Kagami 电脑（UDP 广播）。 */

import { registerPlugin } from '@capacitor/core'

import { isNativeApp } from '../platform/saveFile'

export interface NearbyHost {
  id: string
  name: string
  url: string
}

interface LanDiscoveryPlugin {
  discover(options?: { timeoutMs?: number }): Promise<{ hosts?: NearbyHost[] }>
}

const LanDiscovery = registerPlugin<LanDiscoveryPlugin>('LanDiscovery')

/** 浏览器环境无法直接收 UDP 广播，返回空列表；平板 App 上调用原生插件。 */
export async function discoverNearbyHosts(timeoutMs = 2500): Promise<NearbyHost[]> {
  if (!isNativeApp()) return []
  try {
    const result = await LanDiscovery.discover({ timeoutMs })
    const hosts = Array.isArray(result.hosts) ? result.hosts : []
    const seen = new Set<string>()
    return hosts.filter((host) => {
      if (!host || typeof host.url !== 'string' || typeof host.id !== 'string') return false
      if (!/^https?:\/\//.test(host.url) || seen.has(host.url)) return false
      seen.add(host.url)
      return true
    })
  } catch (err) {
    throw new Error((err as Error)?.message || '搜索附近主机失败')
  }
}
