import { useEffect } from 'react'

import { installCanvasI18n, setCanvasTranslator } from './canvas'

import { useLang } from './index'

/**
 * 把界面上的中文原文替换成当前语言。
 *
 * 为什么用 DOM 层而不是给每个组件加 `t()`：整个前端有 500 多条中文文案散在 40 多个
 * 文件里，逐个改成键式调用要动 700 多处，改完还容易漏。这里按「中文原文 → 译文」
 * 查表，在渲染后统一替换 —— 组件代码一行都不用动，新文案只要往语言包表里加一行
 * 就能翻译。
 *
 * 覆盖范围与限制：
 *   · 文本节点（保留首尾空白）与 title / placeholder / aria-label / alt 属性
 *   · 跳过 script / style / textarea / canvas 内部，以及带 data-no-i18n 的元素
 *   · 用户输入框里的值不动
 *   · 带动态内容的文案（模板字符串拼出来的）只能匹配到表里有的原文，
 *     拼了数字的句子要在语言包里用 `{}` 占位才能翻（见 patterns）
 *
 * 切回中文时把原文还回去；组件重渲染写回中文也会被观察器再翻一次。
 */

const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'] as const
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CANVAS', 'CODE'])

/**
 * 把「已选择 {0} 个片段」这类模板原文编成正则，捕获组按顺序填进译文。
 *
 * 注意键的形式：源码里写的是模板字符串 `${...}`，但清单和译文表在生成时
 * 已经统一规范化成 `{0} {1}`（见 tools/make-i18n-list.py 的 canonical()）。
 * 所以这里必须按 `{n}` 切 —— 早先按 `${...}` 切，导致**所有模板键在运行时
 * 都不生效**（139 条），界面上「剪切选中的片段（Ctrl+X）」这类提示一直是中文。
 */
