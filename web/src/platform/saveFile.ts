/**
 * 保存文件：桌面版走浏览器下载，平板版真正写进设备的「文档」目录。
 *
 * 为什么平板要单独处理：Android WebView **不实现** `<a download>`，
 * 点「保存」既不报错也不产生文件，是静默失败。必须用 Capacitor 的 Filesystem 写盘。
 */
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'

/** 是不是跑在 Capacitor 的原生壳里（平板上是；桌面版和浏览器里不是） */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform()
}

const CHUNK = 0x8000

/** Blob → base64。分块拼，避免 String.fromCharCode 参数过多爆栈（导出混音可能上百 MB） */
async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let out = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(out)
}

export interface SavedFile {
  /** 给人看的位置描述 */
  where: string
  /** file:// 地址 */
  uri: string
}

/**
 * 平板上写到公共「文档」目录；桌面返回 null，调用方自己走下载。
 * 需要「所有文件访问权限」，没授予时 Capacitor 会抛错，由上层提示用户。
 */
export async function saveToDevice(blob: Blob, filename: string): Promise<SavedFile | null> {
  if (!isNativeApp()) return null
  const data = await blobToBase64(blob)
  await Filesystem.writeFile({
    path: filename,
    data,
    directory: Directory.Documents,
    recursive: true,
  })
  const { uri } = await Filesystem.getUri({ path: filename, directory: Directory.Documents })
  return { where: '平板 · 文档', uri }
}
