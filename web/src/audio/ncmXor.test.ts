import { describe, expect, it } from 'vitest'

import { xorInPlace } from './ncmXor'

function xorNaive(data: Uint8Array, mask: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ mask[i & 0xff]
  return out
}

describe('xorInPlace', () => {
  const mask = Uint8Array.from({ length: 256 }, (_, i) => (i * 37 + 11) & 0xff)

  it('各种长度和未对齐视图都与逐字节 XOR 一致', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 63, 64, 65, 255, 256, 257, 1024, 4099]) {
      const source = Uint8Array.from({ length }, (_, i) => (i * 13 + 7) & 0xff)
      const expected = xorNaive(source, mask)

      // 4 字节对齐（快路径）
      const aligned = source.slice()
      xorInPlace(aligned, mask)
      expect(aligned).toEqual(expected)

      // byteOffset = 1 的视图（逐字节回退路径）
      const padded = new Uint8Array(length + 1)
      padded.set(source, 1)
      const unaligned = padded.subarray(1)
      xorInPlace(unaligned, mask)
      expect(unaligned).toEqual(expected)
    }
  })

  it('拒绝非 256 字节的掩码', () => {
    expect(() => xorInPlace(new Uint8Array(16), new Uint8Array(16))).toThrow()
  })
})
