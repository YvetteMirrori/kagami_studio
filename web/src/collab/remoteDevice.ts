/**
 * 远端设备形态判断（纯逻辑，便于测试）。
 *
 * 手机默认进入面板优先外壳：隐藏主机编排/工具，只显示紧凑传输条和面板；
 * 平板继续使用模块工作台；没有触控的桌面访客保持主机画面。
 * 判断只是默认值，界面始终允许用户手动切到「主机画面」。
 */

export type RemoteDeviceClass = 'phone' | 'tablet' | 'desktop'

/** 短边不超过这个 CSS 像素值且支持触控时，按手机处理。 */
export const PHONE_MAX_SHORT_SIDE = 600

export function detectRemoteDeviceClass(touch: boolean, shortSide: number): RemoteDeviceClass {
  if (!touch) return 'desktop'
  if (!Number.isFinite(shortSide) || shortSide <= 0) return 'tablet'
  return shortSide <= PHONE_MAX_SHORT_SIDE ? 'phone' : 'tablet'
}
