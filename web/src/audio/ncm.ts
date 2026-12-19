/**
 * 最小的 NCM 音频解密核心：只提取原始 MP3 / FLAC 字节。
 *
 * 容器解析步骤与 AES-128-ECB 解密后的密钥校验参考 taurusxin/ncmdump（MIT）：
 *   - 文件头 CTENFDAM；流密钥用 AES-128-ECB 解密并去掉 neteasecloudmusic 前缀；
 *   - 流密钥生成 256 字节 KeyBox / 掩码，对音频区按 4 字节一组 XOR（32 位字加速）；
 *   - 音频格式只看还原后的前 4 字节（fLaC / ID3 / MPEG 帧头）。
 *
 * 这里刻意不解析元数据、跳过封面、不联网，也不写标签；导入只需要裸音频。
 */

import { xorInPlace } from './ncmXor'

export type NcmAudioFormat = 'mp3' | 'flac'

export interface NcmAudio {
  format: NcmAudioFormat
  audio: Uint8Array<ArrayBuffer>
}

interface NcmLayout {
  format: NcmAudioFormat
  mask: Uint8Array
  audioStart: number
  audioLength: number
}

const CORE_KEY = new Uint8Array([
  0x68, 0x7a, 0x48, 0x52, 0x41, 0x6d, 0x73, 0x6f, 0x35, 0x6b, 0x49, 0x6e, 0x62, 0x61, 0x78, 0x57,
])
const STREAM_KEY_PREFIX = 'neteasecloudmusic'
const FILE_MAGIC = 'CTENFDAM'
const AES_BLOCK = 16
const MAX_FIELD = 64 * 1024 * 1024

/**
 * 从 NCM 字节提取裸音频；不修改传入的缓冲区。
 *
 * 曾实测过 Web Worker 多核分块：在本机 Edge（32 逻辑核）上 44–90 MB 文件的主线程
 * 32 位字处理只需约 21–35 ms，而 2/4/8 个 Worker 连同分块拷贝要 72–118 ms，
 * Worker 启动和两次拷贝的开销大于并行收益，所以这里保留单线程 32 位字路径。
 */
export function extractNcmAudio(input: ArrayBuffer | ArrayBufferView): NcmAudio {
  const bytes = toBytes(input)
  const layout = inspectNcm(bytes)
  const audio = new Uint8Array(layout.audioLength)
  audio.set(bytes.subarray(layout.audioStart))
  xorInPlace(audio, layout.mask)
  return { format: layout.format, audio }
}

function inspectNcm(bytes: Uint8Array): NcmLayout {
  const reader = new NcmReader(bytes)

  if (!matchesText(reader.read(8), FILE_MAGIC)) throw new Error('不是有效的 NCM 文件')
  reader.skip(2)
  const keyLength = reader.u32()
  if (keyLength === 0 || keyLength > MAX_FIELD) throw new Error('NCM 密钥字段长度无效')
  const mask = deriveAudioMask(reader.read(keyLength))

  // 元数据与封面对“提取音频”没有用处：只按长度跳到音频区。
  const metadataLength = reader.u32()
  if (metadataLength > 0) reader.skip(metadataLength)
  reader.skip(5)
  const coverFrameLength = reader.u32()
  const coverLength = reader.u32()
  if (coverLength > coverFrameLength) throw new Error('NCM 封面字段长度无效')
  reader.skip(coverLength)
  reader.skip(coverFrameLength - coverLength)

  const audioStart = reader.offset
  const audioLength = bytes.length - audioStart
  if (audioLength < 4) throw new Error('NCM 文件里没有音频数据')
  const format = detectFormat(bytes, audioStart, mask)
  if (!format) throw new Error('NCM 里的音频格式不受支持')
  return { format, mask, audioStart, audioLength }
}



function toBytes(input: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  throw new TypeError('NCM 解密需要 ArrayBuffer 或 TypedArray')
}

function matchesText(bytes: Uint8Array, text: string): boolean {
  if (bytes.length !== text.length) return false
  for (let i = 0; i < text.length; i++) if (bytes[i] !== text.charCodeAt(i)) return false
  return true
}

