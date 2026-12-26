// PUP-11 (hash ec98c5; 7c523f before 0.7.0, 6b2a68 before 0.6.0, 5c3511 before 0.5.0): without city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x (driver.mjs and race-kit.mjs) it exits 2 before connecting, and says what to install.
// A 0.7.x and a 0.8.x kit are copies of the real driver.mjs and race-kit.mjs with every "0.7.0" replaced blindly
// (no source read; the real kit is 0.7.0), next to tail.mjs with an unchanged pause.mjs.
// covers: PUP-11@ec98c5
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const { assert } = L;

const KIT_NOW = '0.7.0';
function kitAs(to) {
  const out = { 'pause.mjs': fs.readFileSync(path.join(L.DRIVER_DIR, 'pause.mjs')) };
  for (const f of ['driver.mjs', 'race-kit.mjs']) {
    const b = fs.readFileSync(path.join(L.DRIVER_DIR, f)).toString('latin1');
    assert(b.includes(KIT_NOW), `precondition: the real ${f} holds no "${KIT_NOW}" to replace (is the kit still 0.7.0?)`);
    out[f] = Buffer.from(b.split(KIT_NOW).join(to), 'latin1');
  }
  return out;
}

// tail.mjs copied into a bin/ folder outside the repo layout, with `extra`: names copied from the real kit, or { name: bytes }.
async function inBin(label, extra) {
  const d = L.tmpDir('p11'); const g = await L.startGame(d); L.writeConfig(d);
  const bin = path.join(d, 'bin'); fs.mkdirSync(bin);
  fs.copyFileSync(L.TAIL, path.join(bin, 'tail.mjs'));
  if (Array.isArray(extra)) for (const f of extra) fs.copyFileSync(path.join(L.DRIVER_DIR, f), path.join(bin, f));
  else for (const [f, bytes] of Object.entries(extra)) fs.writeFileSync(path.join(bin, f), bytes);
  const r = await L.run(['--config', path.join(d, 'tail.json'), '--minutes', '0.1', '--fast'], { cwd: d, env: L.fakeEnv(d, g), script: path.join(bin, 'tail.mjs') });
  assert(!r.timedOut, `${label}: did not end`);
  return { d, g, r };
}

async function lone(label, extra) {
  const { d, g, r } = await inBin(label, extra);
  assert(r.code === 2, `${label}: exit ${r.code}, want 2 (${(r.err + r.out).slice(0, 300)})`);
  const v = L.verbs(L.calls(g.world));
  assert(!v.includes('connect') && !v.includes('move-tile'), `${label}: sent ${v.join(' ')}`);
  const probed = L.helperCalls(d).map((c) => c.args.join(' '));
  assert(!probed.some((a) => /(^|\s)connect(\s|$)/.test(a)), `${label}: ran the helper with connect`);
  const said = r.err + r.out;
  assert(/city-driver-starter/.test(said) && /0\.3/.test(said), `${label}: does not say to install city-driver-starter 0.3.x: ${said.slice(0, 300)}`);
}

async function taken(v) {
  const { g, r } = await inBin(`a ${v} kit`, kitAs(v));
  const sent = L.verbs(L.calls(g.world));
  assert(r.code === 0 && sent.includes('connect'), `a ${v} kit next to tail.mjs: exit ${r.code}, sent ${sent.join(' ')}: ${(r.err + r.out).slice(0, 300)}`);
}

export const tests = [
  { name: '[PUP-11] tail.mjs alone (no driver.mjs, no race-kit.mjs, not in the repo layout) exits 2 before connecting and says what to install', fn: () => lone('alone', []) },
  { name: '[PUP-11] tail.mjs with driver.mjs but no race-kit.mjs exits 2 before connecting and says what to install', fn: () => lone('driver only', ['driver.mjs']) },
  { name: '[PUP-11] tail.mjs with race-kit.mjs but no driver.mjs exits 2 before connecting and says what to install', fn: () => lone('kit only', ['race-kit.mjs']) },
  { name: '[PUP-11] a 0.7.x kit next to tail.mjs is taken: the real one (0.7.0) and a copy made 0.7.1 each run (exit 0, connects)', fn: async () => { for (const v of ['0.7.0', '0.7.1']) await taken(v); } },
  { name: '[PUP-11] a 0.8.x kit next to tail.mjs (a copy made 0.8.0) exits 2 before connecting and says what to install', fn: () => lone('a 0.8.0 kit', kitAs('0.8.0')) },
];
