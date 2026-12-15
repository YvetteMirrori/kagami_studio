import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { parseFeaturePackFile, validateFeaturePack } from './featurePack'
import { swingRatio, swingStepOffset } from './swing'
import { buildStepTiming } from './timing'

const SWING_PACK = { id: 'swing', label: 'Swing', version: null }

function zipFile(manifest: unknown): File {
  const entries: Record<string, Uint8Array> = { 'manifest.json': strToU8(JSON.stringify(manifest)) }
  return new File([zipSync(entries)], 'pack.zip')
}

describe('swing 步进位置', () => {
  it('amount=0 就是 k/sub（平直）', () => {
    expect(swingStepOffset(1, 2, 0)).toBeCloseTo(0.5)
    expect(swingStepOffset(3, 4, 0)).toBeCloseTo(0.75)
  })

  it('只推奇数步，偶数步不动', () => {
    expect(swingStepOffset(0, 2, 1)).toBe(0)
    expect(swingStepOffset(1, 2, 1)).toBeCloseTo(0.75)
    expect(swingStepOffset(0, 4, 1)).toBe(0)
    expect(swingStepOffset(2, 4, 1)).toBeCloseTo(0.5)
    expect(swingStepOffset(1, 4, 1)).toBeCloseTo(0.375)
    expect(swingStepOffset(3, 4, 1)).toBeCloseTo(0.875)
  })

  it('0.5 时是 5/8 比例，在平直和最大之间', () => {
    expect(swingRatio(0.5)).toBeCloseTo(0.625)
    expect(swingStepOffset(1, 2, 0.5)).toBeCloseTo(0.625)
  })

  it('三连音（sub=3）和单细分不摇摆', () => {
    expect(swingStepOffset(1, 3, 1)).toBeCloseTo(1 / 3)
    expect(swingStepOffset(2, 3, 1)).toBeCloseTo(2 / 3)
    expect(swingStepOffset(1, 1, 1)).toBe(1)
  })
})

describe('buildStepTiming', () => {
  it('没装功能包 → null（引擎用平直 k/sub）', () => {
    expect(buildStepTiming([], { swing: { amount: 1 } })).toBeNull()
  })

  it('装了 Swing 但参数没存过 → 用默认值（0，平直）', () => {
    const fn = buildStepTiming([SWING_PACK], {})
    expect(fn).not.toBeNull()
    expect(fn!(1, 2)).toBeCloseTo(0.5)
  })

  it('装了 Swing → 奇数步按 amount 后移', () => {
    const fn = buildStepTiming([SWING_PACK], { swing: { amount: 1 } })
    expect(fn).not.toBeNull()
    expect(fn!(1, 2)).toBeCloseTo(0.75)
    expect(fn!(0, 2)).toBeCloseTo(0)
    expect(fn!(3, 4)).toBeCloseTo(0.875)
  })

  it('参数按功能 id 取，别的功能参数不干扰', () => {
    const fn = buildStepTiming([SWING_PACK], { other: { amount: 1 } })
    expect(fn).not.toBeNull()
    expect(fn!(1, 2)).toBeCloseTo(0.5)
  })
})

describe('功能包 manifest', () => {
  it('swing 功能包：合法', () => {
    const r = validateFeaturePack({ id: 'swing' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pack).toEqual({ id: 'swing', label: 'Swing', version: null })
  })

  it('缺 id / 未知功能 id → 报错', () => {
    expect(validateFeaturePack({}).ok).toBe(false)
    const r = validateFeaturePack({ id: 'not-a-feature' })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('not-a-feature')
  })

  it('zip 功能包：合法（带 format/type）', async () => {
    const r = await parseFeaturePackFile(
      zipFile({ format: 1, type: 'feature', version: '1.2.0', id: 'swing', label: '我的 Swing' }),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pack).toEqual({ id: 'swing', label: '我的 Swing', version: '1.2.0' })
  })

  it('zip 缺 format / type → 报错', async () => {
    const r = await parseFeaturePackFile(zipFile({ id: 'swing' }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('format')
  })

  it('拿主题包来功能包入口导入 → 提示到对应入口', async () => {
    const r = await parseFeaturePackFile(zipFile({ format: 1, type: 'theme', id: 'swing' }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('主题包')
  })

  it('裸 JSON 功能包（带 format/type）也能导入', async () => {
    const r = await parseFeaturePackFile(new File([strToU8(JSON.stringify({ format: 1, type: 'feature', id: 'swing' }))], 'swing.json'))
    expect(r.ok).toBe(true)
  })
})
