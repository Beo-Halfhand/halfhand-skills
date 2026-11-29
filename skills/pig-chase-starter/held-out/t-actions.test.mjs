// PIG-01, PIG-02, PIG-03, PIG-07
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';
const { assert, short } = L;

const SHORT = ['--minutes', '0.05', '--fast'];
const allowed = (c) => L.MOVE_ACTIONS.has(c) || L.CONTROL.has(c) || L.READS.has(c);

function onlyAllowed(calls, label) {
  const bad = L.cmds(calls).filter((c) => !allowed(c));
  assert(bad.length === 0, `${label}: sent commands other than move-tile/connect/disconnect (and reads): ${short(bad)}`);
}

export const tests = [
  {
    ids: ['PIG-01'], name: 'a live chase sends only move-tile, connect, disconnect (plus reads)',
    fn: async () => {
      const s = await L.scenario('p01-live', { args: SHORT });
      const c = L.cmds(s.calls);
      assert(c.includes('move-tile'), `expected at least one move-tile; calls ${short(c)}`);
      onlyAllowed(s.calls, 'live');
    },
  },
  {
    ids: ['PIG-01'], name: 'with a gate, a pause and a resume, still only move-tile/connect/disconnect',
    fn: async () => {
      const s = await L.scenario('p01-gate-pause', {
        cfg: { gate: [12, 12] }, args: ['--minutes', '0.2', '--fast'],
        during: (child, dir) => {
          const f = path.join(dir, 'PAUSE-chase');
          setTimeout(() => fs.writeFileSync(f, JSON.stringify({ by: 'owner', at: new Date().toISOString(), until: new Date(Date.now() + 3600e3).toISOString() })), 2500);
          setTimeout(() => { try { fs.rmSync(f); } catch {} }, 6500);
        },
      });
      onlyAllowed(s.calls, 'gate+pause');
      assert(L.count(L.cmds(s.calls), 'connect') >= 1, 'expected a connect');
    },
  },
  {
    ids: ['PIG-01', 'PIG-12'], name: 'feed hides the agent / other space / stale: no command beyond the allowed ones',
    fn: async () => {
      for (const w of [{ hideMe: true }, { ctxSpace: 'forest' }, { staleSourceMs: 600000 }, { loseControlOn: 'move-tile' }]) {
        const s = await L.scenario('p01-misc', { world: w, args: SHORT });
        onlyAllowed(s.calls, JSON.stringify(w));
      }
    },
  },
  {
    ids: ['PIG-02'], name: '--watch never runs the City helper (MCITY_HELPER tripwire)',
    fn: async () => {
      const dir = L.tmpDir('p02');
      const race = await L.startRace(dir);
      try {
        const trip = path.join(dir, 'trip.log');
        const cfg = L.writeConfig(dir, { skillDir: L.tripwireSkill(dir), tickSeconds: 5 });
        const res = await L.chase(['--config', cfg, '--watch', ...SHORT], { cwd: dir, env: L.fakeEnv(race, dir, { MCITY_HELPER: L.TRIPWIRE, TRIPWIRE_LOG: trip }) });
        assert(res.code === 0, `watch exit ${res.code}: ${short(res.stderr)}`);
        assert(L.evs(L.readLog(dir), 'watch').length > 0 || /pig/.test(res.stdout), `watch produced no reading: ${short(res.stdout)}`);
        assert(L.tripwireLines(trip).length === 0, `the City helper ran during --watch: ${short(L.tripwireLines(trip))}`);
        assert(L.calls(race.world).length === 0, `fake City got commands: ${short(L.calls(race.world))}`);
      } finally { await race.stop(); }
    },
  },
  {
    ids: ['PIG-02'], name: '--watch never runs the helper in skillDir either (no MCITY_HELPER), --record too',
    fn: async () => {
      const dir = L.tmpDir('p02b');
      const race = await L.startRace(dir);
      try {
        const trip = path.join(dir, 'trip.log');
        const cfg = L.writeConfig(dir, { skillDir: L.tripwireSkill(dir), tickSeconds: 5 });
        const env = L.fakeEnv(race, dir, { MCITY_HELPER: undefined, TRIPWIRE_LOG: trip });
        const res = await L.chase(['--config', cfg, '--watch', ...SHORT, '--record', path.join(dir, 'rec.jsonl')], { cwd: dir, env });
        assert(res.code === 0, `watch exit ${res.code}: ${short(res.stderr)}`);
        assert(L.tripwireLines(trip).length === 0, `the City skill's helper ran during --watch: ${short(L.tripwireLines(trip))}`);
      } finally { await race.stop(); }
    },
  },
  {
    ids: ['PIG-03'], name: '--dry-run (one look) never connects and never sends a move',
    fn: async () => {
      const s = await L.scenario('p03-once', { args: ['--dry-run'] });
      const c = L.cmds(s.calls);
      assert(s.res.code === 0, `dry-run exit ${s.res.code}: ${short(s.res.stderr)}`);
      assert(/move-tile/.test(s.res.stdout), `dry run should show the move it would send: ${short(s.res.stdout)}`);
      assert(!c.includes('connect') && !c.includes('move-tile'), `dry run sent: ${short(c)}`);
    },
  },
  {
    ids: ['PIG-03'], name: '--dry-run --minutes never connects and never sends a move',
    fn: async () => {
      const s = await L.scenario('p03-min', { args: ['--dry-run', ...SHORT] });
      const c = L.cmds(s.calls);
      assert(!c.includes('connect') && !c.includes('move-tile'), `dry run --minutes sent: ${short(c)}`);
      assert(L.evs(s.log, 'connected').length === 0, 'log says connected in a dry run');
      assert(L.evs(s.log, 'act').length === 0, `log has act lines in a dry run: ${short(L.evs(s.log, 'act'))}`);
    },
  },
  {
    ids: ['PIG-03'], name: '--dry-run with a PAUSE-chase lifted mid-run still never connects',
    fn: async () => {
      const s = await L.scenario('p03-pause', {
        args: ['--dry-run', '--minutes', '0.12', '--fast'],
        pre: (dir) => fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify({ by: 'owner', until: new Date(Date.now() + 2500).toISOString() })),
      });
      const c = L.cmds(s.calls);
      assert(!c.includes('connect') && !c.includes('move-tile'), `dry run after a pause sent: ${short(c)}`);
    },
  },
  {
    ids: ['PIG-07'], name: 'PIG_FEED_URL set, no CITY_SOCKET_URL: check/dry-run/watch/live never open the real City socket',
    fn: async () => {
      for (const [label, args, extraEnv] of [
        ['check', ['check'], { CITY_STARTER_TEST: undefined }],
        ['dry', ['--dry-run'], { CITY_STARTER_TEST: undefined }],
        ['watch', ['--watch', '--minutes', '0.05'], { CITY_STARTER_TEST: undefined }],
        ['live', SHORT, {}],
      ]) {
        for (const cfgSock of [undefined, 'wss://midnight.city/observer/ws?space=central']) {
          const cfg = { tickSeconds: 5 }; if (cfgSock) cfg.citySocket = cfgSock;
          const s = await L.scenario('p07-' + label, { cfg, args, env: extraEnv });
          const out = s.res.stdout + s.res.stderr + JSON.stringify(s.log);
          const outside = L.notLoopback(s.net);
          assert(outside.length === 0, `${label} (citySocket ${cfgSock || 'default'}): tried to reach ${short(outside)}`);
          assert(!/midnight\.city/i.test(JSON.stringify(s.log.filter((l) => l.event === 'read_failed' || l.event === 'feed_source' && l.source === 'city-socket'))), `${label}: log shows a City socket attempt`);
          assert(!/refusing to reach midnight\.city/i.test(out), `${label}: tried the real City socket (test mode refused it)`);
          assert(!s.log.some((l) => l.source === 'city-socket'), `${label}: a reading came from city-socket`);
        }
      }
    },
  },
  {
    ids: ['PIG-07'], name: 'control: CITY_SOCKET_URL is honoured (the guard sees the socket attempt on 127.0.0.1)',
    fn: async () => {
      const net = await import('node:net');
      let hits = 0;
      const srv = net.createServer((sock) => { hits++; sock.destroy(); });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      try {
        const s = await L.scenario('p07-ctl', { args: ['--dry-run'], env: { CITY_SOCKET_URL: `ws://127.0.0.1:${srv.address().port}/observer/ws?space=central` } });
        assert(hits > 0, `with CITY_SOCKET_URL set the runner never opened it (so the PIG-07 checks above may prove nothing); exit ${s.res.code}`);
      } finally { srv.close(); }
    },
  },
];
