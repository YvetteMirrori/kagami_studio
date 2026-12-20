# 前端（React + TypeScript + Vite）

Kagami Studio 的界面层。后端（FastAPI）在仓库根目录的 `server/`。

```bash
npm install
npm run dev      # 开发服务器
npm run build    # 产物到 dist/，tablet/ 打包 APK 时会用到
```

---

## 目录

```
src/
  App.tsx            外壳与布局
  daw/               工程数据、编辑操作、历史（与界面无关）
  audio/             Web Audio、播放引擎、录音
  project/           工程文件读写
  ui/                界面组件
    daw.css          全部样式（单文件，按区域分节）
    index.css        ← 主题变量都在这里（和 daw.css 分开放）
    editors/         下方编辑区里的各个页签
  mascots/           3D 小人舞台（three.js）
```

---

## 主题：两套颜色，一个来源

`src/index.css` 里的 `:root` 是深色，`[data-theme='light']` 覆盖成浅色。
**所有颜色只在这两个块里定义**，组件里不写颜色值。

```css
:root {
  --bg0: #17181b;
  --accent: #8f74ff;
  --flex: #f39a3c;
  /* ... */
}
[data-theme='light'] {
  --bg0: #eef0f3;
  --accent: #6b4ee6;
  --flex: #e8590c;
  /* ... */
}
```

### 字号

根字号由 `--fs` 控制（`:root { font-size: var(--fs) }`），「个性化」里可调三档
（13 / 15 / 18px）。组件里**一律用 `rem`**，这样改字号时整套界面对比缩放。

这也意味着不能写 `font-size: 13px` —— 换成 `0.867rem`（15px 基准下的 13px）。

现成的几档：

| 用途 | 值 |
|---|---|
| 正文 | `1rem` |
| 按钮 / 页签 | `0.867rem` |
| 小节标题 | `0.8rem` |
| 说明文字 / 分组小标题 | `0.733rem` |

> 踩过的坑：页签一度抄了 `0.733rem`（那是「说明文字」的档），结果比旁边所有
> 按钮都小一圈。可点击的控件要跟按钮同档。

---

## canvas 上的颜色

编排区、标尺、速度轨、音高线都是画在 `<canvas>` 上的。canvas 的
`fillStyle` / `strokeStyle` **不认 CSS 变量**，所以这些颜色另有一套 `--cv-*`
变量（也在 `index.css`），绘图代码在每次重画时用 `cssVar()` 主动读：

```ts
import { cssVar } from './theme'

g.fillStyle = cssVar('--cv-chord', '#8f74ff')
```

三条规则：

1. **画布上的颜色一律用 `cssVar` 读，不要写字面量。**
   写死的话切到浅色主题会原样照搬深色主题的颜色 —— 这个坑已经踩过好几次了
   （音高线整块画布、速度曲线的绿、Flex 标记的橙）。
2. **不用自己处理主题切换。** `useCanvas` 已经把 `theme` 放进了依赖数组
   （`ui/canvas.ts`），换主题会自动重画。
3. **3D 小人舞台的配色不在这里。** `mascots/scene.ts` 里那些是美术资源，
   不是界面主题，深浅色下都长一样。

命名：`--cv-*` 通用画布色，`--cv-piano-*` 专给音高线。

---

## 界面约定

- **不要常驻说明文字。** 解释收进角落里的小 `?`（见 `ui/editors/SectionHeading.tsx`，
  文案在 `ui/editors/editorHelp.ts`），点开就地展开。空状态提示可以留，但要短
  —— 内容一出现就消失的那种。
- **不用 `:hover` 做必要功能。** 平板没有悬停，所有 hover 样式都包在
  `@media (hover: hover)` 里。
- **触控目标**别小于 ~26px；拖动类控件记得 `touch-action: none`，否则安卓会
  把拖动当成滚动，事件中途被 cancel。
