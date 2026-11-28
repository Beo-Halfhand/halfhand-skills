// check-worker.mjs: one circuit check, in a thread of its own. kit.mjs starts it; you don't run it yourself.
// The checker is WebAssembly. Given a transaction whose shape doesn't fit the circuit, zkir-v3 3.2.1 can stop dead (a trap)
// and never answer. In a thread of its own, that ends this thread and nothing else, and kit.mjs reports it as "crashed".
import { parentPort, workerData } from 'node:worker_threads';
import * as zkir from '@midnightntwrk/zkir-v3';

const ir = zkir.jsonIrToBinary(workerData.irJson);
const provider = {
  async lookupKey() { return { ir, proverKey: new Uint8Array(), verifierKey: new Uint8Array() }; }, // checking needs no keys
  async getParams() { throw new Error('checking needs no parameters'); },
};
try { await zkir.check(workerData.preimage, provider); parentPort.postMessage({ ok: true }); }
catch (e) { parentPort.postMessage({ ok: false, error: String(e?.message ?? e) }); }
