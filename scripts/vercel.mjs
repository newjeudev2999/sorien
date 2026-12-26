// Builds the site and the relayer into Vercel's output folder.
import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { headers } from './csp.mjs'
const at = p => new URL('../' + p, import.meta.url).pathname
const { buildSync } = createRequire(createRequire(at('app/package.json')).resolve('vite'))('esbuild')
execSync('npm run build', { cwd: at('app'), stdio: 'inherit' })
const out = at('.vercel/output'), fn = out + '/functions/api/relayer.func'
rmSync(out, { recursive: true, force: true }); mkdirSync(fn, { recursive: true }); cpSync(at('app/dist'), out + '/static', { recursive: true })
// The $SORI page is the same app at its own address, with its own title and preview picture.
const swap = [['<title>Sorien</title>', '<title>$SORI, the Sorien token</title>'], [/content="The post-quantum private trading terminal[^"]*"/, 'content="Every $SORI burn, with proof, read live from the chain."'], ['og:title" content="Sorien"', 'og:title" content="$SORI"'], [/og:description" content="[^"]*"/, 'og:description" content="Every $SORI burn, with proof, read live from the chain."'], [/https:\/\/sorien\.xyz\/share\.jpg/g, 'https://sorien.xyz/share-sori.jpg'], [/(canonical" href=|og:url" content=)"https:\/\/sorien\.xyz\/"/g, '$1"https://sorien.xyz/sori"']]
writeFileSync(out + '/static/sori.html', swap.reduce((s, [a, b]) => { const n = s.replace(a, typeof b === 'string' && !b.startsWith('$1') ? () => b : b); if (n === s) throw new Error('The page shell changed: ' + a); return n }, readFileSync(at('app/dist/index.html'), 'utf8')))
buildSync({ entryPoints: [at('relayer/vercel.ts')], outfile: fn + '/index.js', bundle: true, platform: 'node', format: 'cjs', footer: { js: 'module.exports = module.exports.default' }, target: 'node22', nodePaths: [at('app/node_modules')] })
writeFileSync(fn + '/package.json', '{"type":"commonjs"}')
writeFileSync(fn + '/.vc-config.json', JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 300 }))
writeFileSync(out + '/config.json', JSON.stringify({ version: 3, routes: [{ src: '/(.*)', headers, continue: true }, { src: '/api/(.*)', dest: '/api/relayer' }, { src: '/sori/?', dest: '/sori.html' }, { handle: 'filesystem' }], crons: [{ path: '/api/sail', schedule: '0 6 * * *' }] }))
