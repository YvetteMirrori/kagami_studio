import { registerFeature } from './registry'

/**
 * Swing（功能包）：把每一对细分里的第二步往后推，做出「长-短」的摇摆感。
 * 0 为平直；越大越靠后（1 相当于三连音感）。只有偶数细分（八分 / 十六分）会摇摆。
 */

/** Swing 强度 → 一对里的第二步占整对的比例（0.5 平直 … 0.75 三连音感） */
export function swingRatio(swing: number): number {
  const s = Math.min(1, Math.max(0, swing))
  return 0.5 + 0.25 * s
}

/**
 * 一步在某一拍内的时间位置（0..1 拍）。
 * k 是这一拍里的第几步（0..sub-1），sub 是每拍几步（1 / 2 / 3 / 4）。
 */
export function swingStepOffset(k: number, sub: number, swing = 0): number {
  const base = k / sub
  if (swing <= 0 || sub < 2 || sub % 2 !== 0 || k % 2 === 0) return base
  const pairStart = (Math.floor(k / 2) * 2) / sub
  const pairLen = 2 / sub
  return pairStart + pairLen * swingRatio(swing)
}

registerFeature({
  id: 'swing',
  label: 'Swing',
  params: [
    {
      id: 'amount',
      label: 'Swing',
      hint: 'Swing 比例：越大，每对细分的第二步越靠后；0 为平直',
      min: 0,
      max: 1,
      step: 0.01,
      defaultValue: 0,
      displayScale: 100,
      unit: '%',
      disabled: ({ subdivision }) => subdivision < 2 || subdivision % 2 !== 0,
    },
  ],
  warpStep: (pos, { k, sub, params }) => {
    const amount = params.amount ?? 0
    if (amount <= 0 || sub < 2 || sub % 2 !== 0 || k % 2 === 0) return pos
    return swingStepOffset(k, sub, amount)
  },
})
