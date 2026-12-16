import { describe, expect, it } from 'vitest'

import type { BeatAnalysis } from './tempo'
import { buildTempo, buildTrack, fitConstantTempo, suggestTempoFactor, suggestTempoMode, tempoTrend } from './tempoModel'
import atamanAcoustic from './__fixtures__/ataman-acoustic.json'
import belayaKoshka from './__fixtures__/belaya-koshka.json'
import beryozy from './__fixtures__/beryozy.json'
import bohemianRhapsody from './__fixtures__/bohemian-rhapsody.json'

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

describe('自动倍频校正与拍间隔平滑', () => {
  it('约 230 的八分脉冲（混有一批 2 倍间隔）默认建议 ÷2', () => {
    // 模拟 Beat This 在这首约 118 BPM 的歌上：大多数拍隔 0.26 秒（八分脉冲），
    // 每 5 拍左右又冒出一个 0.52 秒（回到四分拍）
    const beats: number[] = []
    let t = 0
    for (let i = 0; i < 48; i++) {
      beats.push(t)
      t += i % 5 === 4 ? 0.52 : 0.26
    }
    expect(suggestTempoFactor(analysis(beats))).toBe(0.5)
  })

  it('真正的高速歌曲间隔规整时保持原速', () => {
    expect(suggestTempoFactor(analysis(regularBeats(48, 0.26)))).toBe(1) // 约 230 BPM，但没有成批的 2 倍间隔
    expect(suggestTempoFactor(analysis(regularBeats(48, 0.625)))).toBe(1) // 96 BPM
  })

  it('半拍脉冲按 ÷2 应用后得到 3/4 与约 115 BPM', () => {
    const rawBeats = regularBeats(54, 0.26)
    const downbeats = Array.from({ length: 9 }, (_, i) => i * 1.56) // 每 6 个原始脉冲一个小节首拍
    const built = buildTrack(analysis(rawBeats, downbeats), 0.5, 'test.wav')
    expect(built).not.toBeNull()
    expect(built!.beatsPerBar).toBe(3)
    const model = built!.model
    if (model.kind !== 'track') return
    expect(model.average).toBeCloseTo(60 / 0.52, 4)
    for (const g of gaps(model.beats)) expect(g).toBeCloseTo(0.52, 6)
  })

  it('拍间隔抖动会被平滑，不会逐拍横跳', () => {
    const beats = [0]
    for (let i = 0; i < 40; i++) beats.push(beats[beats.length - 1] + (i % 2 === 0 ? 0.52 : 0.48))
    const rawBpm = gaps(beats).map((g) => 60 / g)
    const built = buildTrack(analysis(beats), 1, 'test.wav')
    expect(built).not.toBeNull()
    const model = built!.model
    if (model.kind !== 'track') return
    // 原始数据里每拍 BPM 在 115 和 125 之间跳（跨度约 9.6）；平滑后应接近 120
    expect(Math.max(...rawBpm) - Math.min(...rawBpm)).toBeGreaterThan(8)
    const bpm = gaps(model.beats).map((g) => 60 / g)
    expect(Math.max(...bpm) - Math.min(...bpm)).toBeLessThan(4)
    expect(model.average).toBeCloseTo(120, 3)
    // 首拍和末拍不动
    expect(model.beats[0]).toBeCloseTo(beats[0], 9)
    expect(model.beats[model.beats.length - 1]).toBeCloseTo(beats[beats.length - 1], 9)
  })
})

