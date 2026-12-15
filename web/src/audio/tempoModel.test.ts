import { describe, expect, it } from 'vitest'

import type { BeatAnalysis } from './tempo'
import { buildTrack } from './tempoModel'

/**
 * 造一个 BeatAnalysis 的辅助。
 * beats 默认是 96 BPM（每拍 0.625 秒）的规整拍点。
 */
function analysis(beats: number[], downbeats: number[] = []): BeatAnalysis {
  return { beats, downbeats, duration: beats[beats.length - 1] ?? 0, device: 'test', elapsed: 0 }
}

function regularBeats(count: number, gap = 0.625, start = 0): number[] {
  return Array.from({ length: count }, (_, i) => start + i * gap)
}

function gaps(beats: number[]): number[] {
  return beats.slice(1).map((t, i) => t - beats[i])
}

describe('buildTrack', () => {
  it('规整拍点（96 BPM）生成的速度轨道平均 96、每拍 0.625 秒', () => {
    const built = buildTrack(analysis(regularBeats(48)), 1, 'test.wav')
    expect(built).not.toBeNull()
    const model = built!
    expect(model.model.kind).toBe('track')
    if (model.model.kind !== 'track') return
    expect(model.model.average).toBeCloseTo(96, 6)
    const g = gaps(model.model.beats)
    for (const x of g) expect(x).toBeCloseTo(0.625, 6)
  })

  it('过滤掉反拍假拍点：开头多出半拍间隔时不会出现 200 BPM 的第一拍', () => {
    // 真实场景：检测器在开头把反拍的踩镲当成了拍点
    //   beats = [0, 0.3125, 0.625, 0.9375(假), 1.25, ...]
    const real = regularBeats(16)
    const withFakes = [0, 0.3125, ...real.slice(1, 4), 0.9375, ...real.slice(4)]
    const built = buildTrack(analysis(withFakes), 1, 'test.wav')
    expect(built).not.toBeNull()
    const model = built!.model
    if (model.kind !== 'track') return

    // 第一拍间隔应当回到正常的一拍，而不是半拍
    const first = model.beats[1] - model.beats[0]
    expect(first).toBeCloseTo(0.625, 6)
    expect(60 / first).toBeCloseTo(96, 6)
    // 所有间隔都在正常范围
    for (const g of gaps(model.beats)) expect(g).toBeGreaterThan(0.5)
    expect(model.average).toBeCloseTo(96, 6)
  })

  it('漏拍时按均分补齐，小节数正确', () => {
    // 第 3 拍丢了（0.625*2 到 0.625*4 之间缺一个）
    const beats = [0, 0.625, 1.875, 2.5, 3.125, 3.75, 4.375, 5.0]
    const built = buildTrack(analysis(beats), 1, 'test.wav')
    expect(built).not.toBeNull()
    const model = built!.model
    if (model.kind !== 'track') return
    // 补回 1.25 之后，间隔都接近 0.625
    for (const g of gaps(model.beats)) expect(g).toBeCloseTo(0.625, 6)
    expect(model.beats).toHaveLength(9)
  })

  it('拍点太少（<4）返回 null', () => {
    expect(buildTrack(analysis([0, 0.625, 1.25]), 1, 'test.wav')).toBeNull()
  })

  it('factor=2 在每两拍中间插一拍，间隔减半', () => {
    const built = buildTrack(analysis(regularBeats(12)), 2, 'test.wav')
    expect(built).not.toBeNull()
    const model = built!.model
    if (model.kind !== 'track') return
    for (const g of gaps(model.beats)) expect(g).toBeCloseTo(0.3125, 6)
  })

  it('factor=0.5 隔一拍取一拍，间隔加倍', () => {
    const built = buildTrack(analysis(regularBeats(12)), 0.5, 'test.wav')
    expect(built).not.toBeNull()
    const model = built!.model
    if (model.kind !== 'track') return
    for (const g of gaps(model.beats)) expect(g).toBeCloseTo(1.25, 6)
  })
})
