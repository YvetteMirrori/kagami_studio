/**
 * 会话：工程状态（可撤销）+ 音频数据 + Flex 渲染 + 编辑界面状态，并把它们同步给播放引擎。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { engine, type PlayTrack } from '../audio/engine'
import { identityPoints } from '../audio/flex'
import { faderToDb } from '../audio/mixer'
import { buildStepTiming, useFeaturePacks } from '../features'
import { timeOf } from './grid'
import { placement, type Ctx } from './regions'
import { SessionContext, type Session, type UiState } from './sessionContext'
import { groupPoints, initialHistory, reducer, type Action, type History } from './store'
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
    countIn: 1,
    cycleId: null,
    currentMarker: null,
  editor: 'flex',
  editorOpen: false,
  flexView: false,
  mascots: loadMascots(),
  furigana: loadFurigana(),
  lyricOrig: true,
  lyricTrans: true,
  inspector: false,
  globalTracks: true,
}

function loadFurigana(): boolean {
  try {
    return localStorage.getItem('kagami.furigana') !== 'off'
  } catch {
    return true
  }
}

function loadMascots(): boolean {
  try {
    return localStorage.getItem('kagami.mascots') !== 'off'
  } catch {
    return true
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [history, setHistory] = useState<History>(initialHistory)
  const historyRef = useRef<History>(history)
  const docListenersRef = useRef(new Set<(prev: Doc, next: Doc) => void>())
  // 用 ref 立即提交历史：dispatch 同步通知文档监听者，协作同步可以按每次操作精确
  // 取出变化的顶层字段；effect 再补发的话会把同 tick 的多次操作合并掉。
  const dispatch = useCallback((action: Action) => {
    const current = historyRef.current
    const next = reducer(current, action)
    if (next === current) return
    historyRef.current = next
    setHistory(next)
    const prevDoc = current.present
    if (next.present !== prevDoc) {
      for (const listener of Array.from(docListenersRef.current)) {
        try {
          listener(prevDoc, next.present)
        } catch {
          /* 监听者异常不能破坏工程状态更新 */
        }
      }
    }
  }, [])
  const subscribeDocChanges = useCallback((listener: (prev: Doc, next: Doc) => void) => {
    docListenersRef.current.add(listener)
    return () => {
      docListenersRef.current.delete(listener)
    }
  }, [])
  const applyRemoteDoc = useCallback((doc: Doc) => {
    const current = historyRef.current
    const next: History = { ...current, present: doc, past: [], future: [], lastKey: null, lastAt: 0, keepBeat: false }
    historyRef.current = next
    setHistory(next)
  }, [])
  const applyRemoteDocPatch = useCallback((patch: Partial<Doc>) => {
    const current = historyRef.current
    const next: History = {
      ...current,
      present: { ...current.present, ...patch },
      past: [],
      future: [],
      lastKey: null,
      lastAt: 0,
      keepBeat: false,
    }
    historyRef.current = next
    setHistory(next)
  }, [])
  const doc = history.present
  const featurePacks = useFeaturePacks()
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

  // —— Flex：每组的时间映射（原始 → 最终）。播放时实时变速，不用预先渲染，改了马上生效 ——
  const pointsMap = useMemo(() => {
    const d = { ...doc }
    return new Map(Object.values(doc.groups).map((g) => [g.id, groupPoints(d, g)]))
    // 只和组、速度、拍号、音频长度有关；片段移动不用重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.groups, doc.tempo, doc.beatUnit, doc.meters, doc.sources, doc.tracks])
  const pointsOf = useCallback((groupId: string) => pointsMap.get(groupId) ?? null, [pointsMap])
  const ctx = useMemo<Ctx>(() => ({ doc, points: pointsOf }), [doc, pointsOf])
  // —— 同步给播放引擎 ——
  useEffect(() => {
    engine.setGrid({ tempo: doc.tempo, beatUnit: doc.beatUnit, meters: doc.meters, subdivision: doc.subdivision, pattern: doc.pattern }, history.keepBeat)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.tempo, doc.beatUnit, doc.meters, doc.subdivision, doc.pattern])

  useEffect(() => {
    engine.setClick(!doc.click.mute, faderToDb(doc.click.volume), doc.click.sound)
  }, [doc.click])

  // 功能包（如 Swing）接管步进时间；没装功能包时引擎用平直的 k / sub
  useEffect(() => {
    engine.setStepTiming(buildStepTiming(featurePacks, doc.features))
  }, [featurePacks, doc.features])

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
        const buffer = buffers.get(r.sourceId)
        if (!buffer) return []
        const p = placement(ctx, r)
        // 移调时没开 Flex 的片段也走实时变速（不变速，只变音高）。
        // 自己的录音不移调：录的时候跟着移过调的伴奏唱，录下来的已经是移调后的音高
        const shifted = doc.transpose !== 0 && !(src.id in doc.recordings)
        const points = pointsOf(src.groupId) ?? (shifted ? identityPoints(buffer.duration) : null)
        return [{ id: r.id, buffer, time: p.t0, offset: p.o0, duration: p.o1 - p.o0, points }]
      }),
    }))
  }, [doc.tracks, doc.sources, doc.transpose, doc.recordings, buffers, pointsOf, ctx])

  useEffect(() => {
    engine.setTranspose(doc.transpose)
  }, [doc.transpose])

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

  const latestRef = useRef<Session | null>(null)
  const latest = useCallback(() => {
    if (!latestRef.current) throw new Error('会话还没准备好')
    return latestRef.current
  }, [])

  const value: Session = {
    latest,
    history,
    doc,
    dispatch,
    subscribeDocChanges,
    applyRemoteDoc,
    applyRemoteDocPatch,
    ui,
    setUi,
    buffers,
    addBuffers,
    files,
    addFile,
    pointsOf,
    ctx,
    clipboard,
    setClipboard,
    status,
    setStatus,
  }
  useLayoutEffect(() => {
    latestRef.current = value
  })
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}
