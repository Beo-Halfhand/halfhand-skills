// PUP-01 (what it sends), PUP-02 (--watch), PUP-03 (--dry-run)
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const { assert } = L;
const LIVE = ['--config', 'tail.json', '--minutes', '0.1', '--fast'];
// Reads the runner may make through the City helper: reading the agent is not "sending" an action.
const READS = new Set(['context']);
const ACTIONS_OK = new Set(['connect', 'disconnect', 'move-tile']);

function checkOnlyAllowed(list, label) {
  const odd = L.verbs(list).filter((v) => !ACTIONS_OK.has(v) && !READS.has(v));
  assert(odd.length === 0, `${label}: the fake City was sent commands other than move-tile/connect/disconnect (and the context read): ${[...new Set(odd)].join(', ')}`);
}

export const tests = [
  {
    name: '[PUP-01] a live run, a paused run and a run that loses control send only move-tile, connect and disconnect',
    async fn() {
      const scen = async (label, patch, mid) => {
        const d = L.tmpDir('p01'); const g = await L.startGame(d); L.writeConfig(d);
        if (patch) L.patchWorld(g.world, patch);
        const p = L.run(LIVE, { cwd: d, env: L.fakeEnv(d, g) });
        if (mid) await mid(d, g);
        const r = await p;
        assert(!r.timedOut, `${label}: the run did not end`);
        const list = L.calls(g.world);
        checkOnlyAllowed(list, label);
        const acts = L.logLines(d).filter((l) => l.event === 'act');
        for (const a of acts) assert(Array.isArray(a.act) && a.act[0] === 'move-tile', `${label}: an act line sent ${L.fmt(a.act)}`);
        // the helper probe saw the same thing (in case the fake City misses a command)
        const probed = L.helperCalls(d).map((c) => c.args.find((x) => !x.startsWith('-')) || '');
        const odd = probed.filter((v) => !ACTIONS_OK.has(v) && !READS.has(v));
        assert(odd.length === 0, `${label}: the helper was run with other commands: ${[...new Set(odd)].join(', ')}`);
        return list;
      };
      const normal = await scen('live run');
      assert(L.verbs(normal).includes('move-tile'), 'live run: no move-tile was sent at all (the test needs at least one)');
      await scen('paused run', null, async (d, g) => {
        await L.waitFor(() => L.verbs(L.calls(g.world)).includes('move-tile'), 20000);
        L.writePause(d, 'PAUSE-tail', 600);
      });
      await scen('lost control', { loseControlOn: 'move-tile' });
    },
  },
  {
    name: '[PUP-02] --watch never runs the City helper: no agent read, no connect, nothing sent',
    async fn() {
      for (const placeholder of [false, true]) {
        const d = L.tmpDir('p02'); const g = await L.startGame(d);
        if (placeholder) {
          // as the docs say --watch needs no skillDir and works with agentId still a placeholder
          fs.writeFileSync(path.join(d, 'tail.json'), JSON.stringify({ agentId: '<your agent id from claimable>', tickSeconds: 6, trailKeep: 8, leadTicks: 1, startAt: null }));
        } else L.writeConfig(d);
        const r = await L.run(['--config', 'tail.json', '--watch', '--minutes', '0.1', '--fast'], { cwd: d, env: L.fakeEnv(d, g) });
        const label = placeholder ? 'watch (placeholder agentId, no skillDir)' : 'watch';
        assert(!r.timedOut, `${label}: did not end`);
        assert(L.helperCalls(d).length === 0, `${label}: the City helper was run ${L.helperCalls(d).length} times: ${L.fmt(L.helperCalls(d).slice(0, 3))}`);
        assert(L.calls(g.world).length === 0, `${label}: the fake City recorded commands: ${L.fmt(L.calls(g.world))}`);
        const watched = L.logLines(d).filter((l) => l.event === 'watch').length + (r.out.match(/"watch"/g) || []).length;
        assert(watched > 0, `${label}: no watch reading at all (exit ${r.code}; ${r.err.slice(0, 200)}) - the test needs it to have looked at the dog`);
      }
    },
  },
  {
    name: '[PUP-03] --dry-run, once and with --minutes, never connects and never sends a move',
    async fn() {
      for (const args of [['--config', 'tail.json', '--dry-run'], ['--config', 'tail.json', '--dry-run', '--minutes', '0.1', '--fast']]) {
        const d = L.tmpDir('p03'); const g = await L.startGame(d); L.writeConfig(d);
        const r = await L.run(args, { cwd: d, env: L.fakeEnv(d, g) });
        const label = args.slice(2).join(' ');
        assert(!r.timedOut, `${label}: did not end`);
        const v = L.verbs(L.calls(g.world));
        assert(!v.includes('connect'), `${label}: sent connect`);
        assert(!v.includes('move-tile'), `${label}: sent move-tile`);
        const probed = L.helperCalls(d).map((c) => c.args.join(' '));
        assert(!probed.some((a) => /\b(connect|move-tile)\b/.test(a) && !/\bdisconnect\b/.test(a)), `${label}: the helper was run with ${L.fmt(probed)}`);
        assert(!L.logLines(d).some((l) => l.event === 'connected' || l.event === 'act'), `${label}: the log shows a connect or an act line`);
      }
    },
  },
];
