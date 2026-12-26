// PIG-08, PIG-09, PIG-10
// covers: PIG-09@ec98c5
// PIG-09's text of 0.7.0 (hash ec98c5; 7c523f before 0.7.0, 6b2a68 before, 5c3511 before 0.5.0): it takes city-driver-starter
// 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x. A 0.7.x and a 0.8.x kit are copies of the real one with the version
// replaced blindly (no source read); the real kit is 0.7.0.
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';
import { makeEvidence } from './t-feed.test.mjs';
const { assert, short } = L;

// A replay run with no feed, no helper that may run, and no test mode (so a
// network attempt is not refused by the runner itself; the guard records it).
async function replayRun(name, file, extraArgs = []) {
  const dir = path.dirname(file);
  const trip = path.join(dir, 'trip.log');
  const cfg = L.writeConfig(dir, { skillDir: L.tripwireSkill(dir) });
  const res = await L.chase(['--config', cfg, 'replay', file, ...extraArgs], {
    cwd: dir, env: L.baseEnv({ CITY_STARTER_TEST: undefined, MCITY_HELPER: L.TRIPWIRE, TRIPWIRE_LOG: trip, HELDOUT_NET_LOG: path.join(dir, 'replay-net.log') }),
  });
  const nf = path.join(dir, 'replay-net.log');
  const net = fs.existsSync(nf) ? fs.readFileSync(nf, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { res, dir, trip: L.tripwireLines(trip), net };
}

// chase.mjs copied alone into a folder (with optional companions), so the repo layout cannot be found.
function isolatedChase(name, companions = {}) {
  const dir = L.tmpDir(name);
  const bin = path.join(dir, 'bin', 'x', 'y');
  fs.mkdirSync(bin, { recursive: true });
  fs.copyFileSync(L.CHASE, path.join(bin, 'chase.mjs'));
  for (const [f, src] of Object.entries(companions)) {
    if (typeof src === 'string' && fs.existsSync(src)) fs.copyFileSync(src, path.join(bin, f));
    else fs.writeFileSync(path.join(bin, f), src.text);
  }
  return { dir, chase: path.join(bin, 'chase.mjs') };
}

// The real driver.mjs and race-kit.mjs (and pause.mjs, unchanged), copied next to chase.mjs without reading
// them: every "0.7.0" in the two becomes `to` (a blind byte replace, as city-driver-starter's
// held-out/fake-release.mjs makes a newer starter). `to` = '0.7.0' gives plain copies.
const KIT_NOW = '0.7.0';
function kitAs(to) {
  const out = { 'pause.mjs': path.join(L.DRIVER_DIR, 'pause.mjs') };
  for (const f of ['driver.mjs', 'race-kit.mjs']) {
    const b = fs.readFileSync(path.join(L.DRIVER_DIR, f)).toString('latin1');
    assert(b.includes(KIT_NOW), `precondition: the real ${f} holds no "${KIT_NOW}" to replace (is the kit still 0.7.0?)`);
    out[f] = { text: Buffer.from(b.split(KIT_NOW).join(to), 'latin1') };
  }
  return out;
}

async function depRun(label, { companions = {}, kitEnv } = {}) {
  const iso = isolatedChase('p09-' + label, companions);
  const race = await L.startRace(iso.dir);
  try {
    L.clearCalls(race.world);
    const cfg = L.writeConfig(iso.dir, {});
    const env = L.fakeEnv(race, iso.dir, kitEnv ? { CITY_RACE_KIT_FILE: kitEnv(iso) } : {});
    const res = await L.run(iso.chase, ['--config', cfg, '--minutes', '0.05', '--fast'], { cwd: iso.dir, env });
    return { res, calls: L.calls(race.world), iso };
  } finally { await race.stop(); }
}

const BAD = [
  ['tickSeconds as a string', { tickSeconds: '6' }],
  ['tickSeconds "Infinity"', { tickSeconds: 'Infinity' }],
  ['tickSeconds 1e999 (JSON Infinity)', '{"skillDir":"/x","agentId":"user-agent-testagent","tickSeconds":1e999}'],
  ['tickSeconds below 5', { tickSeconds: 4 }],
  ['tickSeconds above 3600', { tickSeconds: 3601 }],
  ['leadTicks 21', { leadTicks: 21 }],
  ['leadTicks -1', { leadTicks: -1 }],
  ['maxFeedAgeSeconds 9', { maxFeedAgeSeconds: 9 }],
  ['maxFeedAgeSeconds 3601', { maxFeedAgeSeconds: 3601 }],
  ['maxFeedAgeSeconds "120"', { maxFeedAgeSeconds: '120' }],
  ['reissueTiles "2"', { reissueTiles: '2' }],
  ['reissueTiles "Infinity"', { reissueTiles: 'Infinity' }],
  ['logMaxMB "Infinity"', { logMaxMB: 'Infinity' }],
  ['gate with string tiles', { gate: ['a', 'b'] }],
  ['startAt 30 days ahead', { startAt: new Date(Date.now() + 30 * 864e5).toISOString() }],
];
const BAD_MINUTES = ['Infinity', 'abc', '0', '-1', '1441', '1e400', 'NaN', '30min', ''];

export const tests = [
  {
    ids: ['PIG-08'], name: 'replay of a made-up evidence file runs offline: no network, no City helper, gap stats printed',
    fn: async () => {
      const dir = L.tmpDir('p08-ev');
      const f = path.join(dir, 'race.json');
      fs.writeFileSync(f, JSON.stringify(makeEvidence()));
      const r = await replayRun('p08', f);
      assert(r.res.code === 0, `replay exit ${r.res.code}: ${short(r.res.stderr)}`);
      assert(/mean/i.test(r.res.stdout) && /(median|p50)/i.test(r.res.stdout), `no mean/median in output: ${short(r.res.stdout)}`);
      assert(r.net.length === 0, `replay opened connections: ${short(r.net)}`);
      assert(r.trip.length === 0, `replay ran the City helper: ${short(r.trip)}`);
    },
  },
  {
    ids: ['PIG-08'], name: 'replay with --tick/--feed-age/--start/--out runs offline and writes the samples',
    fn: async () => {
      const dir = L.tmpDir('p08-opts');
      const f = path.join(dir, 'race.json');
      fs.writeFileSync(f, JSON.stringify(makeEvidence()));
      const out = path.join(dir, 'samples.jsonl');
      const r = await replayRun('p08o', f, ['--tick', '10', '--feed-age', '5', '--start', '0,0', '--out', out]);
      assert(r.res.code === 0, `replay exit ${r.res.code}: ${short(r.res.stderr)}`);
      assert(fs.existsSync(out) && fs.statSync(out).size > 0, '--out wrote nothing');
      assert(r.net.length === 0 && r.trip.length === 0, `network ${short(r.net)} / helper ${short(r.trip)}`);
    },
  },
  {
    ids: ['PIG-08'], name: 'replay of a --watch --record file runs offline',
    fn: async () => {
      const dir = L.tmpDir('p08-rec');
      const race = await L.startRace(dir);
      const rec = path.join(dir, 'race.jsonl');
      try {
        const cfg = L.writeConfig(dir, {});
        const w = await L.chase(['--config', cfg, '--watch', '--minutes', '0.1', '--fast', '--record', rec], { cwd: dir, env: L.fakeEnv(race, dir) });
        assert(w.code === 0 && fs.existsSync(rec), `recording failed: exit ${w.code} ${short(w.stderr)}`);
      } finally { await race.stop(); }
      const r = await replayRun('p08r', rec);
      assert(r.res.code === 0, `replay of the recording exit ${r.res.code}: ${short(r.res.stderr + r.res.stdout)}`);
      assert(/mean/i.test(r.res.stdout), `no gap stats: ${short(r.res.stdout)}`);
      assert(r.net.length === 0 && r.trip.length === 0, `network ${short(r.net)} / helper ${short(r.trip)}`);
    },
  },
  {
    ids: ['PIG-09'], name: 'no city-driver-starter at all: exit 2 before connecting, says what to install',
    fn: async () => {
      const r = await depRun('none');
      assert(r.res.code === 2, `exit ${r.res.code}: ${short(r.res.stderr + r.res.stdout)}`);
      assert(!L.cmds(r.calls).includes('connect'), `connected: ${short(r.calls)}`);
      assert(/city-driver-starter/.test(r.res.stderr + r.res.stdout) && /(0\.3|install|clone|github)/i.test(r.res.stderr + r.res.stdout), `does not say what to install: ${short(r.res.stderr + r.res.stdout)}`);
    },
  },
  {
    ids: ['PIG-09'], name: 'driver.mjs next to it but no race-kit.mjs: exit 2 before connecting',
    fn: async () => {
      const r = await depRun('drv-only', { companions: { 'driver.mjs': path.join(L.DRIVER_DIR, 'driver.mjs') } });
      assert(r.res.code === 2, `exit ${r.res.code}: ${short(r.res.stderr + r.res.stdout)}`);
      assert(!L.cmds(r.calls).includes('connect'), 'connected');
      assert(/race-kit/.test(r.res.stderr + r.res.stdout), `does not name race-kit.mjs: ${short(r.res.stderr + r.res.stdout)}`);
    },
  },
  {
    ids: ['PIG-09'], name: 'race-kit.mjs via CITY_RACE_KIT_FILE without its driver.mjs: exit 2 before connecting',
    fn: async () => {
      const r = await depRun('kit-only', {
        kitEnv: (iso) => { const k = path.join(iso.dir, 'kitonly'); fs.mkdirSync(k); fs.copyFileSync(path.join(L.DRIVER_DIR, 'race-kit.mjs'), path.join(k, 'race-kit.mjs')); return path.join(k, 'race-kit.mjs'); },
      });
      assert(r.res.code === 2, `exit ${r.res.code}: ${short(r.res.stderr + r.res.stdout)}`);
      assert(!L.cmds(r.calls).includes('connect'), 'connected');
      assert(/city-driver-starter|driver\.mjs/.test(r.res.stderr + r.res.stdout), `does not say what is missing: ${short(r.res.stderr + r.res.stdout)}`);
    },
  },
  {
    ids: ['PIG-09'], name: 'empty stand-in driver.mjs + race-kit.mjs (not 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x): exit 2 before connecting',
    fn: async () => {
      const r = await depRun('stub', { companions: { 'driver.mjs': { text: 'export const VERSION = "0.2.9";\n' }, 'race-kit.mjs': { text: 'export const VERSION = "0.2.9";\n' } } });
      assert(r.res.code === 2, `exit ${r.res.code}: ${short(r.res.stderr + r.res.stdout)}`);
      assert(!L.cmds(r.calls).includes('connect'), 'connected');
      assert(/city-driver-starter/.test(r.res.stderr + r.res.stdout), `does not say what to install: ${short(r.res.stderr + r.res.stdout)}`);
    },
  },
  {
    ids: ['PIG-09'], name: 'control: the same isolated chase.mjs runs when CITY_RACE_KIT_FILE points at the real kit (0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x)',
    fn: async () => {
      const r = await depRun('ctl', { kitEnv: () => path.join(L.DRIVER_DIR, 'race-kit.mjs') });
      assert(r.res.code === 0 && L.cmds(r.calls).includes('connect'), `isolated copy did not run with CITY_RACE_KIT_FILE: exit ${r.res.code} ${short(r.res.stderr)}`);
    },
  },
  {
    ids: ['PIG-09'], name: 'a 0.7.x kit next to it is taken: the real one (0.7.0) and a copy made 0.7.1 each run (exit 0, connects)',
    fn: async () => {
      for (const v of ['0.7.0', '0.7.1']) {
        const r = await depRun('k' + v.replaceAll('.', ''), { companions: kitAs(v) });
        assert(r.res.code === 0 && L.cmds(r.calls).includes('connect'), `a ${v} kit next to chase.mjs: exit ${r.res.code}, connect ${L.cmds(r.calls).includes('connect')}: ${short(r.res.stderr + r.res.stdout)}`);
      }
    },
  },
  {
    ids: ['PIG-09'], name: 'a 0.8.x kit next to it (a copy made 0.8.0) is refused: exit 2 before connecting, says what to install',
    fn: async () => {
      const r = await depRun('k080', { companions: kitAs('0.8.0') });
      assert(r.res.code === 2, `a 0.8.0 kit: exit ${r.res.code}, want 2: ${short(r.res.stderr + r.res.stdout)}`);
      assert(!L.cmds(r.calls).includes('connect'), `a 0.8.0 kit: connected: ${short(r.calls)}`);
      assert(/city-driver-starter/.test(r.res.stderr + r.res.stdout) && /(0\.[37]|install|clone|github)/i.test(r.res.stderr + r.res.stdout), `a 0.8.0 kit: does not say what to install: ${short(r.res.stderr + r.res.stdout)}`);
    },
  },
  {
    ids: ['PIG-10'], name: 'bad settings in chase.json are refused with exit 2 before anything connects',
    fn: async () => {
      const bad = [];
      for (const [label, over] of BAD) {
        const s = await L.scenario('p10-cfg', { cfg: over, args: ['--minutes', '0.05', '--fast'] });
        if (s.res.code !== 2) bad.push(`${label}: exit ${s.res.code}`);
        if (L.cmds(s.calls).includes('connect')) bad.push(`${label}: connected`);
      }
      assert(bad.length === 0, bad.join('; '));
    },
  },
  {
    ids: ['PIG-10'], name: 'bad --minutes values are refused with exit 2 before anything connects',
    fn: async () => {
      const bad = [];
      for (const m of BAD_MINUTES) {
        const s = await L.scenario('p10-min', { args: ['--minutes', m, '--fast'] });
        if (s.res.code !== 2) bad.push(`--minutes ${JSON.stringify(m)}: exit ${s.res.code}`);
        if (L.cmds(s.calls).includes('connect')) bad.push(`--minutes ${JSON.stringify(m)}: connected`);
      }
      assert(bad.length === 0, bad.join('; '));
    },
  },
  {
    ids: ['PIG-10'], name: 'bad --minutes with --dry-run and --watch is refused with exit 2 too',
    fn: async () => {
      const bad = [];
      for (const mode of ['--dry-run', '--watch']) for (const m of ['Infinity', '1441', 'x']) {
        const s = await L.scenario('p10-mode', { args: [mode, '--minutes', m, '--fast'] });
        if (s.res.code !== 2) bad.push(`${mode} --minutes ${m}: exit ${s.res.code}`);
        if (L.cmds(s.calls).includes('connect')) bad.push(`${mode} --minutes ${m}: connected`);
      }
      assert(bad.length === 0, bad.join('; '));
    },
  },
  {
    ids: ['PIG-10'], name: 'control: good edge values (tickSeconds 5, leadTicks 20, maxFeedAgeSeconds 10, --minutes 0.05) are accepted',
    fn: async () => {
      const s = await L.scenario('p10-ok', { cfg: { tickSeconds: 5, leadTicks: 20, maxFeedAgeSeconds: 10 }, args: ['--minutes', '0.05', '--fast'] });
      assert(s.res.code === 0, `good config refused: exit ${s.res.code} ${short(s.res.stderr)}`);
    },
  },
];
