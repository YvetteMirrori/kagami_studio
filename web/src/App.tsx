import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import SignalsmithStretch from 'signalsmith-stretch'
import * as Tone from 'tone'
import { engine } from './audio/engine'
import { CollabProvider } from './collab/CollabProvider'
import BrowserGuestGate from './collab/BrowserGuestGate'
import { useCollab } from './collab/context'
import { isBrowserGuest, isGuestActive } from './collab/flags'
import { clearGuestViewHost, readGuestViewHost, saveGuestViewHost } from './collab/guestViewPreference'
import { detectRemoteDeviceClass, type RemoteDeviceClass } from './collab/remoteDevice'
import RemoteControlBar from './collab/RemoteControlBar'
import { beatOf, snapBeat, snapStep, timeOf } from './daw/grid'
import { placement } from './daw/regions'
import { barAtBeat, barStart } from './daw/grid'
import {
  copySelection,
  cutSelection,
  deleteSelection,
  duplicateSelection,
  importAudio,
  joinRegions,
  nudgeRegions,
  pasteAt,
  splitAt,
  splitRange,
} from './daw/ops'
import type { Tool } from './daw/types'
import { SessionProvider } from './daw/Session'
import { useSession, type EditorTab } from './daw/sessionContext'
import { isTypingTarget } from './ui/dom'
import { restartingForUpdate, watchUpdates } from './app/update'
import { flushAutosave, restoreAutosave, scheduleAutosave } from './project/autosave'
import { confirmSaveChanges, documentName, isDirty, openFrom, openProject, save, saveAs, useDocFile } from './project/document'
import { isProjectFile } from './project/projectFile'
import AskDialog from './ui/AskDialog'
import Arrange from './ui/Arrange'
import ControlBar from './ui/ControlBar'
import ContextMenu, { type MenuItem } from './ui/ContextMenu'
import EditorPane from './ui/EditorPane'
import { importLyricsFile, isLyricsFile } from './ui/lyricsImport'
import { Dock, type RemoteDockTab } from './ui/Dock'
import Inspector from './ui/Inspector'
import { usePanelSize } from './ui/panelSize'
import MenuBar from './ui/MenuBar'
import StatusBar from './ui/StatusBar'
import { run } from './ui/tasks'
import { TOOLS } from './ui/tools'
import { MODULE_IDS, moduleLabel, type ModuleId } from './workspace/moduleIds'
import ModuleDragOverlay from './workspace/ModuleDragOverlay'
import { useModuleDrag } from './workspace/useModuleDrag'
import { useModuleWorkspace } from './workspace/useModuleWorkspace'
import type { WorkspaceState } from './workspace/workspace'
import './ui/tokens.css'
import './ui/daw.css'
import './ui/controls/controls.css'
import './workspace/workspace.css'

function currentRemoteDeviceClass(): RemoteDeviceClass {
  const touch =
    navigator.maxTouchPoints > 0 || (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
  return detectRemoteDeviceClass(touch, Math.min(window.innerWidth, window.innerHeight))
}

/** 当前设备作为远端访客时的默认外壳形态；窗口方向变化时重新判断。 */
function useRemoteDeviceClass(): RemoteDeviceClass {
  const [deviceClass, setDeviceClass] = useState<RemoteDeviceClass>(currentRemoteDeviceClass)
  useEffect(() => {
    const update = () => setDeviceClass(currentRemoteDeviceClass())
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', update)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
    }
  }, [])
  return deviceClass
}

export default function App() {
  return (
    <SessionProvider>
      <CollabProvider>
        <BrowserGuestGate />
        <Shell />
      </CollabProvider>
    </SessionProvider>
  )
}

