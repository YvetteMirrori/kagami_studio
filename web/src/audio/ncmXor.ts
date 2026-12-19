/**
 * NCM 的音频区是「原始音频 XOR 256 字节循环掩码」。
 * 这里按 4 字节一组原地处理，减少循环次数；掩码周期 256 是 4 的倍数，
 * 所以 32 位字与掩码字按同样的字节序直接异或即可，末尾不足 4 字节的再逐字节处理。
 */
export function xorInPlace(data: Uint8Array, mask: Uint8Array): void {
  if (mask.length !== 256) throw new Error('NCM 音频掩码长度无效')

  // 只在 data 视图本身 4 字节对齐时走快路径；否则保守地逐字节处理。
  if ((data.byteOffset & 3) === 0) {
    const words = new Uint32Array(data.buffer, data.byteOffset, data.length >>> 2)
    const alignedMask = new Uint8Array(256)
    alignedMask.set(mask)
    const maskWords = new Uint32Array(alignedMask.buffer)
    for (let i = 0; i < words.length; i++) words[i] ^= maskWords[i & 63]
    const tail = words.length * 4
    for (let i = tail; i < data.length; i++) data[i] ^= mask[i & 0xff]
    return
  }

  for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 0xff]
}