function detectFormat(bytes: Uint8Array, offset: number, mask: Uint8Array): NcmAudioFormat | null {
  const b0 = bytes[offset] ^ mask[0]
  const b1 = bytes[offset + 1] ^ mask[1]
  const b2 = bytes[offset + 2] ^ mask[2]
  const b3 = bytes[offset + 3] ^ mask[3]
  if (b0 === 0x66 && b1 === 0x4c && b2 === 0x61 && b3 === 0x43) return 'flac' // fLaC
  if (b0 === 0x49 && b1 === 0x44 && b2 === 0x33) return 'mp3' // ID3
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0) return 'mp3' // MPEG audio frame sync
  return null
}

/** 无符号 32 位小端读取器；每个字段都检查文件剩余长度。 */
class NcmReader {
  private readonly view: DataView
  private readonly data: Uint8Array
  offset = 0

  constructor(data: Uint8Array) {
    this.data = data
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  }

  get remaining(): number {
    return this.data.length - this.offset
  }

  u32(): number {
    this.ensure(4)
    const value = this.view.getUint32(this.offset, true)
    this.offset += 4
    return value
  }

  read(length: number): Uint8Array {
    this.ensure(length)
    const value = this.data.subarray(this.offset, this.offset + length)
    this.offset += length
    return value
  }

  skip(length: number): void {
    this.ensure(length)
    this.offset += length
  }

  private ensure(length: number): void {
    if (!Number.isSafeInteger(length) || length < 0 || length > this.remaining) {
      throw new Error('NCM 文件已截断或字段长度无效')
    }
  }
}

/** 解密密钥段并生成 256 字节的音频掩码（KeyBox 流密钥的 NCM 变体）。 */
function deriveAudioMask(encryptedKey: Uint8Array): Uint8Array {
  if (encryptedKey.length === 0 || encryptedKey.length % AES_BLOCK !== 0) {
    throw new Error('NCM 密钥字段长度无效')
  }
  const scrambled = new Uint8Array(encryptedKey.length)
  for (let i = 0; i < encryptedKey.length; i++) scrambled[i] = encryptedKey[i] ^ 0x64
  const plain = unpadPkcs7(aes128EcbDecrypt(CORE_KEY, scrambled))
  if (plain.length <= 17 || !matchesText(plain.subarray(0, 17), STREAM_KEY_PREFIX)) {
    throw new Error('NCM 密钥无效')
  }
  const streamKey = plain.subarray(17)
  if (streamKey.length === 0) throw new Error('NCM 密钥无效')

  const box = new Uint8Array(256)
  for (let i = 0; i < box.length; i++) box[i] = i
  let j = 0
  for (let i = 0; i < box.length; i++) {
    j = (j + box[i] + streamKey[i % streamKey.length]) & 0xff
    const tmp = box[i]
    box[i] = box[j]
    box[j] = tmp
  }
  // 与 C++ 版一致：掩码第 i 字节为 (i + 1) 的变体流密钥字节，音频按 256 周期 XOR。
  const mask = new Uint8Array(256)
  for (let i = 0; i < mask.length; i++) {
    const index = (i + 1) & 0xff
    const a = box[index]
    mask[i] = box[(a + box[(a + index) & 0xff]) & 0xff]
  }
  return mask
}

function unpadPkcs7(data: Uint8Array): Uint8Array {
  if (data.length === 0 || data.length % AES_BLOCK !== 0) throw new Error('NCM 密钥解密失败')
  const pad = data[data.length - 1]
  if (pad < 1 || pad > AES_BLOCK || pad > data.length) throw new Error('NCM 密钥解密失败')
  for (let i = data.length - pad; i < data.length; i++) {
    if (data[i] !== pad) throw new Error('NCM 密钥解密失败')
  }
  return data.subarray(0, data.length - pad)
}

// ---------------------------------------------------------------------------
// AES-128-ECB 解密（仅解密；NCM 用它保护流密钥）
// ---------------------------------------------------------------------------

const SBOX = buildSBox()
const INV_SBOX = buildInvSBox(SBOX)

function buildSBox(): Uint8Array {
  const table = new Uint8Array(256)
  for (let x = 0; x < 256; x++) {
    const inverse = x === 0 ? 0 : gfPower(x, 254)
    let value = inverse
    let rotated = inverse
    for (let i = 0; i < 4; i++) {
      rotated = ((rotated << 1) | (rotated >>> 7)) & 0xff
      value ^= rotated
    }
    table[x] = value ^ 0x63
  }
  return table
}

function buildInvSBox(sbox: Uint8Array): Uint8Array {
  const table = new Uint8Array(256)
  for (let i = 0; i < 256; i++) table[sbox[i]] = i
  return table
}

