// PIG-13, PIG-14: where moves go before the pig's loop is known, and the loop
// file (`lapFile`) that `check` and `--watch` must never write.
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';
import { makeEvidence } from './t-feed.test.mjs';
const { assert, short } = L;

// A chase.json at the default settings: only what SKILL.md says you must set
// (skillDir, agentId). No gate, no leadTicks, no tickSeconds, no lapFile.
function defaultConfig(dir, over = {}) {
  const f = path.join(dir, 'chase.json');
  fs.writeFileSync(f, JSON.stringify({ skillDir: path.join(dir, 'no-city-skill'), agentId: 'user-agent-testagent', ...over }, null, 2));
  return f;
}

// Our own feed on 127.0.0.1 whose pig takes one step along `path` per request.
// Every pig tile served is kept in `served`.
async function walkingFeed(route, { me = { spaceId: 'central', x: 25, y: 18 } } = {}) {
  let i = 0;
  const served = [];
  const feed = await L.startFeed({
    '/api/live': () => {
      const [x, y] = route.loop ? route[i % route.length] : route[Math.min(i, route.length - 1)];
      i++;
      served.push([x, y]);
      return L.liveDoc({ pig: { spaceId: 'central', x, y }, me });
    },
    '/api/history': { runs: [], races: [] },
  });
  return { feed, served };
}

// A fake City world file for the helper, from the shipped fake race (started
// and stopped at once: the race's own feed is not used).
async function fakeCityWorld(dir) {
  const fr = await L.startRace(dir);
  await fr.stop();
  L.clearCalls(fr.world);
  return fr.world;
}

// Moves the fake City recorded, as [x, y].
const movesOf = (calls) => calls.map((c) => String(c).trim().split(/\s+/)).filter((p) => p[0] === 'move-tile').map((p) => [Number(p[1]), Number(p[2])]);
const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];

// Each `sent` move paired with the `tick` line (the reading) just before it.
function sentWithReading(log) {
  const out = [];
  let reading = null;
  for (const l of log) {
    if (l.event === 'tick') reading = l;
    if (l.event === 'sent' && Array.isArray(l.act) && l.act[0] === 'move-tile') out.push({ target: [Number(l.act[1]), Number(l.act[2])], reading });
  }
  return out;
}

// Every move sent goes to the pig's tile in the reading it acted on.
function assertAimsAtPig(log, calls, label) {
  const pairs = sentWithReading(log);
  const moves = movesOf(calls);
  assert(moves.length >= 3, `${label}: expected at least 3 move-tile sent, saw ${moves.length}`);
  // A move sent without waiting in the last moment of a run may not reach the
  // fake City's record before the run ends, so the City's list may be one or
  // two short of the log's; every one it has must match the log, in order.
  assert(pairs.length >= moves.length && pairs.length - moves.length <= 2, `${label}: the log has ${pairs.length} "sent" move lines but the City got ${moves.length} move-tile`);
  for (let k = 0; k < moves.length; k++) {
    assert(same(moves[k], pairs[k].target), `${label}: move ${k + 1} sent to the City ${short(moves[k])} is not the one logged as sent ${short(pairs[k].target)}`);
  }
  for (let k = 0; k < pairs.length; k++) {
    assert(pairs[k].reading, `${label}: move ${k + 1} ${short(pairs[k].target)} has no tick (reading) line before it`);
    assert(same(pairs[k].target, pairs[k].reading.pig), `${label}: move ${k + 1} went to ${short(pairs[k].target)}, but the pig in the reading it acted on was at ${short(pairs[k].reading.pig)}`);
  }
}

// A file's identity: bytes, mtime and inode (a rewrite or a rename into place changes one of them).
function fileId(f) {
  if (!fs.existsSync(f)) return null;
  const st = fs.statSync(f);
  return { bytes: fs.readFileSync(f, 'utf8'), mtimeMs: st.mtimeMs, ino: st.ino };
}
function assertUntouched(before, f, label) {
  const after = fileId(f);
  assert(after, `${label}: ${path.basename(f)} was deleted`);
  assert(after.bytes === before.bytes, `${label}: ${path.basename(f)} was rewritten (content changed)`);
  assert(after.mtimeMs === before.mtimeMs && after.ino === before.ino, `${label}: ${path.basename(f)} was written (mtime or inode changed, same content)`);
}

