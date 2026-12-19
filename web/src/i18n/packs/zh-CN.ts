import type { LangPack } from '../index'

/**
 * 简体中文 —— 语言包的**基准**。缺的键一律回落到这里。
 *
 * 加新键时先加在这一份，再补其它语言；没补的会显示中文原文，不会出现空白。
 */
const pack: LangPack = {
  code: 'zh-CN',
  nativeName: '简体中文',
  englishName: 'Simplified Chinese',
  messages: {
    // ---- 菜单栏 ----
    'menu.file': '文件',
    'menu.edit': '编辑',
    'menu.track': '轨道',
    'menu.analyze': '分析',
    'menu.view': '视图',
    'menu.settings': '设置',
    'menu.personalize': '个性化…',
    'menu.about': '关于 Kagami Studio…',

    // ---- 设置：一级菜单 ----
    'settings.title': '设置',
    'settings.cat.appearance': '外观',
  'appearance.theme': '主题',
  'appearance.themeHint': '更换配色，不改变布局。如需添加内置主题，可在 ui/themes/packs/ 中新增一个文件。',
  'appearance.density': '界面密度',
  'appearance.densityHint': '仅调整间距，不改变字号。紧凑模式适合小屏幕或需要显示更多轨道时使用。',
  'appearance.font': '字号',
  'appearance.fontHint': '整体等比缩放，按钮与控件同步调整大小。',
  'appearance.icon': '应用图标',
  'appearance.importTheme': '导入主题包…',
  'appearance.importHint': '选择 .zip 或 .json 包文件，导入后立即生效，无需重启。',
  'appearance.importOk': '已导入「{name}」',
  'appearance.importFail': '导入失败：{reason}',
  'appearance.iconHint': '选择左上角与窗口使用的图标。',
  'settings.cat.language': '语言',
    'settings.cat.keys': '快捷键',
    'settings.cat.pitch': '音高模型',
    'settings.cat.memory': '内存',
    'settings.cat.collab': '多设备协同',
    'settings.cat.test': '测试与日志',

    // ---- 语言 ----
    'lang.title': '界面语言',
    'lang.hint': '切换后立即生效。翻译覆盖菜单、设置与通用按钮；缺少译文时显示中文原文。',
    'lang.import': '导入语言包…',
  'lang.importHint': '选择 .zip 或 .json 包文件，导入后立即生效，无需重启。',
  'lang.importOk': '已导入「{name}」',
  'lang.importFail': '导入失败：{reason}',
  'lang.remove': '删除',
  'lang.customTag': '自定义',
  'lang.packHint': '语言包采用可插拔结构：将新的语言包文件放入 src/i18n/packs/ 后，它会出现在上方列表中。',
    'lang.current': '当前语言',

    // ---- 快捷键 ----
    'keys.title': '快捷键写法',
    'keys.hint': '仅影响菜单与提示中显示的写法，不改变实际按键；两种写法在所有平台均可用。',
    'keys.auto': '自动',
    'keys.autoFollow': '跟随系统',
    'keys.autoOff': '关',
    'keys.current': '当前判断为：{platform}',

    // ---- 音高模型 ----
    'pitch.title': '音高模型',
    'pitch.hint': '选择「识别人声音高线」使用的 CREPE 模型。快速与精确模型的参数量相差 45 倍；可手动指定，默认根据显卡自动选择。',
    'pitch.auto': '自动',
    'pitch.autoHint': '跟随显卡',
    'pitch.tiny': '快速',
    'pitch.tinyHint': '0.49M 参数',
    'pitch.full': '精确',
    'pitch.fullHint': '22.2M 参数',

    // ---- 内存 ----
    'mem.title': '内存墙',
    'mem.hint': '为本程序设置内存上限。超过上限时自动取消正在运行的分轨任务，子进程退出后内存归还系统。仅影响本程序启动的进程，不会影响其它软件。',
    'mem.enable': '启用内存墙',
    'mem.limit': '最大空余内存控制',
    'mem.unset': '未设置',
    'mem.recommend': '用推荐值（{value}）',
    'mem.current': '当前内存',
    'mem.total': '系统总内存',
    'mem.available': '系统空余',
    'mem.self': '本程序占用',
    'mem.children': '（主进程 {self} + {count} 个子进程）',
    'mem.limitRow': '上限',
    'mem.disabled': '未启用',
    'mem.over': '已超过上限，后台将取消分轨任务。',
    'mem.history': '触发记录（{count} 次）',
    'mem.readError': '无法读取后端内存状态（后端未运行，或处于平板连接 PC 的模式）',
    'mem.writeError': '写入设置失败：{error}',
    'mem.scaleMin': '512 MB',
    'mem.scaleMax': '{value}（本机总量）',

    // ---- 测试与日志 ----
    'test.title': '测试与日志',
    'test.mode': '测试模式',
    'test.modeHint': '在后台记录日志与控制台输出，重启应用后记录仍保留。',
    'test.openLog': '查看日志（{count} 条）',

    // ---- 通用 ----
    'common.close': '关闭',
    'common.done': '完成',
    'common.reset': '恢复默认',
      'settings.cat.features': '功能包',
      'features.title': '功能包',
      'features.hint': '功能包为节拍器等界面提供可选功能，安装后立即生效，移除后恢复原状。',
      'features.import': '导入功能包…',
      'features.importHint': '选择 .zip 或 .json 格式的功能包文件（例如 Swing）。',
      'features.importOk': '已安装「{name}」',
      'features.importFail': '安装失败：{reason}',
  },
}

export default pack
