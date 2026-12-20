import { Component, type ErrorInfo, type ReactNode } from 'react'
import { engine } from '../audio/engine'

interface State {
  error: Error | null
  componentStack: string
}

/** 页面出错时不要白屏：停止播放，显示出错信息（可以复制下来反馈）和"重新加载"按钮 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, componentStack: '' }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({ componentStack: info.componentStack ?? '' })
    console.error('页面出错', error, info.componentStack)
    try {
      if (engine.playing) engine.pause()
    } catch {
      /* 引擎本身出错时忽略 */
    }
  }

  render() {
    const { error, componentStack } = this.state
    if (!error) return this.props.children
    const details = `${error.name}: ${error.message}\n\n${error.stack ?? ''}\n\n组件：${componentStack}\n\n浏览器：${navigator.userAgent}`
    return (
      <main className="app">
        <section className="panel crash" role="alert">
          <h2>页面出现错误</h2>
          <p>
            播放已停止。请将下方错误信息复制给开发者以便定位原因；点击「重新加载」返回页面（已载入的音频需重新拖入）。
          </p>
          <div className="crash-actions">
            <button className="primary" onClick={() => location.reload()}>
              重新加载
            </button>
            <button onClick={() => void navigator.clipboard?.writeText(details)}>复制出错信息</button>
          </div>
          <pre className="crash-details">{details}</pre>
        </section>
      </main>
    )
  }
}
