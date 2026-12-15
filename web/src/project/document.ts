/**
 * 当前工程对应的本地文件，像 Office 那样：保存（写回同一个文件）、另存为（选位置）、新建 / 打开前问要不要保存更改。
 *
 * Chrome / Edge 用 File System Access API：第一次保存时选位置，之后「保存」直接写回那个文件，不再问。
 * 别的浏览器没有这个 API：保存就是下载一个 .kagami 文件。
 * 没保存到文件的改动也不会丢：工程随时自动存在浏览器里（见 autosave.ts），刷新、关掉再打开都会恢复。
 */
import { useSyncExternalStore } from 'react'
import { downloadBlob } from '../audio/clip'
import { engine } from '../audio/engine'
import type { Session } from '../daw/sessionContext'
import { emptyDoc } from '../daw/store'
import type { Doc } from '../daw/types'
import { openProjectFile, PROJECT_EXT, projectFileName, saveProject } from './projectFile'
import { isNativeApp } from '../platform/saveFile'

// —— File System Access API（TypeScript 自带的 DOM 类型里还没有这几个） ——
type Permission = 'granted' | 'denied' | 'prompt'
export interface ProjectHandle extends FileSystemFileHandle {
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<Permission>
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<Permission>
}
interface PickerOptions {
  suggestedName?: string
  types?: { description: string; accept: Record<string, string[]> }[]
  excludeAcceptAllOption?: boolean
}
interface FsWindow {
  showSaveFilePicker?: (o: PickerOptions) => Promise<ProjectHandle>
  showOpenFilePicker?: (o: PickerOptions) => Promise<ProjectHandle[]>
}
const fsWindow = window as unknown as FsWindow
const PICKER_TYPES = [{ description: 'Kagami 工程', accept: { 'application/zip': [PROJECT_EXT] } }]

// —— 当前文件 ——
export interface DocFile {
  /** 文件名（带 .kagami）；还没保存过是 null */
  name: string | null
  /** 能直接写回的文件（Chrome / Edge）；没有就是 null，保存时要选位置或下载 */
  handle: ProjectHandle | null
  /** 最后一次保存 / 打开时的工程；当前工程和它不是同一个就是有没保存的更改 */
  savedDoc: Doc | null
  /** 上次保存带不带分轨（「保存」沿用） */
  withStems: boolean
}

