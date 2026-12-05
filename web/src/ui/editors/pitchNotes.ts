/** 音高线 → 音符块（按半音归类），以及显示的音高范围 */

export interface PitchNote {
  start: number
  end: number
  /** MIDI 音高（输入是什么音高就是什么：人声线已经加了移调） */
  midi: number
}

/** 一个音最短多少帧（10 毫秒一帧）：再短的多半是滑音、装饰音的经过 */
const MIN_FRAMES = 6
/** 归半音前先做中值平滑的窗口（帧），压掉颤音和换音时的抖动 */
const SMOOTH = 7

/**
 * 把连续的音高线归成音符：先对半音做中值平滑，再把连续同一个半音的帧并成一个音。
 * times 是每帧在时间线上的秒（剪开、挪开的地方会跳，跳的地方断开）
 */
export function notesOf(times: number[], cents: number[], hop: number): PitchNote[] {
  const n = cents.length
  const semi = cents.map((c) => (c > 0 ? Math.round(c / 100) : 0))
  const smooth = semi.map((v, i) => {
    if (!v) return 0
    const win: number[] = []
    for (let k = Math.max(0, i - (SMOOTH >> 1)); k <= Math.min(n - 1, i + (SMOOTH >> 1)); k++) if (semi[k]) win.push(semi[k])
    win.sort((a, b) => a - b)
    return win[win.length >> 1]
  })
  const out: PitchNote[] = []
  let i = 0
  while (i < n) {
    if (!smooth[i]) {
      i++
      continue
    }
    let j = i + 1
    while (j < n && smooth[j] === smooth[i] && Math.abs(times[j] - times[j - 1] - hop) <= hop) j++
    if (j - i >= MIN_FRAMES) out.push({ start: times[i], end: times[j - 1] + hop, midi: smooth[i] })
    i = j
  }
  return out
}

/**
 * 显示的音高范围（MIDI，含两头）：唱到的音（去掉最极端的 1%）上下各留两个半音，至少一个半八度多。
 * 一个音都没有时用默认范围，按移调（音分）挪
 */
export function pitchRange(cents: number[], emptyShift = 0): { lo: number; hi: number } {
  const voiced = cents.filter((c) => c > 0).sort((a, b) => a - b)
  let lo = 52
  let hi = 72
  if (voiced.length) {
    const p = (q: number) => voiced[Math.min(voiced.length - 1, Math.floor(q * voiced.length))]
    lo = Math.floor(p(0.01) / 100) - 2
    hi = Math.ceil(p(0.99) / 100) + 2
  } else {
    lo += Math.round(emptyShift / 100)
    hi += Math.round(emptyShift / 100)
  }
  const min = 15
  if (hi - lo < min) {
    const mid = (hi + lo) / 2
    lo = Math.floor(mid - min / 2)
    hi = lo + min
  }
  return { lo, hi }
}
