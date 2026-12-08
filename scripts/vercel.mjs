// Builds the site and the relayer into Vercel's output folder.
import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { headers } from './csp.mjs'
const at = p => new URL('../' + p, import.meta.url).pathname
const { buildSync } = createRequire(createRequire(at('app/package.json')).resolve('vite'))('esbuild')
execSync('npm run build', { cwd: at('app'), stdio: 'inherit' })
const out = at('.vercel/output'), fn = out + '/functions/api/relayer.func'
rmSync(out, { recursive: true, force: true }); mkdirSync(fn, { recursive: true }); cpSync(at('app/dist'), out + '/static', { recursive: true })
buildSync({ entryPoints: [at('relayer/vercel.ts')], outfile: fn + '/index.js', bundle: true, platform: 'node', format: 'cjs', footer: { js: 'module.exports = module.exports.default' }, target: 'node22', nodePaths: [at('app/node_modules')] })
writeFileSync(fn + '/package.json', '{"type":"commonjs"}')
writeFileSync(fn + '/.vc-config.json', JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 300 }))
writeFileSync(out + '/config.json', JSON.stringify({ version: 3, routes: [{ src: '/(.*)', headers, continue: true }, { src: '/assets/(.*)', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true }, { src: '/api/(.*)', dest: '/api/relayer' }, { handle: 'filesystem' }], crons: [{ path: '/api/sail', schedule: '0 6 * * *' }] }))
