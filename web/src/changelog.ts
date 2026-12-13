/**
 * 更新日志。
 *
 * 和 desktop/VERSION 一起维护：改版本号时在这里加一条。
 * 版本号本身由 vite.config.ts 从 desktop/VERSION 注入成 __APP_VERSION__，
 * 所以「关于」里显示的版本和这里最新那条必须一致 —— 发版时人工保证，只差两步。
 *
 * 写法约定：
 *   · 描述**用户可观察到的行为**，不写实现细节
 *   · 每条只讲一件事；动宾结构，句末不加句号
 *   · 同类变更放在一起，按 新增 → 改进 → 修复 → 移除 排序
 *   · summary 用名词短语，不用句子
 */

export type ChangeKind = 'new' | 'improve' | 'fix' | 'remove'

export interface Change {
  kind: ChangeKind
  text: string
}

export interface Release {
  version: string
  date: string
  /** 一句话概括，名词短语 */
  summary: string
  changes: Change[]
}

export const KIND_LABEL: Record<ChangeKind, string> = {
  new: '新增',
  improve: '改进',
  fix: '修复',
  remove: '移除',
}

/** 最新的在最前面 */
export const RELEASES: Release[] = [
  {
    version: '0.2.4',
    date: '2026-12-13',
    summary: '歌词注音、原文译文开关、GPU 加速与内存修复',
    changes: [
      { kind: 'new', text: '歌词注音：在汉字后的括号里写假名，会以小字画在字上方' },
      { kind: 'new', text: '歌词显示原文 / 译文 / 注音三个开关，双语歌词可分开显示' },
      { kind: 'new', text: 'GPU 加速：分轨和音高可改走显卡，实测分轨 6.5 倍、音高 7.8 倍' },
      { kind: 'new', text: '请求日志：重接口记录耗时与内存增量，便于排查卡顿' },
      { kind: 'new', text: '内存墙：在「设置」里给本程序设内存上限，超过时自动取消分轨任务' },
      { kind: 'improve', text: '音高识别改分批推理，长歌的内存占用从数 GB 降到几百 MB' },
      { kind: 'improve', text: '分轨改在子进程里跑，结束后内存完整归还系统' },
      { kind: 'improve', text: '深色主题下片段底色按对比度自适应，蓝 / 紫 / 粉不再糊成一片' },
      { kind: 'fix', text: '音轨波形被画成纯蓝色，看不清起伏' },
      { kind: 'fix', text: 'Linux 上走带按钮的图标显示成方块或等宽字体，改用内联图标' },
      { kind: 'fix', text: '打包版无法分轨（内置 Python 找不到模块）' },
    ],
  },
  {
    version: '0.2.3',
    date: '2025-12-09',
    summary: '双图标切换、浅色主题改为蓝紫调',
    changes: [
      { kind: 'new', text: '应用图标两版：K 标与小螃蟹，可在「个性化」中切换' },
      { kind: 'new', text: '平板桌面图标跟随「个性化」中的选择切换，默认小螃蟹' },
      { kind: 'improve', text: '切换桌面图标时，小米 / 红米平板会短暂回到桌面，重新点开即可（系统限制，已在界面说明）' },
      { kind: 'improve', text: '浅色主题的中性灰改为蓝紫色调，与强调色统一' },
      { kind: 'improve', text: '小螃蟹在浅色主题下使用蓝紫色版本，避免浅灰在白底上难辨' },
    ],
  },
  {
    version: '0.2.2',
    date: '2025-12-09',
    summary: '内测标识、许可证全文查看、安卓版本号同步',
    changes: [
      { kind: 'new', text: '许可证查看：在「关于」中直接阅读 AGPL-3.0 全文与第三方组件声明' },
      { kind: 'improve', text: '版本号旁标注发布通道（1.0 之前显示 alpha · 内测）' },
      { kind: 'improve', text: '内测版本在「关于」中显示提示，说明功能与数据格式仍可能变动' },
      { kind: 'fix', text: '安卓包的版本号此前硬编码为 0.1.0-alpha.2，与桌面版不一致' },
    ],
  },
  {
    version: '0.2.1',
    date: '2025-12-09',
    summary: '关于窗口、个性化面板重组、分发合规',
    changes: [
      { kind: 'new', text: '关于窗口：显示版本号与完整更新日志，按版本折叠展示' },
      { kind: 'improve', text: '个性化面板改为分区折叠；快速功能区默认收起，字号、主题、快捷键保持展开' },
      { kind: 'improve', text: '快速功能区标题显示已选数量，无需展开即可确认当前配置' },
      { kind: 'fix', text: '模型文件缺失时于启动阶段报告缺失清单，不再延迟到首次分析时失败' },
      { kind: 'fix', text: '版本号文件含 BOM 时，更新清单中的下载地址会损坏' },
      { kind: 'fix', text: '无 PyTorch 环境下 /api/health 返回 500' },
      { kind: 'new', text: '分发包内附 LICENSE 与 THIRD-PARTY-NOTICES.md' },
    ],
  },
  {
    version: '0.2.0',
    date: '2025-12-09',
    summary: 'Windows 桌面版发布；推理栈迁移至 ONNX Runtime；练习功能补齐',
    changes: [
      { kind: 'new', text: 'Windows 桌面版：解压即用，无需安装 Python 或系统运行库' },
      { kind: 'new', text: '段落标记：标注主歌 / 副歌位置，可在标尺上点击跳转' },
      { kind: 'new', text: '命名循环：保存多条循环区间，并在其间快速切换' },
      { kind: 'new', text: '录音预备拍：开始录音前播放 1~2 小节节拍' },
      { kind: 'new', text: '吸附网格扩展至 1/8、1/16 拍及三连音，共 9 档' },
      { kind: 'improve', text: '分轨、节拍、音高、和弦四类模型迁移至 ONNX Runtime，移除 PyTorch 依赖' },
      { kind: 'improve', text: '安装体积由约 5.0 GB 降至 1.6 GB' },
      { kind: 'improve', text: '分轨结果确定化：相同输入两次运行输出一致' },
      { kind: 'improve', text: '节拍与和弦识别结果与迁移前逐帧一致' },
      { kind: 'improve', text: 'LCD 五个标签对齐至同一基线，不再受字体度量或语言影响' },
      { kind: 'improve', text: '状态栏选段信息移至控件左侧，避免高频操作目标随文字长度位移' },
      { kind: 'improve', text: '吸附控件独立成块，与控制条其余按钮明确区分' },
      { kind: 'improve', text: '控制条底部新增可拖动滚动条，字号放大后可访问溢出内容' },
      { kind: 'improve', text: '全部下拉框改用自绘指示箭头，与界面风格统一' },
      { kind: 'remove', text: '控制条「编辑器」按钮（与下方页签功能重复）' },
    ],
  },
  {
    version: '0.1.0',
    date: '2025-11-01',
    summary: '首个内测版本',
    changes: [
      { kind: 'new', text: '一键扒歌：速度识别、六轨分离、人声音高线生成' },
      { kind: 'new', text: '变调与变速（速度跟随歌曲），节拍器与网格自动对齐' },
      { kind: 'new', text: '和弦识别与调性分析，结果绘制在和弦轨上' },
      { kind: 'new', text: '人声音高线对比：跟唱时实时对照原唱音高' },
      { kind: 'new', text: '歌词导入（LRC / TXT）、边听边打点对齐、导出 LRC' },
      { kind: 'new', text: 'Flex 编辑：瞬变标记微调节奏，可取平均固定一段速度' },
      { kind: 'new', text: '编排区剪辑：剪切、复制、粘贴、重复、切开、波纹删除，撤销与重做' },
      { kind: 'new', text: '调音台：六轨与主输出的电平、声像、静音、独奏、电平表' },
      { kind: 'new', text: '混音导出为 WAV（整曲 / 循环范围）' },
      { kind: 'new', text: '工程保存与自动保存，可存为 .kagami 工程文件' },
      { kind: 'new', text: '深浅两套主题、三档字号、可配置的快速功能区' },
      { kind: 'new', text: 'Android 平板版，推理在本机完成' },
    ],
  },
]

/** 当前版本号（构建时从 desktop/VERSION 注入） */
export const APP_VERSION = __APP_VERSION__