let state: DocFile = { name: null, handle: null, savedDoc: null, withStems: true }
const listeners = new Set<() => void>()
export function setDocFile(patch: Partial<DocFile>): void {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export const docFile = () => state
export const useDocFile = () => useSyncExternalStore(subscribe, docFile)

const hasContent = (doc: Doc) => doc.tracks.length > 0 || doc.lyrics.length > 0

/** 有没有没保存到文件的更改（空工程不算） */
export function isDirty(doc: Doc, f: DocFile = state): boolean {
  return f.savedDoc ? doc !== f.savedDoc : hasContent(doc)
}

/** 标题上显示的名字 */
/**
 * 标题栏显示的工程名。
 * 顺序：用户自己起的名字 → 已保存的文件名 → 第一个音频组的名字 → 「未命名工程」。
 * 用户重命名只改标题，不改磁盘上的文件名。
 */
export function documentName(s: Session, f: DocFile = state): string {
  const custom = s.doc.name?.trim()
  if (custom) return custom
  if (f.name) return f.name.replace(/\.kagami\$/i, '')
  const g = Object.values(s.doc.groups)[0]
  return g ? g.name : '未命名工程'
}

// —— 「保存更改吗？」这类弹窗 ——
export interface AskButton {
  id: string
  label: string
  primary?: boolean
}
export interface Ask {
  title: string
  message: string
  buttons: AskButton[]
  resolve: (id: string) => void
}
let ask: Ask | null = null
const askListeners = new Set<() => void>()
const setAsk = (a: Ask | null) => {
  ask = a
  askListeners.forEach((l) => l())
}
export const useAsk = () =>
  useSyncExternalStore(
    (l) => {
      askListeners.add(l)
      return () => askListeners.delete(l)
    },
    () => ask,
  )

/** 弹一个对话框，返回点的按钮 id（按 Esc 是最后一个按钮，一般是「取消」） */
export function askUser(title: string, message: string, buttons: AskButton[]): Promise<string> {
  return new Promise((resolve) => {
    setAsk({
      title,
      message,
      buttons,
      resolve: (id) => {
        setAsk(null)
        resolve(id)
      },
    })
  })
}

// —— 保存 / 另存为 ——
async function writeHandle(handle: ProjectHandle, blob: Blob): Promise<void> {
  const w = await handle.createWritable()
  await w.write(blob)
  await w.close()
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

/** 另存为：选位置（Chrome / Edge）或下载。返回 false 表示用户取消了 */
export async function saveAs(s: Session, withStems = state.withStems): Promise<boolean> {
  let handle: ProjectHandle | null = null
  // 平板上必须跳过：Android WebView 里 showSaveFilePicker 是存在的（Chrome 151 实现了），
  // 但弹不出选择框，await 会永远悬着 —— 表现出来就是「点了保存什么都不发生」。
  if (fsWindow.showSaveFilePicker && !isNativeApp()) {
    try {
      handle = await fsWindow.showSaveFilePicker({ suggestedName: state.name ?? projectFileName(s), types: PICKER_TYPES })
    } catch (e) {
      if (isAbort(e)) return false
      // 不能弹选择框（比如不是点击触发的）：退回到下载
      handle = null
    }
  }
  return writeProject(s, handle, withStems)
}

/** 保存：写回当前文件；还没有文件就另存为。返回 false 表示用户取消了 */
export async function save(s: Session): Promise<boolean> {
  const handle = state.handle
  if (!handle) return saveAs(s)
  try {
    let p = (await handle.queryPermission?.({ mode: 'readwrite' })) ?? 'granted'
    if (p !== 'granted') p = (await handle.requestPermission?.({ mode: 'readwrite' })) ?? 'denied'
    if (p !== 'granted') return saveAs(s)
  } catch {
    return saveAs(s)
  }
  return writeProject(s, handle, state.withStems)
}

async function writeProject(s: Session, handle: ProjectHandle | null, withStems: boolean): Promise<boolean> {
  const doc = s.latest().doc
  s.setStatus({ text: '正在保存工程…', busy: true })
  try {
    const blob = await saveProject(s.latest(), withStems)
    let name: string
    let where: string | null = null
    if (handle) {
      await writeHandle(handle, blob)
      name = handle.name
    } else {
      name = state.name ?? projectFileName(s)
      where = await downloadBlob(blob, name)
    }
    setDocFile({ name, handle, savedDoc: doc, withStems })
    const mb = (blob.size / 1024 / 1024).toFixed(1)
    s.latest().setStatus({
      text: handle
        ? `已保存到「${name}」（${mb} MB）`
        : where
          ? `已保存「${name}」到${where}（${mb} MB）`
          : `已下载「${name}」（${mb} MB）：此浏览器不支持直接写入文件，每次保存将下载一次`,
    })
    return true
  } catch (e) {
    s.latest().setStatus({ text: `保存失败：${(e as Error).message || String(e)}`, error: true })
    return false
  }
}

/** 有没保存的更改时问「保存 / 不保存 / 取消」。返回 true 表示可以继续（已保存或放弃更改） */
export async function confirmSaveChanges(s: Session, action: string): Promise<boolean> {
  if (!isDirty(s.latest().doc)) return true
  const choice = await askUser('保存更改？', `「${documentName(s)}」有尚未保存到文件的更改。是否在${action}前保存？`, [
    { id: 'save', label: '保存', primary: true },
    { id: 'discard', label: '不保存' },
    { id: 'cancel', label: '取消' },
  ])
  if (choice === 'save') return save(s)
  return choice === 'discard'
}

// —— 新建 / 打开 ——
export async function newProject(s: Session): Promise<void> {
  if (!(await confirmSaveChanges(s, '新建'))) return
  engine.stop()
  s.dispatch({ type: 'load', doc: emptyDoc() })
  s.setUi({ selected: [], range: null, currentTrack: null, cycle: null, cycleOn: false })
  setDocFile({ name: null, handle: null, savedDoc: null, withStems: true })
  s.setStatus({ text: '已新建工程' })
}

/** 打开一个 .kagami（拖进来的、或者选的）。handle 是能写回的文件（有的话） */
export async function openFrom(s: Session, file: File, handle: ProjectHandle | null = null): Promise<void> {
  engine.stop()
  const doc = await openProjectFile(s, file)
  setDocFile({ name: file.name, handle, savedDoc: doc, withStems: true })
}

/** 文件 → 打开工程：先问要不要保存当前的，再选文件 */
export async function openProject(s: Session): Promise<void> {
  if (!(await confirmSaveChanges(s, '打开别的工程'))) return
  // 同上：平板上用 <input type=file>，Capacitor 会把它接到系统的文件选择器
  if (fsWindow.showOpenFilePicker && !isNativeApp()) {
    let handle: ProjectHandle
    try {
      ;[handle] = await fsWindow.showOpenFilePicker({ types: PICKER_TYPES })
    } catch (e) {
      if (isAbort(e)) return
      return pickWithInput(s)
    }
    return openFrom(s, await handle.getFile(), handle)
  }
  return pickWithInput(s)
}

function pickWithInput(s: Session): Promise<void> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = PROJECT_EXT
    input.onchange = () => {
      const f = input.files?.[0]
      if (f) openFrom(s, f).then(resolve, reject)
      else resolve()
    }
    input.click()
  })
}
