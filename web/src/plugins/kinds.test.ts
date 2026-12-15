import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { parsePackFile } from '../i18n/customPacks'
import { parseThemeFile } from '../ui/themes/customThemes'

function zipFile(manifest: unknown, extra: Record<string, string> = {}): File {
  const entries: Record<string, Uint8Array> = {}
  for (const [k, v] of Object.entries(extra)) entries[k] = strToU8(v)
  entries['manifest.json'] = strToU8(JSON.stringify(manifest))
  return new File([zipSync(entries)], 'pack.zip')
}

const THEME = {
  format: 1,
  type: 'theme',
  id: 'ocean',
  version: '1.0.0',
  label: '海洋',
  hint: '深海配色',
  dark: true,
  tokens: { '--accent': '#2bb3a3' },
}

const LANG = {
  format: 1,
  type: 'lang',
  code: 'de',
  version: '1.0.0',
  nativeName: 'Deutsch',
  englishName: 'German',
  messages: { 'menu.file': 'Datei' },
  ui: { 保存: 'Speichern' },
}

describe('插件包集成：主题', () => {
  it('zip 里的主题包能通过校验', async () => {
    const r = await parseThemeFile(zipFile(THEME, { 'preview.png': 'x' }), ['dark', 'light', 'sakura'])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pack.id).toBe('ocean')
    expect(r.pack.version).toBe('1.0.0')
    expect(r.pack.dark).toBe(true)
  })

  it('zip 里的主题包缺 format / type → 报错', async () => {
    const { format: _f, type: _t, ...bare } = THEME
    void _f
    void _t
    const r = await parseThemeFile(zipFile(bare), ['dark', 'light', 'sakura'])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('format')
  })

  it('语言包的 zip 拿到主题入口导入 → 提示到对应入口', async () => {
    const r = await parseThemeFile(zipFile(LANG), ['dark', 'light'])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('语言包')
  })

  it('旧的裸 JSON 主题包仍能导入（没有 format/type）', async () => {
    const r = await parseThemeFile(new File([strToU8(JSON.stringify(bareTheme()))], 't.json'), [
      'dark',
      'light',
      'sakura',
    ])
    expect(r.ok).toBe(true)
  })
})

function bareTheme() {
  const { format: _f, type: _t, ...bare } = THEME
  void _f
  void _t
  return bare
}

describe('插件包集成：语言包', () => {
  it('zip 里的语言包能通过校验', async () => {
    const r = await parsePackFile(zipFile(LANG), ['zh-CN', 'en'])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pack.code).toBe('de')
    expect(r.pack.nativeName).toBe('Deutsch')
    expect(r.pack.ui).toMatchObject({ 保存: 'Speichern' })
  })

  it('主题包的 zip 拿到语言入口导入 → 提示到对应入口', async () => {
    const r = await parsePackFile(zipFile(THEME), ['zh-CN', 'en'])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('主题包')
  })

  it('zip 里的语言包缺 format / type → 报错', async () => {
    const { format: _f, type: _t, ...bare } = LANG
    void _f
    void _t
    const r = await parsePackFile(zipFile(bare), ['zh-CN', 'en'])
    expect(r.ok).toBe(false)
  })
})
