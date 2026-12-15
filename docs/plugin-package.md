# 插件包格式

Kagami Studio 的语言包、主题包、功能包都可以作为「插件包」导入（设置里对应的「导入…」按钮）。
插件包是 **ZIP 文件**，根目录放一个 `manifest.json`，其余是可选资源。

旧版的**单个 JSON 文件**仍然能导入（等于只有清单、没有资源），不需要改造已有文件。

## 文件结构

```
kagami-theme-sakura.zip
├── manifest.json       必需的清单（也可以放在唯一一层目录里）
└── ...                 可选的资源文件（现在内置插件都没有用）
```

- 文件名只是给人看的习惯，**不参与判定**。推荐 `kagami-<type>-<id>.zip`
  （如 `kagami-theme-sakura.zip`、`kagami-lang-de.zip`）
- `manifest.json` 必须在包的根目录；Windows 的「发送到 → 压缩文件夹」会多包一层
  同名目录，这种也能读
- `__MACOSX/`、`.DS_Store`、`Thumbs.db`、`desktop.ini` 自动忽略
- 限制：包文件 ≤ 4 MB，解压后总大小 ≤ 2 MB，文件数 ≤ 256

## manifest.json 的公共字段

| 字段 | 必填（zip） | 说明 |
|---|---|---|
| `format` | ✅ | 格式版本，当前 `1`。以后不兼容地加字段会升这个数；遇到更高版本会提示需要更新 |
| `type` | ✅ | 插件种类：`theme`（主题包）/ `lang`（语言包）。必须和导入入口对得上，否则提示到对应入口 |
| `version` | | 包自己的版本，可选（字符串），只用于展示 |

**旧版裸 JSON** 不需要 `format` / `type`（它们不存在时按 format 1 处理，种类由导入入口决定）。
zip 包必须写这两个字段。

其余字段是各类型自己的：

## 主题包（`"type": "theme"`）

```json
{
  "format": 1,
  "type": "theme",
  "version": "1.0.0",
  "id": "ocean",
  "label": "海洋",
  "hint": "蓝绿深海配色",
  "dark": true,
  "tokens": { "--bg1": "#0b1b26", "--accent": "#2bb3a3" }
}
```

字段说明见 [themes/CUSTOM-THEMES.md](themes/CUSTOM-THEMES.md)。

## 语言包（`"type": "lang"`）

```json
{
  "format": 1,
  "type": "lang",
  "version": "1.0.0",
  "code": "de",
  "nativeName": "Deutsch",
  "englishName": "German",
  "dir": "ltr",
  "messages": { "menu.file": "Datei" },
  "ui": { "保存": "Speichern" }
}
```

字段说明见 [i18n/CUSTOM-PACKS.md](i18n/CUSTOM-PACKS.md)。

## 功能包（`"type": "feature"`）

功能包**只启用应用内置的可选功能**（例如 Swing），不携带可执行代码 —— 导入时只校验 `id`。

```json
{
  "format": 1,
  "type": "feature",
  "version": "1.0.0",
  "id": "swing",
  "label": "Swing"
}
```

- `id`：要启用的功能，必须是当前版本认识的功能 id（目前：`swing`）
- `label`：可选，设置页列表里显示的名字
- 设置 → 功能包里导入 / 删除；安装后功能立即可用（Swing 会出现在节拍器的「更多设置」里），删除后立即恢复
- 示例文件：[features/swing.json](features/swing.json)、[features/kagami-feature-swing.zip](features/kagami-feature-swing.zip)

## 怎么做插件包

用导出工具把内置的打包成插件包，改一改就是自己的：

```bash
# 主题包
python tools/export-theme-pack.py sakura -o kagami-theme-sakura.zip --zip
python tools/export-theme-pack.py sakura --id ocean --label 海洋 -o kagami-theme-ocean.zip --zip

# 语言包
python tools/export-lang-pack.py ja -o de.zip --code de --native Deutsch --english German --zip

# 功能包
python tools/export-feature-pack.py swing -o kagami-feature-swing.zip --zip
```

`--zip` 会写一个 ZIP，里面只有 `manifest.json`（带 `format` / `type` / `version`）。
要加资源文件自己往 zip 里放就行 —— 目前内置插件都还不读资源文件。

不想用工具也可以手写：一个 `manifest.json` 放进 zip，或者直接存成单个 `.json` 导入。
