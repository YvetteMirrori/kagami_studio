import { createCipheriv, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { extractNcmAudio } from './ncm'

/** 与实现独立的测试用 NCM 构造器：用 Node 的标准 AES-128-ECB 加密密钥段。 */
const CORE_KEY = Buffer.from([0x68, 0x7a, 0x48, 0x52, 0x41, 0x6d, 0x73, 0x6f, 0x35, 0x6b, 0x49, 0x6e, 0x62, 0x61, 0x78, 0x57])
const STREAM_KEY = Buffer.from([0x10, 0x21, 0x32, 0x43, 0x54, 0x65, 0x76, 0x87, 0x98, 0xa9, 0xba, 0xcb, 0xdc, 0xed, 0xfe, 0x0f])

function u32(value: number): Buffer {
  const out = Buffer.alloc(4)
  out.writeUInt32LE(value)
  return out
}

function streamMask(key: Buffer): Uint8Array {
  const box = new Uint8Array(256)
  for (let i = 0; i < 256; i++) box[i] = i
  let j = 0
  for (let i = 0; i < 256; i++) {
    j = (j + box[i] + key[i % key.length]) & 0xff
    const t = box[i]
    box[i] = box[j]
    box[j] = t
  }
  const mask = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    const index = (i + 1) & 0xff
    const a = box[index]
    mask[i] = box[(a + box[(a + index) & 0xff]) & 0xff]
  }
  return mask
}

function xorAudio(audio: Buffer, key: Buffer): Buffer {
  const mask = streamMask(key)
  const out = Buffer.alloc(audio.length)
  for (let i = 0; i < audio.length; i++) out[i] = audio[i] ^ mask[i & 0xff]
  return out
}

function buildNcm(options: {
  audio: Buffer
  streamKey?: Buffer
  metadata?: Buffer
  cover?: Buffer
  coverPadding?: number
  corruptKey?: boolean
}): Buffer {
  const streamKey = options.streamKey ?? STREAM_KEY
  const cipher = createCipheriv('aes-128-ecb', CORE_KEY, null)
  const plainKey = Buffer.concat([Buffer.from('neteasecloudmusic', 'ascii'), streamKey])
  const keyBlock = Buffer.concat([cipher.update(plainKey), cipher.final()])
  for (let i = 0; i < keyBlock.length; i++) keyBlock[i] ^= 0x64
  if (options.corruptKey) keyBlock[keyBlock.length - 1] ^= 0x01

  const metadata = options.metadata ?? Buffer.alloc(0)
  const cover = options.cover ?? Buffer.alloc(0)
  const coverPadding = options.coverPadding ?? 0
  return Buffer.concat([
    Buffer.from('CTENFDAM', 'ascii'),
    Buffer.from([0x01, 0x70]),
    u32(keyBlock.length),
    keyBlock,
    u32(metadata.length),
    metadata,
    Buffer.alloc(5),
    u32(cover.length + coverPadding),
    u32(cover.length),
    cover,
    Buffer.alloc(coverPadding),
    xorAudio(options.audio, streamKey),
  ])
}

describe('extractNcmAudio', () => {
  it('提取 FLAC，跳过任意元数据和带填充的封面数据', () => {
    const audio = Buffer.concat([Buffer.from('fLaC', 'ascii'), Buffer.alloc(1024, 0x5a)])
    const ncm = buildNcm({ audio, metadata: Buffer.from('{"musicName":"test"}'), cover: Buffer.from([1, 2, 3, 4, 5]), coverPadding: 7 })
    const result = extractNcmAudio(ncm)
    expect(result.format).toBe('flac')
    expect(Buffer.from(result.audio).equals(audio)).toBe(true)
  })

  it('识别 ID3 开头和 MPEG 帧同步开头的 MP3', () => {
    for (const audio of [
      Buffer.concat([Buffer.from('ID3', 'ascii'), Buffer.alloc(100, 0x11)]),
      Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(100, 0x22)]),
    ]) {
      const result = extractNcmAudio(buildNcm({ audio }))
      expect(result.format).toBe('mp3')
      expect(Buffer.from(result.audio).equals(audio)).toBe(true)
    }
  })

  it('接受带偏移的 TypedArray 且不修改输入', () => {
    const audio = Buffer.concat([Buffer.from('fLaC', 'ascii'), Buffer.alloc(64, 0x33)])
    const ncm = buildNcm({ audio })
    const wrapped = Buffer.concat([Buffer.from([0xaa, 0xbb]), ncm, Buffer.from([0xcc])])
    const view = wrapped.subarray(2, 2 + ncm.length)
    const before = Buffer.from(view)
    const result = extractNcmAudio(view)
    expect(result.format).toBe('flac')
    expect(view.equals(before)).toBe(true)
  })

  it('拒绝被截断或字段超界的文件', () => {
    const ncm = buildNcm({ audio: Buffer.concat([Buffer.from('fLaC', 'ascii'), Buffer.alloc(32)]) })
    expect(() => extractNcmAudio(ncm.subarray(0, 12))).toThrow()
    expect(() => extractNcmAudio(ncm.subarray(0, 20))).toThrow()
    const badMagic = Buffer.from(ncm)
    badMagic[0] ^= 0xff
    expect(() => extractNcmAudio(badMagic)).toThrow()
    const badLength = Buffer.from(ncm)
    badLength.writeUInt32LE(3, 10)
    expect(() => extractNcmAudio(badLength)).toThrow()
  })

  it('拒绝损坏的密钥段和未知音频格式', () => {
    const audio = Buffer.concat([Buffer.from('fLaC', 'ascii'), Buffer.alloc(32)])
    expect(() => extractNcmAudio(buildNcm({ audio, corruptKey: true }))).toThrow()
    expect(() => extractNcmAudio(buildNcm({ audio: Buffer.from('OggS', 'ascii') }))).toThrow()
    expect(() => extractNcmAudio(buildNcm({ audio: Buffer.alloc(0) }))).toThrow()
  })

  it('与原仓库真实样本的基准结果一致（taurusxin/ncmdump test/test.ncm，MIT）', () => {
    // 基准：原仓库 C++ CLI/DLL 的 Dump(audio-only) 输出为 155727 字节 FLAC，
    // SHA-256 973bb281e6fb3eac992618f37b8d0b819b704eec2535493cef55c672187dd56b。
    const bytes = readFileSync(new URL('./__fixtures__/ncmdump-test.ncm', import.meta.url))
    expect(bytes.length).toBe(474617)
    const before = Buffer.from(bytes)
    const result = extractNcmAudio(bytes)
    expect(result.format).toBe('flac')
    expect(result.audio.length).toBe(155727)
    expect(createHash('sha256').update(result.audio).digest('hex')).toBe(
      '973bb281e6fb3eac992618f37b8d0b819b704eec2535493cef55c672187dd56b',
    )
    expect(bytes.equals(before)).toBe(true)
  })
})
