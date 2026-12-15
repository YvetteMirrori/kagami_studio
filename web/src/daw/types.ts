import type { FlexState } from '../audio/flex'
import type { ClickSound, StepLevel } from '../audio/metronome'
import type { StemId } from '../audio/stems'
import type { BeatAnalysis } from '../audio/tempo'
import type { TempoModel } from '../audio/tempoModel'

/** 从第几小节开始换拍号（bar 从 0 起算，0 = 第 1 小节）；beatsPerBar 是每小节几拍 */
export interface MeterChange {
  bar: number
  beatsPerBar: number
}

/**
 * 一段音频片段（Region）。
 * - start：在时间线上的位置，单位是"拍"（0 = 第 1 小节第 1 拍，可以是小数、负数）
 * - srcStart / srcEnd：用的是原始音频的哪一段（秒，原始时间，不受 Flex 影响）
 * 播放时按所属音频组的 Flex 时间映射，播放渲染后音频里对应的那一段。
 */
export interface Region {
  id: string
  sourceId: string
  start: number
  srcStart: number
  srcEnd: number
  /**
   * 淡入 / 淡出时长（秒）。不设就是硬切。
   * 硬切在片段边界会有爆音（波形从 0 直接跳到峰值），
   * 所以哪怕只有几毫秒的淡化都值得加。
   */
  fadeIn?: number
  fadeOut?: number
}

export interface Track {
  id: string
  name: string
  color: string
  /** 新导入 / 分轨时这条轨用的音频 */
  sourceId: string
  regions: Region[]
  /** 推子（dB），MIN_DB 以下静音 */
  volume: number
  /** 声像 -1（左）~ 1（右） */
  pan: number
  mute: boolean
  solo: boolean
}

/** 一份音频（导入的文件，或分轨出来的一轨）。音频数据不在 Doc 里，在 buffers 里按 id 存 */
export interface Source {
  id: string
  name: string
  /** 同一个导入文件和它的分轨属于同一组：共用 Flex 和分析结果 */
  groupId: string
  stem: StemId | null
  duration: number
}

/** 一组音频（一个导入的文件 + 它的分轨）：Flex 和速度分析都按组 */
export interface Group {
  id: string
  name: string
  /** 原始文件（保存工程用） */
  fileSourceId: string
  flexOn: boolean
  flex: FlexState | null
  /**
   * Flex 和跟随（Logic 的 Flex & Follow）：音频按拍绑定到网格上的锚点（本地位置 pos ↔ 拍 beat），
   * 改速度时音频跟着伸缩（变速不变调）。Flex 关着时不起作用。见 follow.ts
   */
  follow: { anchors: { pos: number; beat: number }[] } | null
  analysis: BeatAnalysis | null
}

export interface ChordSegment {
  /** 时间线上的秒 */
  start: number
  end: number
  label: string
  root: number | null
  quality: string | null
  bass: number | null
}

/** 一句歌词：start 是时间线上的秒（null = 还没对时间）；text 为空表示上一句到这里结束（间奏） */
export interface LyricLine {
  id: string
  start: number | null
  text: string
}

export interface KeyInfo {
  root: number
  mode: 'major' | 'minor'
  name: string
}

/**
 * 人声音高线：从人声分轨音频识别出来，每 hop 秒一个值，
 * MIDI 音分（6000 = C4），0 = 这一帧不是人声。时间是那份音频自己的秒（显示时换算到时间线）
 */
export interface PitchLine {
  sourceId: string
  hop: number
  cents: number[]
}

/** 整个工程（可撤销的部分） */
export interface Doc {
  /**
   * 用户起的工程名。null / 没设时用派生的名字：
   * 已保存成文件就用文件名，否则用第一个音频组的名字，都没有就是「未命名工程」。
   * 存在工程里（跟着 .kagami 和自动保存走），改的是标题，不改文件本身。
   */
  name: string | null
  tempo: TempoModel
  /** 以几分音符为一拍（全曲统一） */
  beatUnit: number
  /** 拍号变化，按 bar 排序，第一个一定是 bar 0 */
  meters: MeterChange[]
  /** 节拍器：每拍细分几步，以及第一个拍号下的步进图案 */
  subdivision: number
  pattern: StepLevel[]
  sources: Record<string, Source>
  groups: Record<string, Group>
  tracks: Track[]
  chords: ChordSegment[]
  key: KeyInfo | null
  /** 移调（半音，-12 ~ 12）：播放和导出的音高都变，节拍器不变；和弦、调按移调后显示 */
  transpose: number
  /** 人声音高线（可选） */
  pitch: PitchLine | null
  /** 自己录的音（「录音」轨上的每一条）的音高：按 sourceId，录的时候实时算的，格式同 PitchLine */
  recordings: Record<string, { hop: number; cents: number[] }>
  /** 歌词（按歌里的顺序；手动导入、手动对时间） */
  lyrics: LyricLine[]
  /** 段落标记（主歌 / 副歌 / 桥段…）。渲染时按 beat 排序 */
  markers: Marker[]
  /** 存下来的循环区间：可以有好几段，练习时来回切 */
  loops: LoopRange[]
  /** 节拍器：推子 + 音色 */
  click: { volume: number; mute: boolean; sound: ClickSound }
  /** 功能包（插件）在工程里的参数，按功能 id 存（例如 swing: { amount }）；没装对应功能包时忽略 */
  features: Record<string, Record<string, number>>
  master: { volume: number }
  nextId: number
}

/** 段落标记：一个拍位置 + 名字，标尺上可点、可做练习循环 */
export interface Marker {
  id: string
  /** 位置（拍） */
  beat: number
  name: string
}

/** 存下来的循环区间（拍） */
export interface LoopRange {
  id: string
  name: string
  start: number
  end: number
}

/** 选区：按拍的范围 + 哪些轨 */
export interface RangeSelection {
  start: number
  end: number
  trackIds: string[]
}

export type Snap = 'bar' | 'beat' | 'half' | 'quarter' | 'eighth' | 'sixteenth' | 'eighthT' | 'sixteenthT' | 'off'
/** 工具（同 Logic）：指针、选取框（按范围选）、剪刀、胶水（合并）、橡皮擦 */
export type Tool = 'pointer' | 'marquee' | 'scissors' | 'glue' | 'eraser'

/** 剪贴板：相对选区开头的片段 */
export interface Clipboard {
  length: number
  items: { trackId: string; region: Omit<Region, 'id'> }[]
}
