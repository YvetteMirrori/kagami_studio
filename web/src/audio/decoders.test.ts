import { describe, expect, it, vi } from 'vitest'

// 注册表在导入时自动加载 decoders/*.ts；这里只验证注册结果，不需要真实解码音频。
vi.mock('./clip', () => ({ decodeAudioFile: vi.fn() }))

describe('解码器自动加载', () => {
  it('自动注册 .ncm，并出现在文件选择框的 accept 里', async () => {
    const { audioAccept, decoderFor, registeredExtensions } = await import('./decoders')
    expect(registeredExtensions()).toContain('.ncm')
    expect(audioAccept().split(',')).toContain('.ncm')
    expect(typeof decoderFor('song.ncm')).toBe('function')
  })
})
