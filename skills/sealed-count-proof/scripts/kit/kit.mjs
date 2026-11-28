// kit.mjs: offline tests for a contract that proves something about sealed values. No chain, no proofs, no keys.
// The patterns are hall-cage's (test/dice-proof.test.mjs at e5ce2d1, Apache-2.0), made generic. Read references/kit.md first.
//
//   const w = await makeWorld({ build: './managed/tally', witnesses, args: [...] });   // the simulated chain: sim.mjs
//   await w.call(who, 'seal', 0n, commit);               // built and landed
//   const tx = await w.build(who, 'proveCount', 0n, 2n); // built against the state of the moment, not landed
//   w.land(tx);                                          // true if the chain would still apply it now
//
//   const ck = makeChecker('./managed/tally');     // the circuit checker over the build's ZKIR: does what was built satisfy the circuit?
//   await ck.passes('proveCount', tx);             // throws if the circuit refuses what was built
//   await ck.refuses('proveCount', cheatTx);       // throws if the circuit accepts it; says 'refused' or 'crashed'
//
//   const cheat = await cheatBuild('./managed/tally');            // the compiled JavaScript with every assert taken out
//   const evil = await compileChanged('tally.compact', from, to); // a real compile of a changed source: a house running its own circuit
//
// A caller ("who") is the private state your witnesses read. Scratch builds go under <this folder>/managed/, where Node finds the
// runtime this folder installs, wherever your .compact source is.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { proofDataIntoSerializedPreimage } from '@midnight-ntwrk/compact-runtime';
import { COMPILER, hex, loadBuild } from './sim.mjs';

export { COMPILER, makeWorld, refused, bytes32, hex } from './sim.mjs';

// Scratch folders are per process (two test runs at once must not write each other's files) and are removed when the process exits.
const RUN = `${process.pid}-${randomBytes(3).toString('hex')}`;
const KIT = path.dirname(fileURLToPath(import.meta.url));
const scratch = new Set();
const CHECK_MS = 60_000; // one check takes well under a second; a minute means it will never answer
process.on('exit', () => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });

/**
 * The circuit checker over a build's ZKIR. It decides whether what a client built (its inputs, outputs, public transcript and
 * private values) satisfies the circuit. That is the level that matters: a cheat can change their JavaScript, but the chain's
 * verifier keys come from the real circuit. No proving keys are needed (compile with --skip-zk).
 *
 * Each check runs in a thread of its own (check-worker.mjs). The checker has two ways of not accepting:
 *   'refused'  it answered no: the values don't satisfy the circuit.
 *   'crashed'  it stopped without answering. zkir-v3 3.2.1 does this when the transaction's shape doesn't fit the circuit at
 *              all, e.g. a changed circuit that reads the ledger fewer times. No proof can be made from it either way, but a
 *              crash shows less than a no, so `refuses` returns which one it was. Say which in your report.
 */
export function makeChecker(build) {
  const cache = new Map();
  const file = (name) => path.resolve(build, 'zkir', `${name}.zkir`);
  const irJson = (name) => {
    if (!cache.has(name)) cache.set(name, readFileSync(file(name), 'utf8'));
    return cache.get(name);
  };
  // Mistakes in the test itself throw, so they can never pass as "the checker refused it".
  const setup = (name, built) => {
    if (typeof built?.then === 'function') throw new Error('not a built transaction but a promise of one: await w.build or w.buildWith first');
    if (!existsSync(file(name))) throw new Error(`no ZKIR for circuit "${name}" in ${build}/zkir`);
    if (built?.circuit && built.circuit !== name) throw new Error(`this transaction was built with ${built.circuit}, not ${name}`);
    if (!built?.proofData) throw new Error('not a built transaction: pass what an awaited w.build or w.buildWith returned');
  };
  /** { ok: true } or { ok: false, how: 'refused' | 'crashed', error }. Throws only for a mistake in the test or a checker that never ends. */
  const verdict = (name, built) => {
    setup(name, built);
    const p = built.proofData;
    const preimage = proofDataIntoSerializedPreimage(p.input, p.output, p.publicTranscript, p.privateTranscriptOutputs, name);
    return new Promise((resolve, reject) => {
      const wk = new Worker(new URL('./check-worker.mjs', import.meta.url), { workerData: { irJson: irJson(name), preimage } });
      let done = false;
      const end = (v, fail) => { if (done) return; done = true; clearTimeout(late); wk.terminate(); if (fail) reject(fail); else resolve(v); };
      const late = setTimeout(() => end(null, new Error(`the checker gave no answer for ${name} in ${CHECK_MS / 1000} s`)), CHECK_MS);
      wk.once('message', (m) => end(m.ok ? { ok: true } : { ok: false, how: 'refused', error: m.error }));
      wk.once('error', (e) => end({ ok: false, how: 'crashed', error: String(e?.message ?? e) }));
      wk.once('exit', (code) => end({ ok: false, how: 'crashed', error: `the checker's thread ended with code ${code}` }));
    });
  };
  return {
    verdict,
    /** Resolves if the circuit accepts what was built; rejects (with `.how`) if it doesn't. */
    async check(name, built) {
      const v = await verdict(name, built);
      if (!v.ok) throw Object.assign(new Error(`the checker ${v.how === 'crashed' ? 'stopped on' : 'refused'} this ${name}: ${v.error}`), { how: v.how });
    },
    async passes(name, built) { await this.check(name, built); },
    /** Resolves to 'refused' or 'crashed' if the circuit doesn't accept what was built; rejects if it accepts it. */
    async refuses(name, built) {
      const v = await verdict(name, built);
      if (v.ok) throw new Error(`the checker accepted this ${name}: the circuit doesn't enforce what the test expects`);
      return v.how;
    },
  };
}

