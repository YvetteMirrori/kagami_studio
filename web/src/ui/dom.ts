/**
 * DOM 小工具。
 */

/**
 * 从事件目标往上找最近的匹配元素，找不到或目标不是元素时返回 null。
 *
 * 为什么不直接写 `(e.target as HTMLElement).closest(sel)`：
 *   · 事件目标是 window / document 时没有 closest，会抛 TypeError ——
 *     合成事件、或者键盘事件冒泡到 window 时就会踩到
 *   · 目标是文本节点时也没有 closest
 *   · 用 `as HTMLElement` 只是骗过编译器，运行时照样崩
 *
 * 用 instanceof Element 判断（同时覆盖 HTML 和 SVG 元素），安全返回 null。
 */
export function closestFrom(target: EventTarget | null | undefined, selector: string): Element | null {
  return target instanceof Element ? target.closest(selector) : null
}

/** 事件是不是发生在输入类控件上（此时不应该触发全局快捷键） */
export function isTypingTarget(target: EventTarget | null | undefined): boolean {
  return !!closestFrom(target, 'input, select, textarea, [contenteditable]')
}
