import { checkPluginManifest } from '../plugins/manifest'
import { readPluginPackage } from '../plugins/package'
import type { LangPack } from './index'

/**
 * 用户自己导入的语言包。
 *
 * 内置语言包是 `i18n/packs/*.ts`（编译期用 import.meta.glob 收进来，加一门语言要重新构建）。
 * 这里管的是**运行期导入**的那种：用户在「设置 → 语言 → 导入语言包」里选一个 JSON 文件，
 * 立刻就能在列表里选它，不用重新构建。
 *
 * 存哪：localStorage（一个 JSON 数组）。语言包是纯文本，一门语言约 50 KB，
 * 存几门完全够；真要存不下会明确报错，不会静默丢数据。
 *
 * 为什么不用 IndexedDB：这里是同步读取（首屏就要决定用哪门语言），
 * IndexedDB 是异步的，会把启动流程搅复杂。50 KB 级别的数据 localStorage 足够。
 */

const STORAGE_KEY = 'kagami.langpacks'

/** 单个语言包的上限。内置的 zh-CN 约 50 KB，留足余量。 */
export const MAX_PACK_BYTES = 512 * 1024

/** 一门语言的 code：BCP 47 的宽松形式，如 de、pt-BR、zh-Hant */
const CODE_RE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/

export interface PackProblem {
  ok: false
  error: string
}

export interface PackOk {
  ok: true
  pack: LangPack
}

function asStringRecord(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const out: Record<string, string> = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val !== 'string') return null
    out[k] = val
  }
  return out
}

/**
 * 校验并规整一个语言包。
 *
 * 宁可在这里挑剔，也不要把半成品塞进界面：缺 `messages` 会让整个菜单栏变成
 * 键名（`menu.file`），比不导入更糟。
 */
export function validatePack(raw: unknown, builtinCodes: string[]): PackOk | PackProblem {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '文件内容必须是一个 JSON 对象' }
  }
  const o = raw as Record<string, unknown>

  const code = typeof o.code === 'string' ? o.code.trim() : ''
  if (!CODE_RE.test(code)) {
    return { ok: false, error: 'code 必须是 de、pt-BR 这样的语言标签' }
  }
  if (builtinCodes.includes(code)) {
    return { ok: false, error: `「${code}」是内置语言，请更换 code 后重试` }
  }

  const nativeName = typeof o.nativeName === 'string' ? o.nativeName.trim() : ''
  if (!nativeName || nativeName.length > 40) {
    return { ok: false, error: 'nativeName 不能为空，且不超过 40 字' }
  }

  const englishName = typeof o.englishName === 'string' ? o.englishName.trim() : nativeName

  const messages = asStringRecord(o.messages)
  if (!messages || Object.keys(messages).length === 0) {
    return { ok: false, error: 'messages 不能为空（菜单栏、设置面板的文案）' }
  }

  let ui: Record<string, string> | undefined
  if (o.ui !== undefined) {
    const parsed = asStringRecord(o.ui)
    if (!parsed) return { ok: false, error: 'ui 里的每个值都必须是字符串' }
    ui = parsed
  }

  let dir: 'ltr' | 'rtl' | undefined
  if (o.dir !== undefined) {
    if (o.dir !== 'ltr' && o.dir !== 'rtl') {
      return { ok: false, error: "dir 只能是 'ltr' 或 'rtl'" }
    }
    dir = o.dir
  }

  const pack: LangPack = { code, nativeName, englishName, messages, ui, dir }
  const size = new Blob([JSON.stringify(pack)]).size
  if (size > MAX_PACK_BYTES) {
    return { ok: false, error: `语言包太大（${Math.round(size / 1024)} KB），上限 ${MAX_PACK_BYTES / 1024} KB` }
  }

  return { ok: true, pack }
}

/**
 * 读一个语言包文件（.zip 或 .json）并校验。
 *
 * 公共部分（zip 解包、manifest 定位、format/type/version）交给 `plugins/`；
 * 这里只做语言包自己的字段校验（code / nativeName / messages / ui / dir）。
 * zip 包必须写 `format` 和 `type: 'lang'`；裸 JSON 仍按旧格式收。
 */
export async function parsePackFile(file: File, builtinCodes: string[]): Promise<PackOk | PackProblem> {
  const read = await readPluginPackage(file)
  if (!read.ok) return { ok: false, error: read.error }
  const base = checkPluginManifest(read.pkg.manifest, 'lang')
  if (!base.ok) return { ok: false, error: base.error }
  if (read.pkg.source === 'zip' && base.base.legacy) {
    return { ok: false, error: 'manifest.json 缺少 format 和 type（语言包 zip 中必须包含这两个字段）' }
  }
  return validatePack(read.pkg.manifest, builtinCodes)
}

export function loadCustomPacks(): LangPack[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) return []
    // 读的时候也校验：localStorage 可能被手工改过，坏数据不能带进界面
    const out: LangPack[] = []
    for (const item of arr) {
      const r = validatePack(item, [])
      if (r.ok) out.push(r.pack)
    }
    return out
  } catch {
    return []
  }
}

export function saveCustomPacks(packs: LangPack[]): { ok: boolean; error?: string } {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(packs))
    return { ok: true }
  } catch (e) {
    return { ok: false, error: `无法写入本地存储：${(e as Error).message}` }
  }
}
