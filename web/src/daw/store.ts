/**
 * 工程状态（Doc）和撤销 / 重做。
 * 所有改工程的操作都走 reducer；连续拖推子之类的操作用 coalesce 合并成一步撤销。
 */
import { hasChanges, settle, timeMap, type FlexState, type MapPoint } from '../audio/flex'
import { defaultPattern } from '../audio/metronome'
import { beatOf, timeOf } from './grid'
import type { Doc, Group, Region, Track } from './types'

export const TRACK_COLORS = ['#4fb3a9', '#d9a441', '#c86b8f', '#6c8fd9', '#8bbf5a', '#b07ad9', '#d97757', '#5bb5d9']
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
    click: { volume: -6, mute: false },
    master: { volume: 0 },
    nextId: 1,
  }
}

/** 实际起作用的 Flex：跟随速度时，标记按绑定的拍重新算位置 */
export function effectiveFlex(doc: Doc, g: Group): FlexState | null {
  if (!g.flexOn || !g.flex) return null
  if (!g.follow) return g.flex
  const origin = timeOf(doc, g.follow.originBeat)
  const beats = g.follow.beats
  const markers = g.flex.markers.map((m) => (m.id in beats ? { ...m, dst: timeOf(doc, beats[m.id]) - origin } : m))
  return { ...g.flex, markers: settle(markers) }
}

/** 某组的 Flex 时间映射；没有改动时是 null（直接播原始音频） */
export function groupPoints(doc: Doc, g: Group): MapPoint[] | null {
  const f = effectiveFlex(doc, g)
  if (!f || !hasChanges(f)) return null
  const src = doc.sources[g.fileSourceId]
  return timeMap(f, src?.duration ?? 0)
}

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
      /** 换完速度之后再改的东西（同一步撤销） */
      after?: (doc: Doc) => Partial<Doc>
    }
  | { type: 'tracks'; tracks: Track[] }
  | { type: 'track'; id: string; patch: Partial<Track>; coalesce?: string }
  | { type: 'group'; id: string; patch: Partial<Group>; coalesce?: string }
  | { type: 'undo' }
  | { type: 'redo' }

export interface History {
  past: Doc[]
  present: Doc
  future: Doc[]
  /** 上一步的合并键和时间（同一个键 1.5 秒内的连续操作合成一步） */
  lastKey: string | null
  lastAt: number
}

const LIMIT = 200

/** 换速度：没跟随速度的组，片段保持时间不变 */
function retime(doc: Doc, next: Doc): Doc {
  const follows = (r: Region) => !!doc.groups[doc.sources[r.sourceId]?.groupId ?? '']?.follow
  const tracks = doc.tracks.map((t) => ({
    ...t,
    regions: t.regions.map((r) => (follows(r) ? r : { ...r, start: beatOf(next, timeOf(doc, r.start)) })),
  }))
  return { ...next, tracks }
}

function apply(doc: Doc, a: Action): Doc {
  switch (a.type) {
    case 'load':
      return a.doc
    case 'patch':
      return { ...doc, ...a.patch }
    case 'tempo': {
      const next = retime(doc, { ...doc, tempo: a.tempo, beatUnit: a.beatUnit ?? doc.beatUnit, groups: a.groups ?? doc.groups })
      return a.after ? { ...next, ...a.after(next) } : next
    }
    case 'tracks':
      return { ...doc, tracks: a.tracks }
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
    return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], lastKey: null, lastAt: 0 }
  }
  if (a.type === 'redo') {
    if (!h.future.length) return h
    return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), lastKey: null, lastAt: 0 }
  }
  if (a.type === 'load') return { past: [], present: a.doc, future: [], lastKey: null, lastAt: 0 }
  const next = apply(h.present, a)
  if (next === h.present) return h
  const key = 'coalesce' in a ? (a.coalesce ?? null) : null
  const now = Date.now()
  if (key && key === h.lastKey && now - h.lastAt < 1500) return { ...h, present: next, future: [], lastAt: now }
  return { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [], lastKey: key, lastAt: now }
}

export const initialHistory = (): History => ({ past: [], present: emptyDoc(), future: [], lastKey: null, lastAt: 0 })

/** 生成新 id（同时返回更新过计数的 Doc 片段） */
export function idMaker(doc: Doc): { next: () => string; patch: () => Pick<Doc, 'nextId'> } {
  let n = doc.nextId
  return { next: () => `n${n++}`, patch: () => ({ nextId: n }) }
}
