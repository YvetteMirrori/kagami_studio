/**
 * 输出延迟补偿：敲击测量的纯统计部分（中位数 / 预热 / 离群 / 稳定性判断）。
 * 设备 profile 在 latencyProfiles.ts，麦克风回环测量在 loopback.ts。
 *
 * 延迟的作用：引擎在 `heardSeconds` / `heardAt` 里减去它（播放线、录音对齐），
 * 在 `scheduleWindow` 里把格子的 emitStep 推迟它（格子高亮）—— 让看到的对上听到的。
 * 不改音频在时间轴上的位置。
 */

export const MAX_LATENCY_MS = 500

/** tap 测量：前几下是找节奏，不计入 */
export const TAP_WARMUP = 2
/** 需要敲的总次数 */
export const TAP_COUNT = 10
/** 离中位数超过这么多毫秒的算离群，不参与统计 */
export const TAP_OUTLIER_MS = 40
/** 留下的数据极差超过这么多毫秒 → 认为敲得不太稳，不应用 */
export const TAP_UNSTABLE_MS = 60
/** 去掉离群后至少要有这么多次，才敢用 */
export const TAP_MIN_KEPT = 4

export function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export interface TapSummary {
  /** 数据够稳、可以应用 */
  ok: boolean
  /** 去掉预热和离群后的中位数（ms） */
  medianMs: number
  /** 参与统计的次数 */
  kept: number
  /** 被当成离群丢掉的次数 */
  outliers: number
  /** 预热次数 */
  warmup: number
  /** 留下的数据极差（ms），用来判断稳不稳 */
  spreadMs: number
}

/** 把 10 次 tap 的延迟（ms）汇总成一次可应用的值 */
export function summarizeTaps(tapsMs: number[]): TapSummary {
  const warmup = Math.min(TAP_WARMUP, tapsMs.length)
  const rest = tapsMs.slice(warmup)
  if (rest.length === 0) {
    return { ok: false, medianMs: 0, kept: 0, outliers: 0, warmup, spreadMs: 0 }
  }
  const med = median(rest)
  const kept = rest.filter((x) => Math.abs(x - med) <= TAP_OUTLIER_MS)
  const outliers = rest.length - kept.length
  if (kept.length === 0) {
    return { ok: false, medianMs: 0, kept: 0, outliers, warmup, spreadMs: 0 }
  }
  const m = median(kept)
  const spreadMs = Math.max(...kept) - Math.min(...kept)
  return {
    ok: kept.length >= TAP_MIN_KEPT && spreadMs <= TAP_UNSTABLE_MS,
    medianMs: Math.max(0, Math.round(m)),
    kept: kept.length,
    outliers,
    warmup,
    spreadMs: Math.round(spreadMs),
  }
}
