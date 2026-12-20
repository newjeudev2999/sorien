import type { Prover } from './prove'
/** Loads the prover. The same file runs in the browser, in tests and on a server. */
export async function loadProver(bytes: BufferSource): Promise<Prover> {
  const { instance } = await WebAssembly.instantiate(bytes, {})
  const w = instance.exports as unknown as { memory: WebAssembly.Memory; in_ptr(): number; out_ptr(): number; prove(force: number): number }
  return async (input, force) => { new Uint8Array(w.memory.buffer).set(input, w.in_ptr()); const n = w.prove(force ? 1 : 0); new Uint8Array(w.memory.buffer).fill(0, w.in_ptr(), w.in_ptr() + input.length); return new Uint8Array(w.memory.buffer.slice(w.out_ptr(), w.out_ptr() + n)) }
}
