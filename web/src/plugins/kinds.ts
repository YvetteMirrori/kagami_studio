import type { PluginType } from './types'

/**
 * 插件包种类目录。
 *
 * 和音频解码器注册表（`audio/decoders.ts`）一样的思路：种类是**注册出来的**，
 * 不是写死的 if-else。现在登记了三种：
 *
 *   theme    主题包   设置 → 外观 → 导入主题包…
 *   lang     语言包   设置 → 语言 → 导入语言包…
 *   feature  功能包   设置 → 功能包 → 导入功能包…（实现在 `features/`）
 *
 * 以后加一种插件（例如音效包、预设包）：
 *   1. 在 `types.ts` 的 `PluginType` 里加上新的 type；
 *   2. 写一个 `xxx/` 模块负责校验 + 导入（照 `themes/customThemes.ts` 的结构）；
 *   3. 在这里（或那个模块加载时）调 `registerPluginKind({ type, label })`；
 *   4. 导入入口用 `readPluginPackage(file)` + `checkPluginManifest(manifest, '你的type')`。
 *
 * 界面文案（label）是中文原文，走现有 DOM 翻译层。
 */

export interface PluginKind {
  /** manifest 里的 `type` 值 */
  type: PluginType
  /** 界面上的叫法：错误提示里会说「这是「主题包」，不是「语言包」」 */
  label: string
}

const registry = new Map<string, PluginKind>()

/** 登记一种插件。返回反注册函数（测试 / 按需卸载用）。 */
export function registerPluginKind(kind: PluginKind): () => void {
  registry.set(kind.type, kind)
  return () => {
    if (registry.get(kind.type) === kind) registry.delete(kind.type)
  }
}

export function pluginKind(type: string): PluginKind | undefined {
  return registry.get(type)
}

export function pluginKinds(): PluginKind[] {
  return [...registry.values()]
}

/** 种类的中文名；没登记过的种类直接显示 type 原文 */
export function pluginKindLabel(type: string): string {
  return registry.get(type)?.label ?? type
}

// 内置三种
registerPluginKind({ type: 'theme', label: '主题包' })
registerPluginKind({ type: 'lang', label: '语言包' })
registerPluginKind({ type: 'feature', label: '功能包' })
