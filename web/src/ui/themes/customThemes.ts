import { checkPluginManifest } from '../../plugins/manifest'
import { readPluginPackage } from '../../plugins/package'
import type { ThemePack } from './index'

/**
 * 用户自己导入的主题包。
 *
 * 和语言包（`i18n/customPacks.ts`）完全一样的模式：
 *   内置主题在 `themes/packs/*.ts`（编译期 `import.meta.glob`，加一套要重新构建）；
 *   这里管**运行期导入**的：用户在「设置 → 外观 → 导入主题包」里选一个 JSON 文件，
 *   立刻出现在主题列表里，不用重新构建。
 *
 * 存 localStorage（`kagami.themes`，一个 JSON 数组）。主题包是纯文本（几 KB），
 * 同步读取是必须的 —— 首屏就要决定用哪套主题。
 */

const STORAGE_KEY = 'kagami.themes'

/** 单个主题包上限：一套配色就几 KB，给到 64 KB 足够 */
export const MAX_THEME_BYTES = 64 * 1024

/** 主题 id：字母开头的字母 / 数字 / 下划线 / 连字符 */
const ID_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,40}$/

/** CSS 变量名 */
const VAR_RE = /^--[a-zA-Z0-9-]+$/

export interface ThemeProblem {
  ok: false
  error: string
}

export interface ThemeOk {
  ok: true
  pack: ThemePack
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
 * 校验并规整一个主题包。
 *
 * 宁可在这里挑剔，也不要把半成品塞进主题列表：一个非法变量名会让
 * `setProperty` 抛错，整个界面会白掉，比不导入更糟。
 */
export function validateTheme(raw: unknown, builtinIds: string[]): ThemeOk | ThemeProblem {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '文件内容必须是一个 JSON 对象' }
  }
  const o = raw as Record<string, unknown>

  const id = typeof o.id === 'string' ? o.id.trim() : ''
  if (!ID_RE.test(id)) {
    return { ok: false, error: 'id 必须是字母开头的字母 / 数字 / 下划线 / 连字符，不超过 41 个字符' }
  }
  if (builtinIds.includes(id)) {
    return { ok: false, error: `「${id}」是内置主题，请更换 id 后重试` }
  }

  const label = typeof o.label === 'string' ? o.label.trim() : ''
  if (!label || label.length > 40) {
    return { ok: false, error: 'label 不能为空，且不超过 40 字' }
  }
  const hint = typeof o.hint === 'string' ? o.hint.trim() : ''
  if (hint.length > 200) {
    return { ok: false, error: 'hint 不超过 200 字' }
  }

  if (typeof o.dark !== 'boolean') {
    return { ok: false, error: "dark 必须是 true 或 false（深色 / 浅色）" }
  }

  const tokens = asStringRecord(o.tokens)
  if (!tokens || Object.keys(tokens).length === 0) {
    return { ok: false, error: 'tokens 不能为空（至少给 --bg1 和 --accent）' }
  }
  for (const [k, v] of Object.entries(tokens)) {
    if (!VAR_RE.test(k)) {
      return { ok: false, error: `变量名「${k}」不合法：必须以 -- 开头，只含字母、数字和连字符` }
    }
    if (!v.trim() || v.length > 80 || /[;{}\n\r]/.test(v)) {
      return { ok: false, error: `变量「${k}」的值不合法（不能含分号 / 花括号 / 换行，长度 ≤ 80）` }
    }
  }

  const version = typeof o.version === 'string' && o.version.trim() ? o.version.trim() : undefined
  const pack: ThemePack = { id, label, hint, dark: o.dark, tokens, version }
  const size = new Blob([JSON.stringify(pack)]).size
  if (size > MAX_THEME_BYTES) {
    return { ok: false, error: `主题包太大（${Math.round(size / 1024)} KB），上限 ${MAX_THEME_BYTES / 1024} KB` }
  }

  return { ok: true, pack }
}

/**
 * 读一个主题包文件（.zip 或 .json）并校验。
 *
 * 公共部分（zip 解包、manifest 定位、format/type/version）交给 `plugins/`；
 * 这里只做主题自己的字段校验（id / label / dark / tokens）。
 * zip 包必须写 `format` 和 `type: 'theme'`；裸 JSON 仍按旧格式收（不用改已有文件）。
 */
export async function parseThemeFile(file: File, builtinIds: string[]): Promise<ThemeOk | ThemeProblem> {
  const read = await readPluginPackage(file)
  if (!read.ok) return { ok: false, error: read.error }
  const base = checkPluginManifest(read.pkg.manifest, 'theme')
  if (!base.ok) return { ok: false, error: base.error }
  if (read.pkg.source === 'zip' && base.base.legacy) {
    return { ok: false, error: 'manifest.json 缺少 format 和 type（主题包 zip 中必须包含这两个字段）' }
  }
  return validateTheme(read.pkg.manifest, builtinIds)
}

export function loadCustomThemes(): ThemePack[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) return []
    // 读的时候也校验：localStorage 可能被手工改过，坏数据不能带进界面
    const out: ThemePack[] = []
    for (const item of arr) {
      const r = validateTheme(item, [])
      if (r.ok) out.push(r.pack)
    }
    return out
  } catch {
    return []
  }
}

export function saveCustomThemes(packs: ThemePack[]): { ok: boolean; error?: string } {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(packs))
    return { ok: true }
  } catch (e) {
    return { ok: false, error: `无法写入本地存储：${(e as Error).message}` }
  }
}
