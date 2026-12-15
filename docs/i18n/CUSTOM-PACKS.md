# 自定义语言包

界面语言有两种加法，用途不同：

| | 内置语言包 | 导入语言包 |
|---|---|---|
| 位置 | `web/src/i18n/packs/<code>.ts` | 用户选的 JSON 文件 |
| 何时生效 | 重新构建后 | 导入后**立刻**生效，不用重启 |
| 存放 | 打进前端产物 | 浏览器 `localStorage` |
| 适合 | 随版本发布的正式翻译 | 自己加的、试用中的、不想改代码的 |

两条路用同一个数据结构，所以**先按内置格式写好、再导出成 JSON** 是最省事的做法。

---

## 一、导入语言包（不改代码）

「设置 → 语言 → **导入语言包…**」，选一个 **`.zip` 插件包**或 `.json` 文件即可。
导入后会出现在语言列表里，带「自定义」标记；右侧 `✕` 可以删掉。

- **`.zip` 插件包**（推荐）：根目录放 `manifest.json`，内容是清单 + 公共字段
  `"format": 1`、`"type": "lang"`、`"version": "1.0.0"`（版本可选）。zip 里可以带资源文件。
- **`.json`**（旧格式，仍兼容）：就是下面那份清单本身，不需要 `format`/`type`。

通用格式和命名（`kagami-lang-de.zip`）见 [../plugin-package.md](../plugin-package.md)。
用工具生成 zip 包：

```bash
python tools/export-lang-pack.py ja -o kagami-lang-de.zip --code de --native Deutsch --english German --zip
```

### 文件格式（清单内容，JSON 或 zip 里的 manifest.json）

```json
{
  "code": "de",
  "nativeName": "Deutsch",
  "englishName": "German",
  "dir": "ltr",
  "messages": {
    "menu.file": "Datei",
    "menu.edit": "Bearbeiten",
    "settings.title": "Einstellungen",
    "lang.title": "Sprache der Oberfläche"
  },
  "ui": {
    "新建工程": "Neues Projekt",
    "保存": "Speichern",
    "分轨失败": "Stem-Trennung fehlgeschlagen"
  }
}
```

### 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `code` | ✅ | 语言标签，如 `de`、`pt-BR`、`zh-Hant`。**不能与内置语言重名**（`zh-CN`/`en`/`ja`/`ru`/`ar-AE`/`fr`/`ko`/`es`） |
| `nativeName` | ✅ | 这门语言自己的写法，显示在列表里（≤ 40 字） |
| `englishName` | | 英文名，缺省时用 `nativeName` |
| `messages` | ✅ | **键式文案**：菜单栏、设置面板。键名固定，见 `packs/zh-CN.ts` |
| `ui` | | **原文查表**：中文原文 → 译文。界面上绝大部分文案走这里 |
| `dir` | | `ltr` / `rtl`。阿拉伯语、希伯来语填 `rtl`，整个界面会镜像（时间轴除外） |

### `messages` 和 `ui` 有什么区别

- **`messages`**：代码里写成 `t('menu.file')` 的地方，用**键**取文案。缺了会回落到中文，
  再缺会直接把键名显示出来（`menu.file`），所以这个字段必填。
- **`ui`**：代码里直接写中文的地方（`<div>新建工程</div>`），运行时按**中文原文**查表替换。
  缺了就是中文原文，不会报错。

对导入语言包来说，**`ui` 是主力** —— 一个完整的 `ui` 表约 690 条，见
[`to-translate.txt`](to-translate.txt)。`messages` 只有 64 个键（含新加的导入相关文案）。

### 限制与校验

导入时会检查，不合格直接拒绝并说明原因，不会把半成品塞进界面：

- `code` 格式不对、或与内置语言重名 → 拒绝
- `messages` 为空 → 拒绝（否则整个菜单栏会变成键名）
- 任何值不是字符串 → 拒绝
- 单个包 > **512 KB** → 拒绝
- 存不进 `localStorage`（配额满）→ 明确报错，不会静默失败

### 存放与删除

- 存在 `localStorage['kagami.langpacks']`，一个 JSON 数组
- 删除：列表右侧 `✕`；删掉的如果正是当前语言，会自动退回中文
- 清空全部：浏览器开发者工具里 `localStorage.removeItem('kagami.langpacks')`

### 回落规则

缺 `ui` 条目 → 显示中文原文；缺 `messages` 键 → 用中文包的同名键。
所以**可以先导一个只有 20 条译文的包**，其余保持中文，边用边补。

---

## 二、内置语言包（随版本发布）

往 `web/src/i18n/packs/` 放一个 `<code>.ts`：

```ts
import type { LangPack } from '../index'
import ui from '../ui/de'

const pack: LangPack = {
  code: 'de',
  nativeName: 'Deutsch',
  englishName: 'German',
  messages: {
    'menu.file': 'Datei',
    // ……
  },
  ui,
}

export default pack
```

`i18n/index.tsx` 用 `import.meta.glob('./packs/*.ts')` 自动收集，**不用改任何代码**。
译文表放 `i18n/ui/<code>.ts`，由脚本生成（见下）。

---

## 三、翻译流程与工具

现有的 7 种语言都是这样产出的，工具都在 `tools/` 下：

```bash
# 1) 从源码里抽出所有界面文案（字符串字面量 + JSX 文本节点），生成清单
python tools/make-i18n-list.py

# 2) 把清单交给翻译（人或 AI），要求按「编号||译文」回填
#    清单在 docs/i18n/to-translate.txt

# 3) 把回复存成文本，导入成译文表
python tools/import-i18n.py de docs/i18n/de-d.txt

# 4) 校验：键是否与源码完全一致、占位符个数是否对得上
python tools/check-i18n.py de
```

`import-i18n.py` 会**按编号查回中文原文当键**，所以翻译方只需要回编号和译文，
不用抄中文（抄错一个字这条翻译就永远不生效）。

### 从译文表导出成可导入的 JSON

内置语言的译文表是 TS，要变成上面那种 JSON，跑：

```bash
# 导出成可导入的 JSON（也可以顺手换 code / 名字，做一门「方言版」）
python tools/export-lang-pack.py ja -o de.json --code de --native Deutsch --english German
```

导出内容 = `packs/<code>.ts` 的 messages + `ui/<code>.ts` 的 ui，约 65 KB。

---

## 四、给翻译方的规则

完整规则见 [`TRANSLATE.md`](TRANSLATE.md)，关键三条：

1. `{0}` `{1}` 是占位符，**个数必须和原文一致**，位置可调。
2. 专有名词不译：Kagami Studio、Flex、Beat This!、CREPE、WAV、LRC、.kagami。
3. 中文相邻片段会被拼接显示（「速度」+「固定」），译文也要短、能被拼接。

---

## 五、已知限制

- **canvas 里的文字**也走同一张 `ui` 表（`i18n/canvas.ts` 给 `fillText` 打了补丁），
  所以导入包里的 `ui` 同样能翻到编排区的提示文字。
- **RTL 只镜像文字型 UI**：菜单、设置、对话框会翻转，时间轴和走带固定左→右
  （和 Logic / Ableton 一致）。这条是 `daw.css` 里写死的，导入包无法改变。
- 导入的语言包**不参与** `check-i18n.py` 校验（那是给源码里的 `ui/*.ts` 用的）。
- 语言包存在浏览器里，**换浏览器或清缓存就没了** —— 重要的包请留一份 JSON。
