import { useContext } from 'react'

import { I18nCtx, type Ctx } from './context'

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
