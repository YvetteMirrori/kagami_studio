import { createContext } from 'react'

import type { ImportResult, LangPack } from './index'

export interface Ctx {
  lang: string
  packs: LangPack[]
  /** 哪些 code 是用户导入的（设置里据此显示「删除」） */
  customCodes: string[]
  setLang: (code: string) => void
  t: (key: string, vars?: Record<string, string | number>) => string
  importPack: (file: File) => Promise<ImportResult>
  removePack: (code: string) => void
}

export const I18nCtx = createContext<Ctx | null>(null)
