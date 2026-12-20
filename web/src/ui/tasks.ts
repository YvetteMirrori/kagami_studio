import { SEPARATION_MODELS, type SeparationModel, type SeparationPhase } from '../audio/stems'
import { buildTempo, suggestTempoFactor, type TempoMode } from '../audio/tempoModel'
import { analyzePitch, analyzeTempo, applyDetectedTempo, pitchSource, scaleTempo, separate } from '../daw/ops'
import type { EditorTab, Session } from '../daw/sessionContext'
import { isNativeSeparationAvailable, separateNative } from '../platform/nativeStems'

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

const PHASES: Record<SeparationPhase, string> = {
  uploading: '上传中',
  queued: '排队中',
  loading: '加载模型',
  running: '分轨中',
  downloading: '下载分轨',
}

const modelLabel = (model: SeparationModel) => SEPARATION_MODELS.find((m) => m.id === model)?.label ?? model

export async function runSeparation(s: Session, groupId: string, model: SeparationModel): Promise<void> {
  const group = s.doc.groups[groupId]
  if (!group) return
  const controller = new AbortController()
  const label = modelLabel(model)
  s.setStatus({ text: `分轨（${label}）：准备中…`, busy: true, cancel: () => controller.abort() })
  await run(s, () =>
    separate(s, group, model, controller.signal, (phase, value) =>
      s.setStatus({
        text: `分轨（${label}）：${PHASES[phase] ?? phase}`,
        busy: true,
        progress: phase === 'running' ? value : undefined,
        cancel: () => controller.abort(),
      }),
    ),
  )
  if (controller.signal.aborted) s.setStatus({ text: '已取消分轨' })
}

/**
 * 用设备本机算力分轨（原生 ONNX Runtime，不下网络）。
 *
 * 平板实测约 7 分钟一首（PC 后端 19 秒），但不需要 PC 开机或同一网络。
 * 计算跑在前台服务里，切到别的 App 也不会中断。
 */
export async function runNativeSeparation(s: Session, groupId: string): Promise<void> {
  const group = s.doc.groups[groupId]
  if (!group) return
  if (!isNativeSeparationAvailable()) {
    s.setStatus({
      text: '本机分轨只能在 App 里用（需要原生 ONNX Runtime 和已安装的模型）',
      error: true,
    })
    return
  }
  const controller = new AbortController()
  const cancel = () => controller.abort()
  s.setStatus({ text: '本机分轨：准备音频…', busy: true, cancel })
  try {
    await separateNative(
      s,
      group,
      (done, total) =>
        s.setStatus({
          text: `本机分轨：第 ${done} / ${total} 段（切到后台也会继续跑）`,
          busy: true,
          progress: total > 0 ? done / total : undefined,
          cancel,
        }),
      controller.signal,
    )
  } catch (e) {
    if ((e as Error).name === 'AbortError') {
      s.setStatus({ text: '已取消本机分轨（没有写入任何文件）' })
    } else {
      s.setStatus({ text: (e as Error).message, error: true })
    }
  }
}

/** 等最新的工程里有这首歌的人声分轨（和它的音频），最多等 3 秒；等不到就用当时的 */async function untilVocals(s: Session, groupId: string): Promise<Session> {
  for (let waited = 0; ; waited += 50) {
    const cur = s.latest()
    const g = cur.doc.groups[groupId]
    const src = g ? pitchSource(cur, g) : null
    if ((src?.stem === 'vocals' && cur.buffers.has(src.id)) || waited >= 3000) return cur
    await new Promise((r) => setTimeout(r, 50))
  }
}

/** 一键扒歌用的分轨模型：六轨（人声、鼓、贝斯、吉他、钢琴、其他） */
const ONE_CLICK_MODEL: SeparationModel = 'htdemucs_6s'

const isAbort = (e: unknown) => (e as Error)?.name === 'AbortError'
const messageOf = (e: unknown) => (e as Error)?.message || '未知错误'

/**
 * 一键扒歌：识别速度 → 应用为项目速度（网格跟着歌走）→ 六轨分轨 → 用人声分轨识别人声音高线。
 * 先做速度（几秒就好，网格和节拍器马上能用），再分轨（最慢），音高线要等分出人声才准。某一步失败不影响后面，最后汇总。
 */
