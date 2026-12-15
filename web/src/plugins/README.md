# 插件包公共层

所有「可导入的插件包」共用这里：读文件、解 zip、校验清单里和种类无关的字段。
**具体的插件种类在自己的目录里实现**：

| 种类 `type` | 界面叫法 | 实现 |
|---|---|---|
| `theme` | 主题包 | `ui/themes/`（内置 `packs/*.ts` + 导入 `customThemes.ts`） |
| `lang` | 语言包 | `i18n/`（内置 `packs/*.ts` + 导入 `customPacks.ts`） |
| `feature` | 功能包 | `features/`（功能模块注册表 + 导入 `featurePack.ts` / `store.ts`） |

## 一个插件包长什么样

两种形态，读出来结果一样（`PluginPackage`）：

```
kagami-theme-sakura.zip      ← 新格式：zip，根目录有 manifest.json，可带资源
kagami-lang-de.zip
kagami-feature-swing.zip
──────────────
manifest.json                ← 必须在根目录（或唯一一层目录里）
preview.png / icons/...      ← 可选资源（现在内置插件都没有）
```

```json
{
  "format": 1,
  "type": "theme",
  "version": "1.0.0",
  "id": "sakura",
  "label": "樱花",
  "dark": false,
  "tokens": { "--bg0": "#fdf5f8", "--accent": "#d2608f" }
}
```

- `format`：格式版本，当前 1。遇到更新的号会提示「需要更新版本」
- `type`：种类，必须和导入入口对得上（拿语言包去主题入口导入会提示到对应入口）
- `version`：包版本，可选，只用于展示
- 其余字段是各类型自己的（主题的 `id` / `tokens`；语言包的 `code` / `messages` / `ui`）
- **旧版裸 JSON**（没有 `format` / `type`）仍能导入：按格式 1、由入口决定种类
- zip 包**必须**写 `format` 和 `type`

文件名只是给人看的习惯（`kagami-<type>-<id>.zip`），**不参与判定**。

## 接口

```ts
import {
  readPluginPackage,     // File → { manifest, files, source } | { error }
  checkPluginManifest,   // 校验 format / type / version
  registerPluginKind,    // 登记种类名（错误提示里用）
} from '../plugins'
```

- `readPluginPackage(file)`：读 zip 或 JSON。限 4 MB 原包 / 2 MB 解压后 / 256 个文件
  （读 zip 目录时按原始大小拦，防 zip 炸弹）；自动忽略 `__MACOSX/`、`.DS_Store`
- `checkPluginManifest(manifest, 'theme')`：返回 `{ ok, base: { format, type, version, legacy } }`；
  旧版裸 JSON 的 `legacy` 为 `true`
- `registerPluginKind({ type, label })`：内置三种（theme / lang / feature）已在 `kinds.ts` 注册

## 加一种新插件种类

1. `types.ts` 的 `PluginType` 加上新 type
2. 建一个目录（照 `ui/themes/`）实现：`validateXxx(manifest, builtinIds)` + `parseXxxFile(file, …)`
   —— 后者调 `readPluginPackage(file)` 和 `checkPluginManifest(manifest, '你的type')`，
   缺 `format`/`type` 的 zip 要拒掉（裸 JSON 保留兼容）
3. 在 `kinds.ts` 里 `registerPluginKind({ type: 'xxx', label: 'XX包' })`（或在你模块加载时注册）
4. 界面按自己的存储方式保存（主题存 `kagami.themes`、语言存 `kagami.langpacks`），
   导入入口的 accept（`PLUGIN_ACCEPT`）共用 `.zip,.json,application/zip,application/json`
