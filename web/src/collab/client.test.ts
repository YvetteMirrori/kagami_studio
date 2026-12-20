import { describe, expect, it } from 'vitest'

import { normalizeHostUrl, wsEndpoint } from './client'

describe('协同主机地址', () => {
  it('省略协议时补 http://，并去掉路径和尾斜杠', () => {
    expect(normalizeHostUrl('192.168.1.104:18766')).toBe('http://192.168.1.104:18766')
    expect(normalizeHostUrl('http://127.0.0.1:18766/abc/')).toBe('http://127.0.0.1:18766')
    expect(normalizeHostUrl(' https://studio.local:18766 ')).toBe('https://studio.local:18766')
  })

  it('拒绝空地址和非 http(s) 协议', () => {
    expect(() => normalizeHostUrl('   ')).toThrow()
    expect(() => normalizeHostUrl('ftp://192.168.1.2:18766')).toThrow()
  })

  it('把 http/https 映射为 ws/wss 并固定到 /ws', () => {
    expect(wsEndpoint('http://127.0.0.1:18766/some/path')).toBe('ws://127.0.0.1:18766/ws')
    expect(wsEndpoint('https://192.168.1.8:18766')).toBe('wss://192.168.1.8:18766/ws')
  })
})
