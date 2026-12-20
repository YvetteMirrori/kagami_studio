import { createContext, useContext } from 'react'
import type { MapPoint } from '../audio/flex'
import type { Action, History } from './store'
import type { Ctx } from './regions'
import type { Clipboard, Doc, RangeSelection, Snap, Tool } from './types'

export type EditorTab = 'mixer' | 'flex' | 'tempo' | 'chords' | 'lyrics' | 'pitch' | 'metronome' | 'sections'

export interface UiState {
  /** 选区（按拍，跨若干轨） */
  range: RangeSelection | null
  /** 选中的片段 */
  selected: string[]
  /** 当前轨（分析、Flex 编辑器用这条轨所在的组） */
  currentTrack: string | null
  snap: Snap
  tool: Tool
  /** 每秒多少像素 */
  zoom: number
  /** 循环范围（拍）和开关 */
  cycle: { start: number; end: number } | null
  cycleOn: boolean
  /** 当前循环对应的命名循环 id；null = 手动拉的临时循环 */
  cycleId: string | null
  /** 面板里高亮的标记 */
  currentMarker: string | null
  /** 录音前的预备拍小节数：0 = 不要 */
  countIn: 0 | 1 | 2
  editor: EditorTab
  editorOpen: boolean
  /** 在编排区的片段上显示 Flex 标记 */
  flexView: boolean
  /** 编排区下面的 3D 小角色 */
  mascots: boolean
  /** 歌词显示注音（振假名）：把 君(きみ) 里括号中的假名画到汉字上方 */
  furigana: boolean
  /** 歌词时间轴显示原文（双语 LRC 中每个时间戳的第一行） */
  lyricOrig: boolean
  /** 歌词时间轴显示译文（双语 LRC 中同一时间戳后续的行） */
  lyricTrans: boolean
  /** 检查器（I） */
  inspector: boolean
  /** 全局轨道：和弦、速度、拍号（G） */
  globalTracks: boolean
}

export interface Session {
  history: History
  doc: Doc
  dispatch: (a: Action) => void
  /** 订阅本地 dispatch 引起的文档变化（远端应用文档不触发），返回取消函数 */
  subscribeDocChanges: (listener: (prev: Doc, next: Doc) => void) => () => void
  /** 静默应用父设备发来的整份文档（不触发本地变化通知，不进入本机撤销历史） */
  applyRemoteDoc: (doc: Doc) => void
  /** 静默应用父设备发来的顶层字段补丁 */
  applyRemoteDocPatch: (patch: Partial<Doc>) => void
  ui: UiState
  setUi: (patch: Partial<UiState> | ((u: UiState) => Partial<UiState>)) => void
  /** 原始音频（按 source id） */
  buffers: Map<string, AudioBuffer>
  addBuffers: (entries: [string, AudioBuffer][]) => void
  /** 原始文件（按 source id，保存工程用） */
  files: Map<string, File>
  addFile: (id: string, file: File) => void
  /** 每组的 Flex 时间映射（原始 → 最终）；没有 Flex / 原速时是 null */
  pointsOf: (groupId: string) => MapPoint[] | null
  /** 片段计算用的上下文 */
  ctx: Ctx
  clipboard: Clipboard | null
  setClipboard: (c: Clipboard | null) => void
  /** 状态栏提示；actions 是提示后面的按钮（有按钮时提示不自动消失） */
  status: {
    text: string
    error?: boolean
    busy?: boolean
    progress?: number
    cancel?: () => void
    actions?: { label: string; title?: string; run: () => void }[]
    /** 关掉提示的按钮文字，默认「关闭」 */
    dismiss?: string
  } | null
  setStatus: (s: Session['status']) => void
  /** 最新的会话。耗时操作（分轨等）await 之后要用它，不然会拿等待前的旧工程覆盖掉中间的改动 */
  latest: () => Session
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('useSession 必须在 SessionProvider 里用')
  return s
}
