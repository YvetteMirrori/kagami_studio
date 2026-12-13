import { useState } from 'react'

import { APP_VERSION, KIND_LABEL, RELEASES, type ChangeKind } from '../changelog'
import AppMark from './AppMark'
import { IconCaretDown, IconCaretRight } from './icons'
import LicenseView from './LicenseView'

/**
 * 「关于」：版本号 + 完整更新日志 + 许可证入口。
 *
 * 放进 App 而不是外链：这是离线软件，桌面包和安卓包里都没有网络，
 * 外链打开会是空白页。
 *
 * 默认只展开最新一版（`open`），其余折叠 —— 更新日志会越来越长，
 * 一次铺开反而找不到重点。
 */

/**
 * 发布通道。1.0 之前一律标 alpha，提醒使用者这是内测版本。
 *
 * 从版本号推算而不是写死，这样 1.0.0 发布时不用记得回来改这里。
 */
const CHANNEL = (() => {
  // 构建时从 desktop/CHANNEL 注入；没这个文件就按版本号推导
  const raw = typeof __APP_CHANNEL__ !== 'undefined' ? __APP_CHANNEL__.trim() : ''
  const major = Number(APP_VERSION.split('.')[0])
  const derived = Number.isFinite(major) && major < 1 ? 'alpha' : 'stable'
  const name = raw || derived
  // 0.x 的通道都算内测；desktop-dev 是桌面分支自己的通道
  return name === 'stable' ? 'stable' : `${name} · 内测`
})()

export default function About({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(RELEASES[0]?.version ?? null)
  const [licenseOpen, setLicenseOpen] = useState(false)

  if (licenseOpen) {
    return <LicenseView onClose={() => setLicenseOpen(false)} />
  }

  return (
    <div className="quick-cfg-mask" onPointerDown={onClose}>
      <div className="about" onPointerDown={(e) => e.stopPropagation()}>
        <div className="quick-cfg-head">
          <span>关于</span>
          <button className="quick-cfg-x" title="关闭" onPointerDown={onClose}>
            ×
          </button>
        </div>

        <div className="about-brand">
          <AppMark className="about-logo-img" />
          <div className="about-title">
            <strong>Kagami Studio</strong>
            <span className="about-ver">
              版本 {APP_VERSION}
              <span className={`about-channel ${CHANNEL === 'stable' ? 'stable' : ''}`}>{CHANNEL}</span>
            </span>
          </div>
        </div>

        {CHANNEL !== 'stable' && (
          <p className="about-warn">这是内部测试版本，功能和数据格式仍可能变动。请勿用于正式交付。</p>
        )}

        <p className="about-desc">
          给主唱 / 唱见的扒歌工作台。分轨、变速、变调、和弦、人声音高线都在本机完成。
          <br />
          同时提供 Windows 桌面版和安卓平板版，两边共用同一份界面。
        </p>

        <div className="about-links">
          <a href="https://github.com/YvetteMirrori/kagami_studio" target="_blank" rel="noreferrer">
            源码（GitHub）
          </a>
          <span className="about-sep">·</span>
          <button className="about-link-btn" onClick={() => setLicenseOpen(true)}>
            AGPL-3.0 / 商业许可
          </button>
        </div>

        <div className="about-log-title">更新日志</div>
        <div className="about-log">
          {RELEASES.map((r) => {
            const isOpen = open === r.version
            return (
              <div key={r.version} className={`about-release ${isOpen ? 'open' : ''}`}>
                <button
                  className="about-release-head"
                  onClick={() => setOpen(isOpen ? null : r.version)}
                  title={isOpen ? '收起' : '展开'}
                >
                  <span className="about-caret">{isOpen ? <IconCaretDown /> : <IconCaretRight />}</span>
                  <span className="about-release-ver">v{r.version}</span>
                  <span className="about-release-sum">{r.summary}</span>
                  <span className="about-release-date">{r.date}</span>
                </button>
                {isOpen && (
                  <ul className="about-changes">
                    {r.changes.map((c, i) => (
                      <li key={i}>
                        <span className={`about-kind ${c.kind}`}>{KIND_LABEL[c.kind as ChangeKind]}</span>
                        <span>{c.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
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
