// Builds the site and the relayer into Vercel's output folder.
import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
// Tell the browser what it will need before it has read any code: the fonts, the picture, and on the alpha address the trading app itself.
const built = readdirSync(out + '/static/assets'), one = re => { const f = built.find(x => re.test(x)); if (!f) throw new Error('Missing from the build: ' + re); return '/assets/' + f }
const font = re => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${one(re)}">`, fonts = font(/^funnel-display-latin-wght/) + font(/^gabarito-latin-wght/)
// Both first pages are drawn here, once, and sent as plain HTML with their styles inside, so there is something to see before any code runs.
const tmp = at('.vercel/first.cjs')
buildSync({ stdin: { contents: "import { renderToString as r } from 'react-dom/server'; import { Landing } from './Landing'; import { Door } from './Door'; process.stdout.write(process.env.PAGE === 'door' ? r(<Door back={false} go={() => {}} />) : r(<Landing />))", resolveDir: at('app/src'), loader: 'tsx' }, outfile: tmp, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.webp': 'file' }, assetNames: 'first/[name]', nodePaths: [at('app/node_modules')], logLevel: 'error' })
// The drawing step names pictures its own way. They are pointed back at the files the site really serves.
const draw = (PAGE, host) => execSync(`node -e "globalThis.location={hostname:'${host}',hash:'',pathname:'/'};require('${tmp}')"`, { env: { ...process.env, PAGE }, maxBuffer: 1e8 }).toString().replace(/(?:\.\/)?first\/([\w-]+)\.webp/g, (_, n) => one(new RegExp(`^${n}-[\\w-]{8}\\.webp$`)))
const css = readFileSync(out + '/static' + one(/^index-.*\.css$/), 'utf8').replace(/url\((?:\.\/)?(?=[\w-]+\.woff2)/g, 'url(/assets/')
const page = readFileSync(out + '/static/index.html', 'utf8'), withHead = (x, html) => page.replace('</title>', () => '</title>' + x).replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css}</style>`).replace('<div id="root"></div>', () => `<div id="root">${html}</div>`)
if (withHead('', 'x') === page || /rel="stylesheet"/.test(withHead('', 'x'))) throw new Error('The page shell changed')
writeFileSync(out + '/static/alpha.html', withHead(fonts + `<link rel="preload" as="image" href="${one(/^door-(?!phone).*\.webp$/)}" media="(min-width:901px)" fetchpriority="high"><link rel="preload" as="image" href="${one(/^door-phone-.*\.webp$/)}" media="(max-width:900px)" fetchpriority="high"><link rel="modulepreload" media="(min-width:601px)" href="${one(/^App-.*\.js$/)}">`, draw('door', 'alpha.sorien.xyz')))
writeFileSync(out + '/static/index.html', withHead(fonts + `<link rel="preload" as="image" href="${one(/^night-(?!phone).*\.webp$/)}" media="(min-width:601px)" fetchpriority="high"><link rel="preload" as="image" href="${one(/^night-phone-.*\.webp$/)}" media="(max-width:600px)" fetchpriority="high">` + `<link rel="preload" as="image" href="${one(/^terminal-(?!phone).*\.webp$/)}" media="(min-width:601px)"><link rel="preload" as="image" href="${one(/^terminal-phone-.*\.webp$/)}" media="(max-width:600px)">`, draw('home', 'sorien.xyz')))
buildSync({ entryPoints: [at('relayer/vercel.ts')], outfile: fn + '/index.js', bundle: true, platform: 'node', format: 'cjs', footer: { js: 'module.exports = module.exports.default' }, target: 'node22', nodePaths: [at('app/node_modules')] })
writeFileSync(fn + '/package.json', '{"type":"commonjs"}')
writeFileSync(fn + '/.vc-config.json', JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 300 }))
writeFileSync(out + '/config.json', JSON.stringify({ version: 3, routes: [{ src: '/(.*)', headers, continue: true }, // Files in /assets have their contents in their name, so a browser never has to ask about them again.
  { src: '/assets/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true }, { src: '/(.*)\\.(webp|jpg|png|svg)', headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=604800' }, continue: true },
  { src: '/', has: [{ type: 'host', value: 'alpha.sorien.xyz' }], dest: '/alpha.html' }, { src: '/api/(.*)', dest: '/api/relayer' }, { src: '/sori/?', dest: '/sori.html' }, { handle: 'filesystem' }], crons: [{ path: '/api/sail', schedule: '0 6 * * *' }] }))
