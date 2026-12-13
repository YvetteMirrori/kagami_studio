import { useCallback, useEffect, useRef, useState } from 'react'

import { apiUrl } from '../apiBase'

/**
 * 「设置」：应用级设定，和「个性化」（外观）分开放。
 *
 * 目前只有一项 —— 内存墙。分轨在长歌上的内存峰值能到几 GB，机器小的用户会撞到
 * 系统上限导致整机卡死。这里给本程序设一个上限，超过时后台会取消自己的分轨任务、
 * 让子进程退出把内存还给系统（实现见 server/app/memory.py）。
 *
 * 设置值存在 localStorage，打开面板时推给后端。后端只持有运行时状态，
 * 不落盘 —— 换一台机器用同一份配置是合理的默认行为。
 */

interface MemChild {
  pid: number
  rss_mb: number
}

interface MemWall {
  enabled: boolean
  limit_mb: number
  recommended_mb: number
  actions: number
  last_action: string
  history: string[]
}

interface MemStatus {
  total_mb: number
  available_mb: number
  self_mb: number
  children: MemChild[]
  footprint_mb: number
  wall: MemWall
}

interface Cfg {
  enabled: boolean
  limitMb: number
}

const KEY = 'kagami.memwall'

function load(): Cfg {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const v = JSON.parse(raw) as { enabled?: boolean; limitMb?: number }
      return { enabled: !!v.enabled, limitMb: Number(v.limitMb) || 0 }
    }
  } catch {
    /* 坏数据当作没设置过 */
  }
  return { enabled: false, limitMb: 0 }
}

function save(cfg: Cfg): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(cfg))
  } catch {
    /* 隐私模式下写不进去，不影响本次会话 */
  }
}

const gb = (mb: number) => (mb / 1024).toFixed(mb < 10240 ? 1 : 0)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export default function Settings({ onClose }: { onClose: () => void }) {
  const [cfg, setCfg] = useState<Cfg>(load)
  const [status, setStatus] = useState<MemStatus | null>(null)
  const [error, setError] = useState('')
  const pushed = useRef('')

  /** 把当前配置推给后端。只在值真的变了时发请求，避免每 2 秒轮询都写一次。 */
  const push = useCallback((next: Cfg) => {
    const sig = `${next.enabled}|${next.limitMb}`
    if (sig === pushed.current) return
    pushed.current = sig
    void fetch(apiUrl('/api/memory/wall'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit_mb: next.limitMb, enabled: next.enabled }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((s: MemStatus) => setStatus(s))
      .catch((e: unknown) => setError(`写入设置失败：${String(e)}`))
  }, [])

  // 打开面板时先把本地配置推过去，再开始轮询读数
  useEffect(() => {
    push(cfg)
  }, [cfg, push])

  useEffect(() => {
    let alive = true
    const tick = async () => {
      try {
        const r = await fetch(apiUrl('/api/memory'))
        if (!r.ok) throw new Error(String(r.status))
        const s = (await r.json()) as MemStatus
        if (alive) {
          setStatus(s)
          setError('')
        }
      } catch {
        if (alive) setError('读不到后端的内存状态（后端没跑，或是平板连接 PC 的模式）')
      }
    }
    void tick()
    const id = window.setInterval(() => void tick(), 2000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [])

  const update = (patch: Partial<Cfg>) => {
    const next = { ...cfg, ...patch }
    setCfg(next)
    save(next)
  }

  const total = status?.total_mb ?? 0
  const recommended = status?.wall.recommended_mb ?? 0
  const max = total > 0 ? Math.floor(total) : 32768
  const limit = cfg.limitMb > 0 ? cfg.limitMb : recommended
  const over = status !== null && cfg.enabled && cfg.limitMb > 0 && status.footprint_mb > cfg.limitMb

  return (
    <div className="quick-cfg-mask" onPointerDown={onClose}>
      <div className="quick-cfg" onPointerDown={(e) => e.stopPropagation()}>
        <div className="quick-cfg-head">
          <span>设置</span>
          <button className="quick-cfg-x" title="关闭" onPointerDown={onClose}>
            ×
          </button>
        </div>

        <div className="quick-cfg-body">
          <div className="mem-sec">
            <div className="mem-sec-title">内存墙</div>
            <p className="mem-sec-hint">
              给本程序设一个内存上限。超过时自动取消正在跑的分轨任务，子进程退出后内存会整块还给系统。
              只影响本程序自己启动的进程，不会碰别的软件。
            </p>

            <label className="mem-toggle">
              <input
                type="checkbox"
                checked={cfg.enabled}
                onChange={(e) => {
                  const on = e.target.checked
                  // 首次开启时给一个推荐值，省得用户从 0 开始拖
                  update({ enabled: on, limitMb: cfg.limitMb > 0 ? cfg.limitMb : Math.round(recommended) })
                }}
              />
              <span>启用内存墙</span>
            </label>

            <div className={`mem-field ${cfg.enabled ? '' : 'off'}`}>
              <div className="mem-field-head">
                <span>最大空余内存控制</span>
                <span className="mem-value">
                  {cfg.limitMb > 0 ? `${gb(cfg.limitMb)} GB` : '未设置'}
                </span>
              </div>
              <input
                type="range"
                min={512}
                max={max}
                step={256}
                value={clamp(limit, 512, max)}
                disabled={!cfg.enabled}
                onChange={(e) => update({ limitMb: Number(e.target.value) })}
              />
              <div className="mem-scale">
                <span>512 MB</span>
                <span>{gb(max)} GB（本机总量）</span>
              </div>
              <div className="mem-actions">
                <button
                  className="quick-cfg-btn"
                  disabled={!cfg.enabled || recommended <= 0}
                  onClick={() => update({ limitMb: Math.round(recommended) })}
                >
                  用推荐值（{recommended > 0 ? `${gb(recommended)} GB` : '—'}）
                </button>
              </div>
            </div>
          </div>

          <div className="mem-sec">
            <div className="mem-sec-title">当前内存</div>
            {error ? (
              <p className="mem-err">{error}</p>
            ) : (
              <div className="mem-grid">
                <span>系统总内存</span>
                <span>{total > 0 ? `${gb(total)} GB` : '—'}</span>
                <span>系统空余</span>
                <span>{status ? `${gb(status.available_mb)} GB` : '—'}</span>
                <span>本程序占用</span>
                <span className={over ? 'mem-over' : ''}>
                  {status ? `${gb(status.footprint_mb)} GB` : '—'}
                  {status && status.children.length > 0 ? `（主进程 ${gb(status.self_mb)} + ${status.children.length} 个子进程）` : ''}
                </span>
                <span>上限</span>
                <span>{cfg.enabled && cfg.limitMb > 0 ? `${gb(cfg.limitMb)} GB` : '未启用'}</span>
              </div>
            )}
            {over && <p className="mem-warn">已超过上限，后台会取消分轨任务。</p>}
          </div>

          {status && status.wall.history.length > 0 && (
            <div className="mem-sec">
              <div className="mem-sec-title">触发记录（{status.wall.actions} 次）</div>
              <ul className="mem-log">
                {status.wall.history.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="quick-cfg-foot">
          <button className="quick-cfg-btn primary" onPointerDown={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
