/**
 * 功能包（feature plugin）层：可选功能模块注册表 + 功能包 manifest 解析 / 安装。
 *
 * 一个功能包（plugin package，type=feature）只负责启用某个已注册的功能模块，
 * 不携带可执行代码。模块代码在 `features/*.ts`（目前是 swing.ts），只有安装
 * 了对应功能包才会出现在界面 / 引擎里。
 */

import './swing' // 注册内置功能模块（Swing）

export type { FeatureModule, FeatureParam } from './types'
export { featureModule, featureModules, registerFeature } from './registry'
export { swingRatio, swingStepOffset } from './swing'
export { parseFeaturePackFile, validateFeaturePack, type FeaturePack, type FeaturePackResult } from './featurePack'
export {
  featureEnabled,
  featurePacks,
  importFeaturePack,
  putFeaturePack,
  removeFeaturePack,
  useFeaturePacks,
} from './store'
export { buildStepTiming, type StepTiming } from './timing'
