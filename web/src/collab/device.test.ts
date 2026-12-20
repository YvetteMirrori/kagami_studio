import { describe, expect, it } from 'vitest'

import { capabilitySummary } from './capabilities'

describe('设备能力摘要', () => {
  it('汇总 PC 主机的 CPU、GPU/CUDA 与后端', () => {
    const text = capabilitySummary({
      compute: { cores: 16, memoryMb: 32768 },
      server: { cuda: true, backend: 'onnx' },
    })
    expect(text).toContain('16 核')
    expect(text).toContain('32 GB 内存')
    expect(text).toContain('CUDA')
    expect(text).toContain('后端 onnx')
  })

  it('汇总平板的触控、麦克风与端侧 ONNX', () => {
    const text = capabilitySummary({
      compute: { cores: 8, memoryMb: 6144 },
      io: { microphone: true, touch: true },
      native: { onnxRuntime: true },
    })
    expect(text).toContain('8 核')
    expect(text).toContain('麦克风')
    expect(text).toContain('触控')
    expect(text).toContain('本机 ONNX 分轨')
  })

  it('空能力返回空串', () => {
    expect(capabilitySummary(undefined)).toBe('')
    expect(capabilitySummary({})).toBe('')
  })
})
