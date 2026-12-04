import { SEPARATION_MODELS, type SeparationModel } from '../audio/stems'
import { separate } from '../daw/ops'
import type { EditorTab, Session } from '../daw/sessionContext'

/** 跑一个耗时操作：出错显示在状态栏；分析完打开对应的编辑器 */
export async function run(s: Session, fn: () => Promise<unknown>, editor?: EditorTab): Promise<void> {
  try {
    await fn()
    if (editor) s.setUi({ editor, editorOpen: true })
  } catch (e) {
    if ((e as Error).name === 'AbortError') return
    s.setStatus({ text: (e as Error).message, error: true })
  }
}

export async function runSeparation(s: Session, groupId: string, model: SeparationModel): Promise<void> {
  const group = s.doc.groups[groupId]
  if (!group) return
  const controller = new AbortController()
  const label = SEPARATION_MODELS.find((m) => m.id === model)?.label ?? model
  const phases: Record<string, string> = { uploading: '上传中', queued: '排队中', loading: '加载模型', running: '分轨中', downloading: '下载分轨' }
  s.setStatus({ text: `分轨（${label}）：准备中…`, busy: true, cancel: () => controller.abort() })
  await run(s, () =>
    separate(s, group, model, controller.signal, (phase, value) =>
      s.setStatus({
        text: `分轨（${label}）：${phases[phase] ?? phase}`,
        busy: true,
        progress: phase === 'running' ? value : undefined,
        cancel: () => controller.abort(),
      }),
    ),
  )
  if (controller.signal.aborted) s.setStatus({ text: '已取消分轨' })
}