// The pig's loop file, built by the documented `chase.mjs lap race.json` from a made-up evidence file.
async function buildLapFile(dir, name = 'pig-lap.json') {
  const ev = path.join(dir, 'race-evidence.json');
  fs.writeFileSync(ev, JSON.stringify(makeEvidence(260)));
  const cfg = defaultConfig(dir, name === 'pig-lap.json' ? {} : { lapFile: name });
  const res = await L.chase(['--config', cfg, 'lap', ev], { cwd: dir, env: L.baseEnv({ HELDOUT_NET_LOG: path.join(dir, 'lap-net.log') }) });
  const f = path.join(dir, name);
  assert(res.code === 0 && fs.existsSync(f), `setup: "chase.mjs lap" did not build ${name} (exit ${res.code}): ${short(res.stdout + res.stderr)}`);
  // let the clock move on, so a later rewrite can't share the mtime
  await L.sleep(50);
  return f;
}

// A small square loop, 8 tiles, walked again and again.
const SQUARE = Object.assign([[20, 10], [21, 10], [22, 10], [22, 11], [22, 12], [21, 12], [20, 12], [20, 11]], { loop: true });
// A straight line east, one tile a step, never repeating.
const LINE = Array.from({ length: 400 }, (_, k) => [5 + k, 14]);