/** The compiled contract with every assert made a no-op: what a cheat gets by editing the client's JavaScript. Default folder: next to the build, removed on exit. */
export async function cheatBuild(build, out) {
  if (!out) { out = path.resolve(build, '..', `.cheat-${path.basename(build)}-${RUN}`); scratch.add(out); }
  const src = readFileSync(path.resolve(build, 'contract/index.js'), 'utf8');
  const stripped = src.replaceAll('__compactRuntime.assert(', '((..._a) => {})(');
  if (stripped === src) throw new Error('found no asserts to take out: the compiled code has changed shape, so this cheat build would prove nothing');
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'index.js'), stripped);
  return import(pathToFileURL(path.join(out, 'index.js')).href);
}

/**
 * A real compile of a changed source, with --skip-zk. Two forms:
 *   compileChanged(source, from, to, { out })          `from` replaced once by `to`
 *   compileChanged(source, [[from, to], ...], { out }) several changes
 * Each `from` must appear exactly once. Returns { module, build }. `out` defaults to <kit>/managed/.changed-*, removed on exit.
 * Build with the changed module, then check against the REAL build's ZKIR: that's a house running its own circuit.
 */
export async function compileChanged(source, from, to, opts) {
  const many = Array.isArray(from);
  const changes = many ? from : [[from, to]];
  const out = (many ? to : opts)?.out;
  let text = readFileSync(source, 'utf8');
  for (const [f, t] of changes) {
    const n = text.split(f).length - 1;
    if (n !== 1) throw new Error(`the change no longer applies: "${f.slice(0, 60)}" appears ${n} times in ${source}, needs exactly 1`);
    text = text.replace(f, t);
  }
  let dir = out;
  if (!dir) { dir = path.join(KIT, 'managed', `.changed-${RUN}-${scratch.size}`); scratch.add(dir); }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'src.compact'), text);
  execFileSync('compact', ['compile', `+${COMPILER}`, '--skip-zk', path.join(dir, 'src.compact'), path.join(dir, 'out')], { stdio: 'pipe' });
  return { module: await loadBuild(path.join(dir, 'out')), build: path.join(dir, 'out') };
}

/** JSON of anything, with bigints and bytes made searchable (bytes as hex). For privacy scans. */
export const scan = (x) => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? hex(v) : v));

/** The parts of a built transaction that become public: inputs, outputs and the public transcript. */
export const publicPart = (built) => scan({ input: built.proofData.input, output: built.proofData.output, transcript: built.proofData.publicTranscript });
/** The private part: what the prover is told and the chain never sees. Scan it too, so a scan that finds nothing anywhere is caught. */
export const privatePart = (built) => scan(built.proofData.privateTranscriptOutputs);

/**
 * Does `text` (from scan, publicPart or privatePart) contain `secret`? Searches the secret's hex without its trailing zero bytes:
 * with compact-runtime 0.21.0 (and 0.16.0 before it), a Bytes<32> ending in 0x00 shows up in the built proof data without those zeros, so a search for
 * the full hex misses it about 1 time in 256 (and could miss a real leak). Refuses a secret with fewer than 16 non-zero-tail bytes.
 */
export function hasBytes(text, secret) {
  let n = secret.length;
  while (n > 0 && secret[n - 1] === 0) n--;
  if (n < 16) throw new Error(`this secret has only ${n} bytes before its trailing zeros: too little to search for. Use a random 32-byte secret`);
  return text.includes(hex(secret.subarray(0, n)));
}
