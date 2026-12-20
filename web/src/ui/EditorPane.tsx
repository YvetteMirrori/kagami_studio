import { useSession, type EditorTab } from '../daw/sessionContext'
import { MODULE_REGISTRY } from '../workspace/modules'

/**
 * 下方区域的内容。
 *
 * 模块由 workspace/modules.ts 的注册表提供；工作区把模块分配给不同设备时，
 * App 传入该设备当前可见的模块 id。未传时沿用旧的 ui.editor 行为。
 */
export default function EditorPane({ moduleId }: { moduleId?: EditorTab }) {
  const s = useSession()
  const id = moduleId ?? s.ui.editor
  const Component = MODULE_REGISTRY[id]?.component
  return <div className="editor-body">{Component ? <Component /> : null}</div>
}
