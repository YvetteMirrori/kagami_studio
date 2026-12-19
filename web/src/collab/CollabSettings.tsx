/**
 * 「设置 → 多设备协同」面板：主机模式（配对码、待批准设备、已配对设备、同步状态）
 * 和平板连接主机（地址 + 配对码、等待批准、断开）。
 */

import QRCode from 'qrcode'
import { useEffect, useState } from 'react'

import { isNativeApp } from '../platform/saveFile'
import { Button, Section, Toggle } from '../ui/controls'
import CollabJobs from './CollabJobs'
import { normalizeHostUrl } from './client'
import { useCollab } from './context'
import { capabilitySummary } from './capabilities'
import { discoverNearbyHosts, type NearbyHost } from './discovery'
import { buildInviteUrl, parseInviteLink } from './invite'
import QrScannerOverlay from './QrScannerOverlay'
import type { UsbSetupResult } from './protocol'
import DeviceLayoutEditor from '../workspace/DeviceLayoutEditor'

function usbStatusText(usb: UsbSetupResult | undefined): string {
  if (!usb) return '等待主机启动'
  if (!usb.available) return usb.error || '未找到 adb（可安装 Android platform-tools 或设置 KAGAMI_ADB）'
  if (usb.error) return usb.error
  if (usb.devices.length === 0) return '未发现 USB 调试设备；连接平板并允许 USB 调试后可重试'
  const reversed = usb.devices.filter((d) => d.reversed).length
  const failed = usb.devices.filter((d) => !d.reversed)
  if (failed.length === 0) return `已为 ${reversed} 台 USB 设备自动配置 adb reverse`
  return `已配置 ${reversed} 台，${failed.length} 台失败：${failed.map((d) => `${d.serial} ${d.error || d.state}`).join('；')}`
}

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
const INVITE_CHOICE_KEY = 'kagami.collab.inviteChoice'
const INVITE_CUSTOM_KEY = 'kagami.collab.inviteCustomBase'

function readLocal(key: string): string {
  try {
    return localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}

function writeLocal(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    /* ignore */
  }
}

function rememberedHostUrl(): string {
  return readLocal(LAST_HOST_URL_KEY)
}

