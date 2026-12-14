# 合并 `feature/ncm-import` 的准备与冲突预案

远程分支实际叫 **`feature/ncm-import`**（不是 `feature-ncmimport`）。

本文记录一次**真实试合并**的结果：在临时 worktree 里把该分支合并到 `desktop-dev`，
解决冲突、装依赖、跑完整构建，验证通过后清理。结论可以直接当合并清单用。

## 该分支做了什么

单个提交 `98ee123`「feat: 导入 NCM 时自动提取或转码为 MP3」，相对 `main`：

| 文件 | 改动 |
|---|---|
| `web/src/audio/ncm.ts` | **新增** 42 行：`decodeNcm()` 解密 `.ncm`，FLAC 用 lamejs 转 320 kbps MP3 |
| `web/src/daw/ops.ts` | `importAudio()` 按扩展名分派到 `decodeNcm`；新增一行状态提示 |
| `web/src/ui/MenuBar.tsx` | 文件选择框 `accept` 加上 `.ncm` |
| `web/package.json` | 新增 `ncmdump-js@0.0.3`、`@breezystack/lamejs@1.2.7` |
| `README.md` | 加两行说明 |

两个依赖在 npm 上都存在、版本与分支一致，`ncmdump-js` 是 MIT。
NCM 解密**全在前端**完成，后端没有任何改动。

## 试合并结果

`git merge-tree` 与实际 worktree 合并都显示：**只有 2 个文件冲突**。

```
Auto-merging README.md
Auto-merging web/src/daw/ops.ts
Auto-merging web/src/ui/MenuBar.tsx
CONFLICT (content): web/package.json
CONFLICT (content): web/package-lock.json
```

其余全部自动合并。合并后的 `MenuBar.tsx` 里，我们的「设置」菜单项与他们的
`.ncm` accept 同时存在；`ops.ts` 里他们的 ncm 分派与我们的音高模型选择也同时存在。

### 冲突为什么发生

两边都在 `dependencies` 的**同一位置**插入条目：

- 我们加了 `@capacitor/core`、`@capacitor/filesystem`
- 他们加了 `@breezystack/lamejs`

`ncmdump-js` 因为在 `fflate` 旁边，没有落进冲突块。

### 解决方式（并集）

```json
  "dependencies": {
    "@breezystack/lamejs": "1.2.7",
    "@capacitor/core": "^7.6.11",
    "@capacitor/filesystem": "^7.1.9",
    "fflate": "0.8.2",
    "ncmdump-js": "0.0.3",
    ...
  }
```

`package-lock.json` **不要手工合并**：取任意一侧，然后在 `web/` 下跑一次
`npm install` 让 npm 重新生成。

## 合并步骤

```bash
git fetch origin feature/ncm-import
git switch desktop-dev

# 1) 合并
git merge origin/feature/ncm-import

# 2) 解决 package.json（按上面的并集，保留双方的条目）

# 3) 让 npm 重新生成本地 lock
cd web && npm install --no-audit --no-fund && cd ..

# 4) 确认没有残留冲突
git diff --name-only --diff-filter=U

# 5) 验证
cd web && npx tsc -b --force && npm run build && cd ..
python tools/check-i18n.py

# 6) 提交
git commit --no-edit
```

## 已验证的事实

试合并后完整跑通：

- `npm install`：新增 52 个包，无报错
- `npm run build`（含 `tsc -b`）：**通过**
- 产物里 `ncm` 与 `lamejs` 都是**独立 chunk**、按需加载：
  ```
  ncm-Cux_wsKD.js       54.15 kB │ gzip: 20.73 kB
  lamejs-DhAjH1Hy.js   162.13 kB │ gzip: 56.90 kB
  ```
  也就是说没用 NCM 的用户不会加载这 216 kB。
- `AudioClip` 已经带 `file: File` 字段（`web/src/audio/clip.ts`），
  该分支的 `const { file } = clip` 无需改动。

## 已做的预留

1. **界面文案已翻好**：NCM 引入的 3 条文案已在 `web/src/i18n/ui/en.ts`
   与 `ui/ja.ts` 里预留（带注释标明合并后启用）：
   - `正在将「{0}」转换为 MP3…`
   - `无法将「{0}」转换为 MP3，请检查 NCM 文件是否完整或换用其他音频格式。`
   - `仅支持单声道和立体声`

   合并后这三条**立刻生效**，不用再走翻译流程。

2. **校验脚本已放行**：`tools/check-i18n.py` 里有 `RESERVED` 集合，
   包含这三条 —— 因为源码里还没有它们，不加入例外的话每次校验都会误报
   「键与源码不一致」。合并后可以把这个集合并删掉（也可以留着，无害）。

3. **待办翻译**：`docs/i18n/to-translate.txt` 末尾追加了 `B122–B124`
   （这三条的俄文）。合并后如需俄文，把这三行发给翻译方即可。

## 合并后还要注意

- README 是自动合并的，但会落在我们「09 本版本功能更新」之外的位置。
  建议合并后把 NCM 说明补进那一节的新增列表。
- 我们给 `importAudio` 之外的分析函数加过 `getPitchModel()`，与他们改的
  `importAudio` 不重叠，试合并无冲突；但**如果以后有人再改 `importAudio`
  的签名，注意它现在多了一个 `input` 参数改名**。
- `.ncm` 的解密与转码都在浏览器里做，桌面版和安卓版都能用，不涉及后端模型。
