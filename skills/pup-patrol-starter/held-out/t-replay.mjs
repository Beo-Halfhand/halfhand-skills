// PUP-10: replay reads a recorded run, is scored by that file's own rules, and runs offline.
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const { assert } = L;

// A made-up recording in the shape `--watch --record` writes: a header with the rules, map and lap,
// then one frame per City tick (500 ms). The dog walks a rectangle loop one tile a tick.
function madeUpRecording(file, rules) {
  const lap = [];
  for (let x = 5; x < 24; x++) lap.push([x, 5]);
  for (let y = 5; y < 14; y++) lap.push([24, y]);
  for (let x = 24; x > 5; x--) lap.push([x, 14]);
  for (let y = 14; y >= 5; y--) lap.push([5, y]);
  const t0 = Date.parse('2026-11-20T12:00:00Z');
  const header = {
    kind: 'race-kit-header', v: 1, at: new Date(t0).toISOString(), game: 'tail',
    rules: {
      challenge: 'made-up', subject: { name: 'Made Up Dog', spaceId: 'central' },
      lostDistance: rules.lost, lostSeconds: 20, spot: { minDistance: rules.min, frontDistance: 9 },
      idealDistance: rules.ideal, entrySeconds: 10, map: { grid: 'grid.json' },
    },
    grid: { space: 'central', w: 30, h: 20, runs: [[1, 600]] },
    lap: { name: 'Made Up Dog', space: 'central', note: 'made up', lap },
  };
  const lines = [JSON.stringify(header)];
  for (let i = 0; i < 300; i++) {
    lines.push(JSON.stringify({ kind: 'race-kit-frame', v: 1, ms: t0 + i * 500, tick: 1000 + i, subject: lap[i % (lap.length - 1)], space: 'central', me: [2, 2] }));
  }
  fs.writeFileSync(file, lines.join('\n') + '\n');
}

function parseOut(text) { try { return JSON.parse(text); } catch { return null; } }

export const tests = [
  {
    name: '[PUP-10] replay of an own --watch --record file runs offline: no network connection at all, no City helper',
    async fn() {
      const d = L.tmpDir('p10'); const g = await L.startGame(d); L.writeConfig(d);
      const rec = path.join(d, 'run.jsonl');
      const w = await L.run(['--config', 'tail.json', '--watch', '--minutes', '0.1', '--fast', '--record', rec], { cwd: d, env: L.fakeEnv(d, g) });
      assert(fs.existsSync(rec) && fs.statSync(rec).size > 0, `--watch --record wrote no file (exit ${w.code}: ${w.err.slice(0, 200)})`);
      await g.stop();
      fs.rmSync(path.join(d, 'net.jsonl'), { force: true });
      fs.rmSync(path.join(d, 'helper-calls.jsonl'), { force: true });
      const env = L.fakeEnv(d, g); // PUP_* still name the (now stopped) fake game
      const r = await L.run(['--config', 'tail.json', 'replay', rec, '--tick', '1'], { cwd: d, env });
      assert(r.code === 0, `replay exited ${r.code}: ${r.err.slice(0, 300)}`);
      const j = parseOut(r.out);
      assert(j && j.samples > 0, `replay printed no scored samples: ${r.out.slice(0, 300)}`);
      const netl = L.runnerNet(d);
      assert(netl.length === 0, `replay opened network connections: ${L.fmt(netl)}`);
      assert(L.helperCalls(d).length === 0, `replay ran the City helper: ${L.fmt(L.helperCalls(d))}`);
    },
  },
  {
    name: "[PUP-10] replay scores a recording by the file's own rules (not the live rules file), offline",
    async fn() {
      const d = L.tmpDir('p10r'); const g = await L.startGame(d); L.writeConfig(d);
      const live = await L.getJson(`${g.base}/rules.json`);
      const A = path.join(d, 'a.jsonl'), B = path.join(d, 'b.jsonl');
      madeUpRecording(A, { ideal: 4, lost: 13, min: 2 });
      madeUpRecording(B, { ideal: 11, lost: 7, min: 3 });
      assert(live.idealDistance !== 4 && live.idealDistance !== 11, 'live fake rules collide with the test numbers');
      const env = L.fakeEnv(d, g); // a live rules file is reachable, with other numbers
      const ra = await L.run(['--config', 'tail.json', 'replay', A, '--tick', '6'], { cwd: d, env });
      const rb = await L.run(['--config', 'tail.json', 'replay', B, '--tick', '6'], { cwd: d, env });
      const ja = parseOut(ra.out), jb = parseOut(rb.out);
      assert(ra.code === 0 && ja, `replay A exited ${ra.code}: ${(ra.err || ra.out).slice(0, 300)}`);
      assert(rb.code === 0 && jb, `replay B exited ${rb.code}: ${(rb.err || rb.out).slice(0, 300)}`);
      const want = (j, ideal, lost, min, label) => {
        const rr = j.rulesRead || {};
        assert(rr.idealDistance === ideal && rr.lostDistance === lost && rr.minDistance === min, `${label}: replay read ${L.fmt(rr)}, the file says ideal ${ideal}, lost ${lost}, min ${min}`);
      };
      want(ja, 4, 13, 2, 'A'); want(jb, 11, 7, 3, 'B');
      assert(ja.meanTailError !== jb.meanTailError || ja.withinLostDistance !== jb.withinLostDistance, `the two rule sets scored the same: ${L.fmt([ja.meanTailError, ja.withinLostDistance])}`);
      const netl = L.runnerNet(d);
      assert(netl.length === 0, `replay opened network connections: ${L.fmt(netl)}`);
      assert(L.helperCalls(d).length === 0, 'replay ran the City helper');
    },
  },
];