function rememberHostUrl(url: string): void {
  writeLocal(LAST_HOST_URL_KEY, url)
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

export default function CollabSettings() {
  const { host, guest } = useCollab()
  const native = isNativeApp()
  const [hostUrl, setHostUrl] = useState(rememberedHostUrl)
  const [pairCode, setPairCode] = useState('')
  const [nodeUrl, setNodeUrl] = useState('')
  const [nodeName, setNodeName] = useState('')
  const [nodeBusy, setNodeBusy] = useState(false)
  const [nearbyHosts, setNearbyHosts] = useState<NearbyHost[]>([])
  const [discovering, setDiscovering] = useState(false)
  const [discoverError, setDiscoverError] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [inviteChoice, setInviteChoice] = useState(() => readLocal(INVITE_CHOICE_KEY) || 'auto')
  const [customBase, setCustomBase] = useState(() => readLocal(INVITE_CUSTOM_KEY))
  const [qr, setQr] = useState<{ url: string; data: string; error: string | null } | null>(null)
  const [copied, setCopied] = useState(false)
  const [usbBusy, setUsbBusy] = useState(false)

  const hostState = host.state
  const guestState = guest.state
  const pairing = hostState.gateway?.pairing
  const devices = hostState.gateway?.devices ?? []
  const pending = hostState.gateway?.pending ?? []
  const computeNodes = hostState.gateway?.nodes ?? []
  const addressOptions = hostState.info?.addresses?.length
    ? hostState.info.addresses.map((a) => ({ url: a.url, label: `${a.label} · ${a.ip}` }))
    : (hostState.info?.lanUrls ?? []).map((url) => ({ url, label: '局域网' }))
  const effectiveInviteChoice =
    inviteChoice === 'custom'
      ? 'custom'
      : addressOptions.some((o) => o.url === inviteChoice)
        ? inviteChoice
        : 'auto'
  const autoBase = addressOptions[0]?.url ?? ''
  const selectedBase = effectiveInviteChoice === 'custom' ? customBase.trim() : effectiveInviteChoice === 'auto' ? autoBase : effectiveInviteChoice
  let inviteBase = ''
  try {
    inviteBase = selectedBase ? normalizeHostUrl(selectedBase) : ''
  } catch {
    inviteBase = ''
  }
  const inviteUrl = inviteBase && pairing?.code ? buildInviteUrl(inviteBase, pairing.code) : ''

  useEffect(() => {
    if (!inviteUrl) return
    let alive = true
    void QRCode.toDataURL(inviteUrl, {
      width: 260,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#111318', light: '#ffffff' },
    })
      .then((data) => {
        if (alive) setQr({ url: inviteUrl, data, error: null })
      })
      .catch((err: unknown) => {
        if (alive) setQr({ url: inviteUrl, data: '', error: messageOf(err) })
      })
    return () => {
      alive = false
    }
  }, [inviteUrl])

  const setInviteBaseChoice = (value: string) => {
    setInviteChoice(value)
    writeLocal(INVITE_CHOICE_KEY, value)
  }

  const updateCustomBase = (value: string) => {
    setCustomBase(value)
    writeLocal(INVITE_CUSTOM_KEY, value)
    if (value.trim()) {
      setInviteChoice('custom')
      writeLocal(INVITE_CHOICE_KEY, 'custom')
    }
  }

  const copyInviteLink = async () => {
    if (!inviteUrl) return
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setQr((prev) => (prev && prev.url === inviteUrl ? { ...prev, error: '复制失败，请手动选中邀请链接复制' } : prev))
    }
  }

  const findNearbyHosts = async () => {
    if (discovering) return
    setDiscovering(true)
    setDiscoverError(null)
    try {
      const hosts = await discoverNearbyHosts()
      setNearbyHosts(hosts)
      if (hosts.length === 0) setDiscoverError('未发现附近主机：请确认电脑已开启主机模式，且平板与电脑在同一局域网或热点下')
    } catch (err) {
      setDiscoverError(messageOf(err))
    } finally {
      setDiscovering(false)
    }
  }

  const handleScanResult = (text: string) => {
    setScanning(false)
    const invite = parseInviteLink(text)
    if (!invite) {
      setScanError('二维码不是有效的 Kagami 协同邀请链接，请扫描电脑「设置 → 多设备协同」中的二维码')
      return
    }
    setScanError(null)
    setHostUrl(invite.hostUrl)
    rememberHostUrl(invite.hostUrl)
    setPairCode(invite.code)
    void guest.actions.pair(invite.hostUrl, invite.code)
  }

  const retryUsb = async () => {
    if (usbBusy) return
    setUsbBusy(true)
    try {
      await host.actions.configureUsb()
    } finally {
      setUsbBusy(false)
    }
  }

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

  const usb = hostState.info?.usb
  const discovery = hostState.info?.discovery
  const inviteQr = qr && qr.url === inviteUrl ? qr : null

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
          hint="先在电脑上开启主机模式。可以扫描电脑上的邀请二维码，或填写地址和 6 位配对码；主机批准后，平板会自动载入电脑当前的工程并进入远端查看/控制。"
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
              {native && (
                <div className="collab-connect-tools">
                  <div className="collab-btn-row">
                    <Button
                      variant="primary"
                      onClick={() => {
                        setScanError(null)
                        setScanning(true)
                      }}
                    >
                      扫码连接
                    </Button>
                    <Button disabled={discovering} onClick={() => void findNearbyHosts()}>
                      {discovering ? '正在搜索附近主机…' : '搜索附近主机'}
                    </Button>
                  </div>
                  <p className="collab-hint">
                    扫描电脑主机上的邀请二维码，或搜索同一局域网/热点中已开启主机模式的电脑；也可以让平板浏览器直接扫码打开免安装访客页面。
                  </p>
                  {nearbyHosts.length > 0 && (
                    <div className="collab-nearby-list">
                      {nearbyHosts.map((host) => (
                        <button
                          type="button"
                          className="collab-nearby-host"
                          key={`${host.id}:${host.url}`}
                          onClick={() => {
                            setHostUrl(host.url)
                            rememberHostUrl(host.url)
                            setDiscoverError(null)
                          }}
                        >
                          <strong>{host.name || 'Kagami 主机'}</strong>
                          <span>{host.url}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {discoverError && <p className="collab-err">{discoverError}</p>}
                  {scanError && <p className="collab-err">{scanError}</p>}
                </div>
              )}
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
            <li>同一局域网/热点：点「搜索附近主机」，或扫描电脑上「多设备协同」里的邀请二维码。</li>
            <li>USB 连接：电脑开启主机模式时会自动尝试 adb reverse（可在主机设置里重试），地址填 http://localhost:18766。</li>
            <li>跨网络：用 Tailscale、ZeroTier、WireGuard 等虚拟局域网，或让电脑通过自建反向代理/隧道暴露 18766 端口，再填对应地址。</li>
            <li>平板浏览器或系统相机直接扫邀请二维码，可以不安装 App 打开免安装访客页面。</li>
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
                <div className="collab-kv">
                  <span>USB 自动转发</span>
                  <span>{usbStatusText(usb)}</span>
                </div>
                <div className="collab-kv">
                  <span>附近发现</span>
                  <span>
                    {discovery
                      ? discovery.running
                        ? `已开启（UDP ${discovery.port}）`
                        : discovery.error || '不可用'
                      : '等待主机启动'}
                  </span>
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
                <Button disabled={usbBusy} onClick={() => void retryUsb()}>
                  {usbBusy ? '正在配置 USB…' : '重新配置 USB'}
                </Button>
              </div>
              <p className="collab-help">
                USB 连接时主机启动会自动尝试 adb reverse tcp:18766 tcp:18766（需要本机有 adb 且平板允许 USB 调试）；平板 App 地址填{' '}
                {hostState.info.localUrl}。
              </p>
            </>
          )}

          {hostState.desired && hostState.info && (
            <div className="collab-subsection">
              <div className="collab-subtitle">邀请平板连接</div>
              <p className="collab-hint">
                平板 App 在「设置 → 多设备协同」点「扫码连接」；用平板浏览器或系统相机直接扫码，会打开免安装的浏览器访客页面。二维码里包含当前一次性配对码，主机批准后才会建立连接。
              </p>
              <div className="collab-invite">
                <div className="collab-qr-wrap">
                  {inviteUrl && inviteQr?.data ? (
                    <img className="collab-qr" src={inviteQr.data} alt="主机邀请二维码" />
                  ) : (
                    <div className="collab-qr-empty">
                      {inviteUrl ? '正在生成二维码…' : selectedBase ? '等待配对码…' : '没有可用地址，请在右侧填写自定义地址'}
                    </div>
                  )}
                </div>
                <div className="collab-invite-side">
                  <label className="collab-field">
                    <span>二维码 / 邀请链接使用的地址</span>
                    <select className="collab-input" value={effectiveInviteChoice} onChange={(e) => setInviteBaseChoice(e.target.value)}>
                      <option value="auto">自动（{addressOptions[0]?.label ?? '暂无局域网地址'}）</option>
                      {addressOptions.map((opt) => (
                        <option key={opt.url} value={opt.url}>
                          {opt.label} · {opt.url}
                        </option>
                      ))}
                      <option value="custom">自定义外部地址（Tailscale / 反向代理等）</option>
                    </select>
                  </label>
                  {effectiveInviteChoice === 'custom' && (
                    <label className="collab-field">
                      <span>外部访问地址</span>
                      <input
                        className="collab-input"
                        type="url"
                        inputMode="url"
                        placeholder="例如 https://kagami.example.com"
                        value={customBase}
                        onChange={(e) => updateCustomBase(e.target.value)}
                        autoCapitalize="off"
                        autoCorrect="off"
                        spellCheck={false}
                      />
                    </label>
                  )}
                  {addressOptions.length === 0 && effectiveInviteChoice === 'auto' && (
                    <p className="collab-hint">没有检测到局域网地址；可选择「自定义外部地址」填写 Tailscale/虚拟网卡或反向代理地址。</p>
                  )}
                  {inviteUrl ? (
                    <>
                      <code className="collab-address collab-invite-url">{inviteUrl}</code>
                      <div className="collab-btn-row">
                        <Button size="sm" onClick={() => void copyInviteLink()}>
                          {copied ? '已复制邀请链接' : '复制邀请链接'}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <p className="collab-hint">填入可用地址后生成邀请二维码；配对码过期或点击「换一个配对码」后二维码会自动更新。</p>
                  )}
                  {inviteQr?.error && <p className="collab-err">{inviteQr.error}</p>}
                  <p className="collab-hint">
                    跨网络建议使用 Tailscale/ZeroTier/WireGuard 的虚拟网卡地址，或把自建反向代理/隧道指向本机 18766 端口后填外部 HTTPS 地址。
                  </p>
                </div>
              </div>
            </div>
          )}

          {hostState.desired && hostState.info && (
            <div className="collab-subsection">
              <div className="collab-subtitle">跨设备模块与设备布局</div>
              <p className="collab-hint">
                下方面板的八个编辑器现在都是可拆装模块。按住模块页签旁的 ⠿ 手柄，朝目标设备所在方向把指针拖到窗口边缘（页面边缘会高亮），松手后模块就会移到那台设备并继续可编辑；在那边同样可以拖回来，或拖到另一台设备。离线或被移除编辑权限的设备，其模块会自动回到主机；也可以随时用下面的「召回主机」。
              </p>
              <DeviceLayoutEditor />
            </div>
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
                    <Button
                      size="sm"
                      title="只能查看主机工程，不能控制走带或编辑"
                      onClick={() => void host.actions.approve(request.requestId, ['view'])}
                    >
                      只读
                    </Button>
                    <Button
                      size="sm"
                      title="可查看、控制走带、上传文件和提交计算任务"
                      onClick={() => void host.actions.approve(request.requestId, ['view', 'control', 'upload', 'compute'])}
                    >
                      允许控制
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      title="可控制并编辑收到的模块"
                      onClick={() => void host.actions.approve(request.requestId, ['view', 'control', 'upload', 'edit', 'compute'])}
                    >
                      允许协作编辑
                    </Button>
                    <Button size="sm" onClick={() => void host.actions.deny(request.requestId)}>
                      拒绝
                    </Button>
                  </div>
                </div>
              ))}
              <p className="collab-hint">
                按用途选择角色：「只读」仅查看工程；「允许控制」可操作走带、上传文件和提交计算任务；「允许协作编辑」还可在收到模块后在远端编辑。批准后仍可在下方已配对设备里随时切换「允许编辑 / 取消编辑」或移除设备；取消编辑会把该设备的模块归还主机。
              </p>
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
                      <strong>{hostState.workspace?.devices.find((d) => d.id === device.id)?.name || device.name}</strong>
                    </div>
                    <span className="collab-device-meta">
                      {device.platform} · {device.online ? '在线' : '离线'} · {permissionsText(device.permissions)}
                    </span>
                    {capabilitySummary(device.capabilities) && (
                      <span className="collab-device-meta">{capabilitySummary(device.capabilities)}</span>
                    )}
                  </div>
                  <div className="collab-device-actions">
                    {device.permissions.includes('edit') ? (
                      <Button
                        size="sm"
                        title="取消后这台设备不能再编辑远端模块，归它所有模块会回到主机"
                        onClick={() =>
                          void host.actions.setDevicePermissions(
                            device.id,
                            device.permissions.filter((p) => p !== 'edit'),
                          )
                        }
                      >
                        取消编辑
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        title="允许后可以接收并编辑跨设备模块"
                        onClick={() => void host.actions.setDevicePermissions(device.id, [...device.permissions, 'edit'])}
                      >
                        允许编辑
                      </Button>
                    )}
                    <Button size="sm" variant="danger" onClick={() => void host.actions.revoke(device.id)}>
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
      {scanning && <QrScannerOverlay onResult={handleScanResult} onClose={() => setScanning(false)} />}
    </div>
  )
}
