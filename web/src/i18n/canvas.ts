/**
 * Canvas 文字的翻译。
 *
 * 界面上有一小部分文案是直接画进 canvas 的（编排区的空态提示、和弦轨提示、
 * Flex 标记等），它们不是 DOM 文本节点，`i18n/dom.tsx` 的翻译层看不到。
 * 所以这里给 `fillText` / `strokeText` / `measureText` 打一个补丁：
 * 画之前先查一次译文表，有译文就画译文。
 *
 * 为什么不去改每个调用点：canvas 绘制代码在 Arrange.tsx 里散着几十处，
 * 每处都套 `t()` 既啰嗦又容易漏；补一层原型方法能一次覆盖，且不影响
 * 未翻译的语言（查不到译文就原样画）。
 *
 * 注意：`measureText` 也要补，否则按原文宽度排版、按译文绘制，文字会错位。
 */

type Translate = (text: string) => string | null

let translateFn: Translate | null = null
let installed = false

/** 由 I18nProvider / TranslateDom 在语言变化时调用；传 null 表示恢复原文 */
export function setCanvasTranslator(fn: Translate | null): void {
  translateFn = fn
}

function translate(text: unknown): string | null {
  if (!translateFn || typeof text !== 'string' || !text) return null
  return translateFn(text)
}

/** 安装补丁（幂等）。应用启动时调一次即可。 */
export function installCanvasI18n(): void {
  if (installed || typeof CanvasRenderingContext2D === 'undefined') return
  installed = true

  const proto = CanvasRenderingContext2D.prototype

  const fillText = proto.fillText
  proto.fillText = function (
    this: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth?: number,
  ) {
    const out = translate(text) ?? text
    if (maxWidth === undefined) fillText.call(this, out, x, y)
    else fillText.call(this, out, x, y, maxWidth)
  } as typeof proto.fillText

  const strokeText = proto.strokeText
  proto.strokeText = function (
    this: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth?: number,
  ) {
    const out = translate(text) ?? text
    if (maxWidth === undefined) strokeText.call(this, out, x, y)
    else strokeText.call(this, out, x, y, maxWidth)
  } as typeof proto.strokeText

  const measureText = proto.measureText
  proto.measureText = function (this: CanvasRenderingContext2D, text: string) {
    return measureText.call(this, translate(text) ?? text)
  } as typeof proto.measureText
}
