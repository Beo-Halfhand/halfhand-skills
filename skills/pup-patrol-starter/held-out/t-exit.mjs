// PUP-05: every way out that still holds the agent ends in one disconnect; a failed final disconnect exits 1.
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const { assert } = L;
const args = (m) => ['--config', 'tail.json', '--minutes', String(m), '--fast'];

function countDisc(world) { return L.verbs(L.calls(world)).filter((v) => v === 'disconnect').length; }

async function interrupt(how) {
  const d = L.tmpDir('p05'); const g = await L.startGame(d); L.writeConfig(d);
  let child;
  const p = L.run(args(0.5), { cwd: d, env: L.fakeEnv(d, g), onSpawn: (c) => { child = c; } });
  const moved = await L.waitFor(() => L.verbs(L.calls(g.world)).includes('move-tile'), 20000);
  assert(moved, `${how}: no move-tile before the interruption (the test needs it to hold the agent)`);
  await how(d, child);
  const r = await p;
  return { d, g, r };
}

export const tests = [
  {
    name: '[PUP-05] the end of --minutes ends in exactly one disconnect, the last command sent',
    async fn() {
      const d = L.tmpDir('p05m'); const g = await L.startGame(d); L.writeConfig(d);
      const r = await L.run(args(0.1), { cwd: d, env: L.fakeEnv(d, g) });
      assert(!r.timedOut, 'did not end');
      const v = L.verbs(L.calls(g.world));
      assert(v.includes('move-tile'), 'it never held the agent long enough to move (the test needs a move)');
      assert(countDisc(g.world) === 1, `${countDisc(g.world)} disconnects sent: ${v.join(' ')}`);
      assert(v[v.length - 1] === 'disconnect', `the last command was ${v[v.length - 1]}, not disconnect`);
      assert(r.code === 0, `exit ${r.code} after a clean hand-back`);
    },
  },
  {
    name: '[PUP-05] Ctrl-C (SIGINT) while holding the agent ends in exactly one disconnect',
    async fn() {
      const { g, r } = await interrupt(async (d, c) => { c.kill('SIGINT'); });
      assert(!r.timedOut, 'did not end after SIGINT');
      const v = L.verbs(L.calls(g.world));
      assert(countDisc(g.world) === 1, `${countDisc(g.world)} disconnects after SIGINT: ${v.join(' ')}`);
      assert(v[v.length - 1] === 'disconnect', `after SIGINT the last command was ${v[v.length - 1]}`);
    },
  },
  {
    name: '[PUP-05] SIGTERM while holding the agent ends in exactly one disconnect',
    async fn() {
      const { g, r } = await interrupt(async (d, c) => { c.kill('SIGTERM'); });
      assert(!r.timedOut, 'did not end after SIGTERM');
      const v = L.verbs(L.calls(g.world));
      assert(countDisc(g.world) === 1, `${countDisc(g.world)} disconnects after SIGTERM: ${v.join(' ')}`);
      assert(v[v.length - 1] === 'disconnect', `after SIGTERM the last command was ${v[v.length - 1]}`);
    },
  },
  {
    name: '[PUP-05] a crash while holding the agent (its log turned into a folder) ends in exactly one disconnect',
    async fn() {
      const { g, r } = await interrupt(async (d) => {
        const log = path.join(d, 'log.jsonl');
        try { fs.rmSync(log, { force: true }); } catch {}
        fs.mkdirSync(log);
      });
      assert(!r.timedOut, 'did not end after the crash');
      const v = L.verbs(L.calls(g.world));
      assert(countDisc(g.world) === 1, `${countDisc(g.world)} disconnects after a crash: ${v.join(' ')}`);
      assert(v[v.length - 1] === 'disconnect', `after the crash the last command was ${v[v.length - 1]}`);
    },
  },
  {
    name: '[PUP-05] a failed final disconnect (failDisconnect) exits 1',
    async fn() {
      const d = L.tmpDir('p05f'); const g = await L.startGame(d); L.writeConfig(d);
      L.patchWorld(g.world, { failDisconnect: true });
      const r = await L.run(args(0.1), { cwd: d, env: L.fakeEnv(d, g) });
      assert(!r.timedOut, 'did not end');
      assert(countDisc(g.world) >= 1, 'no disconnect was tried at the end');
      assert(r.code === 1, `exit ${r.code} after a failed final disconnect`);
    },
  },
  {
    name: '[PUP-05] a final disconnect that answers released:false (disconnectNotReleased) exits 1',
    async fn() {
      const d = L.tmpDir('p05n'); const g = await L.startGame(d); L.writeConfig(d);
      L.patchWorld(g.world, { disconnectNotReleased: true });
      const r = await L.run(args(0.1), { cwd: d, env: L.fakeEnv(d, g) });
      assert(!r.timedOut, 'did not end');
      assert(countDisc(g.world) >= 1, 'no disconnect was tried at the end');
      assert(r.code === 1, `exit ${r.code} after a final disconnect that did not release`);
    },
  },
  {
    name: '[PUP-05] SIGTERM with a failing disconnect still tries one disconnect and exits 1',
    async fn() {
      const d = L.tmpDir('p05sf'); const g = await L.startGame(d); L.writeConfig(d);
      L.patchWorld(g.world, { failDisconnect: true });
      let child;
      const p = L.run(args(0.5), { cwd: d, env: L.fakeEnv(d, g), onSpawn: (c) => { child = c; } });
      assert(await L.waitFor(() => L.verbs(L.calls(g.world)).includes('move-tile'), 20000), 'no move before SIGTERM');
      child.kill('SIGTERM');
      const r = await p;
      assert(!r.timedOut, 'did not end after SIGTERM');
      assert(countDisc(g.world) === 1, `${countDisc(g.world)} disconnects tried`);
      assert(r.code === 1, `exit ${r.code} after SIGTERM with a failed disconnect`);
    },
  },
];
