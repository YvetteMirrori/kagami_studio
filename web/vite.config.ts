import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// 开发时 /api 请求转发到 Python 后端。
//
// 后端默认跑在 18765（server/ 用 uvicorn --port 18765 启动，
// 桌面版 desktop/launcher.py 也是这个端口）。以前的 8000 是过时的，
// 会让 npm run dev 里所有分析/分轨请求都 502。
//
// 换后端端口时：
//     $env:VITE_API_PROXY='http://192.168.1.104:18765'; npm run dev
const apiTarget = process.env.VITE_API_PROXY || 'http://127.0.0.1:18765'

/** 读仓库里的文本文件，去掉 BOM；读不到返回空串 */
function readText(rel: string): string {
  try {
    return readFileSync(resolve(import.meta.dirname, rel), 'utf8').replace(/^\uFEFF/, '')
  } catch {
    return ''
  }
}

/**
 * 版本号的唯一来源是 desktop/VERSION（桌面打包脚本也读它）。
 *
 * 在这里注入成 __APP_VERSION__，好处是**不用维护两份**：改一次 VERSION，
 * 网页、桌面包、安卓包里「关于」显示的都是同一个号。
 */
const version = readText('../desktop/VERSION').trim() || '0.0.0-dev'

/**
 * 发布通道同样来自桌面端：desktop/CHANNEL 存在就用它，否则按 major 推导。
 *
 * 和 desktop/build.py 里的规则保持一致 —— 前端只是把它显示出来（「关于」里的
 * 通道标签），真正决定更新可见性的是写进 latest.json 的那个值。
 * 1.x 正式版按 major 推导为 stable；需要隔离测试通道的分支可放一个
 * desktop/CHANNEL 文件覆盖。
 */
const major = Number(version.split('.')[0])
const channel =
  readText('../desktop/CHANNEL').trim() || (Number.isFinite(major) && major < 1 ? 'alpha' : 'stable')

/**
 * 许可证和第三方声明也一并注入。
 *
 * 打包后是离线程序，没有网络也没有本地文件访问权限，所以许可证全文必须在构建期
 * 内联进 JS —— 用户点「许可证」就能看到，不需要去安装目录里找 LICENSE 文件。
 */
const licenseText = readText('../LICENSE').trim()
const noticesText = readText('../docs/THIRD-PARTY-NOTICES.md').trim()

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_CHANNEL__: JSON.stringify(channel),
    __LICENSE_TEXT__: JSON.stringify(licenseText),
    __NOTICES_TEXT__: JSON.stringify(noticesText),
  },
  build: {
    rolldownOptions: {
      output: {
        // 把大依赖和独立功能拆成低于 Vite 默认 500 kB 警告线的 chunk：第三方库按包
        // 拆分，语言翻译、协同与编辑器各自成块，便于并行加载和长期缓存。
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'tone', test: /node_modules[\\/]tone[\\/]/ },
            { name: 'three', test: /node_modules[\\/]three[\\/]/, maxSize: 400 * 1024 },
            { name: 'wavesurfer', test: /node_modules[\\/]wavesurfer\.js[\\/]/ },
            { name: 'stretch', test: /node_modules[\\/]signalsmith-stretch[\\/]/ },
            { name: 'vendor', test: /node_modules[\\/]/ },
            { name: 'translations', test: /src[\\/]i18n[\\/]ui[\\/]/ },
            { name: 'i18n', test: /src[\\/]i18n[\\/]/ },
            { name: 'collab', test: /src[\\/]collab[\\/]/ },
            { name: 'editors', test: /src[\\/]ui[\\/]editors[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    host: true, // 监听 0.0.0.0，同一局域网的平板也能直接开这个地址
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
})
