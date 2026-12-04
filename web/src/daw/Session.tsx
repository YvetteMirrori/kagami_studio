/**
 * 会话：工程状态（可撤销）+ 音频数据 + Flex 渲染 + 编辑界面状态，并把它们同步给播放引擎。
 */
import { useCallback, useEffect, useMemo, useReducer, useState, type ReactNode } from 'react'
import { renderFlex, type MapPoint } from '../audio/flex'
import { engine, type PlayTrack } from '../audio/engine'
import { faderToDb } from '../audio/mixer'
import { timeOf } from './grid'
import { placement, type Ctx } from './regions'
import { SessionContext, type Session, type UiState } from './sessionContext'
import { groupPoints, initialHistory, reducer } from './store'
import type { Clipboard, Doc } from './types'

const initialUi: UiState = {
  range: null,
  selected: [],
  currentTrack: null,
  snap: 'bar',
  tool: 'pointer',
  zoom: 40,
  cycle: null,
  cycleOn: false,
  editor: 'mixer',
  editorOpen: true,
  flexView: false,
  mascots: loadMascots(),
  inspector: true,
  globalTracks: true,
}

function loadMascots(): boolean {
  try {
    return localStorage.getItem('kagami.mascots') !== 'off'
  } catch {
    return true
  }
}

interface Rendered {
  key: string
  points: MapPoint[]
  buffers: Map<string, AudioBuffer>
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [history, dispatch] = useReducer(reducer, undefined, initialHistory)
  const doc = history.present
  const [ui, setUiState] = useState<UiState>(initialUi)
  const setUi = useCallback(
    (patch: Partial<UiState> | ((u: UiState) => Partial<UiState>)) =>
      setUiState((u) => ({ ...u, ...(typeof patch === 'function' ? patch(u) : patch) })),
    [],
  )
  const [buffers, setBuffers] = useState(() => new Map<string, AudioBuffer>())
  const addBuffers = useCallback((entries: [string, AudioBuffer][]) => setBuffers((m) => new Map([...m, ...entries])), [])
  const [files] = useState(() => new Map<string, File>())
  const addFile = useCallback((id: string, file: File) => void files.set(id, file), [files])
  const [clipboard, setClipboard] = useState<Clipboard | null>(null)
  const [status, setStatus] = useState<Session['status']>(null)

  // —— Flex 渲染：每组的时间映射变了就在后台重新渲染这一组的所有音频（主音轨和分轨用同一个映射）——
  const [rendered, setRendered] = useState(() => new Map<string, Rendered>())
  const [renderError, setRenderError] = useState<string | null>(null)
  const wanted = useMemo(() => {
    const out = new Map<string, { key: string; points: MapPoint[] }>()
    for (const g of Object.values(doc.groups)) {
      const points = groupPoints(doc, g)
      if (points) out.set(g.id, { key: JSON.stringify(points), points })
    }
    return out
  }, [doc])
  const rendering = useMemo(
    () => new Set([...wanted].filter(([id, w]) => rendered.get(id)?.key !== w.key || !groupBuffersReady(doc, id, rendered.get(id)!, buffers)).map(([id]) => id)),
    [wanted, rendered, doc, buffers],
  )

  useEffect(() => {
    if (rendering.size === 0) return
    let cancelled = false
    const timer = setTimeout(async () => {
      for (const id of rendering) {
        const w = wanted.get(id)!
        const sources = Object.values(doc.sources).filter((s) => s.groupId === id && buffers.has(s.id))
        try {
          const out = await Promise.all(sources.map(async (s) => [s.id, await renderFlex(buffers.get(s.id)!, w.points)] as const))
          if (cancelled) return
          setRendered((m) => new Map(m).set(id, { key: w.key, points: w.points, buffers: new Map(out) }))
          setRenderError(null)
        } catch (e) {
          if (!cancelled) setRenderError(`Flex 渲染失败：${(e as Error).message}`)
        }
      }
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [rendering, wanted, doc.sources, buffers])

  // 只有渲染好的映射才生效：渲染期间按原始音频（不带 Flex）播放和显示
  const pointsOf = useCallback(
    (groupId: string) => {
      const w = wanted.get(groupId)
      const r = rendered.get(groupId)
      return w && r && r.key === w.key ? r.points : null
    },
    [wanted, rendered],
  )
  const ctx = useMemo<Ctx>(() => ({ doc, points: pointsOf }), [doc, pointsOf])
  const flexedBuffer = useCallback(
    (sourceId: string) => {
      const g = doc.sources[sourceId]?.groupId ?? ''
      return pointsOf(g) ? (rendered.get(g)?.buffers.get(sourceId) ?? null) : null
    },
    [doc.sources, pointsOf, rendered],
  )

  // —— 同步给播放引擎 ——
  useEffect(() => {
    engine.setGrid({ tempo: doc.tempo, beatUnit: doc.beatUnit, meters: doc.meters, subdivision: doc.subdivision, pattern: doc.pattern })
  }, [doc.tempo, doc.beatUnit, doc.meters, doc.subdivision, doc.pattern])

  useEffect(() => {
    engine.setClick(!doc.click.mute, faderToDb(doc.click.volume))
  }, [doc.click])

  useEffect(() => {
    engine.setMasterVolume(faderToDb(doc.master.volume))
  }, [doc.master])

  const playTracks = useMemo<PlayTrack[]>(() => {
    return doc.tracks.map((t) => ({
      id: t.id,
      volume: faderToDb(t.volume),
      pan: t.pan,
      mute: t.mute,
      solo: t.solo,
      regions: t.regions.flatMap((r) => {
        const src = doc.sources[r.sourceId]
        if (!src) return []
        const buffer = flexedBuffer(r.sourceId) ?? buffers.get(r.sourceId)
        if (!buffer) return []
        const p = placement(ctx, r)
        return [{ id: r.id, buffer, time: p.t0, offset: p.o0, duration: p.o1 - p.o0 }]
      }),
    }))
  }, [doc.tracks, doc.sources, buffers, flexedBuffer, ctx])

  useEffect(() => {
    engine.setTracks(playTracks)
  }, [playTracks])

  useEffect(() => {
    try {
      localStorage.setItem('kagami.mascots', ui.mascots ? 'on' : 'off')
    } catch {
      /* 存不了就只在这次生效 */
    }
  }, [ui.mascots])

  useEffect(() => {
    engine.setCycle(ui.cycleOn && ui.cycle ? { start: timeOf(doc, ui.cycle.start), end: timeOf(doc, ui.cycle.end) } : null)
  }, [ui.cycleOn, ui.cycle, doc])

  const value: Session = {
    history,
    doc,
    dispatch,
    ui,
    setUi,
    buffers,
    addBuffers,
    files,
    addFile,
    pointsOf,
    flexedBuffer,
    rendering,
    renderError,
    ctx,
    clipboard,
    setClipboard,
    status,
    setStatus,
  }
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

/** 这一组的每份音频都渲染好了（分轨是后来加的，要补渲染） */
function groupBuffersReady(doc: Doc, groupId: string, r: Rendered, buffers: Map<string, AudioBuffer>): boolean {
  return Object.values(doc.sources).every((s) => s.groupId !== groupId || !buffers.has(s.id) || r.buffers.has(s.id))
}
