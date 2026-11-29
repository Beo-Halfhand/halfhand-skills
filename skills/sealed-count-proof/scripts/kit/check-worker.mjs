// check-worker.mjs: one circuit check, in a thread of its own. kit.mjs starts it; you don't run it yourself.
// The checker is WebAssembly. Given a transaction whose shape doesn't fit the circuit, zkir-v3 3.2.1 can stop dead (a trap)
// and never answer. In a thread of its own, that ends this thread and nothing else, and kit.mjs reports it as "crashed".
// It says which stage failed and whether the failure was a trap, so kit.mjs never takes a broken setup for the circuit's no.
import { parentPort, workerData } from 'node:worker_threads';

const trap = (e) => e instanceof WebAssembly.RuntimeError || e?.name === 'RuntimeError';
async function run() {
  let stage = 'load';
  try {
    const zkir = await import('@midnightntwrk/zkir-v3');
    stage = 'read the ZKIR';
    const ir = zkir.jsonIrToBinary(workerData.irJson);
    const provider = {
      async lookupKey() { return { ir, proverKey: new Uint8Array(), verifierKey: new Uint8Array() }; }, // checking needs no keys
      async getParams() { throw new Error('checking needs no parameters'); },
    };
    stage = 'check';
    await zkir.check(workerData.preimage, provider);
    return { ok: true };
  } catch (e) {
    return { ok: false, stage, trap: trap(e), error: String(e?.message ?? e) };
  }
}
parentPort.postMessage(await run());