function gfMultiply(a: number, b: number): number {
  let result = 0
  for (let i = 0; i < 8; i++) {
    if (b & 1) result ^= a
    const high = a & 0x80
    a = (a << 1) & 0xff
    if (high) a ^= 0x1b
    b >>= 1
  }
  return result
}

function gfPower(base: number, exponent: number): number {
  let result = 1
  let value = base
  let e = exponent
  while (e > 0) {
    if (e & 1) result = gfMultiply(result, value)
    value = gfMultiply(value, value)
    e >>= 1
  }
  return result
}

function expandKey(key: Uint8Array): Uint8Array {
  if (key.length !== AES_BLOCK) throw new Error('AES-128 密钥长度无效')
  const roundKeys = new Uint8Array(176)
  roundKeys.set(key)
  let rcon = 1
  for (let offset = 16; offset < roundKeys.length; offset += 4) {
    let t0 = roundKeys[offset - 4]
    let t1 = roundKeys[offset - 3]
    let t2 = roundKeys[offset - 2]
    let t3 = roundKeys[offset - 1]
    if (offset % 16 === 0) {
      const first = t0
      t0 = SBOX[t1] ^ rcon
      t1 = SBOX[t2]
      t2 = SBOX[t3]
      t3 = SBOX[first]
      rcon = gfMultiply(rcon, 2)
    }
    roundKeys[offset] = roundKeys[offset - 16] ^ t0
    roundKeys[offset + 1] = roundKeys[offset - 15] ^ t1
    roundKeys[offset + 2] = roundKeys[offset - 14] ^ t2
    roundKeys[offset + 3] = roundKeys[offset - 13] ^ t3
  }
  return roundKeys
}

function aes128EcbDecrypt(key: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  if (ciphertext.length === 0 || ciphertext.length % AES_BLOCK !== 0) {
    throw new Error('NCM 密钥字段长度无效')
  }
  const roundKeys = expandKey(key)
  const out = new Uint8Array(ciphertext.length)
  for (let offset = 0; offset < ciphertext.length; offset += AES_BLOCK) {
    out.set(decryptBlock(ciphertext.subarray(offset, offset + AES_BLOCK), roundKeys), offset)
  }
  return out
}

function decryptBlock(block: Uint8Array, roundKeys: Uint8Array): Uint8Array {
  const state = block.slice()
  addRoundKey(state, roundKeys, 10)
  for (let round = 9; round >= 1; round--) {
    invShiftRows(state)
    invSubBytes(state)
    addRoundKey(state, roundKeys, round)
    invMixColumns(state)
  }
  invShiftRows(state)
  invSubBytes(state)
  addRoundKey(state, roundKeys, 0)
  return state
}

function addRoundKey(state: Uint8Array, roundKeys: Uint8Array, round: number): void {
  const offset = round * AES_BLOCK
  for (let i = 0; i < AES_BLOCK; i++) state[i] ^= roundKeys[offset + i]
}

function invSubBytes(state: Uint8Array): void {
  for (let i = 0; i < AES_BLOCK; i++) state[i] = INV_SBOX[state[i]]
}

function invShiftRows(state: Uint8Array): void {
  const copy = state.slice()
  for (let row = 1; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      state[row + 4 * ((col + row) & 3)] = copy[row + 4 * col]
    }
  }
}

function invMixColumns(state: Uint8Array): void {
  for (let col = 0; col < 4; col++) {
    const i = col * 4
    const a0 = state[i]
    const a1 = state[i + 1]
    const a2 = state[i + 2]
    const a3 = state[i + 3]
    state[i] = gfMultiply(a0, 14) ^ gfMultiply(a1, 11) ^ gfMultiply(a2, 13) ^ gfMultiply(a3, 9)
    state[i + 1] = gfMultiply(a0, 9) ^ gfMultiply(a1, 14) ^ gfMultiply(a2, 11) ^ gfMultiply(a3, 13)
    state[i + 2] = gfMultiply(a0, 13) ^ gfMultiply(a1, 9) ^ gfMultiply(a2, 14) ^ gfMultiply(a3, 11)
    state[i + 3] = gfMultiply(a0, 11) ^ gfMultiply(a1, 13) ^ gfMultiply(a2, 9) ^ gfMultiply(a3, 14)
  }
}
