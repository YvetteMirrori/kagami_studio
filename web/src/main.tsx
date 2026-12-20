import './audio/context'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary'
import { I18nProvider } from './i18n'
import { TranslateDom } from './i18n/dom'
import { initTestMode } from './ui/testMode'

// 尽早恢复测试模式：必须在 App 挂载前接管 console，
// 否则启动阶段的日志会漏掉（而那一段恰恰最容易出问题）
initTestMode()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <I18nProvider>
        <TranslateDom />
        <App />
      </I18nProvider>
    </ErrorBoundary>
  </StrictMode>,
)
