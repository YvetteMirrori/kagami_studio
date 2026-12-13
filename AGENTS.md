# AGENTS.md

给 AI 协作者的项目约定。人类读者请见 [README.md](README.md)，构建方式见 README 的
「[本地运行/构建](README.md#run)」，分支定位见「[版本与发布](README.md#versioning)」。

## 项目概览

Kagami Studio —— 人声练习与扒歌工作台。

- `web/` React 19 + TypeScript + Vite 前端
- `server/` FastAPI 后端，四个 AI 模型走 ONNX Runtime（分轨 / 节拍 / 音高 / 和弦）
- `tablet/` Capacitor 安卓壳与原生 Java（DSP 实现需与 Python 逐位对齐）
- `desktop/` Windows / Linux 打包脚本、启动器、自动更新
- `tools/` 测试、诊断与一次性脚本

## README 的章节横幅由脚本生成

`docs/readme/*.svg` 是**生成物**，不是手写文件。

```bash
python tools/make-readme-banners.py           # 生成，写入磁盘
python tools/make-readme-banners.py --check   # 只比对磁盘与数据表，不写
```

规则：

- **不要直接编辑这些 `.svg` 文件** —— 下次生成会被覆盖。
- 改文案、配色或编号：改脚本里的 `SECTIONS`、`SUBS`、`HERO` 三张数据表，再重新生成。
- 改完运行一次 `--check`。不一致说明有人手改过 SVG，或改了数据表但忘了重新生成。
- 三种规格：`Section`（1000×112，章节横幅）、`Sub`（1000×56，章节内小标题条）、
  `Hero`（1000×220，顶部横幅）。
- 排版参数（坐标、字号、字距、字体栈）是全体横幅共用的，改动会影响全部 13 张。
  `main` 上已有的横幅必须能**逐字节复现**（含 CRLF 行尾与属性顺序），否则会变成无意义的 diff：
  动排版参数前先跑 `--check`，确认改动只落到预期的那几张。
- 配色约定：一节一个低饱和色相，背景取同色相的高明度版本，集中定义在脚本的 `Palette` 常量里。
- 这个校验**没有**接进 CI（`.github/workflows/ci.yml`），README 里也没有提 —— 需要手动执行。
