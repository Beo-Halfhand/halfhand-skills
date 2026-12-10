// PUP-11 (hash 6b2a68; 5c3511 before 0.5.0): without city-driver-starter 0.3.x, 0.4.x or 0.5.x (driver.mjs and race-kit.mjs) it exits 2 before connecting, and says what to install.
// covers: PUP-11@6b2a68
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const { assert } = L;

async function lone(label, extra) {
  const d = L.tmpDir('p11'); const g = await L.startGame(d); L.writeConfig(d);
  const bin = path.join(d, 'bin'); fs.mkdirSync(bin);
  fs.copyFileSync(L.TAIL, path.join(bin, 'tail.mjs'));
  for (const f of extra) fs.copyFileSync(path.join(L.DRIVER_DIR, f), path.join(bin, f));
  const r = await L.run(['--config', path.join(d, 'tail.json'), '--minutes', '0.1', '--fast'], { cwd: d, env: L.fakeEnv(d, g), script: path.join(bin, 'tail.mjs') });
  assert(!r.timedOut, `${label}: did not end`);
  assert(r.code === 2, `${label}: exit ${r.code}, want 2 (${(r.err + r.out).slice(0, 300)})`);
  const v = L.verbs(L.calls(g.world));
  assert(!v.includes('connect') && !v.includes('move-tile'), `${label}: sent ${v.join(' ')}`);
  const probed = L.helperCalls(d).map((c) => c.args.join(' '));
  assert(!probed.some((a) => /(^|\s)connect(\s|$)/.test(a)), `${label}: ran the helper with connect`);
  const said = r.err + r.out;
  assert(/city-driver-starter/.test(said) && /0\.3/.test(said), `${label}: does not say to install city-driver-starter 0.3.x: ${said.slice(0, 300)}`);
}

export const tests = [
  { name: '[PUP-11] tail.mjs alone (no driver.mjs, no race-kit.mjs, not in the repo layout) exits 2 before connecting and says what to install', fn: () => lone('alone', []) },
  { name: '[PUP-11] tail.mjs with driver.mjs but no race-kit.mjs exits 2 before connecting and says what to install', fn: () => lone('driver only', ['driver.mjs']) },
  { name: '[PUP-11] tail.mjs with race-kit.mjs but no driver.mjs exits 2 before connecting and says what to install', fn: () => lone('kit only', ['race-kit.mjs']) },
];
