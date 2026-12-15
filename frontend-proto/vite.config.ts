import react from '@vitejs/plugin-react'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin, type ProxyOptions } from 'vite'

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS'])

function blocked(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? 'GET').toUpperCase()
  if (SAFE.has(method)) return false
  res.statusCode = 403
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.end(JSON.stringify({ error: 'read only preview' }))
  return true
}

function readOnly(): Plugin {
  const install = (server: { middlewares: { stack: { route: string; handle: (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void }[] } }) => {
    server.middlewares.stack.unshift({
      route: '',
      handle(req, res, next) {
        const path = (req.url ?? '').split('?')[0] ?? ''
        if (!path.startsWith('/api') && !path.startsWith('/ws')) return next()
        if (path.startsWith('/ws')) {
          res.statusCode = 403
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ error: 'sockets stay off in this preview' }))
          return
        }
        if (blocked(req, res)) return
        next()
      }
    })
  }
  return {
    name: 'read-only-prod',
    configureServer(server) {
      install(server)
    },
    configurePreviewServer(server) {
      install(server)
    }
  }
}

const apiProxy: ProxyOptions = {
  target: 'https://nodentity.xyz',
  changeOrigin: true,
  secure: true,
  bypass(req, res) {
    if (!res || !blocked(req, res)) return
    return req.url
  }
}

export default defineConfig({
  plugins: [react(), readOnly()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) }
  },
  server: {
    host: '0.0.0.0',
    port: 63891,
    strictPort: true,
    proxy: { '/api': apiProxy }
  },
  preview: {
    host: '0.0.0.0',
    port: 63891,
    strictPort: true,
    proxy: { '/api': apiProxy }
  }
})
