/**
 * 实时自动保存：工程一有改动就存进浏览器（IndexedDB），刷新、关掉浏览器、电脑休眠后再打开都会自动恢复。
 * 这是「实时文件」，和用户自己保存的 .kagami 文件分开：没保存到文件的改动在这里，标题上会显示「未保存」。
 *
 * 存法和 .kagami 一样：工程描述（project.json 的文字）+ 每份音频一条（按工程文件里的路径）。
 * 音频只在第一次出现时存一次（原始文件原样存，分轨 / 录音存 WAV），之后改工程只更新工程描述，很快。
 */
import type { Unzipped } from 'fflate'
import { isGuestActive } from '../collab/flags'
import type { Session } from '../daw/sessionContext'
import { docFile, isDirty, save, saveAs, newProject, setDocFile, type ProjectHandle } from './document'
import { applyProject, projectManifest, sourceBlob, sourcePath, stringifyManifest } from './projectFile'

const DB_NAME = 'kagami-autosave'
const META = 'meta'
const BLOBS = 'blobs'
const KEY = 'current'

interface Meta {
  /** project.json 的文字（里面的 audio 指向 BLOBS 里的路径） */
  json: string
  name: string | null
  handle: ProjectHandle | null
  dirty: boolean
  withStems: boolean
  savedAt: number
}

let dbPromise: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(META)
        req.result.createObjectStore(BLOBS)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }
  return dbPromise
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (os: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db()
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode)
    const req = fn(t.objectStore(store))
    t.oncomplete = () => resolve(req.result)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })
}

/** 已经存进去的音频路径 */
const saved = new Set<string>()
/** 开始恢复了（只恢复一次）；恢复完了才开始自动存，免得空工程把上次的盖掉 */
let started = false
let ready = false

/** 打开网页时调用一次：有上一次的工程就恢复。返回是否恢复了 */
export async function restoreAutosave(s: Session): Promise<boolean> {
  if (started) return false
  // 远端查看模式下不把平板本机工程恢复进页面，避免和主机快照混在一起
  if (isGuestActive()) {
    ready = true
    return false
  }
  started = true
  try {
    return await restore(s)
  } finally {
    ready = true
  }
}

async function restore(s: Session): Promise<boolean> {
  // 请浏览器不要在空间紧张时清掉这些数据
  void navigator.storage?.persist?.()
  let meta: Meta | undefined
  try {
    meta = await tx<Meta | undefined>(META, 'readonly', (os) => os.get(KEY))
    for (const k of await tx<IDBValidKey[]>(BLOBS, 'readonly', (os) => os.getAllKeys())) saved.add(String(k))
  } catch (e) {
    console.warn('读取自动保存失败', e)
    return false
  }
  if (!meta) return false
  const manifest = JSON.parse(meta.json) as { audio?: Record<string, string>; doc?: { tracks?: unknown[]; lyrics?: unknown[] } }
  if (!manifest.doc?.tracks?.length && !manifest.doc?.lyrics?.length) {
    setDocFile({ name: meta.name, handle: meta.handle, withStems: meta.withStems })
    return false
  }
  s.setStatus({ text: '正在恢复上一次的工程…', busy: true })
  try {
    // 只带上存好了的音频（比如分轨刚算完还没来得及存就刷新了，那几轨就没有，重新分轨就行）
    const audio = manifest.audio ?? {}
    const files: Unzipped = {}
    for (const [id, path] of Object.entries(audio)) {
      const blob = saved.has(path) ? await tx<Blob | undefined>(BLOBS, 'readonly', (os) => os.get(path)) : undefined
      if (blob) files[path] = new Uint8Array(await blob.arrayBuffer())
      else delete audio[id]
    }
    const { doc } = await applyProject(s, JSON.stringify({ ...JSON.parse(meta.json), audio }), files)
    setDocFile({ name: meta.name, handle: meta.handle, savedDoc: meta.dirty ? null : doc, withStems: meta.withStems })
    const cur = s.latest()
    if (meta.dirty) {
      cur.setStatus({
        text: `已恢复上一次的工程。有${meta.name ? `未保存到「${meta.name}」的` : '尚未保存到文件的'}更改`,
        actions: [
          { label: '保存', title: meta.name ? `保存到「${meta.name}」` : '选择位置并保存为 .kagami 文件', run: () => void save(s.latest()) },
          { label: '另存为…', run: () => void saveAs(s.latest()) },
          { label: '放弃更改', title: '放弃这些更改并新建空工程', run: () => void discard(s.latest()) },
        ],
      })
    } else cur.setStatus({ text: `已恢复「${meta.name ?? '上一次的工程'}」` })
    return true
  } catch (e) {
    s.setStatus({ text: `恢复上一次的工程失败：${(e as Error).message || String(e)}`, error: true })
    return false
  }
}

async function discard(s: Session): Promise<void> {
  // 先标成没有更改，新建时就不会再问一遍
  setDocFile({ savedDoc: s.doc })
  await newProject(s)
}

// —— 存：改动后 0.5 秒存一次；同时只跑一个，跑的时候又有改动就跑完再来一次 ——
let timer: number | undefined
let running = false
let again = false
let getSession: (() => Session) | null = null

export function scheduleAutosave(get: () => Session, delay = 500): void {
  getSession = get
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void runAutosave(), delay)
}

/** 马上存（页面要关、切到后台时） */
export function flushAutosave(): void {
  if (!getSession) return
  window.clearTimeout(timer)
  void runAutosave()
}

async function runAutosave(): Promise<void> {
  if (!getSession || !ready) return
  // 远端副本不写入平板本机自动保存；断开主机后的刷新会恢复本机原来的工程
  if (isGuestActive()) return
  if (running) {
    again = true
    return
  }
  running = true
  try {
    await persist(getSession())
  } catch (e) {
    console.warn('自动保存失败', e)
  } finally {
    running = false
    if (again) {
      again = false
      scheduleAutosave(getSession)
    }
  }
}

async function persist(s: Session): Promise<void> {
  const doc = s.doc
  const audio: Record<string, string> = {}
  for (const src of Object.values(doc.sources)) {
    const path = sourcePath(src)
    if (!saved.has(path)) {
      const blob = sourceBlob(s, src)
      if (!blob) continue
      await tx(BLOBS, 'readwrite', (os) => os.put(blob, path))
      saved.add(path)
    }
    audio[src.id] = path
  }
  // 工程里已经没有的音频删掉（撤销回来的话内存里还有，会重新存）
  const used = new Set(Object.values(audio))
  for (const path of [...saved]) {
    if (used.has(path)) continue
    await tx(BLOBS, 'readwrite', (os) => os.delete(path))
    saved.delete(path)
  }
  const f = docFile()
  const meta: Meta = {
    json: stringifyManifest(projectManifest(s, doc, audio)),
    name: f.name,
    handle: f.handle,
    dirty: isDirty(doc, f),
    withStems: f.withStems,
    savedAt: Date.now(),
  }
  try {
    await tx(META, 'readwrite', (os) => os.put(meta, KEY))
  } catch (e) {
    // 文件句柄存不进去（个别浏览器）：不带句柄存，恢复后第一次保存再选一次位置
    if (!meta.handle) throw e
    await tx(META, 'readwrite', (os) => os.put({ ...meta, handle: null }, KEY))
  }
}
