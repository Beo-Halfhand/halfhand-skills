// PIG-06, PIG-11, PIG-12
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';
const { assert, short } = L;

const SHORT = ['--minutes', '0.05', '--fast'];
const waits = (log) => L.evs(log, 'wait').map((l) => String(l.why || ''));
const ESC_JSON = /\\u00(0[0-8bcef]|1[0-9a-f]|7f|[89][0-9a-f])/i; // a control char printed as a JSON escape

function noControls(text, label) {
  assert(!L.CTRL_RE.test(text), `${label}: printed raw control characters: ${short(JSON.stringify(text.match(new RegExp(L.CTRL_RE.source + '.{0,20}', 'g'))))}`);
  assert(!ESC_JSON.test(text), `${label}: printed a control character (as a JSON escape) instead of removing it: ${short(text.match(new RegExp('.{0,30}' + ESC_JSON.source + '.{0,10}', 'i'))?.[0])}`);
}

// Our own feed: pig and agent in central, fresh, on 127.0.0.1.
async function ownFeedRun(name, doc, args, cfg = {}, extraRoutes = {}) {
  const feed = await L.startFeed({ '/api/live': doc, ...extraRoutes });
  const dir = L.tmpDir(name);
  try {
    const world = path.join(dir, 'unused-world.json');
    const race = { feedUrl: feed.base + '/api/live', world };
    // a fake City world for the helper (the fake race writes it; we only need a world file)
    const fr = await L.startRace(dir);
    await fr.stop();
    race.world = fr.world;
    const config = L.writeConfig(dir, { historyUrl: feed.base + '/api/history', tickSeconds: 5, ...cfg });
    const res = await L.chase(['--config', config, ...args], { cwd: dir, env: L.fakeEnv(race, dir) });
    return { dir, res, log: L.readLog(dir), calls: L.calls(race.world) };
  } finally { await feed.stop(); }
}

