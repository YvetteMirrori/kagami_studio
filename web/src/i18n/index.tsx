import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

import { loadCustomPacks, parsePackText, saveCustomPacks } from './customPacks'

/**
 * 界面语言。
 *
 * 语言包有两种来源：
 *   1. 内置：`i18n/packs/*.ts`，编译期用 import.meta.glob 收进来。
 *      加一门语言要重新构建，但首屏没有额外请求。
 *   2. 导入：用户在「设置 → 语言 → 导入语言包」选一个 JSON 文件，
 *      存在 localStorage 里，立刻可用（见 i18n/customPacks.ts）。
 *
 * 语言包需要 `code` / `nativeName` / `englishName` / `messages` 四项，
 * 缺键会自动回落到中文，所以可以增量翻译。
 */

export interface LangPack {
  /** BCP 47 标签，同时用作文件名（zh-CN / en / ja / ru） */
  code: string
  /** 这门语言自己的写法，显示在语言列表里 */
  nativeName: string
  /** 英文名，给没翻译的语言列表兜底 */
  englishName: string
  /** 键值表。缺的键回落到 zh-CN，再缺就显示键本身 */
  messages: Record<string, string>
  /** 中文原文 → 译文。DOM 层按页面上的原文查表替换，见 i18n/dom.tsx */
  ui?: Record<string, string>
  /** 书写方向。阿拉伯语等从右往左的语言填 rtl，省略即 ltr */
  dir?: 'ltr' | 'rtl'
}

const modules = import.meta.glob<{ default: LangPack }>('./packs/*.ts', { eager: true })

/** 内置语言包，中文排第一其余按 code 排序。 */
const BUILTIN: LangPack[] = Object.values(modules)
  .map((m) => m.default)
  .filter((p): p is LangPack => !!p && typeof p.code === 'string' && !!p.messages)
  .sort((a, b) => (a.code === 'zh-CN' ? -1 : b.code === 'zh-CN' ? 1 : a.code.localeCompare(b.code)))

const BUILTIN_CODES = BUILTIN.map((p) => p.code)

const FALLBACK = 'zh-CN'
const STORAGE_KEY = 'kagami.lang'

function sortPacks(list: LangPack[]): LangPack[] {
  return [...list].sort((a, b) =>
    a.code === 'zh-CN' ? -1 : b.code === 'zh-CN' ? 1 : a.code.localeCompare(b.code),
  )
}

function detect(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && (BUILTIN_CODES.includes(saved) || loadCustomPacks().some((p) => p.code === saved))) {
      return saved
    }
  } catch {
    /* 隐私模式读不到，往下走默认 */
  }
  // 不按浏览器语言自动切：正文目前只有中文，跟着系统语言切会把菜单栏变成英文、
  // 正文仍是中文，两种语言混在一起反而更难看。默认中文，用户自己去设置里选。
  return FALLBACK
}

function format(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`))
}

export interface ImportResult {
  ok: boolean
  /** 成功时是新语言包的名字，失败时是原因 */
  message: string
}

interface Ctx {
  lang: string
  packs: LangPack[]
  /** 哪些 code 是用户导入的（设置里据此显示「删除」） */
  customCodes: string[]
  setLang: (code: string) => void
  t: (key: string, vars?: Record<string, string | number>) => string
  importPack: (text: string) => ImportResult
  removePack: (code: string) => void
}

const I18nCtx = createContext<Ctx | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<string>(detect)
  const [custom, setCustom] = useState<LangPack[]>(() => loadCustomPacks())

  const packs = useMemo(() => sortPacks([...BUILTIN, ...custom]), [custom])
  const byCode = useMemo(() => new Map(packs.map((p) => [p.code, p])), [packs])
  const customCodes = useMemo(() => custom.map((p) => p.code), [custom])

  const setLang = useCallback((code: string) => {
    setLangState(code)
    try {
      localStorage.setItem(STORAGE_KEY, code)
    } catch {
      /* 存不下就只在本次会话生效 */
    }
  }, [])

  const importPack = useCallback((text: string): ImportResult => {
    const r = parsePackText(text, BUILTIN_CODES)
    if (!r.ok) return { ok: false, message: r.error }

    const pack = r.pack
    let next: LangPack[] = []
    setCustom((prev) => {
      // 同 code 视为更新：先移除旧的再加新的
      next = [...prev.filter((p) => p.code !== pack.code), pack]
      return next
    })
    // setCustom 是异步的，这里用算好的 next 落盘（同一个事件循环里值已经确定）
    const saved = saveCustomPacks([...custom.filter((p) => p.code !== pack.code), pack])
    if (!saved.ok) return { ok: false, message: saved.error ?? '保存失败' }
    return { ok: true, message: pack.nativeName }
  }, [custom])

  const removePack = useCallback(
    (code: string) => {
      const next = custom.filter((p) => p.code !== code)
      setCustom(next)
      saveCustomPacks(next)
      // 正在用这门语言就退回中文，否则界面会停在一门已经不存在的语言上
      if (lang === code) setLang(FALLBACK)
    },
    [custom, lang, setLang],
  )

  // 让浏览器/读屏知道当前语言，也方便调试时一眼看出生效了没有；
  // 顺带把书写方向同步到 <html> —— 阿拉伯语这类 RTL 语言靠它整体翻转布局。
  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = byCode.get(lang)?.dir ?? 'ltr'
  }, [lang, byCode])

  // 导入的语言包被删掉后，当前语言可能已经不存在了 —— 兜底回中文
  useEffect(() => {
    if (!byCode.has(lang)) setLang(FALLBACK)
  }, [byCode, lang, setLang])

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const pack = byCode.get(lang)
      const text = pack?.messages[key] ?? byCode.get(FALLBACK)?.messages[key] ?? key
      return format(text, vars)
    },
    [lang, byCode],
  )

  const value = useMemo<Ctx>(
    () => ({ lang, packs, customCodes, setLang, t, importPack, removePack }),
    [lang, packs, customCodes, setLang, t, importPack, removePack],
  )
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>
}

export function useT(): Ctx['t'] {
  const ctx = useContext(I18nCtx)
  if (!ctx) throw new Error('useT 必须在 I18nProvider 里用')
  return ctx.t
}

export function useLang(): Pick<
  Ctx,
  'lang' | 'packs' | 'customCodes' | 'setLang' | 'importPack' | 'removePack'
> {
  const ctx = useContext(I18nCtx)
  if (!ctx) throw new Error('useLang 必须在 I18nProvider 里用')
  return {
    lang: ctx.lang,
    packs: ctx.packs,
    customCodes: ctx.customCodes,
    setLang: ctx.setLang,
    importPack: ctx.importPack,
    removePack: ctx.removePack,
  }
}
