# 自定义主题

界面配色有两种加法，用途不同：

| | 内置主题包 | 导入主题包 |
|---|---|---|
| 位置 | `web/src/ui/themes/packs/<id>.ts` | 用户选的 JSON 文件 |
| 何时生效 | 重新构建后 | 导入后**立刻**生效，不用重启 |
| 存放 | 打进前端产物 | 浏览器 `localStorage`（`kagami.themes`） |
| 适合 | 随版本发布的主题 | 自己调的、试用中的、不想改代码的 |

两条路用同一个数据结构，所以**先按内置格式写好、再用 `tools/export-theme-pack.py`
导出成 JSON** 是最省事的做法。

---

## 一、导入主题包（不改代码）

「设置 → 外观 → **导入主题包…**」，选一个 **`.zip` 插件包**或 `.json` 文件即可。
导入后会出现在主题列表里（在「深色 / 浅色 / 樱花」后面），下面的自定义列表里
带 `✕` 可以删掉。删除当前主题会退回默认深色。

- **`.zip` 插件包**（推荐）：根目录放 `manifest.json`，内容是清单 + 公共字段
  `"format": 1`、`"type": "theme"`、`"version": "1.0.0"`（版本可选）。zip 里可以带资源文件。
- **`.json`**（旧格式，仍兼容）：就是下面那份清单本身，不需要 `format`/`type`。

通用格式和命名（`kagami-theme-sakura.zip`）见 [../plugin-package.md](../plugin-package.md)。
用工具生成 zip 包：

```bash
python tools/export-theme-pack.py sakura -o kagami-theme-sakura.zip --zip
```

### 文件格式（清单内容，JSON 或 zip 里的 manifest.json）

就是 `docs/themes/sakura.json`（由 `tools/export-theme-pack.py sakura` 生成）：

```json
{
  "id": "sakura",
  "label": "樱花",
  "hint": "示例主题：粉紫浅底",
  "dark": false,
  "tokens": {
    "--bg0": "#fdf5f8",
    "--bg1": "#faedf2",
    "--bg2": "#f4e1ea",
    "--bg3": "#eed4e0",
    "--bg4": "#e5c3d3",
    "--line": "#e0c0cd",
    "--line-strong": "#cfa6b7",
    "--text": "#3a2a31",
    "--muted": "#7b6270",
    "--dim": "#a18e98",
    "--accent": "#d2608f",
    "--accent-soft": "rgb(210 96 143 / 0.22)"
  }
}
```

### 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✅ | 主题 id：字母开头，字母 / 数字 / 下划线 / 连字符，≤ 41 字符。**不能与内置重名**（`dark` / `light`）|
| `label` | ✅ | 中文名，会走界面翻译（≤ 40 字）|
| `hint` | | 一两句说明（≤ 200 字）|
| `dark` | ✅ | `true` = 深色系，`false` = 浅色系。决定 `data-theme` 取 `dark` 还是 `light` |
| `tokens` | ✅ | 颜色变量表：`--变量名: 值`，至少给 `--bg1` 和 `--accent` |
| `format` / `type` / `version` | zip 必填 | 插件包公共字段，见 [../plugin-package.md](../plugin-package.md) |

### tokens 写在哪些变量上

主题包**只写和内置不同的那部分变量**。没写的会沿用 `dark` 判定出来的那套底色：

| 变量 | 用途 |
|---|---|
| `--bg0`…`--bg4` | 从最底层到最上层的背景 |
| `--line` / `--line-strong` | 分割线 / 强调分割线 |
| `--text` / `--muted` / `--dim` | 文字三级 |
| `--accent` / `--accent-soft` | 强调色 / 淡强调色（选中态背景）|
| `--cycle` / `--cycle-soft` / `--cycle-ink` | 循环区 |
| `--playhead` / `--flex` | 播放线 / Flex |
| `--cv-*` | canvas 绘制用色（`index.css` 里有一整组）|

完整列表见 `web/src/index.css` 的 `:root` 与 `:root[data-theme='light']`。

### 浅色系的元素级覆盖

深色里写死的一些元素（LCD 屏、循环区高亮等）由 `daw.css`/`styles/overrides.css` 里
`[data-theme='light']` 那批规则负责。自定义主题 `dark: false` 时它们照样生效，
不用在 tokens 里重画。

### 应用图标颜色

浅色系的两版图标（小螃蟹 / K 标）原本是蓝紫色。主题切换时，`themes/index.ts` 会读
当前主题的 `--accent` 色相，减去图标基准色相（蓝紫 ≈ 252°），把差值写进
`--icon-hue` —— 图标用 `filter: hue-rotate(var(--icon-hue))` 跟着主题强调色走。

所以**只要把 `--accent` 设成主题的主色，图标颜色自动对**：

- 内置深 / 浅色：`--accent` 是蓝紫（≈ 252°）→ `--icon-hue` ≈ 0°
- 樱花：`--accent: #d2608f`（≈ 335°）→ 图标转到粉色，不再「紫罗兰配粉」
- 灰 / 黑 / 白图标不受影响（无彩色没有色相）

---

## 二、内置主题包（跟版本走）

`web/src/ui/themes/packs/*.ts`，一个文件一套主题，**编译期**
`import.meta.glob('./packs/*.ts', { eager: true })` 自动收进列表：

```ts
import type { ThemePack } from '../index'

const pack: ThemePack = {
  id: 'ocean',
  label: '海洋',
  hint: '蓝绿深海配色',
  dark: true,
  tokens: {
    '--bg0': '#07121a',
    '--bg1': '#0b1b26',
    '--accent': '#2bb3a3',
  },
}

export default pack
```

`dark` / `light` 两套是特殊的：不写 tokens，配色由 `index.css` 提供（首屏不闪色）。

### 从内置主题起步

```bash
python tools/export-theme-pack.py sakura > ocean.json
# 或者改个 id 再导出
python tools/export-theme-pack.py sakura --id ocean --label 海洋 -o ocean.json
```

然后改颜色、在「设置 → 外观 → 导入主题包…」选这个 JSON 即可。

---

## 三、校验与存储

- 导入时校验：JSON 对象、id 格式、不能与内置重名、label 长度、`dark` 是布尔、
  tokens 非空且变量名以 `--` 开头（值不能含 `;` `{` `}` 换行，长度 ≤ 80）。
- 存 `localStorage['kagami.themes']`，一个 JSON 数组；读的时候也重新校验，
  被手工改坏的条目会被忽略。
- 单包上限 64 KB（一套配色通常 < 1 KB）。
