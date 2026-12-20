/**
 * 工程状态（Doc）和撤销 / 重做。
 * 所有改工程的操作都走 reducer；连续拖推子之类的操作用 coalesce 合并成一步撤销。
 */
import { defaultPattern } from '../audio/metronome'
import { followAnchors, isFollowing } from './follow'
import { beatOf, timeOf } from './grid'
import type { Doc, Group, Region, Track } from './types'

export const TRACK_COLORS = ['#4fb3a9', '#d9a441', '#c86b8f', '#6c8fd9', '#8bbf5a', '#b07ad9', '#d97757', '#5bb5d9']
/** 「录音」轨和录音音高线的颜色（人声音高线是橙色） */
export const RECORDING_COLOR = '#56d0ee'
export const STEM_COLORS: Record<string, string> = {
  vocals: '#e0708a',
  drums: '#d9a441',
  bass: '#6c8fd9',
  guitar: '#8bbf5a',
  piano: '#b07ad9',
  other: '#5bb5a9',
}

export function emptyDoc(): Doc {
  return {
    name: null,
    tempo: { kind: 'fixed', bpm: 120 },
    beatUnit: 4,
    meters: [{ bar: 0, beatsPerBar: 4 }],
    subdivision: 1,
    pattern: defaultPattern({ beatsPerBar: 4, beatUnit: 4, subdivision: 1 }),
    sources: {},
    groups: {},
    tracks: [],
    chords: [],
    key: null,
    transpose: 0,
    pitch: null,
    recordings: {},
    lyrics: [],
      markers: [],
      loops: [],
    click: { volume: -6, mute: false, sound: 'beep' },
    features: {},
    master: { volume: 0 },
    nextId: 1,
  }
}

export { groupPoints } from './follow'

export type Action =
  | { type: 'load'; doc: Doc }
  | { type: 'patch'; patch: Partial<Doc>; coalesce?: string }
  /** 改速度 / 拍号单位：没跟随速度的片段保持在原来的时间位置（改成新的拍位置） */
  | {
      type: 'tempo'
      tempo: Doc['tempo']
      beatUnit?: number
      groups?: Doc['groups']
      coalesce?: string
      /**
       * 修网格（×2 / ÷2、挪一拍、设小节首拍、应用识别出的速度、拖拍点）：所有音频都不动，
       * 跟随速度的组重新绑定到新网格。不设时是改速度：跟随速度的音频跟着伸缩
       */
      rebase?: boolean
      /** 换完速度之后再改的东西（同一步撤销） */
      after?: (doc: Doc) => Partial<Doc>
    }
  | { type: 'tracks'; tracks: Track[] }
  /** 按最新的工程算改动（异步操作完成时用，避免用到旧状态）；返回 null 表示不改 */
  | { type: 'update'; fn: (doc: Doc) => Partial<Doc> | null; coalesce?: string }
  | { type: 'track'; id: string; patch: Partial<Track>; coalesce?: string }
  | { type: 'group'; id: string; patch: Partial<Group>; coalesce?: string }
  | { type: 'undo' }
  | { type: 'redo' }
  /** 远端设备编辑后的工程：作为主机的一次可撤销编辑进入历史 */
  | { type: 'remoteDoc'; doc: Doc }

export interface History {
  past: Doc[]
  present: Doc
  future: Doc[]
  /** 上一步的合并键和时间（同一个键 1.5 秒内的连续操作合成一步） */
  lastKey: string | null
  lastAt: number
  /**
   * 上一步是不是"改速度"（不是修网格）：是的话播放头保持在同一拍（同一个小节位置），
   * 跟 Logic 一样；修网格、撤销时保持在同一秒
   */
  keepBeat: boolean
}

const LIMIT = 200

/** 换速度：没跟随速度的组（rebase 时是所有组）片段保持时间不变；rebase 时跟随的组重新绑定锚点 */
function retime(doc: Doc, next: Doc, rebase: boolean): Doc {
  const follows = (r: Region) => !rebase && isFollowing(doc.groups[doc.sources[r.sourceId]?.groupId ?? ''])
  const tracks = doc.tracks.map((t) => ({
    ...t,
    regions: t.regions.map((r) => (follows(r) ? r : { ...r, start: beatOf(next, timeOf(doc, r.start)) })),
  }))
  let groups = next.groups
  if (rebase) {
    groups = Object.fromEntries(
      Object.entries(next.groups).map(([id, g]) => [id, isFollowing(doc.groups[id]) ? { ...g, follow: { anchors: followAnchors(doc, next, doc.groups[id]) } } : g]),
    )
  }
  return { ...next, tracks, groups }
}

function apply(doc: Doc, a: Action): Doc {
  switch (a.type) {
    case 'load':
    case 'remoteDoc':
      return a.doc
    case 'patch':
      return { ...doc, ...a.patch }
    case 'tempo': {
      const next = retime(doc, { ...doc, tempo: a.tempo, beatUnit: a.beatUnit ?? doc.beatUnit, groups: a.groups ?? doc.groups }, !!a.rebase)
      return a.after ? { ...next, ...a.after(next) } : next
    }
    case 'tracks':
      return { ...doc, tracks: a.tracks }
    case 'update': {
      const patch = a.fn(doc)
      return patch ? { ...doc, ...patch } : doc
    }
    case 'track':
      return { ...doc, tracks: doc.tracks.map((t) => (t.id === a.id ? { ...t, ...a.patch } : t)) }
    case 'group':
      return { ...doc, groups: { ...doc.groups, [a.id]: { ...doc.groups[a.id], ...a.patch } } }
    default:
      return doc
  }
}

export function reducer(h: History, a: Action): History {
  if (a.type === 'undo') {
    if (!h.past.length) return h
    return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], lastKey: null, lastAt: 0, keepBeat: false }
  }
  if (a.type === 'redo') {
    if (!h.future.length) return h
    return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), lastKey: null, lastAt: 0, keepBeat: false }
  }
  if (a.type === 'load') return { past: [], present: a.doc, future: [], lastKey: null, lastAt: 0, keepBeat: false }
  const next = apply(h.present, a)
  if (next === h.present) return h
  const key = 'coalesce' in a ? (a.coalesce ?? null) : null
  const now = Date.now()
  const keepBeat = a.type === 'tempo' && !a.rebase
  if (key && key === h.lastKey && now - h.lastAt < 1500) return { ...h, present: next, future: [], lastAt: now, keepBeat }
  return { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [], lastKey: key, lastAt: now, keepBeat }
}

export const initialHistory = (): History => ({ past: [], present: emptyDoc(), future: [], lastKey: null, lastAt: 0, keepBeat: false })

/** 生成新 id（同时返回更新过计数的 Doc 片段） */
export function idMaker(doc: Doc): { next: () => string; patch: () => Pick<Doc, 'nextId'> } {
  let n = doc.nextId
  return { next: () => `n${n++}`, patch: () => ({ nextId: n }) }
}