export async function runOneClick(s: Session, groupId: string): Promise<void> {
  const group = s.doc.groups[groupId]
  if (!group) return
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const failed: string[] = []
  const cancelled = () => s.setStatus({ text: '已取消一键扒歌（已经完成的步骤保留，可以撤销）' })

  // —— 1. 识别速度并应用 ——
  let tempoOk = false
  let bpm: number | null = null
  let tempoMode: TempoMode | null = null
  try {
    const pending = analyzeTempo(s, group, controller.signal)
    // analyzeTempo 自己会写状态栏，这里换成带步骤和"取消"的
    s.setStatus({ text: '一键扒歌 1/3：识别速度…', busy: true, cancel })
    const analysis = await pending
    if (controller.signal.aborted) return cancelled()
    const cur = s.latest()
    const g = cur.doc.groups[groupId]
    // 刚 dispatch 的识别结果不一定已经进了最新的工程，直接带上
    // 自动纠正明显的倍频误判（如把八分脉冲当拍点），再应用速度轨道
    const factor = suggestTempoFactor(analysis)
    const preview = g ? buildTempo(analysis, factor, g.name, { beatUnit: cur.doc.beatUnit }) : null
    tempoMode = preview?.mode ?? null
    tempoOk = !!g && applyDetectedTempo(cur, { ...g, analysis }, factor, true, tempoMode ?? 'auto')
    if (tempoOk && preview) {
      bpm = preview.model.kind === 'fixed' ? preview.model.bpm : (preview.model.average * 4) / cur.doc.beatUnit
    } else if (!tempoOk) failed.push('应用速度（拍点太少）')
  } catch (e) {
    if (isAbort(e)) return cancelled()
    failed.push(`识别速度：${messageOf(e)}`)
  }

  // —— 2. 六轨分轨 ——
  const label = modelLabel(ONE_CLICK_MODEL)
  let stemsOk = false
  try {
    s.setStatus({ text: `一键扒歌 2/3：分轨（${label}）准备中…`, busy: true, cancel })
    await separate(s.latest(), group, ONE_CLICK_MODEL, controller.signal, (phase, value) =>
      s.setStatus({
        text: `一键扒歌 2/3：分轨（${label}）${PHASES[phase] ?? phase}`,
        busy: true,
        progress: phase === 'running' ? value : undefined,
        cancel,
      }),
    )
    stemsOk = true
  } catch (e) {
    if (isAbort(e) || controller.signal.aborted) return cancelled()
    failed.push(`分轨：${messageOf(e)}`)
  }

  // —— 3. 人声音高线（要用人声分轨；分轨没成功就不做，用混音识别伴奏干扰太大）——
  let pitchOk = false
  if (stemsOk) {
    try {
      // 分轨刚加进工程，最新的工程里不一定马上就有：等人声分轨和它的音频都到了再识别（不然会用原始音频）
      const cur = await untilVocals(s, groupId)
      const g = cur.doc.groups[groupId]
      if (!g) throw new Error('找不到这首歌')
      const pending = analyzePitch(cur, g, controller.signal)
      // analyzePitch 自己会写状态栏，这里换成带步骤和"取消"的
      s.setStatus({ text: '一键扒歌 3/3：识别人声音高线…', busy: true, cancel })
      await pending
      pitchOk = true
    } catch (e) {
      if (isAbort(e) || controller.signal.aborted) return cancelled()
      failed.push(`人声音高线：${messageOf(e)}`)
    }
  }

  // —— 汇总 ——
  const doc = s.latest().doc
  const done = [
    tempoOk && `${bpm !== null ? `速度约 ${bpm.toFixed(0)} BPM、` : ''}拍号 ${doc.meters[0].beatsPerBar}/${doc.beatUnit}`,
    tempoOk && tempoMode === 'constant' && '恒速',
    stemsOk && '已分成六轨（主轨已静音）',
    pitchOk && '人声音高线已识别（下方「音高线」页）',
  ].filter(Boolean)
  const text = [
    done.length ? `一键扒歌完成：${done.join('；')}。` : '一键扒歌没有成功。',
    failed.length ? `没成功：${failed.join('；')}` : tempoOk ? '速度听着快一倍或慢一倍？点右边改。' : '',
  ].join('')
  s.setStatus({
    text,
    error: failed.length > 0,
    actions:
      tempoOk
        ? [
            { label: '速度 ÷2', title: '识别成了两倍速：两拍并成一拍（音频不动）', run: () => scaleTempo(s.latest(), 0.5) },
            { label: '速度 ×2', title: '识别成了一半速度：每拍拆成两拍（音频不动）', run: () => scaleTempo(s.latest(), 2) },
          ]
        : undefined,
  })
}
