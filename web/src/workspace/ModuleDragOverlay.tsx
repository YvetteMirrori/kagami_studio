import { DIRECTION_LABELS } from './workspace'
import type { ModuleDragInfo } from './useModuleDrag'

/** 拖动模块时的浮层：跟着指针的模块名 + 窗口边缘高亮 + 目标设备提示。 */
export default function ModuleDragOverlay({ drag }: { drag: ModuleDragInfo | null }) {
  if (!drag) return null
  const edge = drag.edge
  const ready = !!drag.targetId
  return (
    <div className="module-drag-layer" aria-hidden>
      {edge && <div className={`module-drag-edge edge-${edge} ${ready ? 'ready' : 'blocked'}`} />}
      <div className="module-drag-ghost" style={{ left: drag.x, top: drag.y }}>
        <span className="module-drag-ghost-label">{drag.label}</span>
        <span className="module-drag-ghost-sub">拖到窗口边缘</span>
      </div>
      <div className={`module-drag-hint ${ready ? 'ready' : ''}`}>
        {ready
          ? `松手把「${drag.label}」移到「${drag.targetName}」${drag.inferred && edge ? `（并记住它在${DIRECTION_LABELS[edge]}）` : ''}`
          : edge
            ? `${DIRECTION_LABELS[edge]}没有可接收的在线设备，换一个边缘试试`
            : `把「${drag.label}」拖到朝向另一台设备的窗口边缘`}
      </div>
    </div>
  )
}
