import { defineConfig } from 'vitest/config'

// 单元测试用独立配置，不走 vite.config.ts：
// vite.config.ts 在加载时会读取 desktop/VERSION、LICENSE、docs/THIRD-PARTY-NOTICES.md
// 并注入成 __APP_VERSION__ 等全局常量，测试纯函数用不到，也不该依赖那些文件。
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
