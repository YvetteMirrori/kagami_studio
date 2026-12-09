import { useState } from 'react'

/**
 * 许可证全文。
 *
 * 打包后的程序是离线的（桌面包没有网络，安卓包也没有），所以许可证文本在构建期
 * 由 vite.config.ts 内联进 JS —— 用户不用去安装目录里翻 LICENSE 文件。
 *
 * 两个页签：本项目自己的 AGPL-3.0，以及随包分发的第三方组件声明。
 * 它们解决的是两个不同的问题，放在一起容易让人以为前者覆盖了后者。
 */
export default function LicenseView({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<'license' | 'third-party'>('license')
  const text = tab === 'license' ? __LICENSE_TEXT__ : __NOTICES_TEXT__

  return (
    <div className="quick-cfg-mask" onPointerDown={onClose}>
      <div className="lic" onPointerDown={(e) => e.stopPropagation()}>
        <div className="quick-cfg-head">
          <span>许可证</span>
          <button className="quick-cfg-x" title="关闭" onPointerDown={onClose}>
            ×
          </button>
        </div>

        <div className="lic-tabs">
          <button className={`lic-tab ${tab === 'license' ? 'on' : ''}`} onClick={() => setTab('license')}>
            本项目的许可证
            <span className="lic-tab-sub">GNU AGPL-3.0</span>
          </button>
          <button
            className={`lic-tab ${tab === 'third-party' ? 'on' : ''}`}
            onClick={() => setTab('third-party')}
          >
            第三方组件声明
            <span className="lic-tab-sub">模型 / 依赖</span>
          </button>
        </div>

        <div className="lic-body">
          {text ? (
            <pre className="lic-text">{text}</pre>
          ) : (
            <p className="lic-missing">
              许可证文本没有随构建一起打包。完整内容见安装目录下的
              {tab === 'license' ? ' LICENSE ' : ' THIRD-PARTY-NOTICES.md '}
              文件，或
              <a href="https://github.com/YvetteMirrori/kagami_studio" target="_blank" rel="noreferrer">
                项目仓库
              </a>
              。
            </p>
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
