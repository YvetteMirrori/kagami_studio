import type { ButtonHTMLAttributes } from 'react'

/**
 * 按钮。
 *
 * 样式沿用现有的 `.quick-cfg-btn`（视觉零变化），只把「变体」和「尺寸」
 * 变成显式的 prop —— 以前是各处在 className 里手拼 `quick-cfg-btn primary`，
 * 想加一种新样式就得改所有调用点。
 */
export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger'
export type ControlSize = 'sm' | 'md'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ControlSize
  /** 占满一行 */
  block?: boolean
}

export function Button({
  variant = 'default',
  size = 'md',
  block = false,
  className = '',
  type = 'button',
  ...rest
}: ButtonProps) {
  const cls = [
    'quick-cfg-btn',
    variant !== 'default' && variant,
    size === 'sm' && 'ctl-sm',
    block && 'ctl-block',
    className,
  ]
    .filter(Boolean)
    .join(' ')
  return <button type={type} className={cls} {...rest} />
}
