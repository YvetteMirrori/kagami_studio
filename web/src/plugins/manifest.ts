import { pluginKindLabel } from './kinds'
import { PLUGIN_FORMAT, type PluginType } from './types'

/**
 * 插件清单的公共字段校验。
 *
 * 只查「和种类无关」的部分（format / type / version）；主题的 tokens、语言包的
 * messages 等私有字段由各自的校验函数处理（见 themes/customThemes.ts、
 * i18n/customPacks.ts）。
 *
 * 向后兼容：旧版裸 JSON 没有 format / type，按 format 1 处理（`legacy: true`）。
 * zip 包要求必须有 format 和 type（由调用方按 `source === 'zip'` 判断）。
 */

export interface PluginManifestBase {
  /** 格式版本（当前 1） */
  format: number
  /** manifest.type；旧版裸 JSON 为 null */
  type: PluginType | null
  /** 包自己的版本（可选） */
  version: string | null
  /** 没有 format 也没有 type 的旧版裸 JSON */
  legacy: boolean
}

export type PluginManifestCheck = { ok: true; base: PluginManifestBase } | { ok: false; error: string }

export function checkPluginManifest(
  manifest: Record<string, unknown>,
  expected: PluginType,
): PluginManifestCheck {
  const fmt = manifest.format
  if (fmt !== undefined) {
    if (typeof fmt !== 'number' || !Number.isInteger(fmt) || fmt < 1) {
      return { ok: false, error: 'format 必须是正整数' }
    }
    if (fmt > PLUGIN_FORMAT) {
      return {
        ok: false,
        error: `这个包的格式版本是 ${fmt}，需要更新版本的 Kagami Studio（当前支持 ${PLUGIN_FORMAT}）`,
      }
    }
  }

  const type = manifest.type
  if (type !== undefined) {
    if (typeof type !== 'string') {
      return { ok: false, error: 'type 必须是字符串' }
    }
    if (type !== expected) {
      return {
        ok: false,
        error: `这是「${pluginKindLabel(type)}」，不是「${pluginKindLabel(expected)}」，请使用对应的导入入口`,
      }
    }
  }

  const version = manifest.version
  if (version !== undefined && typeof version !== 'string') {
    return { ok: false, error: 'version 必须是字符串' }
  }

  return {
    ok: true,
    base: {
      format: fmt ?? PLUGIN_FORMAT,
      type: type ?? null,
      version: version ?? null,
      legacy: fmt === undefined && type === undefined,
    },
  }
}
