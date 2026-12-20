import jsQR from 'jsqr'
import QRCode from 'qrcode'
import { describe, expect, it } from 'vitest'

import { buildInviteUrl, inviteCodeFromUrl, parseInviteLink } from './invite'

describe('协同邀请链接', () => {
  it('生成 /guest/#c= 链接并解析回主机地址和配对码', () => {
    const url = buildInviteUrl('192.168.1.8:18766', '123456')
    expect(url).toBe('http://192.168.1.8:18766/guest/#c=123456')
    expect(parseInviteLink(url)).toEqual({ hostUrl: 'http://192.168.1.8:18766', code: '123456' })
  })

  it('支持外部 HTTPS 地址与查询参数形式', () => {
    expect(parseInviteLink('https://kagami.example.com/guest/?code=654321')).toEqual({
      hostUrl: 'https://kagami.example.com',
      code: '654321',
    })
  })

  it('拒绝非 http、非访客路径和无效配对码', () => {
    expect(parseInviteLink('ftp://192.168.1.8:18766/guest/#c=123456')).toBeNull()
    expect(parseInviteLink('http://192.168.1.8:18766/other/#c=123456')).toBeNull()
    expect(parseInviteLink('http://192.168.1.8:18766/guest/#c=abc')).toBeNull()
    expect(parseInviteLink('not a url')).toBeNull()
    expect(inviteCodeFromUrl('http://192.168.1.8:18766/guest/')).toBeNull()
    expect(buildInviteUrl('', '123456')).toBe('')
    expect(buildInviteUrl('192.168.1.8:18766', '12')).toBe('')
  })

  it('主机端生成的二维码可以被平板 jsQR 解码为邀请链接', () => {
    const url = buildInviteUrl('https://kagami.example.com', '654321')
    const qr = QRCode.create(url, { errorCorrectionLevel: 'M' })
    const modules = qr.modules as unknown as { size: number; data: Uint8Array }
    const scale = 6
    const margin = 4
    const dimension = (modules.size + margin * 2) * scale
    const pixels = new Uint8ClampedArray(dimension * dimension * 4).fill(255)
    for (let y = 0; y < modules.size; y++) {
      for (let x = 0; x < modules.size; x++) {
        if (!modules.data[y * modules.size + x]) continue
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = (margin + x) * scale + dx
            const py = (margin + y) * scale + dy
            const offset = (py * dimension + px) * 4
            pixels[offset] = 0
            pixels[offset + 1] = 0
            pixels[offset + 2] = 0
            pixels[offset + 3] = 255
          }
        }
      }
    }
    const decoded = jsQR(pixels, dimension, dimension, { inversionAttempts: 'dontInvert' })
    expect(decoded?.data).toBe(url)
    expect(parseInviteLink(decoded?.data ?? '')).toEqual({ hostUrl: 'https://kagami.example.com', code: '654321' })
  })
})
