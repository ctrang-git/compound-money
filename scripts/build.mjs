// Builds the app for Vercel in its Build Output API format:
//   .vercel/output/static        the web app (vite build)
//   .vercel/output/functions/api the whole server, bundled into one Node function
//   .vercel/output/config.json   routes (/api/* → the function, everything else → the app) and the daily cron
// One bundle means no surprises from how a host compiles TypeScript: what runs is what was built.

import { build as viteBuild } from 'vite'
import { build as esbuild } from 'esbuild'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'

const out = '.vercel/output'
rmSync(out, { recursive: true, force: true })

await viteBuild({ logLevel: 'warn' })
mkdirSync(`${out}/static`, { recursive: true })
cpSync('dist', `${out}/static`, { recursive: true })

const fn = `${out}/functions/api.func`
await esbuild({
  entryPoints: ['server/vercel.ts'],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // PGlite is the local-only database; pg-native is an optional pg add-on nobody installs.
  external: ['@electric-sql/pglite', 'pg-native'],
  // Bundled CommonJS packages (pg) still call require() for Node's built-ins.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
})
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({
  runtime: 'nodejs22.x',
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  // A first link pulls up to two years of history; give it room.
  maxDuration: 300,
}, null, 2))
writeFileSync(`${fn}/package.json`, JSON.stringify({ type: 'module' }))

writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { src: '^/sw\\.js$', headers: { 'Cache-Control': 'no-cache' }, continue: true },
    { src: '^/api(/.*)?$', dest: '/api' },
    { handle: 'filesystem' },
    { src: '^/(.*)$', dest: '/index.html' },
  ],
  // Once a day (11:00 UTC): sync anything a missed webhook left behind and save the day's balances.
  crons: [{ path: '/api/cron', schedule: '0 11 * * *' }],
}, null, 2))

console.log('Built .vercel/output')
