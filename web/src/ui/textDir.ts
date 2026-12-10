/**
 * 判断一行文字的方向（RTL / LTR）。
 *
 * 用途：`<input dir="auto">` 浏览器会自己算，但 **canvas 不会** ——
 * `ctx.fillText` 用的是 canvas 元素的计算方向，不会按文字内容自动判断。
 * 所以画布上画歌词时要先算一次，再设 `ctx.direction`。
 *
 * 规则和 Unicode 的「段落方向」一致：看**第一个强方向字符**。
 * 数字、标点、空格、emoji 都算弱字符，跳过不算。
 */

/** 从右往左书写的文字范围 */
const RTL =
  /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u0780-\u07BF\u07C0-\u07FF\u0800-\u083F\u0840-\u085F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u

/** 有「强方向」的普通字母（数字、标点、符号不算） */
const STRONG_LETTER = /\p{L}/u

export function textDir(text: string): 'rtl' | 'ltr' {
  for (const ch of text) {
    if (RTL.test(ch)) return 'rtl'
    if (STRONG_LETTER.test(ch)) return 'ltr'
  }
  return 'ltr'
}

/**
 * 在 canvas 上画一行可能混排的文字。
 *
 * @param align 文字相对 x 的位置。
 *   - `'left'`（默认）：文字的**左边缘**贴 x。时间线上用这个 ——
 *     块起点 = 这句开始唱的时刻，不能让 RTL 把文字往左铺到块外面去。
 *   - `'right'`：文字的右边缘贴 x（右对齐的列表场景用）。
 *
 * 注意：`textAlign` 的 `left/right` 是绝对方向，不受 `direction` 影响，
 * 所以这两个可以分开控制。
 */
export function fillTextDir(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  align: 'left' | 'right' = 'left',
): void {
  const prevDir = g.direction
  const prevAlign = g.textAlign
  g.direction = textDir(text)
  g.textAlign = align
  g.fillText(text, x, y)
  g.direction = prevDir
  g.textAlign = prevAlign
}
