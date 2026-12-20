import { loadProver } from './wasm'
const ready = fetch('/zk/sorien.wasm').then(r => r.arrayBuffer()).then(loadProver)
self.onmessage = async (e: MessageEvent<Uint8Array>) => { try { self.postMessage({ out: await (await ready)(e.data) }) } catch (x) { self.postMessage({ error: String(x) }) } }
