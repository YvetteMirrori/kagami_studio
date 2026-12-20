/**
 * 插件包公共层：读包 + 清单公共字段校验 + 种类目录。
 *
 * 具体的插件种类（主题包、语言包……）在各自目录里：
 *   web/src/ui/themes/   主题包（内置 packs/*.ts + 导入 customThemes.ts）
 *   web/src/i18n/        语言包（内置 packs/*.ts + 导入 customPacks.ts）
 *
 * 添加一种新插件种类的步骤见 README.md。
 */

export { PLUGIN_FORMAT, type PluginPackage, type PluginReadResult, type PluginType } from './types'
export {
  MAX_PACKAGE_BYTES,
  MAX_PACKAGE_FILES,
  MAX_UNPACKED_BYTES,
  PLUGIN_ACCEPT,
  readPluginPackage,
} from './package'
export { checkPluginManifest, type PluginManifestBase, type PluginManifestCheck } from './manifest'
export { pluginKind, pluginKindLabel, pluginKinds, registerPluginKind, type PluginKind } from './kinds'
