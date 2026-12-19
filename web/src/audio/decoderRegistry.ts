import type { AudioClip } from './clip'

/**
 * 音频解码器注册表本体（不负责自动加载，自动加载见 `decoders.ts`）。
 *
 * 解码器文件（`web/src/audio/decoders/*.ts`）在被 import.meta.glob 提前加载时，
 * 需要能直接调用 `registerAudioDecoder`；因此它必须来自这个独立模块，不能从
 * `decoders.ts` 反向导入，否则在 `decoders.ts` 初始化 registry 之前就会执行到
 * 注册函数（TDZ：Cannot access 'registry' before initialization）。
 *
 * 默认链路是「浏览器 decodeAudioData → 失败再让后端 ffmpeg 转一道」，见 `clip.ts`。
 * 加密容器（网易云 .ncm、QQ 音乐 .qmc 之类）必须先解密再解码，由这里的解码器分派。
 */

/** 解码时可以拿到的上下文，用来给用户反馈 */
export interface DecodeContext {
  /** 更新状态栏文字（`ops.ts` 会把它接到 say()） */
  report?: (text: string) => void
}

export type AudioDecoder = (file: File, ctx?: DecodeContext) => Promise<AudioClip>

/**
 * 文件选择框的基础 accept：浏览器自己能解的 + 后端 ffmpeg 能兜底的。
 * 注册过的解码器会把自己的扩展名自动追加进来。
 */
const BASE_ACCEPT = [
  'audio/*',
  '.wav',
  '.mp3',
  '.m4a',
  '.flac',
  '.ogg',
  '.aac',
  '.ape',
  '.wma',
  '.aiff',
  '.aif',
  '.dsf',
  '.dff',
  '.opus',
  '.amr',
  '.caf',
  '.wv',
  '.tta',
  '.mpc',
]

const registry = new Map<string, AudioDecoder>()

/** 统一成小写、带点、无空格的形式 */
function normalize(ext: string): string {
  const e = ext.trim().toLowerCase()
  if (!e) return ''
  return e.startsWith('.') ? e : `.${e}`
}

/**
 * 注册一个解码器。返回反注册函数（热更新或按需卸载时用得上）。
 * 同一个扩展名后注册的覆盖先注册的。
 */
export function registerAudioDecoder(ext: string | string[], decode: AudioDecoder): () => void {
  const keys = (Array.isArray(ext) ? ext : [ext]).map(normalize).filter(Boolean)
  for (const k of keys) registry.set(k, decode)
  return () => {
    for (const k of keys) {
      if (registry.get(k) === decode) registry.delete(k)
    }
  }
}

/** 按文件名找解码器；没注册返回 undefined，调用方走默认链路 */
export function decoderFor(name: string): AudioDecoder | undefined {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return undefined
  return registry.get(normalize(name.slice(dot)))
}

/** 已注册的扩展名，给界面显示用 */
export function registeredExtensions(): string[] {
  return [...registry.keys()].sort()
}

/** 文件选择框的 accept 字符串（基础列表 + 已注册的扩展名） */
export function audioAccept(): string {
  const extra = registeredExtensions().filter((e) => !BASE_ACCEPT.includes(e))
  return [...BASE_ACCEPT, ...extra].join(',')
}
