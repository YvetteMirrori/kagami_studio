import { DIRECTION_LABELS, type WorkspaceDevice } from './workspace'
import type { ModuleDragInfo } from './useModuleDrag'

/**
 * 拖动模块时的浮层：
 * - 上方是稳定的设备目标卡片（鼠标/触屏都能把模块拖到卡片上松手）；
 * - 鼠标/触控笔还会高亮窗口边缘，兼容原有的边缘拖拽；
 * - 跟手的模块名浮签只作视觉提示，不接收指针事件。
 */
export default function ModuleDragOverlay({ drag, targets }: { drag: ModuleDragInfo | null; targets: WorkspaceDevice[] }) {
  if (!drag) return null
  const edge = drag.dropMode === 'edge' ? drag.edge : null
  const ready = !!drag.dropMode && !!drag.targetId
  const touch = drag.pointerType === 'touch'
  let hint: string
  if (targets.length === 0) {
    hint = '当前没有可接收模块的在线设备'
  } else if (ready) {
    hint = `松手把「${drag.label}」移到「${drag.targetName}」${drag.inferred && edge ? `（并记住它在${DIRECTION_LABELS[edge]}）` : ''}`
  } else if (edge) {
    hint = `${DIRECTION_LABELS[edge]}没有可接收的在线设备，换一个边缘或拖到设备卡片`
  } else {
    hint = touch ? `把「${drag.label}」拖到上方设备卡片后松手` : `把「${drag.label}」拖到设备卡片，或窗口边缘`
  }
  return (
    <div className="module-drag-layer" aria-hidden>
      {edge && <div className={`module-drag-edge edge-${edge} ${ready ? 'ready' : 'blocked'}`} />}
      <div className="module-drop-tray">
        <div className="module-drop-title">
          <span className="module-drop-title-name">{drag.label}</span>
          <span>{touch ? '把模块拖到目标设备卡片' : '拖到设备卡片，或窗口边缘'}</span>
        </div>
        <div className="module-drop-cards">
          {targets.map((device) => {
            const active = ready && drag.targetId === device.id && drag.dropMode === 'card'
            const edgeTarget = ready && drag.targetId === device.id && drag.dropMode === 'edge'
            return (
              <div
                key={device.id}
                data-module-drop-device={device.id}
                className={`module-drop-card ${device.kind === 'host' ? 'host' : ''} ${active ? 'active' : ''} ${edgeTarget ? 'edge-target' : ''}`}
              >
                <span className="module-drop-card-name">{device.name}</span>
                <span className="module-drop-card-kind">{device.kind === 'host' ? '主机' : '设备'}</span>
              </div>
            )
          })}
        </div>
        <div className={`module-drag-hint ${ready ? 'ready' : ''}`}>{hint}</div>
      </div>
      <div className="module-drag-ghost" style={{ left: drag.x, top: drag.y }}>
        <span className="module-drag-ghost-label">{drag.label}</span>
        <span className="module-drag-ghost-sub">{ready ? `松手 → ${drag.targetName}` : touch ? '拖到设备卡片' : '拖到设备卡片或边缘'}</span>
      </div>
    </div>
  )
}
