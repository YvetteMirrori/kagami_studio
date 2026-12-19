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
      version: '0.2.5',
      date: '2026-12-15',
      summary: '插件包、多语言界面、节拍器与歌词编辑体验',
      changes: [
        { kind: 'new', text: '插件包：主题包、语言包、功能包统一为 .zip 或 JSON 包，带 manifest.json 校验与类型提示' },
        { kind: 'new', text: '功能包：在「设置 → 功能包」中安装后为节拍器增加可选参数，Swing 改由 Swing 功能包提供' },
        { kind: 'new', text: '自定义主题：在「设置 → 外观」中导入主题包，无需重新构建；应用图标色相随主题变化' },
        { kind: 'new', text: '界面密度：新增紧凑 / 常规 / 宽松三档，仅调整间距而不改变字号' },
        { kind: 'new', text: '多语言界面：新增 English、日本語、한국어、Español、Français、Русский、العربية 七种语言' },
        { kind: 'new', text: '自定义语言包：在「设置 → 语言」中导入 JSON 或 .zip 语言包，立即生效且无需重启' },
        { kind: 'new', text: '网易云音乐 .ncm：在浏览器内解密并提取原始 MP3 / FLAC 后导入，不上传文件、不联网，无需安装 ffmpeg' },
        { kind: 'new', text: '外部音频格式：浏览器无法解码的格式（APE、WMA、AIFF、DSD 等）可由本机 ffmpeg 转码后导入' },
        { kind: 'new', text: '节拍器节拍型：一拍一行的网格与拍号行首标记，支持四档重音与预设模板' },
        { kind: 'new', text: '节拍器音量：可在节拍器面板中调节，与调音台的节拍器通道同步' },
        { kind: 'new', text: '输出延迟补偿：支持跟随节拍敲击测量，可切换系统报告值与实测值' },
        { kind: 'new', text: '多设备协同：在「设置 → 多设备协同」开启电脑主机模式，平板通过地址和配对码经主机批准后载入主机工程，并可用远端控制条播放、暂停、定位和开关循环' },
        { kind: 'new', text: '主机计算任务：平板可把工程里的音频或本地的录音/音频文件交给主机执行分轨、节拍、和弦、瞬变、音高任务，查看进度、取消并下载结果文件' },
        { kind: 'new', text: '远程计算节点：主机可在多设备协同中把另一台运行 Kagami 后端的电脑加为计算节点，提交任务时选择执行节点，结果仍进入同一任务列表供平板下载' },
        { kind: 'new', text: '协同邀请二维码：主机在「多设备协同」显示随配对码更新的邀请二维码和邀请链接，平板 App 可扫码连接，浏览器或系统相机扫码可直接打开免安装的远端访客页面' },
        { kind: 'new', text: '附近主机与浏览器访客：平板可搜索同一局域网/热点内开启主机模式的电脑；不安装 App 也能通过浏览器扫码进入只读远端查看与播放控制' },
        { kind: 'new', text: '跨设备模块：下方面板的调音台、Flex、速度、和弦、歌词、音高线、节拍器、段落八个编辑器都可按住页签旁的手柄拖到窗口边缘，移交给另一台已连接设备并继续编辑，也能在远端拖到另一台设备或拖回主机' },
        { kind: 'new', text: '设备布局：主机在「多设备协同」里把设备卡片摆成窗口的实际相对位置，模块拖到哪个边缘就按该方向的相邻设备转移；也可以召回远端模块。首次使用还没手动摆过卡片时，唯一一台其它设备会按拖拽方向自动记住位置' },
        { kind: 'new', text: '远端模块编辑：批准连接的设备默认获得编辑权限，分配给它的模块可直接在远端操作并与主机双向同步；远端副本仍不写入本机自动保存' },
        { kind: 'improve', text: '多设备协同连接：主机自动列出并标注局域网、移动热点与 Tailscale 等虚拟网卡地址，可选用自定义外部地址生成邀请链接；USB 连接时主机启动会自动配置 adb reverse' },
        { kind: 'improve', text: '网易云音乐 .ncm 导入：音频解密按 32 位成组处理，大文件提取速度明显提升' },
        { kind: 'improve', text: '节拍器界面：两列布局与分段选择器，网格、延迟读数改为卡片式呈现' },
        { kind: 'improve', text: '和弦编辑器：工具栏精简为和弦名 / 级数、调性状态与「更多操作」，原调与移调改为点击状态文字展开编辑' },
        { kind: 'improve', text: '和弦谱：小节号放大、当前小节强调、每拍淡竖线、段落标记；播放或跳转时自动滚动并让当前行尽量居中（首尾行贴边）' },
        { kind: 'improve', text: '歌词编辑器：直排列表与时间戳徽标，行尾操作在悬停或选中时显示，原文 / 译文 / 注音改为分段开关' },
        { kind: 'improve', text: '歌词页：播放或跳转到新的一句时自动滚动，让当前句尽量居中（歌曲首尾句贴边）' },
        { kind: 'improve', text: '速度识别：自动纠正 Beat This 的倍频误判（含 6 拍分组、整首半速，后端附带独立速度证据辅助判断）；默认对恒速歌做恒定速度拟合（固定速度），并检查局部速度趋势（持续渐快 / 渐慢或明显分段变化会自动改用跟随拍点），不再把检测抖动显示成逐拍速度变化，可在「速度与拍子 → 速度模式」切到「跟随拍点」保留逐拍速度轨道' },
        { kind: 'improve', text: '速度轨与 BPM 显示更稳：跟随速度轨用 13 拍窗口平滑并剔除孤立毛刺，LCD 显示当前小节的稳健平均 BPM（至少 3 拍时去掉最高 / 最低一拍），减少逐拍抖动' },
        { kind: 'improve', text: '界面文案整体审校：减少口语化表述，统一为书面风格并同步更新各语言译文' },
        { kind: 'improve', text: '段落编辑器字号与其它编辑器统一' },
        { kind: 'fix', text: '含成段半速 / 倍速切换的变速歌被补漏拍抹平，整首误判为恒速（例如 72↔150 BPM 的段落变化）' },
        { kind: 'fix', text: '编排区横向滚动条被底部编辑器页签遮挡，改为放在标尺上方' },
        { kind: 'fix', text: '选区长度为 0 时执行删除或复制，片段后半段会丢失' },
        { kind: 'fix', text: '新建工程尚未设置拍号时，标尺与时间换算出错' },
        { kind: 'fix', text: '时间显示在 59.9996 秒附近会出现「0:60.000」' },
        { kind: 'fix', text: '速度轨开头的异常拍点使首小节速度显示偏快（例如 96 BPM 显示为 200 BPM）' },
        { kind: 'fix', text: '切换语言后部分菜单与按钮提示停留在上一种语言' },
        { kind: 'fix', text: '切回中文后部分按钮提示仍显示阿拉伯语' },
        { kind: 'fix', text: '阿拉伯语界面下时间轴与走带布局整体镜像' },
        { kind: 'fix', text: '英文界面下部分模板文案未翻译，按钮提示残留中文' },
        { kind: 'fix', text: '画布上的空态提示与和弦轨提示不随界面语言翻译' },
        { kind: 'fix', text: '部分相邻文案在英文等语言中拼接时缺少空格' },
        { kind: 'fix', text: '语言包、主题包导入失败的原因提示未翻译' },
        { kind: 'fix', text: '取消声音延迟测量后节拍器仍在播放' },
        { kind: 'fix', text: '手动升降半音后，LCD「调」栏的还原标签字号偏大并被裁切' },
      ],
    },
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
