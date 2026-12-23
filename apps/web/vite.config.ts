import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Connect } from 'vite'
import { isDocsPath, isInternalPath } from '../../scripts/web-routes.ts'
import { DEFAULT_INTRO, INTROS } from './src/intros.ts'

// The services' URLs default to their ports on this host; set API_URL/STORAGE_URL only for split hosts.
const apiUrl = process.env.API_URL || `http://localhost:${process.env.API_PORT || 4000}`
const storageUrl = process.env.STORAGE_URL || `http://localhost:${process.env.STORAGE_PORT || 4001}`
// MODE controls dev tools, not authentication; login mode comes from the API at runtime.
const appMode = process.env.MODE === 'dev' ? 'dev' : 'prod'
// The sign-in intro; a typo fails the build rather than silently falling back.
const intro = process.env.INTRO || DEFAULT_INTRO
if (!(INTROS as readonly string[]).includes(intro)) throw new Error(`INTRO must be one of ${INTROS.join(', ')} (got '${intro}')`)

const routeBoundary: Connect.NextHandleFunction = (req, res, next) => {
  if (isInternalPath(req.url ?? '/') || (appMode === 'prod' && isDocsPath(req.url ?? '/'))) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end('not found')
    return
  }
  next()
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'public-route-boundary',
      configureServer(server) { server.middlewares.use(routeBoundary) },
      configurePreviewServer(server) { server.middlewares.use(routeBoundary) },
    },
  ],
  define: { __MEMEGEN_MODE__: JSON.stringify(appMode), __MEMEGEN_INTRO__: JSON.stringify(intro) },
  // Deps of linked workspace packages are found late; pre-bundle them so Vite doesn't
  // re-optimize and reload the page the first time the editor opens.
  optimizeDeps: {
    include: [
      '@memegen/render > mediabunny',
      '@memegen/render > gifuct-js',
      '@memegen/render > gifenc',
      '@memegen/shared > zod',
    ],
  },
  server: {
    proxy: {
      '/api': { target: apiUrl, changeOrigin: true },
      '/storage': {
        target: storageUrl,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/storage/, ''),
      },
    },
  },
})
