import { describe, expect, it } from 'vitest'

import { clearGuestViewHost, readGuestViewHost, saveGuestViewHost } from './guestViewPreference'

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null
    },
    setItem(key: string, value: string) {
      data.set(key, value)
    },
    removeItem(key: string) {
      data.delete(key)
    },
  }
}

describe('远端主机画面选择记忆', () => {
  it('保存、读取和清除模块签名，空签名也能恢复', () => {
    const storage = fakeStorage()
    expect(readGuestViewHost(storage)).toBeNull()
    saveGuestViewHost('', storage)
    expect(readGuestViewHost(storage)).toBe('')
    clearGuestViewHost(storage)
    expect(readGuestViewHost(storage)).toBeNull()
    saveGuestViewHost('metronome:节拍器', storage)
    expect(readGuestViewHost(storage)).toBe('metronome:节拍器')
  })

  it('存储异常时安全降级', () => {
    expect(readGuestViewHost(null)).toBeNull()
    const bad = {
      getItem() {
        throw new Error('denied')
      },
      setItem() {
        throw new Error('denied')
      },
      removeItem() {
        throw new Error('denied')
      },
    }
    expect(() => saveGuestViewHost('x', bad)).not.toThrow()
    expect(() => clearGuestViewHost(bad)).not.toThrow()
    expect(readGuestViewHost(bad)).toBeNull()
  })
})
