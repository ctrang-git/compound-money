import { defineConfig, type Plugin } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath, URL } from 'node:url'

/**
 * `npm run dev` serves the API too: /api requests go to the same router Vercel runs
 * (server/router.ts), loaded through Vite so edits apply on save. Settings come from .env.
 */
function api(): Plugin {
  return {
    name: 'compound-money-api',
    apply: 'serve',
    configureServer(server) {
      Object.assign(process.env, loadEnv('development', process.cwd(), ''))
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api')) return next()
        const { handle } = await server.ssrLoadModule('/server/node.ts')
        await handle(req, res)
      })
    },
  }
}

/** Emits /sw.js with this build's file list, so the app shell opens offline (M-D5). */
function serviceWorker(): Plugin {
  const publicFiles = ['/index.html', '/manifest.webmanifest', '/icons/icon-180.png', '/icons/icon-192.png']
  return {
    name: 'ob-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      // The entry, what it imports statically, and stylesheets.
      const keep = new Set<string>()
      const add = (file: string) => {
        const out = bundle[file]
        if (!out || keep.has(file)) return
        keep.add(file)
        if (out.type === 'chunk') out.imports.forEach(add)
      }
      for (const [file, out] of Object.entries(bundle)) {
        if (file.endsWith('.map') || file === 'index.html') continue
        if (out.type === 'asset' || out.isEntry) add(file)
      }
      const files = [...publicFiles, ...[...keep].map((f) => `/${f}`)].sort()
      const build = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12)
      const source = readFileSync(fileURLToPath(new URL('./sw-template.js', import.meta.url)), 'utf8')
        .replace('__BUILD__', JSON.stringify(build))
        .replace('__PRECACHE__', JSON.stringify(files, null, 2))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker(), api()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.ts'],
  },
})
