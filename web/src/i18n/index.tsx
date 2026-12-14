import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

/**
 * 界面语言。
 *
 * 语言包是**插件**：往 `i18n/packs/` 里放一个 `.ts` 文件就多一门语言，不用改这个文件
 * 里的任何代码 —— 下面用 import.meta.glob 把所有包收进来。加语言包时需要提供
 * `code` / `nativeName` / `englishName` / `messages` 四项，缺键会自动回落到中文。
 *
 * 覆盖面：目前翻译的是**界面骨架**（菜单栏、设置、通用按钮）。正文和提示按需逐步补，
 * 缺的键会显示中文原文而不是空白，所以可以增量做。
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

/** 所有可用语言包，中文排第一其余按 code 排序。 */
export const PACKS: LangPack[] = Object.values(modules)
  .map((m) => m.default)
  .filter((p): p is LangPack => !!p && typeof p.code === 'string' && !!p.messages)
  .sort((a, b) => (a.code === 'zh-CN' ? -1 : b.code === 'zh-CN' ? 1 : a.code.localeCompare(b.code)))

const FALLBACK = 'zh-CN'
const STORAGE_KEY = 'kagami.lang'

const byCode = new Map(PACKS.map((p) => [p.code, p]))

function detect(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && byCode.has(saved)) return saved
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

interface Ctx {
  lang: string
  packs: LangPack[]
  setLang: (code: string) => void
  t: (key: string, vars?: Record<string, string | number>) => string
}

const I18nCtx = createContext<Ctx | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<string>(detect)

  const setLang = useCallback((code: string) => {
    setLangState(code)
    try {
      localStorage.setItem(STORAGE_KEY, code)
    } catch {
      /* 存不下就只在本次会话生效 */
    }
  }, [])

  // 让浏览器/读屏知道当前语言，也方便调试时一眼看出生效了没有；
  // 顺带把书写方向同步到 <html> —— 阿拉伯语这类 RTL 语言靠它整体翻转布局。
  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = byCode.get(lang)?.dir ?? 'ltr'
  }, [lang])

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const pack = byCode.get(lang)
      const text = pack?.messages[key] ?? byCode.get(FALLBACK)?.messages[key] ?? key
      return format(text, vars)
    },
    [lang],
  )

  const value = useMemo<Ctx>(() => ({ lang, packs: PACKS, setLang, t }), [lang, setLang, t])
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>
}

export function useT(): Ctx['t'] {
  const ctx = useContext(I18nCtx)
  if (!ctx) throw new Error('useT 必须在 I18nProvider 里用')
  return ctx.t
}

export function useLang(): Pick<Ctx, 'lang' | 'packs' | 'setLang'> {
  const ctx = useContext(I18nCtx)
  if (!ctx) throw new Error('useLang 必须在 I18nProvider 里用')
  return { lang: ctx.lang, packs: ctx.packs, setLang: ctx.setLang }
}