function compile(key: string): { re: RegExp; slots: number; literals: number } | null {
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

function fill(output: string, groups: string[]): string {
  return output.replace(/\{(\d+)\}/g, (_, i: string) => groups[Number(i)] ?? '')
}

// 原文记录放在模块级：跨语言切换必须复用同一份，否则切过去以后会把
// 「上一次的译文」当成原文，界面就停在上一种语言不动了（实测过）。
const originals = new WeakMap<Node, string>()
const originalAttrs = new WeakMap<Element, Map<string, string>>()
/** 我们最后一次写进节点的值，用来区分「React 改了文本」和「还是我们写的」 */
const written = new WeakMap<Node, string>()

/**
 * 属性版的 written：元素 → (属性名 → 我们写进去的值)。
 *
 * 不能像文本节点那样「一个元素一个槽」：同一个按钮经常同时有 title 和 aria-label，
 * 两个属性会在同一个槽里互相覆盖，还原时就只有一个能还原回去，
 * 另一个永远停在旧语言（实测：切回中文后，带 aria-label 的走带按钮提示仍是阿拉伯语）。
 */
const writtenAttrs = new WeakMap<Element, Map<string, string>>()

installCanvasI18n()

/**
 * 让 canvas 重画一次。
 *
 * canvas 里的文字在绘制时就固定下来了，切语言后不重画就还是旧语言。
 * 编排区那几个 canvas 都监听 window 的 resize 来做重排，所以派发一个 resize
 * 事件就能让它们重新绘制 —— 比给每个组件加 i18n 依赖省事得多。
 */
function redrawCanvases() {
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
}

export function TranslateDom() {
  const { lang, packs } = useLang()

  useEffect(() => {

    const pack = packs.find((p) => p.code === lang)
    const ui = pack?.ui

    /**
     * 把页面还原成中文原文（切回中文、或这门语言还没有词表时用）。
     *
     * 只还原「当前值确实是上次由我们写进去的」节点 —— 判据是 written 记录。
     * 菜单栏那种文案是 React 用 t() 直接渲染的，切换语言时 React 已经写好了新值，
     * 若无条件按 originals 还原就会把它打回旧值（实测：切回中文后顶部菜单栏
     * 仍然是英文）。
     */
    const restoreAll = () => {
      const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        const node = n as Text
        const current = node.nodeValue
        const mine = written.get(node)
        if (mine === undefined || mine !== current) continue // 不是我们写的，别动
        const orig = originals.get(node)
        if (orig !== undefined && current !== orig) node.nodeValue = orig
        written.delete(node)
      }
      document.body.querySelectorAll('[title],[placeholder],[aria-label],[alt]').forEach((el) => {
        const store = originalAttrs.get(el)
        const mine = writtenAttrs.get(el)
        if (!store || !mine) return
        // 逐个属性判断：只有「当前值确实是我们写的」才还原，React 写的不动
        mine.forEach((writtenValue, name) => {
          if (el.getAttribute(name) !== writtenValue) return
          const orig = store.get(name)
          if (orig !== undefined) el.setAttribute(name, orig)
        })
        writtenAttrs.delete(el)
      })
    }

    if (!ui || Object.keys(ui).length === 0) {
      restoreAll()
      setCanvasTranslator(null)
      redrawCanvases()
      return
    }

    const exact = new Map<string, string>()
    const patterns: { re: RegExp; output: string; literals: number }[] = []
    for (const [key, out] of Object.entries(ui)) {
      const compiled = compile(key)
      // 字面部分太短的模板（`{0}{1}`、`{0} {1}`）等于万能通配，会把后面所有
      // 更具体的键吃掉，而且它们自己的译文通常也是 `{0}{1}`（等于原文），
      // 匹配上等于没翻译。直接不进正则表。
      if (compiled && compiled.literals >= 2) {
        patterns.push({ re: compiled.re, output: out, literals: compiled.literals })
      } else {
        exact.set(key, out)
      }
    }
    // 具体的键优先：否则「{0} 条轨」会被更宽松的模板抢先匹配
    patterns.sort((a, b) => b.literals - a.literals)

    /** 翻译一段文本；翻不了返回 null（保留原文） */
    const translate = (raw: string): string | null => {
      const lead = raw.match(/^\s*/)?.[0] ?? ''
      const tail = raw.match(/\s*$/)?.[0] ?? ''
      const core = raw.slice(lead.length, raw.length - tail.length)
      if (!core) return null
      const hit = exact.get(core)
      if (hit !== undefined) return lead + hit + tail
      for (const p of patterns) {
        const m = p.re.exec(core)
        if (m) {
          // 占位符里的值本身可能也是界面文案：`打开{0}` + `检查器` →
          // 只翻前缀会得到 "Open 检查器"。这里对捕获到的每一段再做一次
          // **精确**查表（不递归走模板，避免自我循环）。
          const groups = m.slice(1).map((g) => exact.get(g) ?? g)
          return lead + fill(p.output, groups) + tail
        }
      }
      return null
    }

    /**
     * 中文没有词间空格，英文/俄文/阿拉伯文有。
     *
     * 界面上「速度」和「固定」是两个相邻文本节点，中文拼起来是「速度固定」没问题，
     * 直译成英文就变成 "TempoFixed"。这里在拼接处补一个空格：
     * 只有「相邻节点以字母/数字结尾、本节点译文以字母/数字开头、且两边都没空格」时才补，
     * 所以不会影响正常带空格的文本，也不会动中文和日文（它们本来就不该加）。
     */
    const WORD = /[\p{L}\p{N}]/u
    const spaced = lang !== 'zh-CN' && lang !== 'ja'

    /** 取节点「视觉上」前面的那段文字。
     *
     * 不能只看 previousSibling：`速度<span>固定</span>` 里「固定」是 span 的第一个
     * 子节点，它的 previousSibling 是 null，真正的邻居是 span 自己的前一个兄弟。
     * 所以找不到就往上走一层再看。
     *
     * 往上走会不会误判到无关内容？会，但代价很小：块首的前导空格会被 CSS 折叠掉，
     * 看不见。反过来漏了空格才是肉眼可见的错误（"TempoFixed"）。
     */
    const precedingText = (node: Node): string => {
      let cur: Node | null = node
      for (let depth = 0; cur && depth < 4; depth++) {
        let prev: Node | null = cur.previousSibling
        while (prev && prev.nodeType !== Node.TEXT_NODE && prev.nodeType !== Node.ELEMENT_NODE) {
          prev = prev.previousSibling
        }
        if (prev) {
          const text =
            prev.nodeType === Node.TEXT_NODE ? (prev.nodeValue ?? '') : (prev.textContent ?? '')
          if (text) return text
        }
        cur = cur.parentNode
      }
      return ''
    }

    const needsGapBefore = (node: Text, out: string): boolean => {
      if (!spaced || /^\s/.test(out) || !WORD.test(out[0] ?? '')) return false
      const text = precedingText(node)
      if (!text) return false
      return WORD.test(text[text.length - 1])
    }

    const skipped = (el: Element | null): boolean => {
      for (let e = el; e; e = e.parentElement) {
        if (SKIP_TAGS.has(e.tagName)) return true
        if (e.hasAttribute('data-no-i18n')) return true
        if (e instanceof HTMLElement && e.isContentEditable) return true
      }
      return false
    }



    const doText = (node: Text) => {
      if (skipped(node.parentElement)) return
      const current = node.nodeValue ?? ''
      // 如果当前值不是我们上次写进去的，说明 React 重新渲染改写了它 ——
      // 这时它才是新的「原文」。以前这里只认第一次见到的值，导致切换语言后
      // 旧译文被当成原文，界面出现两种语言混排（俄语菜单里夹阿拉伯语对话框）。
      if (written.get(node) !== current) originals.set(node, current)
      const src = originals.get(node) ?? current
      const translated = translate(src)
      if (translated !== null) {
        // 相邻中文片段拼成外语时补空格：「速度」+「固定」→ "Tempo Fixed"
        const out = needsGapBefore(node, translated) ? ' ' + translated : translated
        if (out !== current) {
          node.nodeValue = out
          written.set(node, out)
        }
      }
    }

    const doAttrs = (el: Element) => {
      if (skipped(el)) return
      let store = originalAttrs.get(el)
      if (!store) {
        store = new Map()
        originalAttrs.set(el, store)
      }
      let mine = writtenAttrs.get(el)
      if (!mine) {
        mine = new Map()
        writtenAttrs.set(el, mine)
      }
      for (const name of ATTRS) {
        const cur = el.getAttribute(name)
        if (cur === null) continue
        // 同理：值被 React 改过就更新原文；还是我们写的那份就沿用原记录
        if (mine.get(name) !== cur) store.set(name, cur)
        const src = store.get(name) ?? cur
        const out = translate(src)
        
        if (out !== null && out !== cur) {
          el.setAttribute(name, out)
          mine.set(name, out)
        }
      }
    }

    const walk = (root: Node) => {
      if (root.nodeType === Node.TEXT_NODE) {
        doText(root as Text)
        return
      }
      if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return
      const el = root as Element
      if (root.nodeType === Node.ELEMENT_NODE) doAttrs(el)
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let n = tw.nextNode(); n; n = tw.nextNode()) doText(n as Text)
      if (el.querySelectorAll) {
        el.querySelectorAll('[title],[placeholder],[aria-label],[alt]').forEach(doAttrs)
      }
    }

    walk(document.body)

    // canvas 里的文字不经过 DOM，把翻译函数交给 canvas 补丁
    setCanvasTranslator(translate)
    redrawCanvases()

    const obs = new MutationObserver((records) => {
      for (const rec of records) {
        if (rec.type === 'characterData' && rec.target.nodeType === Node.TEXT_NODE) {
          doText(rec.target as Text)
        } else if (rec.type === 'childList') {
          rec.addedNodes.forEach(walk)
        } else if (rec.type === 'attributes' && rec.target.nodeType === Node.ELEMENT_NODE) {
          // 属性也要跟着变：React 重渲染时会把 title 改回中文（例如选中状态变了、
          // 快捷键前缀变了），只监听 childList 的话这些提示就永远停在原文。
          // 实测：走带/工具栏上「剪切选中的片段（Ctrl+X）」这类 22 条提示一直是中文。
          const el = rec.target as Element
          const name = rec.attributeName ?? ''
          // 我们自己写进去的值也会触发这条记录，跳过，否则会无限循环
          if (writtenAttrs.get(el)?.get(name) === el.getAttribute(name)) continue
          doAttrs(el)
        }
      }
    })
    obs.observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['title', 'placeholder', 'aria-label', 'alt'],
    })

    return () => {
      obs.disconnect()
      // 注意：这里**不要**还原中文。
      // 切语言时 React 已经用新语言重渲染过一轮，此时还原会把菜单栏之类刚渲染好的
      // 文案打回旧值；而新一轮 effect 又会用 originals 里记录的中文重新翻译，
      // 于是两边的时序一错位，界面就停在上一种语言（实测：从阿拉伯语切回来，
      // 顶部菜单栏一直是阿拉伯语）。
      // 新的一轮直接从 originals 记录的原文翻译成新语言，不需要先还原。
    }
  }, [lang, packs])

  return null
}
