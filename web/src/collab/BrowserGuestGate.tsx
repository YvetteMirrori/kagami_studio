/**
 * 浏览器免安装访客的入口/等待层。
 *
 * 由协同网关托管在 /guest/ 下；打开邀请链接时会自动用 URL 里的一次性配对码请求配对，
 * 主机批准后进入正常的远端查看界面（RemoteControlBar + 只读工程副本）。
 * 没有配置时用本地输入框兜底；配置存在但主机还没返回工程快照时显示载入状态。
 */

import { useEffect, useRef, useState } from 'react'

import { Button } from '../ui/controls'
import { useCollab } from './context'
import { isBrowserGuest } from './flags'
import { inviteCodeFromLocation } from './invite'

export default function BrowserGuestGate() {
  const { guest } = useCollab()
  const browserGuest = isBrowserGuest()
  const state = guest.state
  const [code, setCode] = useState(() => (browserGuest ? (inviteCodeFromLocation() ?? '') : ''))
  const [localError, setLocalError] = useState<string | null>(null)
  const autoRef = useRef(false)

  useEffect(() => {
    if (!browserGuest || state.mode || autoRef.current) return
    const invite = inviteCodeFromLocation()
    if (!invite) return
    autoRef.current = true
    window.setTimeout(() => {
      if (!guest.state.mode) void guest.actions.pair(window.location.origin, invite)
    }, 0)
    // 只在首次进入时尝试一次邀请码；配对状态由 guest hook 维护
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserGuest, state.mode])

  if (!browserGuest) return null

  if (state.mode) {
    if (state.sessionLoaded) return null
    return (
      <div className="browser-guest-gate" role="dialog" aria-modal="true" aria-label="协同访客连接状态">
        <div className="browser-guest-card">
          <div className="browser-guest-logo">Kagami Studio</div>
          <h2>协同访客</h2>
          <p className="browser-guest-lead">正在载入主机{state.hostName ? `「${state.hostName}」` : ''}的工程…</p>
          <p className="browser-guest-hint">
            {state.status === 'connecting' ? '正在连接协同主机。' : state.status === 'connected' ? '等待主机发送工程快照。' : '连接暂时中断，正在自动重试。'}
          </p>
          {state.error && <p className="collab-err">{state.error}</p>}
          <div className="browser-guest-actions">
            <Button onClick={() => void guest.actions.disconnect()}>断开并重新配对</Button>
          </div>
        </div>
      </div>
    )
  }

  const busy = state.status === 'pairing' || state.status === 'pending' || !!state.pending
  const error = localError ?? state.error

  const submit = () => {
    const value = code.trim()
    if (!/^\d{4,8}$/.test(value)) {
      setLocalError('请输入主机屏幕上显示的 6 位配对码')
      return
    }
    setLocalError(null)
    void guest.actions.pair(window.location.origin, value)
  }

  return (
    <div className="browser-guest-gate" role="dialog" aria-modal="true" aria-label="协同访客配对">
      <div className="browser-guest-card">
        <div className="browser-guest-logo">Kagami Studio</div>
        <h2>协同访客</h2>
        {busy ? (
          <>
            <p className="browser-guest-lead">等待主机{state.hostName ? `「${state.hostName}」` : ''}批准这台设备…</p>
            <p className="browser-guest-hint">请在电脑的「设置 → 多设备协同」里允许连接。批准后会自动载入主机工程。</p>
            {state.pending && <p className="browser-guest-code">请求编号：{state.pending}</p>}
            <div className="browser-guest-actions">
              <Button onClick={() => guest.actions.cancelPairing()}>取消配对</Button>
            </div>
          </>
        ) : (
          <>
            <p className="browser-guest-lead">输入电脑主机上显示的配对码，连接后可查看主机工程并远端控制播放。</p>
            <label className="collab-field">
              <span>6 位配对码</span>
              <input
                className="collab-input browser-guest-code-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="例如 123456"
                maxLength={8}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submit()
                }}
              />
            </label>
            {error && <p className="collab-err">{error}</p>}
            <div className="browser-guest-actions">
              <Button variant="primary" disabled={busy} onClick={submit}>
                连接主机
              </Button>
            </div>
            <p className="browser-guest-hint">
              扫描电脑上的邀请二维码可直接自动填入配对码。本页面只显示主机工程副本，不会写入本机工程保存。
            </p>
          </>
        )}
      </div>
    </div>
  )
}
