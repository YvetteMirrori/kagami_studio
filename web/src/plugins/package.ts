import { strFromU8, unzip } from 'fflate'

import type { PluginPackage, PluginReadResult } from './types'

/**
 * 读插件包文件（`.zip` 或 `.json`）→ `PluginPackage`。
 *
 * 这是**所有插件种类共用**的入口：把 zip 解开、找到清单、检查大小。
 * 各类型自己的校验（主题的 tokens、语言包的 messages）不在这里，见
 * `theme/`、`i18n/` 里各自的 parse 函数。
 *
 * 限制（防 zip 炸弹，都是导入前就拦住，不会把坏包解到内存里）：
 *   · 包文件本身 ≤ 4 MB
 *   · 解压后总大小 ≤ 2 MB（读 zip 中央目录里的原始大小，不实际解压）
 *   · 文件数 ≤ 256
 *
 * 兼容：
 *   · 裸 JSON（旧格式，没有 format/type）照常能读
 *   · zip 里的 manifest.json 可以在根目录，也可以在唯一一层目录里
 *     （Windows「发送到 → 压缩文件夹」会多包一层同名目录）
 *   · macOS 的 `__MACOSX/`、`.DS_Store`、Windows 的 `Thumbs.db` 自动忽略
 */

/** 文件选择框的 accept：zip（新格式）+ json（旧格式） */
export const PLUGIN_ACCEPT = '.zip,.json,application/zip,application/json'

/** 包文件本身的上限 */
export const MAX_PACKAGE_BYTES = 4 * 1024 * 1024
/** 解压后总大小的上限（zip 炸弹防护） */
export const MAX_UNPACKED_BYTES = 2 * 1024 * 1024
/** 包里的文件数上限 */
export const MAX_PACKAGE_FILES = 256

/** ZIP 魔数：PK\x03\x04（普通包）/ PK\x05\x06（空包）/ PK\x07\x08（分卷） */
function isZipBytes(b: Uint8Array): boolean {
  return (
    b.length >= 4 &&
    b[0] === 0x50 &&
    b[1] === 0x4b &&
    (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07) &&
    (b[3] === 0x04 || b[3] === 0x06 || b[3] === 0x08)
  )
}

function baseName(path: string): string {
  const i = path.lastIndexOf('/')
  return i >= 0 ? path.slice(i + 1) : path
}

/** 压缩包里的系统垃圾 / 目录项，不进包 */
function isJunk(name: string): boolean {
  if (name.endsWith('/')) return true
  if (name.startsWith('__MACOSX/')) return true
  const base = baseName(name)
  return base === '.DS_Store' || base === 'Thumbs.db' || base === 'desktop.ini'
}

function unzipBytes(data: Uint8Array): Promise<{ files: Map<string, Uint8Array>; error?: string }> {
  return new Promise((resolve) => {
    let total = 0
    let count = 0
    let problem = ''
    unzip(
      data,
      {
        // filter 里能拿到每个条目的原始大小和总数 —— 在解压前就拦住 zip 炸弹
        filter(file) {
          if (problem) return false
          const name = file.name.replace(/\\/g, '/')
          if (isJunk(name)) return false
          count++
          if (count > MAX_PACKAGE_FILES) {
            problem = `压缩包里文件太多（超过 ${MAX_PACKAGE_FILES} 个）`
            return false
          }
          total += file.originalSize
          if (total > MAX_UNPACKED_BYTES) {
            problem = `压缩包解压后太大（超过 ${Math.round(MAX_UNPACKED_BYTES / 1024 / 1024)} MB）`
            return false
          }
          return true
        },
      },
      (err, files) => {
        if (problem) return resolve({ files: new Map(), error: problem })
        if (err) {
          return resolve({ files: new Map(), error: `不是有效的压缩包：${(err as Error).message ?? String(err)}` })
        }
        resolve({ files: new Map(Object.entries(files)) })
      },
    )
  })
}

function parseJsonObject(bytes: Uint8Array, what: string): { ok: true; manifest: Record<string, unknown> } | { ok: false; error: string } {
  let text: string
  try {
    text = strFromU8(bytes)
  } catch (e) {
    return { ok: false, error: `${what} 不是 UTF-8 文本：${(e as Error).message}` }
  }
  text = text.replace(/^\uFEFF/, '')
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (e) {
    return { ok: false, error: `${what} 不是有效的 JSON：${(e as Error).message}` }
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return { ok: false, error: `${what} 的内容必须是一个 JSON 对象` }
  }
  return { ok: true, manifest: json as Record<string, unknown> }
}

async function readZip(bytes: Uint8Array): Promise<PluginReadResult> {
  const { files, error } = await unzipBytes(bytes)
  if (error) return { ok: false, error }

  // manifest.json 可以在根目录，也可以在唯一一层目录里
  let prefix = ''
  let manifestName = 'manifest.json'
  if (!files.has(manifestName)) {
    const tops = new Set<string>()
    let flat = false
    for (const name of files.keys()) {
      const i = name.indexOf('/')
      if (i < 0) {
        flat = true
        break
      }
      tops.add(name.slice(0, i))
    }
    if (!flat && tops.size === 1) {
      const only = [...tops][0]
      if (files.has(`${only}/manifest.json`)) {
        prefix = `${only}/`
        manifestName = `${only}/manifest.json`
      }
    }
  }

  const raw = files.get(manifestName)
  if (!raw) {
    return { ok: false, error: '压缩包里没有 manifest.json（它要放在包的根目录）' }
  }
  const parsed = parseJsonObject(raw, 'manifest.json')
  if (!parsed.ok) return parsed

  const extra = new Map<string, Uint8Array>()
  for (const [name, data] of files) {
    if (name === manifestName) continue
    if (prefix) {
      if (!name.startsWith(prefix)) continue
      extra.set(name.slice(prefix.length), data)
    } else {
      extra.set(name, data)
    }
  }

  const pkg: PluginPackage = { manifest: parsed.manifest, files: extra, source: 'zip' }
  return { ok: true, pkg }
}

/** 读一个插件包文件。`file` 可以是 .zip 也可以是单个 .json。 */
export async function readPluginPackage(file: File): Promise<PluginReadResult> {
  if (file.size > MAX_PACKAGE_BYTES) {
    return {
      ok: false,
      error: `插件包太大（${Math.round(file.size / 1024)} KB），上限 ${Math.round(MAX_PACKAGE_BYTES / 1024 / 1024)} MB`,
    }
  }

  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch (e) {
    return { ok: false, error: `读不了这个文件：${(e as Error).message}` }
  }

  if (isZipBytes(bytes)) return readZip(bytes)

  if (/\.zip$/i.test(file.name)) {
    return { ok: false, error: '这个 .zip 文件不是有效的 ZIP 压缩包（可能损坏了）' }
  }

  const parsed = parseJsonObject(bytes, '文件')
  if (!parsed.ok) return parsed
  return { ok: true, pkg: { manifest: parsed.manifest, files: new Map(), source: 'json' } }
}
