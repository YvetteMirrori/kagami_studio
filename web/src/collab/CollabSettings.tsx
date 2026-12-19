/**
 * 「设置 → 多设备协同」面板：主机模式（配对码、待批准设备、已配对设备、同步状态）
 * 和平板连接主机（地址 + 配对码、等待批准、断开）。
 */

import { useState } from 'react'

import { isNativeApp } from '../platform/saveFile'
import { Button, Section, Toggle } from '../ui/controls'
import CollabJobs from './CollabJobs'
import { useCollab } from './context'
import { capabilitySummary } from './capabilities'

function permissionsText(permissions: string[]): string {
  const names: Record<string, string> = {
    view: '查看',
    control: '控制',
    upload: '上传',
    edit: '编辑',
    compute: '计算',
  }
  return permissions.map((p) => names[p] ?? p).join(' / ')
}

const LAST_HOST_URL_KEY = 'kagami.collab.lastHostUrl'

function rememberedHostUrl(): string {
  try {
    return localStorage.getItem(LAST_HOST_URL_KEY) || ''
  } catch {
    return ''
  }
}

function rememberHostUrl(url: string): void {
  try {
    localStorage.setItem(LAST_HOST_URL_KEY, url)
  } catch {
    /* ignore */
  }
}

export default function CollabSettings() {
  const { host, guest } = useCollab()
  const native = isNativeApp()
  const [hostUrl, setHostUrl] = useState(rememberedHostUrl)
  const [pairCode, setPairCode] = useState('')
  const [nodeUrl, setNodeUrl] = useState('')
  const [nodeName, setNodeName] = useState('')
  const [nodeBusy, setNodeBusy] = useState(false)

  const hostState = host.state
  const guestState = guest.state
  const pairing = hostState.gateway?.pairing
  const devices = hostState.gateway?.devices ?? []
  const pending = hostState.gateway?.pending ?? []
  const computeNodes = hostState.gateway?.nodes ?? []

  const addComputeNode = async () => {
    if (!nodeUrl.trim() || nodeBusy) return
    setNodeBusy(true)
    try {
      const ok = await host.actions.addNode(nodeName.trim(), nodeUrl.trim())
      if (ok) {
        setNodeUrl('')
        setNodeName('')
      }
    } finally {
      setNodeBusy(false)
    }
  }
  const pairSeconds = pairing ? Math.ceil(pairing.expiresInMs / 1000) : 0

  const submitPair = () => {
    if (!hostUrl.trim() || pairCode.trim().length < 4) return
    rememberHostUrl(hostUrl.trim())
    void guest.actions.pair(hostUrl, pairCode)
  }

  const syncText =
    hostState.sync === 'syncing'
      ? '正在同步工程…'
      : hostState.sync === 'synced'
        ? '工程已同步'
        : hostState.sync === 'error'
          ? '工程同步失败'
          : '等待设备连接后自动同步'

  return (
    <div className="collab-settings">
      {guestState.mode ? (
        <>
        <Section
          title="已连接到主机"
          hint="当前页面显示的是电脑主机上的工程副本，不会写回平板的本地工程自动保存。断开后会重新载入页面并恢复平板本机工程。"
        >
          <div className="collab-card">
            <div className="collab-kv">
              <span>主机</span>
              <strong>{guestState.hostName || '电脑主机'}</strong>
            </div>
            <div className="collab-kv">
              <span>地址</span>
              <code className="collab-address">{guestState.config?.hostUrl}</code>
            </div>
            <div className="collab-kv">
              <span>状态</span>
              <span>
                {guestState.status === 'connected'
                  ? guestState.sessionLoaded
                    ? guestState.hostOnline
                      ? '已连接，工程已载入'
                      : '已连接，主机离线'
                    : '已连接，正在载入主机工程…'
                  : guestState.status === 'connecting'
                    ? '正在连接主机…'
                    : guestState.status === 'error'
                      ? '连接出错'
                      : '等待连接'}
              </span>
            </div>
            {guestState.permissions.length > 0 && (
              <div className="collab-kv">
                <span>权限</span>
                <span>{permissionsText(guestState.permissions)}</span>
              </div>
            )}
            {guestState.rttMs !== null && (
              <div className="collab-kv">
                <span>延迟</span>
                <span>{guestState.rttMs} ms</span>
              </div>
            )}
            {capabilitySummary(guestState.hostCapabilities) && (
              <div className="collab-kv">
                <span>主机能力</span>
                <span>{capabilitySummary(guestState.hostCapabilities)}</span>
              </div>
            )}
          </div>
          {guestState.error && <p className="collab-err">{guestState.error}</p>}
          <div className="collab-btn-row">
            <Button variant="danger" onClick={() => void guest.actions.disconnect()}>
              断开并返回本机工程
            </Button>
          </div>
        </Section>
        {guestState.connected && guestState.sessionLoaded && <CollabJobs />}
        </>
      ) : (
        <Section
          title="连接到电脑主机"
          hint="先在电脑上开启主机模式，再把电脑显示的地址和 6 位配对码填到这里。主机批准后，平板会自动载入电脑当前的工程并进入远端查看/控制。"
        >
          {guestState.status === 'pairing' || guestState.status === 'pending' || guestState.pending ? (
            <div className="collab-card">
              <div className="collab-kv">
                <span>主机</span>
                <span>{guestState.hostName || '正在联系主机'}</span>
              </div>
              <div className="collab-kv">
                <span>状态</span>
                <span>等待电脑上的主机批准这台设备…</span>
              </div>
              {guestState.pending && <div className="collab-hint">请求编号：{guestState.pending}</div>}
            </div>
          ) : (
            <div className="collab-form">
              <label className="collab-field">
                <span>主机地址</span>
                <input
                  className="collab-input"
                  type="url"
                  inputMode="url"
                  placeholder="例如 http://192.168.1.104:18766"
                  value={hostUrl}
                  onChange={(e) => setHostUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitPair()
                  }}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </label>
              <label className="collab-field collab-field-code">
                <span>配对码</span>
                <input
                  className="collab-input collab-code-input"
                  inputMode="numeric"
                  placeholder="6 位数字"
                  maxLength={6}
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitPair()
                  }}
                />
              </label>
              <div className="collab-btn-row">
                <Button variant="primary" disabled={!hostUrl.trim() || pairCode.trim().length < 4} onClick={submitPair}>
                  连接主机
                </Button>
              </div>
            </div>
          )}
          {guestState.error && <p className="collab-err">{guestState.error}</p>}
          <ul className="collab-help">
            <li>同一局域网：直接填电脑上显示的 http://局域网 IP:18766 地址。</li>
            <li>USB 连接：电脑执行 adb reverse tcp:18766 tcp:18766 后，地址填 http://localhost:18766。</li>
            <li>配对请求需要电脑上的主机在「设置 → 多设备协同」里点击允许。</li>
          </ul>
        </Section>
      )}

      {!native && !guestState.mode && (
        <Section
          title="主机模式（这台电脑作为主机）"
          hint="开启后这台电脑会启动带配对的协同网关（独立端口 18766，只在你主动开启时监听局域网）。平板连接后可以查看工程、控制播放，并在你允许时上传音频或提交计算任务。"
        >
          <Toggle
            checked={hostState.desired || hostState.busy}
            disabled={hostState.busy}
            onChange={(on) => {
              if (on) void host.actions.start()
              else void host.actions.stop()
            }}
            label={hostState.busy ? '正在启动/停止…' : hostState.desired ? '主机模式已开启' : '开启主机模式'}
            hint={hostState.connected ? '协同网关已连接' : hostState.desired ? '正在连接协同网关…' : undefined}
          />
          {hostState.error && <p className="collab-err">{hostState.error}</p>}
          {hostState.desired && hostState.info && (
            <>
              <div className="collab-card">
                <div className="collab-kv">
                  <span>平板填写地址</span>
                  <div className="collab-address-list">
                    {(hostState.info.lanUrls ?? []).map((url) => (
                      <code className="collab-address" key={url}>
                        {url}
                      </code>
                    ))}
                    <code className="collab-address">{hostState.info.localUrl}</code>
                  </div>
                </div>
                <div className="collab-kv">
                  <span>配对码</span>
                  <strong className="collab-pair-code" aria-label="主机配对码">
                    {pairing?.code ?? '······'}
                  </strong>
                </div>
                {pairing && (
                  <div className="collab-kv">
                    <span>有效期</span>
                    <span>{pairSeconds > 0 ? `约 ${pairSeconds} 秒（过期自动更换）` : '即将更换'}</span>
                  </div>
                )}
                <div className="collab-kv">
                  <span>主机状态</span>
                  <span>
                    {hostState.connected ? '网关已连接' : '正在连接协同网关…'}
                    {hostState.peers > 0 ? ` · ${hostState.peers} 台设备在线` : ' · 暂无设备在线'}
                  </span>
                </div>
                <div className="collab-kv">
                  <span>工程同步</span>
                  <span>{syncText}</span>
                </div>
                {capabilitySummary(hostState.gateway?.hostCapabilities) && (
                  <div className="collab-kv">
                    <span>主机能力</span>
                    <span>{capabilitySummary(hostState.gateway?.hostCapabilities)}</span>
                  </div>
                )}
                {hostState.rttMs !== null && (
                  <div className="collab-kv">
                    <span>本机网关延迟</span>
                    <span>{hostState.rttMs} ms</span>
                  </div>
                )}
              </div>
              <div className="collab-btn-row">
                <Button onClick={() => void host.actions.rotatePairing()}>换一个配对码</Button>
                <Button onClick={() => void host.actions.refresh()}>刷新设备列表</Button>
              </div>
              <p className="collab-help">
                USB 连接时可在电脑执行 adb reverse tcp:18766 tcp:18766，平板地址填写 {hostState.info.localUrl}。
              </p>
            </>
          )}

          {hostState.desired && hostState.info && (
            <div className="collab-subsection">
              <div className="collab-subtitle">计算节点</div>
              <p className="collab-hint">
                当前任务默认在本机主机执行。也可以把另一台运行 Kagami Studio 主后端的电脑加为远程计算节点：在那台电脑以局域网可访问的地址启动后端（例如{' '}
                <code>uvicorn app.main:app --host 0.0.0.0 --port 18765</code>），再在下面填它的地址。远程节点的分析接口没有额外鉴权，只建议在可信局域网或防火墙后使用。
              </p>
              <div className="collab-node-form">
                <input
                  className="collab-input"
                  type="url"
                  inputMode="url"
                  placeholder="节点地址，例如 http://192.168.1.50:18765"
                  value={nodeUrl}
                  onChange={(e) => setNodeUrl(e.target.value)}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
                <input
                  className="collab-input collab-node-name"
                  placeholder="节点名称（可选）"
                  value={nodeName}
                  onChange={(e) => setNodeName(e.target.value)}
                />
                <Button variant="primary" disabled={!nodeUrl.trim() || nodeBusy} onClick={() => void addComputeNode()}>
                  {nodeBusy ? '正在检查节点…' : '添加计算节点'}
                </Button>
              </div>
              {computeNodes.map((node) => (
                <div className="collab-device" key={node.id}>
                  <div className="collab-device-main">
                    <div className="collab-device-name">
                      <span className={`collab-dot ${node.kind === 'host' ? 'on' : ''}`} />
                      <strong>{node.name}</strong>
                    </div>
                    <span className="collab-device-meta">
                      {node.kind === 'host' ? '本机主机' : '远程计算节点'} · {node.kind === 'host' ? (node.url ?? 'localhost') : node.url} ·{' '}
                      {node.tasks.length} 类任务
                    </span>
                    {capabilitySummary(node.capabilities) && (
                      <span className="collab-device-meta">{capabilitySummary(node.capabilities)}</span>
                    )}
                  </div>
                  {node.kind === 'node' && (
                    <div className="collab-device-actions">
                      <Button variant="danger" onClick={() => void host.actions.removeNode(node.id)}>
                        移除节点
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {pending.length > 0 && (
            <div className="collab-subsection">
              <div className="collab-subtitle">等待批准的设备</div>
              {pending.map((request) => (
                <div className="collab-device pending" key={request.requestId}>
                  <div className="collab-device-main">
                    <strong>{request.device.name}</strong>
                    <span className="collab-device-meta">
                      {request.device.platform} · {request.device.appVersion || '版本未知'}
                    </span>
                  </div>
                  <div className="collab-device-actions">
                    <Button variant="primary" onClick={() => void host.actions.approve(request.requestId)}>
                      允许连接
                    </Button>
                    <Button onClick={() => void host.actions.deny(request.requestId)}>拒绝</Button>
                  </div>
                </div>
              ))}
              <p className="collab-hint">允许后设备将获得查看、走带控制、上传和计算权限；可随时在下方设备列表撤销。</p>
            </div>
          )}

          {devices.length > 0 && (
            <div className="collab-subsection">
              <div className="collab-subtitle">已配对设备</div>
              {devices.map((device) => (
                <div className="collab-device" key={device.id}>
                  <div className="collab-device-main">
                    <div className="collab-device-name">
                      <span className={`collab-dot ${device.online ? 'on' : ''}`} />
                      <strong>{device.name}</strong>
                    </div>
                    <span className="collab-device-meta">
                      {device.platform} · {device.online ? '在线' : '离线'} · {permissionsText(device.permissions)}
                    </span>
                    {capabilitySummary(device.capabilities) && (
                      <span className="collab-device-meta">{capabilitySummary(device.capabilities)}</span>
                    )}
                  </div>
                  <div className="collab-device-actions">
                    <Button variant="danger" onClick={() => void host.actions.revoke(device.id)}>
                      移除设备
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {!native && !guestState.mode && hostState.connected && <CollabJobs />}

      {native && !guestState.mode && (
        <p className="collab-hint collab-native-hint">
          平板端作为远端查看/控制设备；主机模式请在电脑上开启。
        </p>
      )}
      {!native && guestState.mode && (
        <p className="collab-hint">当前正在查看主机工程；结束查看后才能再次开启这台电脑的主机模式。</p>
      )}
    </div>
  )
}
