/**
 * 插件包（plugin package）的公共类型。
 *
 * 一个插件包有两种形态，读出来的结果一样：
 *
 *   · `.zip` —— 新格式。根目录有 `manifest.json`，可以带别的资源文件；
 *   · 单独的 `.json` —— 旧格式（也适合手写）。等于只有清单、没有资源。
 *
 * 清单里和「是什么包」有关的公共字段（见 `manifest.ts`）：
 *
 *   format   格式版本。当前 1。以后加字段导致不兼容就升这个数
 *   type     插件种类：`theme`（主题包）/ `lang`（语言包）…… 见 `kinds.ts`
 *   version  包自己的版本，可选，只用于展示
 *   id       包的标识：主题是 id，语言是 code，功能包是功能 id（各类型的字段名沿用
 *            各自旧格式，不强行统一 —— 已有的 JSON 导入不能失效）
 *
 * 各类型的私有字段（主题的 tokens、语言包的 messages…）由各自的校验函数处理。
 */

/** 当前支持的插件包格式版本 */
export const PLUGIN_FORMAT = 1

/** 插件种类。以后新增种类：在 `kinds.ts` 登记 + 在这里加进联合类型 */
export type PluginType = 'theme' | 'lang' | 'feature' | (string & {})

export interface PluginPackage {
  /** 清单内容（`manifest.json` 或裸 JSON）—— 这里只保证它是一个 JSON 对象，字段由各类型校验 */
  manifest: Record<string, unknown>
  /**
   * 包里除清单以外的文件：相对路径 → 字节。路径已去掉外层目录前缀。
   * 现在内置插件都用不到，留给以后带资源（图标、预览图、音频…）的插件。
   */
  files: Map<string, Uint8Array>
  /** 来源：zip 包还是裸 JSON（用来决定是否强制要求 format/type） */
  source: 'zip' | 'json'
}

export type PluginReadResult = { ok: true; pkg: PluginPackage } | { ok: false; error: string }
