import { useCallback, useSyncExternalStore } from 'react'

/**
 * 分析相关的偏好设置。
 *
 * 目前只有一项：音高识别用哪个 CREPE 模型。
 *
 * 为什么要这个开关：后端原来的逻辑是「有显卡用 full（22.2 M 参数），
 * 只有 CPU 用 tiny（0.49 M 参数）」—— 两者参数量差 45 倍，识别的精细程度
 * 差很多，但界面上完全看不出来。同一首歌在两台电脑上跑出来的音高线不一样，
 * 用户没有任何线索。所以把它暴露出来。
 *
 * 存在 localStorage（按设备记）。选了具体模型就强制用它，和有没有显卡无关。
 */

const STORAGE_KEY = 'kagami.pitchModel'

export type PitchModel = 'auto' | 'tiny' | 'full'

export const PITCH_MODELS: { id: PitchModel; label: string; hint: string }[] = [
  { id: 'auto', label: '自动', hint: '有显卡时使用完整模型，仅 CPU 时使用小模型（原有行为）' },
  { id: 'tiny', label: '快', hint: '0.49 M 参数，1.9 MB。速度优先，细节较少' },
  { id: 'full', label: '准', hint: '22.2 M 参数，85 MB。识别更精细，CPU 上速度较慢' },
]

function readStored(): PitchModel {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v === 'tiny' || v === 'full' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

let current: PitchModel = readStored()
const listeners = new Set<() => void>()

export function getPitchModel(): PitchModel {
  return current
}

export function setPitchModel(m: PitchModel) {
  if (current === m) return
  current = m
  try {
    localStorage.setItem(STORAGE_KEY, m)
  } catch {
    // 隐私模式下写不进去，这次会话内仍然生效
  }
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function usePitchModel() {
  const model = useSyncExternalStore(subscribe, getPitchModel, getPitchModel)
  const set = useCallback((m: PitchModel) => setPitchModel(m), [])
  return { model, setModel: set }
}
