import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { checkPluginManifest } from './manifest'
import { readPluginPackage } from './package'

/** 把若干条目打成 zip File */
function zipFile(entries: Record<string, string | Uint8Array>, name = 'pack.zip'): File {
  const data: Record<string, Uint8Array> = {}
  for (const [k, v] of Object.entries(entries)) data[k] = typeof v === 'string' ? strToU8(v) : v
  return new File([zipSync(data)], name)
}

function jsonFile(obj: unknown, name = 'pack.json'): File {
  return new File([strToU8(JSON.stringify(obj))], name)
}

const MANIFEST = {
  format: 1,
  type: 'theme',
  id: 'ocean',
  version: '1.0.0',
  label: '海洋',
  dark: true,
  tokens: { '--accent': '#2bb3a3' },
}

describe('readPluginPackage', () => {
  it('裸 JSON（旧格式）：读成 manifest，来源是 json', async () => {
    const r = await readPluginPackage(jsonFile(MANIFEST))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pkg.source).toBe('json')
    expect(r.pkg.manifest).toMatchObject({ id: 'ocean', label: '海洋' })
    expect(r.pkg.files.size).toBe(0)
  })

  it('裸 JSON 带 UTF-8 BOM 也能读', async () => {
    const bytes = strToU8('\uFEFF' + JSON.stringify(MANIFEST))
    const r = await readPluginPackage(new File([bytes], 'pack.json'))
    expect(r.ok).toBe(true)
  })

  it('zip 根目录有 manifest.json：解析清单并保留其它文件', async () => {
    const r = await readPluginPackage(
      zipFile({
        'manifest.json': JSON.stringify(MANIFEST),
        'preview.png': new Uint8Array([1, 2, 3]),
      }),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pkg.source).toBe('zip')
    expect(r.pkg.manifest.id).toBe('ocean')
    expect([...r.pkg.files.keys()]).toEqual(['preview.png'])
  })

  it('zip 里多包了一层目录（Windows 压缩文件夹的习惯）也能找到清单', async () => {
    const r = await readPluginPackage(
      zipFile({
        'ocean/manifest.json': JSON.stringify(MANIFEST),
        'ocean/icons/crab.png': new Uint8Array([1, 2, 3]),
      }),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pkg.manifest.id).toBe('ocean')
    // 外层目录前缀被去掉
    expect([...r.pkg.files.keys()]).toEqual(['icons/crab.png'])
  })

  it('忽略 __MACOSX / .DS_Store 这些系统垃圾', async () => {
    const r = await readPluginPackage(
      zipFile({
        'manifest.json': JSON.stringify(MANIFEST),
        '__MACOSX/._manifest.json': 'x',
        '.DS_Store': 'x',
        'Thumbs.db': 'x',
        'theme.css': 'body {}',
      }),
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect([...r.pkg.files.keys()]).toEqual(['theme.css'])
  })

  it('zip 里没有 manifest.json → 报错', async () => {
    const r = await readPluginPackage(zipFile({ 'readme.txt': 'hi' }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('manifest.json')
  })

  it('manifest.json 不是合法 JSON → 报错', async () => {
    const r = await readPluginPackage(zipFile({ 'manifest.json': '{ 坏掉的' }))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('JSON')
  })

  it('扩展名是 .zip 但内容不是 zip → 报错', async () => {
    const r = await readPluginPackage(new File([strToU8('hello')], 'fake.zip'))
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('ZIP')
  })

  it('不是 JSON 的内容 → 报错', async () => {
    const r = await readPluginPackage(new File([strToU8('hello')], 'x.json'))
    expect(r.ok).toBe(false)
  })

  it('空 JSON 数组不是清单 → 报错', async () => {
    const r = await readPluginPackage(new File([strToU8('[1,2]')], 'x.json'))
    expect(r.ok).toBe(false)
  })
})

describe('checkPluginManifest', () => {
  it('旧版裸 JSON（没有 format / type）按 format 1 接受，标记 legacy', () => {
    const r = checkPluginManifest({ id: 'ocean' }, 'theme')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.base).toMatchObject({ format: 1, legacy: true, type: null })
  })

  it('format 1 + type 匹配 → 通过', () => {
    const r = checkPluginManifest(MANIFEST, 'theme')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.base).toMatchObject({ format: 1, type: 'theme', version: '1.0.0', legacy: false })
  })

  it('format 比当前支持的还新 → 提示需要更新版本', () => {
    const r = checkPluginManifest({ ...MANIFEST, format: 2 }, 'theme')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('更新')
  })

  it('type 和导入入口不匹配 → 提示到对应入口', () => {
    const r = checkPluginManifest({ ...MANIFEST, type: 'lang' }, 'theme')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('语言包')
  })

  it('version 不是字符串 → 报错', () => {
    const r = checkPluginManifest({ ...MANIFEST, version: 1 }, 'theme')
    expect(r.ok).toBe(false)
  })

  it('format 不是正整数 → 报错', () => {
    expect(checkPluginManifest({ ...MANIFEST, format: 0 }, 'theme').ok).toBe(false)
    expect(checkPluginManifest({ ...MANIFEST, format: '1' }, 'theme').ok).toBe(false)
  })
})
