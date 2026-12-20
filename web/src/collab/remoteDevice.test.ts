import { describe, expect, it } from 'vitest'

import { detectRemoteDeviceClass, PHONE_MAX_SHORT_SIDE } from './remoteDevice'

describe('远端设备形态', () => {
  it('没有触控时保持主机画面（桌面访客）', () => {
    expect(detectRemoteDeviceClass(false, 390)).toBe('desktop')
    expect(detectRemoteDeviceClass(false, 1366)).toBe('desktop')
  })

  it('触控手机的短边阈值', () => {
    expect(detectRemoteDeviceClass(true, 390)).toBe('phone')
    expect(detectRemoteDeviceClass(true, PHONE_MAX_SHORT_SIDE)).toBe('phone')
    expect(detectRemoteDeviceClass(true, PHONE_MAX_SHORT_SIDE + 1)).toBe('tablet')
  })

  it('平板仍进入模块工作台，非法短边不误判为手机', () => {
    expect(detectRemoteDeviceClass(true, 754)).toBe('tablet')
    expect(detectRemoteDeviceClass(true, 1280)).toBe('tablet')
    expect(detectRemoteDeviceClass(true, 0)).toBe('tablet')
    expect(detectRemoteDeviceClass(true, Number.NaN)).toBe('tablet')
  })
})
