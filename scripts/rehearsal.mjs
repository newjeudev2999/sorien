// Copies the compiled price rehearsal into the app. Run after `forge build` whenever contracts/src/Rehearsal.sol changes.
import { readFileSync, writeFileSync } from 'node:fs'
const at = f => new URL('../' + f, import.meta.url), file = at('app/src/zk/rehearsal.ts'), code = JSON.parse(readFileSync(at('contracts/out/Rehearsal.sol/Rehearsal.json'), 'utf8')).deployedBytecode.object
const next = readFileSync(file, 'utf8').replace(/'0x[0-9a-f]+'/, `'${code}'`)
if (process.argv.includes('--check')) { const body = t => t.match(/'(0x[0-9a-f]+)'/)[1].slice(0, -106) // the tail only names the compiler and its settings
  if (body(next) !== body(readFileSync(file, 'utf8'))) { console.error('app/src/zk/rehearsal.ts is out of date. Run node scripts/rehearsal.mjs'); process.exit(1) } } else writeFileSync(file, next)
