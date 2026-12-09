import { useMemo, useState } from 'react'

import { clearLogs, logsAsText, useLogs } from './testMode'

/**
 * 日志查看器：测试模式下记录的内容都在这里。
 *
 * 平板上的问题是「出错了看不到原因」，所以这个面板的重点是
 * 能把日志**拿走**——复制到剪贴板或者导出成文件。
 */

function stamp(t: number): string {
  const d = new Date(t)
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
}

export default function LogViewer({ onClose }: { onClose: () => void }) {
  const logs = useLogs()
  const [filter, setFilter] = useState<'all' | 'error'>('all')
  const [copied, setCopied] = useState('')

  const shown = useMemo(
    () => (filter === 'error' ? logs.filter((e) => e.level === 'error') : logs),
    [logs, filter],
  )

  const copy = async () => {
    const text = logsAsText()
    try {
      await navigator.clipboard.writeText(text)
      setCopied('已复制')
    } catch {
      // 剪贴板 API 在某些环境不可用，退回到老办法
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
        setCopied('已复制')
      } catch {
        setCopied('复制失败')
      }
    }
    setTimeout(() => setCopied(''), 1500)
  }

  const save = () => {
    const text = logsAsText()
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `kagami-log-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 3000)
    setCopied('已导出')
    setTimeout(() => setCopied(''), 1500)
  }

  const errorCount = logs.filter((e) => e.level === 'error').length

  return (
    <div className="quick-cfg-mask" onPointerDown={onClose}>
      <div className="log-panel" onPointerDown={(e) => e.stopPropagation()}>
        <div className="quick-cfg-head">
          <span>
            日志 <span className="log-count">{logs.length} 条</span>
            {errorCount > 0 && <span className="log-err-count"> · {errorCount} 个错误</span>}
          </span>
          <button className="quick-cfg-x" title="关闭" onPointerDown={onClose}>
            ×
          </button>
        </div>

        <div className="log-toolbar">
          <button
            className={`log-tab ${filter === 'all' ? 'on' : ''}`}
            onPointerDown={() => setFilter('all')}
          >
            全部
          </button>
          <button
            className={`log-tab ${filter === 'error' ? 'on' : ''}`}
            onPointerDown={() => setFilter('error')}
          >
            只看错误
          </button>
          <span className="log-spacer" />
          <button className="log-btn" onPointerDown={() => void copy()}>
            {copied || '复制全部'}
          </button>
          <button className="log-btn" onPointerDown={save}>
            导出文件
          </button>
          <button className="log-btn danger" onPointerDown={clearLogs}>
            清空
          </button>
        </div>

        <div className="log-list">
          {shown.length === 0 ? (
            <div className="log-empty">
              {logs.length === 0
                ? '还没有记录。在「个性化」里打开测试模式后再操作，日志会记在这里。'
                : '没有错误。'}
            </div>
          ) : (
            shown.map((e, i) => (
              <div key={i} className={`log-row ${e.level}`}>
                <span className="log-time">{stamp(e.t)}</span>
                <span className="log-level">{e.level}</span>
                <span className="log-msg">{e.msg}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
