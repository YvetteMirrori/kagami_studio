/** 功能包里的一个可调参数（核心把它渲染成滑块） */
export interface FeatureParam {
  id: string
  label: string
  /** 悬停提示 / 说明 */
  hint?: string
  min: number
  max: number
  step: number
  /** 工程里没存过值时用这个 */
  defaultValue: number
  /** 显示时的倍数：例如存 0..1、显示 0..100 */
  displayScale?: number
  unit?: string
  /** 根据节拍器当前状态判断能否调（例如三连音不摇摆） */
  disabled?: (ctx: { subdivision: number }) => boolean
}

/**
 * 一个可选功能模块。功能包（plugin package，type=feature）的 manifest.id 必须能在这里找到。
 *
 * 代码随应用一起分发（「功能包」只负责启用 / 移除，不执行包里的脚本），
 * 这样第三方包不会带来代码执行风险；未安装功能包时功能不出现、也不生效。
 */
export interface FeatureModule {
  id: string
  /** 列表和控件上的名字（功能包 manifest 的 label 可覆盖） */
  label: string
  params: FeatureParam[]
  /**
   * 改写“第 k 步在一拍里的位置”：pos 是默认位置 0..1（k/sub），返回改后的位置。
   * 返回 pos 表示这一步不改。params 是工程里该功能保存的参数（缺的用 defaultValue 补）。
   */
  warpStep?: (pos: number, ctx: { k: number; sub: number; params: Record<string, number> }) => number
}
