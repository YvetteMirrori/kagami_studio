import type { FeatureModule } from './types'

const registry = new Map<string, FeatureModule>()

/** 登记一个可选功能。返回反注册函数（测试用）。 */
export function registerFeature(feature: FeatureModule): () => void {
  registry.set(feature.id, feature)
  return () => {
    if (registry.get(feature.id) === feature) registry.delete(feature.id)
  }
}

export function featureModule(id: string): FeatureModule | undefined {
  return registry.get(id)
}

export function featureModules(): FeatureModule[] {
  return [...registry.values()]
}
