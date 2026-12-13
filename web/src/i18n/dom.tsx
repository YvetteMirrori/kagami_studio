import { useEffect } from 'react'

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

/** 把「已选择 ${n} 个片段」这类模板原文编成正则，捕获组按顺序填进译文 */
function compile(key: string): { re: RegExp; slots: number } | null {
  if (!key.includes('${')) return null
  let slots = 0
  const parts = key.split(/\$\{[^}]*\}/)
  let src = '^'
  parts.forEach((part, i) => {
    src += part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (i < parts.length - 1) {
      src += '([\\s\\S]*?)'
      slots += 1
    }
  })
  src += '$'
  return { re: new RegExp(src), slots }
}

function fill(output: string, groups: string[]): string {
  return output.replace(/\{(\d+)\}/g, (_, i: string) => groups[Number(i)] ?? '')
}

export function TranslateDom() {
  const { lang, packs } = useLang()

  useEffect(() => {
    const pack = packs.find((p) => p.code === lang)
    const ui = pack?.ui
    if (!ui || Object.keys(ui).length === 0) return

    const exact = new Map<string, string>()
    const patterns: { re: RegExp; output: string }[] = []
    for (const [key, out] of Object.entries(ui)) {
      const compiled = compile(key)
      if (compiled) patterns.push({ re: compiled.re, output: out })
      else exact.set(key, out)
    }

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
        if (m) return lead + fill(p.output, m.slice(1)) + tail
      }
      return null
    }

    const skipped = (el: Element | null): boolean => {
      for (let e = el; e; e = e.parentElement) {
        if (SKIP_TAGS.has(e.tagName)) return true
        if (e.hasAttribute('data-no-i18n')) return true
        if (e instanceof HTMLElement && e.isContentEditable) return true
      }
      return false
    }

    const originals = new WeakMap<Node, string>()
    const originalAttrs = new WeakMap<Element, Map<string, string>>()

    const doText = (node: Text) => {
      if (skipped(node.parentElement)) return
      const current = node.nodeValue ?? ''
      if (!originals.has(node)) originals.set(node, current)
      const src = originals.get(node) ?? current
      const out = translate(src)
      if (out !== null && out !== current) node.nodeValue = out
    }

    const doAttrs = (el: Element) => {
      if (skipped(el)) return
      let store = originalAttrs.get(el)
      if (!store) {
        store = new Map()
        originalAttrs.set(el, store)
      }
      for (const name of ATTRS) {
        const cur = el.getAttribute(name)
        if (cur === null) continue
        if (!store.has(name)) store.set(name, cur)
        const src = store.get(name) ?? cur
        const out = translate(src)
        if (out !== null && out !== cur) el.setAttribute(name, out)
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

    const obs = new MutationObserver((records) => {
      for (const rec of records) {
        if (rec.type === 'characterData' && rec.target.nodeType === Node.TEXT_NODE) {
          doText(rec.target as Text)
        } else if (rec.type === 'childList') {
          rec.addedNodes.forEach(walk)
        }
      }
    })
    obs.observe(document.body, { childList: true, characterData: true, subtree: true })

    return () => {
      obs.disconnect()
      // 切回中文：把原文还回去
      const restore = (root: Node) => {
        const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let n = tw.nextNode(); n; n = tw.nextNode()) {
          const node = n as Text
          const orig = originals.get(node)
          if (orig !== undefined && node.nodeValue !== orig) node.nodeValue = orig
        }
      }
      restore(document.body)
      document.body.querySelectorAll('[title],[placeholder],[aria-label],[alt]').forEach((el) => {
        const store = originalAttrs.get(el)
        if (!store) return
        store.forEach((v, k) => el.setAttribute(k, v))
      })
    }
  }, [lang, packs])

  return null
}