describe('恒速拟合与模式判断', () => {
  it('恒速歌（带抖动和局部误检拍点）拟合出稳定 BPM，并判为恒速', () => {
    const period = 0.51
    const start = 1.2
    // 每拍 ±12ms 抖动（相当于 50fps 量化）；再让中间 5 拍整体晚报 0.2 秒
    const beats = Array.from({ length: 80 }, (_, i) => start + i * period + (i % 2 ? 0.012 : -0.012))
    for (let i = 40; i <= 44; i++) beats[i] += 0.2
    const a = analysis(beats)
    const fit = fitConstantTempo(a, 1, 4)
    expect(fit).not.toBeNull()
    expect(fit!.bpm).toBeCloseTo(60 / period, 0)
    expect(fit!.offset).toBeCloseTo(beats[0], 9)
    expect(fit!.inlierRatio).toBeGreaterThanOrEqual(0.85)
    expect(suggestTempoMode(a, 1)).toBe('constant')
  })

  it('渐快歌曲判为跟随拍点', () => {
    const beats = [0]
    for (let i = 0; i < 80; i++) {
      beats.push(beats[beats.length - 1] + (0.62 - (0.16 * i) / 79))
    }
    expect(suggestTempoMode(analysis(beats), 1)).toBe('follow')
  })

  it('中途整体变速判为跟随拍点', () => {
    const beats = [0]
    for (let i = 0; i < 60; i++) beats.push(beats[beats.length - 1] + (i < 30 ? 0.6 : 0.48))
    expect(suggestTempoMode(analysis(beats), 1)).toBe('follow')
  })

  it('自动恒速：96 BPM 4/4 歌生成 fixed 模型（BPM、offset、拍号、恒速）', () => {
    const rawBeats = regularBeats(48, 0.625)
    const downbeats = Array.from({ length: 12 }, (_, i) => i * 2.5)
    const built = buildTempo(analysis(rawBeats, downbeats), 1, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('constant')
    expect(built!.beatsPerBar).toBe(4)
    expect(built!.model.kind).toBe('fixed')
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(96, 6)
    expect(built!.model.offset).toBeCloseTo(0, 9)
  })

  it('半拍脉冲按 ÷2 后自动判为恒速 3/4（BPM 约 115）', () => {
    const rawBeats = regularBeats(54, 0.26)
    const downbeats = Array.from({ length: 9 }, (_, i) => i * 1.56)
    const built = buildTempo(analysis(rawBeats, downbeats), 0.5, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('constant')
    expect(built!.beatsPerBar).toBe(3)
    expect(built!.model.kind).toBe('fixed')
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(60 / 0.52, 4)
    expect(built!.model.offset).toBeCloseTo(0, 9)
  })

  it('可以手动选跟随拍点，得到 speed track', () => {
    const rawBeats = regularBeats(48, 0.625)
    const built = buildTempo(analysis(rawBeats), 1, 'test.wav', { beatUnit: 4, mode: 'follow' })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('follow')
    expect(built!.model.kind).toBe('track')
    if (built!.model.kind !== 'track') return
    expect(built!.model.average).toBeCloseTo(96, 6)
  })
})

describe('更多速度识别场景（多首真实歌曲回归）', () => {
  it('6 拍分组 + 约 176 BPM：干净八分脉冲按 ÷2 得到 3/4 与约 88 BPM', () => {
    const rawBeats = regularBeats(60, 0.34) // 约 176.5 BPM 的八分脉冲
    const downbeats = Array.from({ length: 9 }, (_, i) => i * 6 * 0.34) // 每 6 个脉冲一个强拍
    const a = analysis(rawBeats, downbeats)
    expect(suggestTempoFactor(a)).toBe(0.5)
    const built = buildTempo(a, 0.5, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('constant')
    expect(built!.beatsPerBar).toBe(3)
    expect(built!.model.kind).toBe('fixed')
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(60 / 0.68, 2)
  })

  it('4 拍分组的真正高速歌（约 185 BPM）保持原速，不误判成 ÷2', () => {
    const gap = 60 / 184.923
    const rawBeats = regularBeats(100, gap)
    const downbeats = Array.from({ length: 20 }, (_, i) => i * 4 * gap)
    const a = analysis(rawBeats, downbeats)
    expect(suggestTempoFactor(a)).toBe(1)
    const built = buildTempo(a, 1, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('constant')
    expect(built!.beatsPerBar).toBe(4)
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(184.923, 2)
  })
})

describe('独立速度证据与半速误判', () => {
  const evidence = (bpm: number, votes: number, votesDouble: number, votesHalf = 0) => ({
    bpm,
    votes,
    votesDouble,
    votesHalf,
  })

  it('4/4 约 80 BPM 且独立证据强烈指向两倍速：自动 ×2 得到 160 BPM / 4/4', () => {
    const gap = 0.75
    const rawBeats = regularBeats(48, gap)
    const downbeats = Array.from({ length: 12 }, (_, i) => i * 4 * gap)
    const a = { ...analysis(rawBeats, downbeats), tempoEvidence: evidence(80, 100, 900) }
    expect(suggestTempoFactor(a)).toBe(2)
    const built = buildTempo(a, 2, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('constant')
    expect(built!.model.kind).toBe('fixed')
    expect(built!.beatsPerBar).toBe(4)
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(160, 6)
  })

  it('2/4 约 72 BPM 且独立证据强烈指向两倍速：自动 ×2 得到 144 BPM / 4/4', () => {
    const gap = 60 / 72
    const rawBeats = regularBeats(60, gap)
    const downbeats = Array.from({ length: 20 }, (_, i) => i * 2 * gap)
    const a = { ...analysis(rawBeats, downbeats), tempoEvidence: evidence(72, 60, 600) }
    expect(suggestTempoFactor(a)).toBe(2)
    const built = buildTempo(a, 2, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('constant')
    expect(built!.beatsPerBar).toBe(4)
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(144, 6)
  })

  it('2/4 约 81 BPM 的进行曲不自动 ×2（如实测《Конь》），保留 2/4 原速', () => {
    const gap = 60 / 81
    const rawBeats = regularBeats(60, gap)
    const downbeats = Array.from({ length: 20 }, (_, i) => i * 2 * gap)
    const a = { ...analysis(rawBeats, downbeats), tempoEvidence: evidence(81, 100, 1000) }
    expect(suggestTempoFactor(a)).toBe(1)
    const built = buildTempo(a, 1, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('constant')
    expect(built!.beatsPerBar).toBe(2)
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(81, 6)
  })

  it('4/4 慢歌的独立证据不占优时保持原速（如实测《Ты неси меня река》约 74 BPM）', () => {
    const gap = 60 / 74
    const rawBeats = regularBeats(48, gap)
    const downbeats = Array.from({ length: 12 }, (_, i) => i * 4 * gap)
    const a = { ...analysis(rawBeats, downbeats), tempoEvidence: evidence(74, 300, 400) }
    expect(suggestTempoFactor(a)).toBe(1)
    const built = buildTempo(a, 1, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.beatsPerBar).toBe(4)
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(74, 6)
  })

  it('没有独立速度证据的旧分析结果只是没有半速辅助，不会影响既有倍频规则', () => {
    const rawBeats = regularBeats(54, 0.26)
    const downbeats = Array.from({ length: 9 }, (_, i) => i * 1.56)
    const old = analysis(rawBeats, downbeats)
    expect(suggestTempoFactor(old)).toBe(0.5)
  })
})

describe('拍号分组修正', () => {
  it('1 拍与 2 拍分组计数接近时按 2/4 处理（现场版《Конь》的 1/4 修正）', () => {
    const gap = 60 / 76
    const rawBeats = regularBeats(36, gap)
    // downbeat 间隔在 1 拍与 2 拍之间交替：1 拍略多，但 2 拍达到 80% 以上
    const downbeatIdx = [0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 18, 19, 21, 22, 24, 25, 27, 28, 30, 31, 33]
    const downbeats = downbeatIdx.map((i) => rawBeats[i])
    const built = buildTempo(analysis(rawBeats, downbeats), 1, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.beatsPerBar).toBe(2)
    expect(built!.mode).toBe('constant')
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(76, 6)
  })
})

describe('局部速度趋势（渐变/分段变速）', () => {
  it('整首渐快但仍全部落在 ±12% 恒速容差内：趋势检测判为跟随拍点', () => {
    const beats = [0]
    for (let i = 0; i < 200; i++) beats.push(beats[beats.length - 1] + (0.54 - (0.06 * i) / 199))
    const a = analysis(beats)
    // 每个拍间隔都在中位间隔 ±12% 内：只看恒速拟合的 inlier 覆盖率会误判成恒速
    expect(fitConstantTempo(a, 1, 4)!.inlierRatio).toBeGreaterThanOrEqual(0.85)
    const trend = tempoTrend(a, 1)
    expect(trend).not.toBeNull()
    expect(trend!.windows).toBeGreaterThanOrEqual(3)
    expect(trend!.spread).toBeGreaterThan(0.05)
    expect(trend!.slope).toBeGreaterThan(0.04)
    expect(suggestTempoMode(a, 1)).toBe('follow')
    const built = buildTempo(a, 1, 'test.wav', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('follow')
    expect(built!.model.kind).toBe('track')
  })

  it('长一点的恒速歌带轻微局部波动：仍在恒速范围，不误判成变速', () => {
    const beats = [0]
    let t = 0
    for (let i = 0; i < 160; i++) {
      // 约 120 BPM，局部 ±1.5% 的轻微抖动（像演奏中的自然呼吸，但不足以算变速）
      t += 0.5 * (1 + 0.015 * Math.sin(i * 0.35))
      beats.push(t)
    }
    const a = analysis(beats)
    expect(suggestTempoMode(a, 1)).toBe('constant')
    const trend = tempoTrend(a, 1)
    expect(trend).not.toBeNull()
    expect(trend!.spread).toBeLessThan(0.05)
  })

})

describe('真实歌曲变速回归（拍点夹具）', () => {
  it('Атаман (Acoustic Version)：约 91→103 BPM 的渐快判为跟随拍点', () => {
    const a = atamanAcoustic as BeatAnalysis
    expect(suggestTempoFactor(a)).toBe(1)
    const trend = tempoTrend(a, 1)
    expect(trend).not.toBeNull()
    expect(trend!.spread).toBeGreaterThanOrEqual(0.05)
    expect(trend!.slope).toBeGreaterThanOrEqual(0.04)
    expect(suggestTempoMode(a, 1)).toBe('follow')
    const built = buildTempo(a, 1, 'ataman-acoustic', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('follow')
    expect(built!.model.kind).toBe('track')
    expect(built!.beatsPerBar).toBe(4)
  })

  it('Белая кошка：约 152→172 BPM 的分段变化判为跟随拍点', () => {
    const a = belayaKoshka as BeatAnalysis
    expect(suggestTempoFactor(a)).toBe(1)
    const trend = tempoTrend(a, 1)
    expect(trend).not.toBeNull()
    expect(trend!.spread).toBeGreaterThanOrEqual(0.05)
    expect(trend!.slope).toBeGreaterThanOrEqual(0.04)
    expect(suggestTempoMode(a, 1)).toBe('follow')
    const built = buildTempo(a, 1, 'belaya-koshka', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('follow')
    expect(built!.model.kind).toBe('track')
  })

  it('Берёзы - Lube：局部误检造成约 6.5% 的局部跨度但没有趋势，仍判恒速', () => {
    const a = beryozy as BeatAnalysis
    expect(suggestTempoFactor(a)).toBe(0.5)
    const trend = tempoTrend(a, 0.5)
    expect(trend).not.toBeNull()
    expect(trend!.spread).toBeLessThan(0.08)
    expect(Math.abs(trend!.slope)).toBeLessThan(0.04)
    expect(suggestTempoMode(a, 0.5)).toBe('constant')
    const built = buildTempo(a, 0.5, 'beryozy', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('constant')
    expect(built!.model.kind).toBe('fixed')
    if (built!.model.kind !== 'fixed') return
    expect(built!.model.bpm).toBeCloseTo(118.03, 1)
    expect(built!.beatsPerBar).toBe(3)
  })
})

describe('成段半速 / 倍速切换与补漏拍', () => {
  it('成段的半速拍不会被当成漏拍补成两拍', () => {
    const beats = [0]
    let t = 0
    // 96 BPM 快段 → 60 BPM 慢段 → 96 BPM 快段
    for (let i = 0; i < 48; i++) { t += 0.5; beats.push(t) }
    for (let i = 0; i < 24; i++) { t += 1; beats.push(t) }
    for (let i = 0; i < 48; i++) { t += 0.5; beats.push(t) }
    // 慢段的小节首拍也按 4/4 落拍，所以小节间距跟着拍间隔一起翻倍
    const downbeats = beats.filter((_, i) => i % 4 === 0)
    const a = analysis(beats, downbeats)
    expect(suggestTempoMode(a, 1)).toBe('follow')
    const built = buildTrack(a, 1, 'test.wav')
    expect(built).not.toBeNull()
    if (!built || built.model.kind !== 'track') return
    // 旧逻辑会拿全曲中位数 0.5s 判断，把慢段每个 1s 拍间隔都补成两拍；
    // 修好后小节首拍间距确认这是真慢段，不补拍，拍点数量不变。
    expect(built.model.beats).toHaveLength(beats.length)
  })

  it('Queen - Bohemian Rhapsody：慢段约 70 BPM、快段约 150 BPM 的段落切换判为跟随拍点', () => {
    const a = bohemianRhapsody as BeatAnalysis
    expect(suggestTempoFactor(a)).toBe(1)
    expect(suggestTempoMode(a, 1)).toBe('follow')
    const built = buildTempo(a, 1, 'bohemian-rhapsody', { beatUnit: 4 })
    expect(built).not.toBeNull()
    expect(built!.mode).toBe('follow')
    expect(built!.model.kind).toBe('track')
    expect(built!.beatsPerBar).toBe(4)
    if (built!.model.kind !== 'track') return
    const model = built!.model
    expect(model.average).toBeCloseTo(105.8, 0)
    const localBpm = (from: number, to: number) => {
      const gs: number[] = []
      for (let i = 0; i < model.beats.length - 1; i++) {
        const mid = (model.beats[i] + model.beats[i + 1]) / 2
        if (mid >= from && mid < to) gs.push(model.beats[i + 1] - model.beats[i])
      }
      gs.sort((x, y) => x - y)
      return 60 / gs[gs.length >> 1]
    }
    expect(localBpm(20, 60)).toBeLessThan(80)
    expect(localBpm(190, 220)).toBeGreaterThan(130)
  })
})
