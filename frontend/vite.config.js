import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiTarget = env.VITE_API_PROXY_TARGET || 'https://hiring-dev.internal.kloudspot.com'

  return {
    plugins: [react()],
    server: {
      // Forward /api calls to the provided API during development (avoids CORS).
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true, secure: true },
      },
    },
    build: {
      rolldownOptions: {
        output: {
          // Libraries change far less often than app code. Keeping them in
          // their own files lets browsers keep them cached across deploys.
          codeSplitting: {
            groups: [
              { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/, priority: 30 },
              { name: 'vendor-socket', test: /node_modules[\\/](socket\.io-client|socket\.io-parser|engine\.io-client|engine\.io-parser|@socket\.io)[\\/]/, priority: 20 },
              { name: 'vendor-icons', test: /node_modules[\\/]lucide-react[\\/]/, priority: 10 },
              // Only the Overview needs charts, so this stays lazily loaded with it.
              { name: 'vendor-charts', test: /node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|decimal\.js-light|@reduxjs|react-redux|redux|reselect|immer|es-toolkit|eventemitter3)[\\/]/, priority: 5 },
            ],
          },
        },
      },
    },
  }
})
