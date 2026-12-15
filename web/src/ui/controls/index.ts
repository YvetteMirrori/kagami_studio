/**
 * 基础控件。
 *
 * 这些组件**不引入新的视觉**：按钮、开关、滑块、分段选择器渲染出来的 DOM 和
 * CSS class 跟以前手写的一模一样，只是把重复的结构和 className 拼接收敛到一处，
 * 并给「变体 / 尺寸」留出显式入口（个性化要用）。
 *
 * 用法：
 *   import { Button, Section, Slider, Toggle } from '../ui/controls'
 */

export { Button, type ButtonProps, type ButtonVariant, type ControlSize } from './Button'
export { Segmented, type SegmentedOption, type SegmentedProps } from './Segmented'
export { Slider, type SliderProps } from './Slider'
export { Toggle, type ToggleProps } from './Toggle'
export { Section, type SectionProps } from './Section'
export { Row, type RowProps } from './Row'
export { Field, type FieldProps } from './Field'
export { Block, type BlockProps } from './Block'
export { EditorForm, type EditorFormProps } from './EditorForm'
export { EditorRow, type EditorRowProps } from './EditorRow'
export { Collapse, type CollapseProps } from './Collapse'
export {
  Panel,
  StatGrid,
  Stat,
  EmptyState,
  Hint,
  type PanelProps,
  type EmptyStateProps,
  type EmptyStateVariant,
} from './Panel'
