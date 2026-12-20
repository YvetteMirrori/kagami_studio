/**
 * i18n 模板匹配：把「已选择 {0} 个片段」这类带占位符的原文编成正则，捕获组按顺序填进译文。
 *
 * 注意键的形式：源码里写的是模板字符串 `${...}`，但清单和译文表在生成时
 * 已经统一规范化成 `{0} {1}`（见 tools/make-i18n-list.py 的 canonical()）。
 * 所以这里必须按 `{n}` 切 —— 早先按 `${...}` 切，导致**所有模板键在运行时
 * 都不生效**（139 条），界面上「剪切选中的片段（Ctrl+X）」这类提示一直是中文。
 */

export interface CompiledTemplate {
  re: RegExp
  /** 占位符个数（也就是捕获组个数） */
  slots: number
  /** 字面部分的总长度：用来判断这个模板是否过于宽松（`{0}{1}` 这种等于万能通配） */
  literals: number
}

/** 把带 `{n}` 占位符的模板原文编成正则；没有占位符（不是模板）时返回 null */
export function compile(key: string): CompiledTemplate | null {
  if (!/\{\d+\}/.test(key)) return null
  let slots = 0
  let literals = 0
  const parts = key.split(/\{\d+\}/)
  let src = '^'
  parts.forEach((part, i) => {
    // 字面部分的总长度：用来判断这个模板是否过于宽松（`{0}{1}` 这种等于万能通配）
    literals += part.trim().length
    src += part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (i < parts.length - 1) {
      src += '([\\s\\S]*?)'
      slots += 1
    }
  })
  src += '$'
  return { re: new RegExp(src), slots, literals }
}

/** 把译文里的 `{n}` 换成对应的捕获组；越界或缺省的填空串 */
export function fill(output: string, groups: string[]): string {
  return output.replace(/\{(\d+)\}/g, (_, i: string) => groups[Number(i)] ?? '')
}
