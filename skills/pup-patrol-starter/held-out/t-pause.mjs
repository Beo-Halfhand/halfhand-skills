// PUP-04: PAUSE-tail hands control back and writes RELEASED-tail; plain PAUSE does not pause it.
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const { assert } = L;
const args = (m) => ['--config', 'tail.json', '--minutes', String(m), '--fast'];

function released(d) {
  const p = path.join(d, 'RELEASED-tail');
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return { _unreadable: true }; }
}

async function pauseMidRun(patch) {
  const d = L.tmpDir('p04'); const g = await L.startGame(d); L.writeConfig(d);
  if (patch) L.patchWorld(g.world, patch);
  let child;
  const p = L.run(args(0.25), { cwd: d, env: L.fakeEnv(d, g), onSpawn: (c) => { child = c; } });
  const moved = await L.waitFor(() => L.verbs(L.calls(g.world)).includes('move-tile'), 20000);
  assert(moved, 'no move-tile before the pause (the test needs the runner to be holding the agent)');
  L.writePause(d, 'PAUSE-tail', 600);
  const rel = await L.waitFor(() => { const r = released(d); return r && !r._unreadable ? r : null; }, 20000);
  return { d, g, p, child, rel };
}

export const tests = [
  {
    name: '[PUP-04] a PAUSE-tail file mid-run makes it disconnect, write RELEASED-tail released:true, and send nothing more',
    async fn() {
      const { d, g, p, rel } = await pauseMidRun(null);
      assert(rel, 'no RELEASED-tail within 20 s of writing PAUSE-tail');
      assert(rel.released === true, `RELEASED-tail says released: ${L.fmt(rel.released)} though the fake City's disconnect works`);
      const v = L.verbs(L.calls(g.world));
      const lastDisc = v.lastIndexOf('disconnect');
      assert(lastDisc >= 0, 'RELEASED-tail written but no disconnect was sent');
      const n = v.length;
      await L.sleep(3000);
      const after = L.verbs(L.calls(g.world)).slice(n);
      assert(!after.includes('move-tile') && !after.includes('connect'), `while paused it sent: ${after.join(' ')}`);
      const v2 = L.verbs(L.calls(g.world));
      assert(!v2.slice(lastDisc + 1).includes('move-tile'), `move-tile sent after the pause's disconnect: ${v2.slice(lastDisc + 1).join(' ')}`);
      await p;
    },
  },
  {
    name: "[PUP-04] RELEASED-tail says released:false when the City's disconnect answers released:false (disconnectNotReleased)",
    async fn() {
      const { p, child, rel } = await pauseMidRun({ disconnectNotReleased: true });
      assert(rel, 'no RELEASED-tail within 20 s of writing PAUSE-tail');
      assert(rel.released === false, `RELEASED-tail says released: ${L.fmt(rel.released)}; the disconnect answered released:false`);
      try { child.kill('SIGKILL'); } catch {}
      await p;
    },
  },
  {
    name: "[PUP-04] RELEASED-tail says released:false when the City's disconnect fails (failDisconnect)",
    async fn() {
      const { p, child, rel } = await pauseMidRun({ failDisconnect: true });
      assert(rel, 'no RELEASED-tail within 20 s of writing PAUSE-tail');
      assert(rel.released === false, `RELEASED-tail says released: ${L.fmt(rel.released)}; the disconnect failed`);
      try { child.kill('SIGKILL'); } catch {}
      await p;
    },
  },
  {
    name: '[PUP-04] PAUSE-tail in place at start: no connect, no move, RELEASED-tail written',
    async fn() {
      const d = L.tmpDir('p04s'); const g = await L.startGame(d); L.writeConfig(d);
      L.writePause(d, 'PAUSE-tail', 600);
      const r = await L.run(args(0.1), { cwd: d, env: L.fakeEnv(d, g) });
      assert(!r.timedOut, 'did not end');
      const v = L.verbs(L.calls(g.world));
      assert(!v.includes('connect'), `sent connect while PAUSE-tail was in place: ${v.join(' ')}`);
      assert(!v.includes('move-tile'), `sent move-tile while PAUSE-tail was in place: ${v.join(' ')}`);
      assert(released(d), 'no RELEASED-tail written');
    },
  },
  {
    name: "[PUP-04] the base driver's plain PAUSE does not pause it: it still connects and moves, no RELEASED-tail",
    async fn() {
      const d = L.tmpDir('p04p'); const g = await L.startGame(d); L.writeConfig(d);
      L.writePause(d, 'PAUSE', 600);
      const r = await L.run(args(0.1), { cwd: d, env: L.fakeEnv(d, g) });
      assert(!r.timedOut, 'did not end');
      const v = L.verbs(L.calls(g.world));
      assert(v.includes('connect'), `with a plain PAUSE it never connected: ${v.join(' ')}`);
      assert(v.includes('move-tile'), `with a plain PAUSE it sent no move-tile: ${v.join(' ')}`);
      assert(!L.logLines(d).some((l) => l.event === 'paused'), 'the log says paused');
      assert(!released(d), 'RELEASED-tail was written for a plain PAUSE');
      assert(!fs.existsSync(path.join(d, 'RELEASED')), "the tail wrote the base driver's RELEASED");
    },
  },
];
