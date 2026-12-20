import type { FeaturePack } from './featurePack'
import { featureModule } from './registry'
import type { FeatureModule } from './types'

/** 第 k 步（共 sub 步）在一拍里的位置（0..1） */
export type StepTiming = (k: number, sub: number) => number

function paramsOf(mod: FeatureModule, stored: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const p of mod.params) {
    const v = stored?.[p.id]
    out[p.id] = typeof v === 'number' && Number.isFinite(v) ? v : p.defaultValue
  }
  return out
}

/**
 * 由已安装的功能包生成“步进时间位置”函数（给引擎排节拍器用）。
 *
 * 只有已安装的功能包才生效；没有任何功能改写步进时返回 null（引擎用平直的 k/sub）。
 * features 是工程里保存的功能参数（doc.features），按功能 id 存。
 */
export function buildStepTiming(
  packs: FeaturePack[],
  features: Record<string, Record<string, number>> | undefined,
): StepTiming | null {
  const active = packs.map((p) => featureModule(p.id)).filter((m): m is FeatureModule => !!m && !!m.warpStep)
  if (active.length === 0) return null
  return (k, sub) => {
    let pos = k / sub
    for (const mod of active) {
      pos = mod.warpStep!(pos, { k, sub, params: paramsOf(mod, features?.[mod.id]) })
    }
    return pos
  }
}
