/** 由 tools/import-i18n.py 生成：language pack。 */
import type { LangPack } from '../index'
import ui from '../ui/ar-AE'

const pack: LangPack = {
  code: 'ar-AE',
  nativeName: 'العربية',
  englishName: 'Arabic',
  // 刻意**不设** dir: 'rtl'。
  //
  // 设了之后 <html dir=rtl>，整个界面跟着镜像：菜单跑到右边、侧栏翻到左边，
  // 走带和轨道的相对位置全变。对宿主软件这种「时间轴固定在左、音量在右」的布局，
  // 镜像之后用户的肌肉记忆全部失效，比不镜像更难用。
  //
  // 阿拉伯文字的**书写方向**不依赖布局方向：浏览器按 Unicode 双向算法在每个
  // 文本段内自行排版，混排的数字和英文也会正确切段。
  // （歌词输入框用 dir="auto"，canvas 里的歌词另有专门测量逻辑。）
  // 真要整体镜像的第三方语言包，仍可在自己的 pack 里写 dir: 'rtl'。
  messages: {
    'common.close': 'إغلاق',
    'common.done': 'تم',
    'common.reset': 'إعادة التعيين إلى الافتراضي',
    'keys.auto': 'تلقائي',
    'keys.autoFollow': 'حسب النظام',
    'keys.autoOff': 'إيقاف',
    'keys.current': 'التحديد الحالي: {platform}',
    'keys.hint': 'يؤثر فقط على العرض في القوائم والتلميحات، لا على الضغطات الفعلية — كلتا الكتابتين تعملان على أي منصة.',
    'keys.title': 'كتابة الاختصارات',
    'lang.current': 'اللغة الحالية',
    'lang.hint': 'يُطبّق فور التبديل. تغطي الترجمة القوائم والإعدادات والأزرار العامة؛ عند غياب ترجمة النصوص والتلميحات يُعرض الأصل الصيني.',
    'lang.import': 'استيراد حزمة لغة…',
    'lang.importHint': 'اختر ملف JSON؛ يصبح متاحاً فور الاستيراد دون إعادة تشغيل.',
    'lang.importOk': 'تم استيراد «{name}»',
    'lang.importFail': 'فشل الاستيراد: {reason}',
    'lang.remove': 'حذف',
    'lang.customTag': 'مخصص',
    'lang.packHint': 'حزم اللغات قابلة للإضافة: ضع ملف حزمة لغة جديد في src/i18n/packs/ ليظهر في القائمة أعلاه.',
    'lang.title': 'لغة الواجهة',
    'mem.available': 'المتاح في النظام',
    'mem.children': '(العملية الرئيسية {self} + {count} عمليات فرعية)',
    'mem.current': 'الذاكرة الحالية',
    'mem.disabled': 'غير مفعّل',
    'mem.enable': 'تفعيل جدار الذاكرة',
    'mem.hint': 'يضع حداً أعلى للذاكرة لهذا البرنامج. عند تجاوزه تُلغى مهمة فصل المسارات الجارية تلقائياً، وبعد خروج العملية الفرعية تُعاد الذاكرة للنظام كاملة. يؤثر فقط على العمليات التي يبدأها البرنامج نفسه ولا يمس برامج أخرى.',
    'mem.history': 'سجل التفعيل ({count} مرة)',
    'mem.limit': 'التحكم في الحد الأقصى للذاكرة الحرة',
    'mem.limitRow': 'الحد',
    'mem.over': 'تم تجاوز الحد، ستُلغى مهمة فصل المسارات في الخلفية.',
    'mem.readError': 'تعذّرت قراءة حالة ذاكرة الخادم الخلفي (الخادم غير مشغّل، أو وضع اتصال الجهاز اللوحي بالحاسوب)',
    'mem.recommend': 'استخدام القيمة الموصى بها ({value})',
    'mem.scaleMax': '{value} (الإجمالي على الجهاز)',
    'mem.scaleMin': '512 ميجابايت',
    'mem.self': 'المستخدم بواسطة البرنامج',
    'mem.title': 'جدار الذاكرة',
    'mem.total': 'إجمالي ذاكرة النظام',
    'mem.unset': 'غير محدد',
    'mem.writeError': 'فشل كتابة الإعداد: {error}',
    'menu.about': 'حول Kagami Studio…',
    'menu.analyze': 'تحليل',
    'menu.edit': 'تحرير',
    'menu.file': 'ملف',
    'menu.personalize': 'تخصيص…',
    'menu.settings': 'إعدادات',
    'menu.track': 'مسار',
    'menu.view': 'عرض',
    'pitch.auto': 'تلقائي',
    'pitch.autoHint': 'حسب GPU',
    'pitch.full': 'دقيق',
    'pitch.fullHint': '22.2M معامل',
    'pitch.hint': 'يؤثر على نموذج CREPE المستخدم في «اكتشاف طبقة صوت الغناء». عدد معاملات السريع والدقيق يختلف 45 مرة؛ سابقاً كان الاختيار تلقائياً حسب وجود GPU، والآن يمكن التحديد يدوياً.',
    'pitch.tiny': 'سريع',
    'pitch.tinyHint': '0.49M معامل',
    'pitch.title': 'نموذج طبقة الصوت',
    'settings.cat.keys': 'اختصارات',
    'settings.cat.appearance': 'المظهر',
    'appearance.theme': 'السمة',
    'appearance.themeHint': 'يغيّر الألوان فقط دون التخطيط. لإضافة سمة جديدة، ضع ملفاً في ui/themes/packs/.',
    'appearance.density': 'كثافة الواجهة',
    'appearance.densityHint': 'يغيّر التباعد فقط دون حجم الخط. الوضع المضغوط مناسب للشاشات الصغيرة أو لعرض مسارات أكثر في آن واحد.',
    'appearance.font': 'حجم الخط',
    'appearance.fontHint': 'يكبّر كل شيء ويصغّره بنسب متساوية، فتتغير الأزرار وعناصر التحكم معه.',
    'appearance.icon': 'أيقونة التطبيق',
    'appearance.iconHint': 'أي أيقونة يستخدمها الركن العلوي الأيسر والنافذة.',
    'settings.cat.language': 'اللغة',
    'settings.cat.memory': 'الذاكرة',
    'settings.cat.pitch': 'نموذج طبقة الصوت',
    'settings.cat.test': 'الاختبار والسجل',
    'settings.title': 'إعدادات',
    'test.mode': 'وضع الاختبار',
    'test.modeHint': 'يسجّل السجل ومخرجات وحدة التحكم في الخلفية؛ تبقى السجلات بعد إعادة تشغيل التطبيق',
    'test.openLog': 'عرض السجل ({count} عنصر)',
    'test.title': 'الاختبار والسجل',
  },
  ui,
}

export default pack