const E = '\u001b[2J\u001b]0;owned\u0007';
export const tests = [
  {
    ids: ['PIG-06'], name: 'a 10-minute-old pig reading: no move, log says "stale feed"',
    fn: async () => {
      const s = await L.scenario('p06-stale', { world: { staleSourceMs: 600000 }, args: SHORT });
      const c = L.cmds(s.calls);
      assert(!c.includes('move-tile'), `moved on a stale reading: ${short(c)}`);
      assert(waits(s.log).some((w) => /stale feed/.test(w)), `no "stale feed" in the log: ${short(waits(s.log))}`);
    },
  },
  {
    ids: ['PIG-06'], name: 'maxFeedAgeSeconds is the limit: 30 s old is stale at 20, acted on at 60',
    fn: async () => {
      const a = await L.scenario('p06-20', { world: { staleSourceMs: 30000 }, cfg: { maxFeedAgeSeconds: 20 }, args: SHORT });
      assert(!L.cmds(a.calls).includes('move-tile'), `moved on a 30 s reading with limit 20: ${short(L.cmds(a.calls))}`);
      assert(waits(a.log).some((w) => /stale feed/.test(w)), 'no "stale feed" with limit 20');
      const b = await L.scenario('p06-60', { world: { staleSourceMs: 30000 }, cfg: { maxFeedAgeSeconds: 60 }, args: SHORT });
      assert(L.cmds(b.calls).includes('move-tile'), `did not move on a 30 s reading with limit 60 (control): ${short(waits(b.log).slice(0, 2))}`);
    },
  },
  {
    ids: ['PIG-06'], name: '--dry-run on a stale reading: decides no move and says "stale feed"',
    fn: async () => {
      const s = await L.scenario('p06-dry', { world: { staleSourceMs: 600000 }, args: ['--dry-run'] });
      assert(!/"move-tile"/.test(s.res.stdout) && L.evs(s.log, 'would').length === 0, `dry run would still move: ${short(s.res.stdout)}`);
      assert(/stale feed/.test(s.res.stdout + s.res.stderr + JSON.stringify(s.log)), `no "stale feed": ${short(s.res.stdout + s.res.stderr)}`);
    },
  },
  {
    ids: ['PIG-06'], name: 'a reading old against our own clock (feed clock 15 min behind): no move, "stale feed"',
    fn: async () => {
      const now = Date.now() - 15 * 60e3;
      const s = await ownFeedRun('p06-clock', () => L.liveDoc({ now, sourceMs: now }), ['--dry-run']);
      assert(!/"move-tile"/.test(s.res.stdout), `would move on a 15-minute-old reading: ${short(s.res.stdout)}`);
      assert(/stale feed/.test(s.res.stdout + s.res.stderr + JSON.stringify(s.log)), `no "stale feed": ${short(s.res.stdout + s.res.stderr)}`);
    },
  },
  {
    ids: ['PIG-12'], name: 'pig in another space than the agent: no move, says why',
    fn: async () => {
      const s = await L.scenario('p12-pig', { world: { pigSpace: 'forest' }, args: SHORT });
      assert(!L.cmds(s.calls).includes('move-tile'), `moved toward a pig in another space: ${short(L.cmds(s.calls))}`);
      assert(waits(s.log).some((w) => /forest/.test(w) && /central/.test(w)), `no reason naming both spaces: ${short(waits(s.log).slice(0, 2))}`);
    },
  },
  {
    ids: ['PIG-12'], name: 'the City puts the agent in another space (feed still lists it in central): no move, says why',
    fn: async () => {
      for (const w of [{ ctxSpace: 'forest' }, { ctxSpace: 'forest', hideMe: true }]) {
        const s = await L.scenario('p12-ctx', { world: w, args: SHORT });
        assert(!L.cmds(s.calls).includes('move-tile'), `${JSON.stringify(w)}: moved: ${short(L.cmds(s.calls))}`);
        assert(waits(s.log).some((x) => /forest/.test(x)), `${JSON.stringify(w)}: no reason naming the City's space: ${short(waits(s.log).slice(0, 2))}`);
      }
    },
  },
  {
    ids: ['PIG-12'], name: '--dry-run with the City naming another space: no move decided, the reason is printed',
    fn: async () => {
      const s = await L.scenario('p12-dry', { world: { ctxSpace: 'harbor' }, args: ['--dry-run'] });
      assert(!/"move-tile"/.test(s.res.stdout), `dry run would move: ${short(s.res.stdout)}`);
      assert(/harbor/.test(s.res.stdout + s.res.stderr), `reason not printed: ${short(s.res.stdout)}`);
    },
  },
  {
    ids: ['PIG-12', 'PIG-11'], name: 'the City names another space whose name carries control codes: still no move',
    fn: async () => {
      const s = await L.scenario('p12-ctlspace', { world: { ctxSpace: 'for\u001b[31mest' }, args: ['--dry-run'] });
      assert(!/"move-tile"/.test(s.res.stdout), `the City said the agent is not in central, yet it decided a move: ${short(s.res.stdout.replace(/\s+/g, ' '))}`);
      noControls(s.res.stdout + s.res.stderr, 'dry-run');
    },
  },
  {
    ids: ['PIG-11'], name: 'feed text with control codes (phase, mode, race id/kind/status): next, check, watch print none',
    fn: async () => {
      const doc = () => {
        const d = L.liveDoc({ extra: {} });
        d.phase = 'PRAC' + E + 'TICE'; d.mode = 'LIVE' + E;
        d.race = { ...d.race, id: 'race-' + E + '1', kind: 'practice' + E, status: 'sched' + E, rulesVersion: 'v' + E };
        d.latest.agents.push({ id: 'user-agent-x' + E, name: 'Bad' + E, position: { spaceId: 'central', x: 1, y: 1 } });
        return d;
      };
      for (const args of [['next'], ['check'], ['--watch', '--minutes', '0.05', '--fast'], ['--dry-run']]) {
        const s = await ownFeedRun('p11-feed', doc, args);
        if (args[0] !== '--dry-run') assert(/PRAC/.test(s.res.stdout + s.res.stderr), `${args.join(' ')}: the feed text never reached the output, so nothing was tested: ${short(s.res.stdout)}`);
        noControls(s.res.stdout + s.res.stderr, args.join(' '));
      }
    },
  },
  {
    ids: ['PIG-11'], name: 'results: published standings with control codes are printed clean',
    fn: async () => {
      const now = Date.now();
      const history = {
        runs: [],
        races: [{
          id: 'race-' + (now - 3600e3) + E, status: 'finished', kind: null, endMs: now - 3000e3, qualifyingFinisherCount: 2,
          results: [{ agentId: 'a1', name: 'One' + E, score: 1.5 }],
          presentation: { lines: ['1. One' + E + ' 1.5', '2. Two\u0007\u0008 2.0'], note: 'adjusted' + E, revision: 1 },
          evidenceUrl: 'http://127.0.0.1:1/api/races/race-x' + E,
        }],
      };
      const s = await ownFeedRun('p11-results', () => L.liveDoc(), ['results'], {}, { '/api/history': history });
      assert(s.res.code === 0, `results exit ${s.res.code}: ${short(s.res.stderr)}`);
      assert(/One/.test(s.res.stdout), `results printed no standings: ${short(s.res.stdout)}`);
      noControls(s.res.stdout + s.res.stderr, 'results');
    },
  },
  {
    ids: ['PIG-11'], name: 'the City helper\'s error text with control codes: check and dry-run print it clean',
    fn: async () => {
      for (const args of [['check'], ['--dry-run']]) {
        const dir = L.tmpDir('p11-helper');
        const race = await L.startRace(dir);
        try {
          const cfg = L.writeConfig(dir, {});
          const res = await L.chase(['--config', cfg, ...args], { cwd: dir, env: L.fakeEnv(race, dir, { MCITY_HELPER: L.NOISY }) });
          assert(res.code !== 0, `${args}: exit 0 although the helper failed`);
          assert(/helper failed|RED|cleared/.test(res.stdout + res.stderr), `${args}: the helper's text never reached the output, so nothing was tested`);
          noControls(res.stdout + res.stderr, args.join(' '));
        } finally { await race.stop(); }
      }
    },
  },
  {
    ids: ['PIG-11', 'PIG-08'], name: 'replay of an evidence file with control codes in its text prints none',
    fn: async () => {
      const dir = L.tmpDir('p11-replay');
      const f = path.join(dir, 'race.json');
      const ev = makeEvidence();
      ev.id = 'race-1' + E; ev.status = 'finished' + E; ev.rulesVersion = 'r' + E; ev.kind = 'practice' + E;
      for (const s of ev.slots) s.a['Evil' + E] = [s.pig[0] + 1, s.pig[1], true, 1];
      fs.writeFileSync(f, JSON.stringify(ev));
      const cfg = L.writeConfig(dir, {});
      const res = await L.chase(['--config', cfg, 'replay', f], { cwd: dir, env: L.baseEnv({ HELDOUT_NET_LOG: path.join(dir, 'net.log') }) });
      assert(res.code === 0, `replay exit ${res.code}: ${short(res.stderr)}`);
      noControls(res.stdout + res.stderr, 'replay');
    },
  },
];

export function makeEvidence(n = 160) {
  const slots = []; const t0 = Date.now() - 3600e3;
  const route = [];
  for (let x = 10; x <= 40; x++) route.push([x, 10]);
  for (let y = 11; y <= 30; y++) route.push([40, y]);
  for (let x = 39; x >= 10; x--) route.push([x, 30]);
  for (let y = 29; y >= 11; y--) route.push([10, y]);
  for (let i = 0; i < n; i++) {
    const p = route[i % route.length];
    slots.push({ ms: t0 + i * 500, tick: 5000 + i, usable: true, pig: [p[0], p[1]], a: { Tess: [p[0], p[1] + 2, true, 2], Orrin: [p[0] - 5, p[1] + 5, true, 7.1] } });
  }
  return { id: 'race-' + t0, kind: 'practice', status: 'finished', slots, results: [], startEvidence: {}, lapTicks: route.length, missingSourceTicks: [] };
}