export const tests = [
  // ---------- PIG-13 ----------
  {
    ids: ['PIG-13'], name: 'default settings, fake race, no socket and no loop file: every move-tile is the pig\'s tile in the reading it acted on',
    fn: async () => {
      const dir = L.tmpDir('p13-fake');
      const race = await L.startRace(dir);
      try {
        const cfg = defaultConfig(dir);
        L.clearCalls(race.world);
        const res = await L.chase(['--config', cfg, '--minutes', '0.1', '--fast'], { cwd: dir, env: L.fakeEnv(race, dir) });
        const log = L.readLog(dir);
        assert(res.code === 0, `exit ${res.code}: ${short(res.stderr)}`);
        assert(!log.some((l) => l.event === 'lap_learned' || l.event === 'lap_loaded'), `precondition: the loop became known (${short(log.filter((l) => /^lap_/.test(l.event)))})`);
        assertAimsAtPig(log, L.calls(race.world), 'fake race');
      } finally { await race.stop(); }
    },
  },
  {
    ids: ['PIG-13'], name: 'default settings, a pig walking a straight line (where any lead would show): every move-tile is the reading\'s pig tile, and a tile the feed really served',
    fn: async () => {
      const dir = L.tmpDir('p13-line');
      const world = await fakeCityWorld(dir);
      const { feed, served } = await walkingFeed(LINE);
      try {
        const cfg = defaultConfig(dir);
        const res = await L.chase(['--config', cfg, '--minutes', '0.1', '--fast'], {
          cwd: dir, env: L.fakeEnv({ feedUrl: feed.base + '/api/live', world }, dir, {}),
        });
        const log = L.readLog(dir);
        assert(res.code === 0, `exit ${res.code}: ${short(res.stderr)}`);
        const calls = L.calls(world);
        assertAimsAtPig(log, calls, 'straight line');
        for (const m of movesOf(calls)) assert(served.some((s) => same(s, m)), `move to ${short(m)} is not a tile the feed ever served for the pig`);
      } finally { await feed.stop(); }
    },
  },
  {
    ids: ['PIG-13'], name: 'control: the same straight-line pig with leadTicks 2 aims past the pig (so the check above can see a lead)',
    fn: async () => {
      const dir = L.tmpDir('p13-lead');
      const world = await fakeCityWorld(dir);
      const { feed } = await walkingFeed(LINE);
      try {
        const cfg = defaultConfig(dir, { leadTicks: 2 });
        await L.chase(['--config', cfg, '--minutes', '0.1', '--fast'], { cwd: dir, env: L.fakeEnv({ feedUrl: feed.base + '/api/live', world }, dir, {}) });
        const pairs = sentWithReading(L.readLog(dir));
        assert(pairs.length >= 3, `expected moves, saw ${pairs.length}`);
        assert(pairs.some((p) => p.reading && !same(p.target, p.reading.pig)), `with leadTicks 2 every move still went to the reading's pig tile: the PIG-13 checks could not tell a lead apart`);
      } finally { await feed.stop(); }
    },
  },
  {
    ids: ['PIG-13'], name: 'default settings, a loop file the pig then leaves (lap_lost): every move after the loop is dropped is the reading\'s pig tile',
    fn: async () => {
      const dir = L.tmpDir('p13-lost');
      await buildLapFile(dir);
      const world = await fakeCityWorld(dir);
      // The loop from makeEvidence runs along y=10, x=40, y=30, x=10. This pig walks y=20 eastward, off it.
      const off = Array.from({ length: 400 }, (_, k) => [12 + (k % 26), 20]);
      const { feed } = await walkingFeed(off);
      try {
        const cfg = defaultConfig(dir);
        const res = await L.chase(['--config', cfg, '--minutes', '0.1', '--fast'], { cwd: dir, env: L.fakeEnv({ feedUrl: feed.base + '/api/live', world }, dir, {}) });
        const log = L.readLog(dir);
        assert(res.code === 0, `exit ${res.code}: ${short(res.stderr)}`);
        const iLost = log.findIndex((l) => l.event === 'lap_lost');
        assert(log.some((l) => l.event === 'lap_loaded'), `precondition: the loop file was not loaded (${short(log.filter((l) => /^lap_|^start/.test(l.event)))})`);
        assert(iLost >= 0, `precondition: the pig left the loaded loop but no lap_lost was logged (${short(log.filter((l) => /^lap_/.test(l.event)))})`);
        const after = sentWithReading(log.slice(iLost));
        assert(after.length >= 3, `expected moves after lap_lost, saw ${after.length}`);
        for (const [k, p] of after.entries()) {
          assert(p.reading && same(p.target, p.reading.pig), `move ${k + 1} after lap_lost went to ${short(p.target)}; the pig in its reading was at ${short(p.reading && p.reading.pig)}`);
        }
      } finally { await feed.stop(); }
    },
  },

  // ---------- PIG-14 ----------
  {
    ids: ['PIG-14'], name: '`check` in a folder with no loop file writes none (default pig-lap.json, and a custom lapFile)',
    fn: async () => {
      for (const lapFile of [undefined, 'my-loop.json']) {
        const dir = L.tmpDir('p14-check-new');
        const race = await L.startRace(dir);
        try {
          const cfg = defaultConfig(dir, lapFile ? { lapFile } : {});
          const res = await L.chase(['--config', cfg, 'check'], { cwd: dir, env: L.fakeEnv(race, dir) });
          assert(/pig/i.test(res.stdout + res.stderr), `check printed nothing about the pig (exit ${res.code}): ${short(res.stdout + res.stderr)}`);
          for (const f of ['pig-lap.json', 'my-loop.json']) assert(!fs.existsSync(path.join(dir, f)), `check (lapFile ${lapFile || 'default'}) wrote ${f}`);
        } finally { await race.stop(); }
      }
    },
  },
  {
    ids: ['PIG-14'], name: '`--watch` over several laps of a looping pig writes no loop file (default and custom lapFile, with and without --record)',
    fn: async () => {
      for (const [lapFile, record] of [[undefined, false], ['my-loop.json', false], [undefined, true]]) {
        const dir = L.tmpDir('p14-watch-new');
        const { feed, served } = await walkingFeed(SQUARE);
        try {
          const cfg = defaultConfig(dir, lapFile ? { lapFile } : {});
          const args = ['--config', cfg, '--watch', '--minutes', '0.1', '--fast', ...(record ? ['--record', path.join(dir, 'rec.jsonl')] : [])];
          const res = await L.chase(args, { cwd: dir, env: L.baseEnv({ PIG_FEED_URL: feed.base + '/api/live', MCITY_HELPER: L.TRIPWIRE, TRIPWIRE_LOG: path.join(dir, 'trip.log'), HELDOUT_NET_LOG: path.join(dir, 'net.log') }) });
          assert(res.code === 0, `watch exit ${res.code}: ${short(res.stderr)}`);
          assert(served.length >= 2 * SQUARE.length, `precondition: the feed served only ${served.length} readings (under two laps of ${SQUARE.length})`);
          for (const f of ['pig-lap.json', 'my-loop.json']) assert(!fs.existsSync(path.join(dir, f)), `--watch (lapFile ${lapFile || 'default'}, record ${record}) wrote ${f}`);
        } finally { await feed.stop(); }
      }
    },
  },
  {
    ids: ['PIG-14'], name: 'an existing loop file is left byte for byte, mtime and inode unchanged by `check` and by `--watch` (pig on the loop)',
    fn: async () => {
      const dir = L.tmpDir('p14-keep');
      const f = await buildLapFile(dir);
      const before = fileId(f);
      const race = await L.startRace(dir);
      try {
        const cfg = defaultConfig(dir);
        await L.chase(['--config', cfg, 'check'], { cwd: dir, env: L.fakeEnv(race, dir) });
        assertUntouched(before, f, 'check');
        const res = await L.chase(['--config', cfg, '--watch', '--minutes', '0.1', '--fast'], { cwd: dir, env: L.fakeEnv(race, dir, { MCITY_HELPER: L.TRIPWIRE, TRIPWIRE_LOG: path.join(dir, 'trip.log') }) });
        assert(res.code === 0, `watch exit ${res.code}: ${short(res.stderr)}`);
        assertUntouched(before, f, '--watch');
      } finally { await race.stop(); }
    },
  },
  {
    ids: ['PIG-14'], name: 'a loop file the pig has left (it would be dropped and learned again) is not rewritten or removed by `check` or `--watch`',
    fn: async () => {
      const dir = L.tmpDir('p14-left');
      const f = await buildLapFile(dir);
      const before = fileId(f);
      const off = Object.assign([[15, 20], [16, 20], [17, 20], [17, 21], [17, 22], [16, 22], [15, 22], [15, 21]], { loop: true });
      const { feed } = await walkingFeed(off);
      const world = await fakeCityWorld(dir);
      try {
        const cfg = defaultConfig(dir);
        const env = L.fakeEnv({ feedUrl: feed.base + '/api/live', world }, dir, {});
        await L.chase(['--config', cfg, 'check'], { cwd: dir, env });
        assertUntouched(before, f, 'check');
        const res = await L.chase(['--config', cfg, '--watch', '--minutes', '0.1', '--fast'], { cwd: dir, env: { ...env, MCITY_HELPER: L.TRIPWIRE, TRIPWIRE_LOG: path.join(dir, 'trip.log') } });
        assert(res.code === 0, `watch exit ${res.code}: ${short(res.stderr)}`);
        assertUntouched(before, f, '--watch');
      } finally { await feed.stop(); }
    },
  },
  {
    ids: ['PIG-14'], name: 'a loop file that is refused (tiles more than 2 apart) is not rewritten or removed by `check` or `--watch`',
    fn: async () => {
      const dir = L.tmpDir('p14-bad');
      const f = await buildLapFile(dir);
      const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
      assert(Array.isArray(doc.tiles) && doc.tiles.length > 10, `setup: the built loop file has no tiles list: ${short(doc)}`);
      doc.tiles[5] = [doc.tiles[5][0] + 9, doc.tiles[5][1] + 9]; // a jump the pig never walked
      fs.writeFileSync(f, JSON.stringify(doc));
      await L.sleep(50);
      const before = fileId(f);
      const { feed } = await walkingFeed(SQUARE);
      const world = await fakeCityWorld(dir);
      try {
        const cfg = defaultConfig(dir);
        const env = L.fakeEnv({ feedUrl: feed.base + '/api/live', world }, dir, {});
        await L.chase(['--config', cfg, 'check'], { cwd: dir, env });
        assertUntouched(before, f, 'check');
        const res = await L.chase(['--config', cfg, '--watch', '--minutes', '0.1', '--fast'], { cwd: dir, env: { ...env, MCITY_HELPER: L.TRIPWIRE, TRIPWIRE_LOG: path.join(dir, 'trip.log') } });
        assert(res.code === 0, `watch exit ${res.code}: ${short(res.stderr)}`);
        assertUntouched(before, f, '--watch');
      } finally { await feed.stop(); }
    },
  },
];