function Shell() {
  const s = useSession()
  const collab = useCollab()
  const remoteDeviceClass = useRemoteDeviceClass()
  const collabRef = useRef(collab)
  const sRef = useRef(s)
  useLayoutEffect(() => {
    sRef.current = s
    collabRef.current = collab
    // 开发时给自动测试看工程状态
    if (import.meta.env.DEV)
      Object.assign(window, {
        __kagami: s,
        __kagamiCollab: collabRef.current,
        __kagamiLib: { placement, timeOf, beatOf, engine, SignalsmithStretch, importAudio },
      })
  })
  const [dragOver, setDragOver] = useState(false)
  const panelSize = usePanelSize()
  const moduleView = useModuleWorkspace()
  const { drag: moduleDrag, startDrag: startModuleDrag } = useModuleDrag({
    workspace: moduleView.workspace,
    selfId: moduleView.selfId,
    enabled: moduleView.canDrag,
    moveModule: moduleView.moveModule,
  })
  const moduleTabs = moduleView.visibleModules.map((id) => ({ id, label: moduleLabel(id) }))
  const activeModule = moduleTabs.find((t) => t.id === s.ui.editor) ?? moduleTabs[0]
  const remoteTabs: RemoteDockTab[] = !moduleView.isGuest
    ? moduleView.remoteModules.map((rm) => ({
        id: rm.id,
        label: moduleLabel(rm.id),
        deviceName: rm.deviceName,
        deviceOnline: rm.deviceOnline,
      }))
    : []
  const dropTargets = moduleView.workspace
    ? moduleView.workspace.devices.filter((d) => d.id !== moduleView.selfId && d.online && d.canReceive)
    : []
  // 访客默认进入自己的模块工作台；点击「查看主机编排」时记住当时拥有的模块签名，
  // 一旦又收到/失去模块就自动回到工作台，避免新模块到了却仍停在主机编排里。
  const [guestHostView, setGuestHostView] = useState<string | null>(null)
  const guestViewRestoredRef = useRef(false)
  const lastGuestSignatureRef = useRef<string | null>(null)
  const [moduleMenu, setModuleMenu] = useState<{
    moduleId: ModuleId
    x: number
    y: number
    source: 'tab' | 'remote'
  } | null>(null)
  const [moduleToast, setModuleToast] = useState<{ id: number; text: string; undo?: () => void } | null>(null)
  const moduleToastTimerRef = useRef<number | null>(null)
  const moduleToastSeqRef = useRef(0)
  const moduleViewRef = useRef(moduleView)
  useLayoutEffect(() => {
    moduleViewRef.current = moduleView
  })
  const prevWorkspaceRef = useRef<WorkspaceState | null>(null)
  const showModuleToast = useCallback((text: string, undo?: () => void) => {
    if (moduleToastTimerRef.current !== null) window.clearTimeout(moduleToastTimerRef.current)
    const id = ++moduleToastSeqRef.current
    setModuleToast({ id, text, undo })
    moduleToastTimerRef.current = window.setTimeout(() => {
      moduleToastTimerRef.current = null
      setModuleToast((cur) => (cur?.id === id ? null : cur))
    }, 6000)
  }, [setModuleToast])
  useEffect(() => {
    return () => {
      if (moduleToastTimerRef.current !== null) window.clearTimeout(moduleToastTimerRef.current)
    }
  }, [])
  // 工作区归属变化 → 提示移动结果、给目标端自动打开新收到的模块、提供短暂撤回。
  // 主机和访客共用这套逻辑，避免拖拽/菜单/召回/远端拖回各写一遍通知。
  useEffect(() => {
    const ws = moduleView.workspace
    const prev = prevWorkspaceRef.current
    prevWorkspaceRef.current = ws
    if (!ws || !moduleView.selfId) return
    const selfId = moduleView.selfId
    if (!prev) {
      // 访客首次拿到（或刷新页面后拿到）工作区时，如果已经有分配给它的模块，
      // 自动打开第一个，避免平板停在空编排区找不到模块。
      if (moduleView.isGuest) {
        const owned = MODULE_IDS.find((id) => ws.modules[id] === selfId)
        if (owned) sRef.current.setUi({ editorOpen: true, editor: owned })
      }
      return
    }
    const changes: { id: ModuleId; prevOwner: string; newOwner: string }[] = []
    for (const id of MODULE_IDS) {
      const prevOwner = prev.modules[id]
      const newOwner = ws.modules[id]
      if (prevOwner !== newOwner) changes.push({ id, prevOwner, newOwner })
    }
    if (changes.length === 0) return
    const involved = changes.filter((c) => c.prevOwner === selfId || c.newOwner === selfId)
    if (involved.length === 0) return
    const nameOf = (id: string) =>
      ws.devices.find((d) => d.id === id)?.name || prev.devices.find((d) => d.id === id)?.name || '另一台设备'
    const arrived = involved.filter((c) => c.newOwner === selfId)
    const left = involved.filter((c) => c.prevOwner === selfId)
    if (moduleView.isGuest && arrived.length > 0) {
      sRef.current.setUi({ editorOpen: true, editor: arrived[0].id })
    }
    const parts: string[] = []
    if (left.length === 1) parts.push(`已把「${moduleLabel(left[0].id)}」移到「${nameOf(left[0].newOwner)}」`)
    else if (left.length > 1) parts.push(`已移出 ${left.length} 个模块`)
    if (arrived.length === 1) parts.push(`收到模块「${moduleLabel(arrived[0].id)}」（来自「${nameOf(arrived[0].prevOwner)}」）`)
    else if (arrived.length > 1) parts.push(`收到 ${arrived.length} 个模块`)
    let undo: (() => void) | undefined
    if (involved.length === 1) {
      const change = involved[0]
      if (change.prevOwner === selfId) {
        // 发起方：只有主机能主动召回，访客离开自己的模块后不能强行搬回。
        if (!moduleView.isGuest) undo = () => moduleViewRef.current.recallModule(change.id)
      } else {
        // 接收方：如果来源设备仍然在线且可接收，可把模块退回去。
        const source = ws.devices.find((d) => d.id === change.prevOwner)
        if (source && source.online && source.canReceive) {
          undo = () => {
            const latest = moduleViewRef.current
            if (latest.workspace?.modules[change.id] !== latest.selfId) return
            latest.moveModule(change.id, change.prevOwner, undefined, false)
          }
        }
      }
    }
    showModuleToast(parts.join('；'), undo)
    // moduleViewRef 始终持有最新值；这里只关心归属变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleView.workspace, moduleView.isGuest, moduleView.selfId, showModuleToast])
  const [toolMenu, setToolMenu] = useState<{ x: number; y: number } | null>(null)
  const mouse = useRef({ x: 300, y: 200 })
  useEffect(() => {
    const onMove = (e: PointerEvent) => (mouse.current = { x: e.clientX, y: e.clientY })
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [])

  // —— 实时自动保存：打开网页先恢复上一次的工程，之后一有改动就存进浏览器 ——
  const file = useDocFile()
  const [restored, setRestored] = useState(false)
  useEffect(() => {
    void restoreAutosave(sRef.current).finally(() => {
      setRestored(true)
      void watchUpdates(() => sRef.current.latest())
    })
  }, [])
  useEffect(() => {
    if (restored) scheduleAutosave(() => sRef.current)
  }, [restored, s.doc, s.buffers, s.ui.cycle, s.ui.cycleOn, s.ui.snap, s.ui.zoom, file])
  const guestView = collab.guest.state.mode
  const phoneGuest = guestView && remoteDeviceClass === 'phone'
  // 手机始终面板优先（即使还没分到模块）；平板在拥有模块时进入模块工作台；
  // 桌面访客没有模块时保持主机画面。
  const panelAvailable =
    guestView && (phoneGuest || (collab.guest.state.sessionLoaded && moduleTabs.length > 0))
  const ownedSignature = moduleTabs.map((t) => `${t.id}:${t.label}`).join(',')
  const showGuestPanel = panelAvailable && guestHostView !== ownedSignature
  const showGuestMirror = guestView && !showGuestPanel
  // 本机记住的手动「主机编排」选择：等首次工作区载入后，只有模块签名仍一致才恢复，
  // 避免主机已经调整过模块归属时还把手机停在主机画面。
  useEffect(() => {
    if (!guestView || guestViewRestoredRef.current) return
    if (!collab.guest.state.sessionLoaded || !moduleView.workspace) return
    guestViewRestoredRef.current = true
    lastGuestSignatureRef.current = ownedSignature
    const saved = readGuestViewHost()
    if (saved === null) return
    if (saved === ownedSignature) setGuestHostView(saved)
    else clearGuestViewHost()
  }, [guestView, collab.guest.state.sessionLoaded, moduleView.workspace, ownedSignature])
  // 收到或失去模块后回到面板工作台，并清掉旧签名；否则模块集合若以后恰好恢复成
  // 旧签名，会没有任何操作就自动跳回主机画面。
  useEffect(() => {
    if (!guestView) return
    const previous = lastGuestSignatureRef.current
    if (previous === null || previous === ownedSignature) return
    lastGuestSignatureRef.current = ownedSignature
    setGuestHostView(null)
    clearGuestViewHost()
  }, [guestView, ownedSignature])
  const toggleGuestView = () => {
    const next = showGuestPanel ? ownedSignature : null
    guestViewRestoredRef.current = true
    lastGuestSignatureRef.current = ownedSignature
    setGuestHostView(next)
    if (next === null) clearGuestViewHost()
    else saveGuestViewHost(next)
  }
  const dirty = !guestView && isDirty(s.doc, file)
  useEffect(() => {
    document.title = `${dirty ? '● ' : ''}${documentName(s, file)} - Kagami Studio`
  })
  useEffect(() => {
    // 关网页 / 刷新：马上存一次；有没保存到文件的更改时让浏览器问一下（浏览器只允许它自己的提示框）
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      // 远端查看模式下当前工程是主机的副本：不写本地自动保存，也不弹"保存更改"
      if (isGuestActive()) return
      flushAutosave()
      if (!restartingForUpdate && isDirty(sRef.current.doc)) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    const onHide = () => {
      if (document.visibilityState === 'hidden' && !isGuestActive()) flushAutosave()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [])

  // 全局快捷键（输入框里打字时不算；保存、打开在输入框里也算）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = sRef.current
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      // 浏览器访客还没拿到主机工程前，页面只是等待层，不响应本机编辑快捷键
      if (isBrowserGuest() && !collabRef.current.guest.state.sessionLoaded) return
      const remoteGuest = collabRef.current.guest.state.mode
      if (mod && !e.altKey && (key === 's' || key === 'o')) {
        e.preventDefault()
        // 远端副本不是本机工程：Ctrl+S / Ctrl+O 不保存或打开本机文件
        if (remoteGuest) return
        if (key === 'o') void run(s, () => openProject(s))
        else if (e.shiftKey) void saveAs(s)
        else void save(s)
        return
      }
        const target = e.target
        if (isTypingTarget(target)) return
      const at = () => snapBeat(s.doc.meters, beatOf(s.doc, engine.seconds), s.ui.snap)
      const handled = () => e.preventDefault()
      if (remoteGuest) {
        // 远端副本只读：空格/回车转成主机走带命令，其余编辑快捷键不作用在本机副本上
        if (key === ' ') {
          handled()
          void Tone.start().catch(() => {})
          collabRef.current.guest.actions.sendControl({ action: 'toggle' })
          return
        }
        if (key === 'enter' || key === 'home') {
          handled()
          collabRef.current.guest.actions.sendControl({ action: 'seek', seconds: 0 })
          return
        }
        return
      }
      if (key === ' ') {
        handled()
        void engine.toggle()
      } else if (key === 'enter' || key === 'home') {
        handled()
        engine.seek(0)
      } else if (mod && key === 'z') {
        handled()
        s.dispatch({ type: e.shiftKey ? 'redo' : 'undo' })
      } else if (mod && key === 'y') {
        handled()
        s.dispatch({ type: 'redo' })
      } else if (mod && key === 'x') {
        handled()
        cutSelection(s)
      } else if (mod && key === 'c') {
        handled()
        copySelection(s)
      } else if (mod && key === 'v') {
        handled()
        pasteAt(s, at(), e.shiftKey)
      } else if (mod && key === 'd') {
        handled()
        duplicateSelection(s)
      } else if (mod && key === 't') {
        handled()
        if (s.ui.range && s.ui.range.end > s.ui.range.start) splitRange(s)
        else splitAt(s, at())
      } else if (mod && key === 'a') {
        handled()
        s.setUi({ selected: s.doc.tracks.flatMap((t) => t.regions.map((r) => r.id)), range: null })
      } else if (key === 'delete' || key === 'backspace') {
        handled()
        deleteSelection(s, e.shiftKey)
      } else if (key === 'escape') {
        s.setUi({ selected: [], range: null })
      } else if (key === 'c' && !mod) {
        s.setUi((u) => ({ cycleOn: !u.cycleOn && !!u.cycle }))
      } else if (key === 'k' && !mod) {
        s.dispatch({ type: 'patch', patch: { click: { ...s.doc.click, mute: !s.doc.click.mute } } })
      } else if (mod && key === 'j') {
        handled()
        joinRegions(s, s.ui.selected)
      } else if (mod && key === 'f') {
        // Logic：Ctrl+F 显示 / 隐藏 Flex
        handled()
        s.setUi((u) => ({ flexView: !u.flexView }))
      } else if (key === 'x' && !mod) {
        // Logic：X 开关调音台
        s.setUi((u) => (u.editorOpen && u.editor === 'mixer' ? { editorOpen: false } : { editorOpen: true, editor: 'mixer' }))
      } else if (key === 'e' && !mod) {
        // Logic：E 开关编辑器（这里是 Flex 编辑）
        s.setUi((u) => (u.editorOpen && u.editor === 'flex' ? { editorOpen: false } : { editorOpen: true, editor: 'flex' }))
      } else if (key === 'i' && !mod) {
        s.setUi((u) => ({ inspector: !u.inspector }))
      } else if (key === 'g' && !mod) {
        s.setUi((u) => ({ globalTracks: !u.globalTracks }))
      } else if (key === 't' && !mod) {
        // Logic：T 在鼠标处打开工具菜单
        setToolMenu({ ...mouse.current })
      } else if ((key === ',' || key === '.') && !mod) {
        // 播放头前后移一小节
        const b = beatOf(s.doc, engine.seconds)
        const { bar, inBar } = barAtBeat(s.doc.meters, b + 1e-6)
        const target = key === '.' ? bar + 1 : inBar > 0.01 ? bar : bar - 1
        engine.seek(Math.max(0, timeOf(s.doc, barStart(s.doc.meters, target))))
      } else if ((key === 'arrowleft' || key === 'arrowright') && e.altKey) {
        // Logic：⌥←/→ 微移片段（按吸附单位）
        handled()
        const step = snapStep(s.ui.snap, s.doc.meters)
        nudgeRegions(s, key === 'arrowleft' ? -step : step)
      } else if ((key === '=' || key === '+') && !mod) {
        s.setUi((u) => ({ zoom: Math.min(800, u.zoom * 1.25) }))
      } else if (key === '-' && !mod) {
        s.setUi((u) => ({ zoom: Math.max(2, u.zoom / 1.25) }))
      } else if ((key === 'm' || key === 's') && !mod) {
        const t = s.doc.tracks.find((x) => x.id === s.ui.currentTrack)
        if (t) s.dispatch({ type: 'track', id: t.id, patch: key === 'm' ? { mute: !t.mute } : { solo: !t.solo } })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 把文件拖进窗口：音频导入成新轨，.kagami 打开工程，.lrc / .txt 导入歌词
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    for (const file of Array.from(e.dataTransfer.files)) {
      try {
        if (isProjectFile(file)) {
          if (await confirmSaveChanges(s, '打开别的工程')) await openFrom(s, file)
        }
        else if (isLyricsFile(file)) await importLyricsFile(s, file)
        else await importAudio(s, file)
      } catch (err) {
        s.setStatus({ text: (err as Error).message || `无法打开「${file.name}」`, error: true })
      }
    }
  }

  let moduleMenuItems: MenuItem[] = []
  if (moduleMenu) {
    const moduleId = moduleMenu.moduleId
    if (moduleMenu.source === 'remote') {
      const remote = moduleView.remoteModules.find((rm) => rm.id === moduleId)
      moduleMenuItems = [
        {
          label: `${moduleLabel(moduleId)} · ${remote?.deviceName ?? '其它设备'}${remote ? (remote.deviceOnline ? ' · 在线' : ' · 离线') : ''}`,
          disabled: true,
        },
        { separator: true },
        { label: '召回主机', action: () => moduleViewRef.current.recallModule(moduleId) },
      ]
    } else {
      moduleMenuItems = [
        { label: `移动「${moduleLabel(moduleId)}」到…`, disabled: true },
        ...(dropTargets.length > 0
          ? dropTargets.map(
              (device): MenuItem => ({
                label: `移动到「${device.name}」`,
                action: () => moduleViewRef.current.moveModule(moduleId, device.id, undefined, false),
              }),
            )
          : [{ label: '没有可接收的在线设备', disabled: true } as MenuItem]),
      ]
    }
  }

  return (
    <div
      className={`shell ${dragOver ? 'drag-over' : ''} ${collab.guest.state.mode ? 'remote-guest' : ''} ${phoneGuest ? 'phone-guest' : ''} ${showGuestPanel ? 'remote-module-stage' : ''} ${showGuestMirror ? 'guest-mirror' : ''}`}
      style={{
        ['--insp-w' as string]: `${panelSize.inspW}px`,
        ['--bottom-h' as string]: `${panelSize.bottomH}px`,
      }}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false)
      }}
      onDrop={(e) => void onDrop(e)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <MenuBar minimal={phoneGuest} />
      {collab.guest.state.mode ? (
        <RemoteControlBar
          compact={phoneGuest}
          stageAvailable={panelAvailable}
          stageActive={showGuestPanel}
          onToggleStage={toggleGuestView}
        />
      ) : (
        <ControlBar />
      )}
      {phoneGuest && showGuestMirror && (
        <div className="guest-mirror-note" role="note">
          只读预览 · 主机编排
        </div>
      )}
      <div className="main-row">
        {/*
          左侧检查器：面板挤占编排区宽度（不浮在上面），页签 + 拖动手柄在 Dock 里。
          点一下页签开关面板；按住手柄左右拖动改宽度。
        */}
        <Dock
          side="left"
          open={s.ui.inspector}
          tabs={[{ id: 'inspector', label: '检查器' }]}
          active="inspector"
          onSelect={() => s.setUi((u) => ({ inspector: !u.inspector }))}
          size={panelSize.inspW}
          onResize={panelSize.resizeInsp}
          resizeTitle="左右拖动调节检查器宽度"
          panelClass="inspector"
          ariaLabel="检查器"
        >
          <Inspector />
        </Dock>
        <Arrange />
      </div>

      {/*
        下方编辑部：所有下方面板（调音台 / Flex / 速度 / 和弦 / 歌词 / 音高线 /
        节拍器 / 段落）都在这一排页签里切换。点当前页签 = 收起；点别的 = 切换过去。
      */}
      {phoneGuest && showGuestPanel && moduleTabs.length === 0 && (
        <div className="phone-panel-empty" role="status">
          {collab.guest.state.sessionLoaded ? (
            <>
              <strong>等待主机分配面板</strong>
              <p>请主机在「设置 → 多设备协同 → 跨设备模块与设备布局」里，把调音台、节拍器、歌词等模块移给这台手机。</p>
              <span>也可以点上方「主机编排」只读查看主机画面。</span>
            </>
          ) : (
            <strong>正在载入主机工程…</strong>
          )}
        </div>
      )}

      {(moduleTabs.length > 0 || remoteTabs.length > 0) && !(phoneGuest && showGuestMirror) && (
        <Dock
          side="bottom"
          open={showGuestPanel || (s.ui.editorOpen && moduleTabs.length > 0)}
          tabs={moduleTabs}
          remoteTabs={remoteTabs}
          onRemoteSelect={(id, event) => {
            setModuleMenu({ moduleId: id as ModuleId, x: event.clientX, y: event.clientY, source: 'remote' })
            setToolMenu(null)
          }}
          active={activeModule?.id}
          onSelect={(id) =>
            s.setUi((u) =>
              showGuestPanel
                ? { editorOpen: true, editor: id as EditorTab }
                : u.editorOpen && u.editor === id
                  ? { editorOpen: false }
                  : { editorOpen: true, editor: id as EditorTab },
            )
          }
          size={panelSize.bottomH}
          onResize={panelSize.resizeBottom}
          resizeTitle="上下拖动调节下方面板高度"
          panelClass="editor-pane"
          ariaLabel="下方面板"
          onTabDragStart={moduleView.canDrag ? startModuleDrag : undefined}
          onTabMenu={
            moduleView.workspace && moduleView.selfId
              ? (id, x, y) => {
                  setModuleMenu({ moduleId: id as ModuleId, x, y, source: 'tab' })
                  setToolMenu(null)
                }
              : undefined
          }
        >
          {moduleTabs.length > 0 ? <EditorPane moduleId={activeModule?.id as EditorTab | undefined} /> : null}
        </Dock>
      )}

      {toolMenu && (
        <ContextMenu
          x={toolMenu.x}
          y={toolMenu.y}
          onClose={() => setToolMenu(null)}
          items={TOOLS.map((t) => ({
            label: `${t.icon}  ${t.label}`,
            shortcut: t.key.toUpperCase(),
            key: t.key,
            checked: s.ui.tool === t.id,
            action: () => s.setUi({ tool: t.id as Tool }),
          }))}
        />
      )}
      {moduleMenu && (
        <ContextMenu
          x={moduleMenu.x}
          y={moduleMenu.y}
          onClose={() => setModuleMenu(null)}
          items={moduleMenuItems}
        />
      )}
      {moduleToast && (
        <div className="module-toast" role="status" aria-live="polite" aria-atomic="true">
          <span>{moduleToast.text}</span>
          {moduleToast.undo && (
            <button
              type="button"
              className="module-toast-action"
              onClick={() => {
                const undo = moduleToast.undo
                setModuleToast(null)
                undo?.()
              }}
            >
              撤回
            </button>
          )}
          <button type="button" className="module-toast-close" aria-label="关闭提示" onClick={() => setModuleToast(null)}>
            ×
          </button>
        </div>
      )}
      <StatusBar />
      <AskDialog />
      <ModuleDragOverlay drag={moduleDrag} targets={dropTargets} />
    </div>
  )
}
