import { describe, expect, it } from 'vitest'

import type { Doc } from '../daw/types'
import {
  applyDocDeltaOps,
  diffDocFields,
  diffValue,
  sanitizeDocDeltaOps,
  sanitizeValueDelta,
  type DocDeltaOps,
  type ValueDelta,
} from './sessionSync'

function docWithTracks(): Doc {
  return {
    name: null,
    tracks: [
      { id: 'a', name: 'Vocal', volume: -3, regions: [{ id: 'r1', start: 0, srcStart: 0, srcEnd: 1 }] },
      { id: 'b', name: 'Guitar', volume: -6, regions: [] },
    ],
    lyrics: [
      { id: 'l1', start: 0, text: 'one' },
      { id: 'l2', start: 2, text: 'two' },
    ],
    chords: [{ start: 0, end: 2, label: 'C' }],
    pattern: [3, 2, 2, 2],
  } as unknown as Doc
}

describe('Doc 路径级增量', () => {
  it('有 id 的数组按 id 提取变化，应用时保留其它元素的主机修改', () => {
    const base = docWithTracks()
    const guestNext = {
      ...base,
      tracks: base.tracks.map((t, i) => (i === 0 ? { ...t, volume: -8 } : t)),
    }
    const changes = diffDocFields(base, guestNext)
    expect(changes.tracks).toEqual({
      kind: 'ids',
      changes: { a: { kind: 'obj', changes: { volume: { kind: 'set', value: -8 } } } },
    })
    expect(changes.lyrics).toBeUndefined()

    const hostCurrent = {
      ...base,
      tracks: base.tracks.map((t, i) => (i === 1 ? { ...t, name: 'Guitar DI' } : t)),
    }
    const ops: DocDeltaOps = { tracks: [changes.tracks] }
    const result = applyDocDeltaOps(hostCurrent, sanitizeDocDeltaOps(ops, hostCurrent))
    expect(result.conflicts).toEqual([])
    expect(result.fields).toEqual(['tracks'])
    expect(result.doc.tracks[0].volume).toBe(-8)
    expect(result.doc.tracks[1].name).toBe('Guitar DI')
  })

  it('id 数组顺序变化或没有 id 的数组回退为整体替换', () => {
    const base = docWithTracks()
    const reordered = { ...base, tracks: [...base.tracks].reverse() }
    expect(diffDocFields(base, reordered).tracks?.kind).toBe('set')
    const chordsChanged = { ...base, chords: [{ start: 0, end: 2, label: 'Am' }] }
    expect(diffDocFields(base, chordsChanged).chords?.kind).toBe('set')
  })

  it('对象删除字段可以通过 removed 还原，丢失的 id 只产生冲突不破坏文档', () => {
    const base = docWithTracks()
    const removed = { ...base, name: null } as unknown as Record<string, unknown>
    delete removed.name
    const delta = diffValue(base, removed)
    expect(delta).toEqual({ kind: 'obj', changes: {}, removed: ['name'] })
    const missing = diffValue(base.tracks, [{ ...base.tracks[0], volume: 1 }])
    // 前后顺序不同长度 -> 回退为 set；手工构造的缺 id 增量应报告冲突
    const explicit: ValueDelta = { kind: 'ids', changes: { 'does-not-exist': { kind: 'set', value: 1 } } }
    const result = applyDocDeltaOps(base, { tracks: [explicit] })
    expect(result.conflicts).toEqual(['tracks[id=does-not-exist]: 目标不存在'])
    expect(result.doc.tracks).toHaveLength(2)
    expect(missing?.kind).toBe('set')
  })

  it('sanitize 拒绝未知字段、原型链键和格式不合法的增量', () => {
    const base = docWithTracks()
    const dirty = {
      tracks: [{ kind: 'ids', changes: { a: { kind: 'obj', changes: { volume: { kind: 'set', value: 99 } } } } }],
      nope: [{ kind: 'set', value: {} }],
      lyrics: [{ kind: 'wat' }, null, 5],
    }
    const ops = sanitizeDocDeltaOps(dirty, base)
    expect(Object.keys(ops)).toEqual(['tracks'])
    expect(ops.tracks?.[0]).toBeTruthy()
    expect(sanitizeValueDelta({ kind: 'obj', changes: { __proto__: { kind: 'set', value: 1 } } })).toBeNull()
    expect(sanitizeValueDelta('bad')).toBeNull()
  })
})
