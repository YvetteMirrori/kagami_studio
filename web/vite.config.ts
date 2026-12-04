import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // /api 请求转给 Python 后端（server/，默认 8000 端口）
    proxy: {
      '/api': 'http://127.0.0.1:8000',
    },
  },
})
