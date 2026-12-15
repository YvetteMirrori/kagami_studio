import { checkPluginManifest } from '../plugins/manifest'
import { readPluginPackage } from '../plugins/package'
import { featureModule } from './registry'

/**
 * 功能包（plugin package，type=feature）的 manifest 解析与校验。
 *
 * 功能包只声明「启用哪个功能」：manifest.id 必须在应用的功能注册表里
 * （见 registry.ts；目前是 Swing）。代码随应用一起分发，不执行包里的脚本，
 * 所以导入一个功能包不会带来代码执行风险。
 */

/** 已安装的功能包：功能 id + 展示名 + 包版本 */
export interface FeaturePack {
  id: string
  label: string
  version: string | null
}

export type FeaturePackResult = { ok: true; pack: FeaturePack } | { ok: false; error: string }

export function validateFeaturePack(raw: Record<string, unknown>, version: string | null = null): FeaturePackResult {
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (!id) return { ok: false, error: '功能包缺少 id' }
  const mod = featureModule(id)
  if (!mod) return { ok: false, error: `当前版本没有「${id}」这个功能包，可能需要更新 Kagami Studio` }
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : mod.label
  return { ok: true, pack: { id, label, version } }
}

/** 读一个功能包文件（.zip 或 .json）并校验。zip 包必须有 format 和 type。 */
export async function parseFeaturePackFile(file: File): Promise<FeaturePackResult> {
  const read = await readPluginPackage(file)
  if (!read.ok) return { ok: false, error: read.error }
  const base = checkPluginManifest(read.pkg.manifest, 'feature')
  if (!base.ok) return { ok: false, error: base.error }
  if (read.pkg.source === 'zip' && base.base.legacy) {
    return { ok: false, error: 'manifest.json 缺 format 和 type（功能包的 zip 里必须写这两个字段）' }
  }
  return validateFeaturePack(read.pkg.manifest, base.base.version)
}
