// PIG-04, PIG-05
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';
const { assert, short } = L;

const pauseBody = (ms = 3600e3) => ({ by: 'owner', at: new Date().toISOString(), until: new Date(Date.now() + ms).toISOString() });
const released = (dir) => { const f = path.join(dir, 'RELEASED-chase'); return fs.existsSync(f) ? L.readJson(f) : null; };

// index of the first disconnect, and moves after it
function afterFirstDisconnect(c) { const i = c.indexOf('disconnect'); return i < 0 ? [] : c.slice(i + 1); }

export const tests = [
  {
    ids: ['PIG-04'], name: 'PAUSE-chase mid-run: disconnect, RELEASED-chase released:true for that pause, no move while paused',
    fn: async () => {
      let body;
      const s = await L.scenario('p04-mid', {
        args: ['--minutes', '0.15', '--fast'],
        during: (child, dir) => setTimeout(() => { body = pauseBody(); fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify(body)); }, 2500),
      });
      const c = L.cmds(s.calls);
      const rel = released(s.dir);
      assert(rel, 'no RELEASED-chase written');
      assert(rel.released === true, `RELEASED-chase.released = ${rel.released}, expected true (the fake disconnect worked)`);
      assert(rel.for === body.at, `RELEASED-chase.for ${rel.for} is not the PAUSE-chase at ${body.at}`);
      assert(c.includes('disconnect'), 'no disconnect sent on PAUSE-chase');
      assert(!afterFirstDisconnect(c).includes('move-tile'), `moves sent after the pause handback: ${short(afterFirstDisconnect(c))}`);
      assert(!fs.existsSync(path.join(s.dir, 'RELEASED')), 'the chase wrote the base driver\'s RELEASED');
    },
  },
  {
    ids: ['PIG-04'], name: 'PAUSE-chase with disconnect answering released:false: RELEASED-chase says released:false',
    fn: async () => {
      const s = await L.scenario('p04-notrel', {
        world: { disconnectNotReleased: true }, args: ['--minutes', '0.1', '--fast'],
        during: (child, dir) => setTimeout(() => fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify(pauseBody())), 2000),
      });
      const rel = released(s.dir);
      assert(rel, 'no RELEASED-chase written');
      assert(rel.released === false, `RELEASED-chase.released = ${rel.released}, expected false (City said released:false)`);
    },
  },
  {
    ids: ['PIG-04'], name: 'PAUSE-chase with a failing disconnect: RELEASED-chase says released:false',
    fn: async () => {
      const s = await L.scenario('p04-fail', {
        world: { failDisconnect: true }, args: ['--minutes', '0.1', '--fast'],
        during: (child, dir) => setTimeout(() => fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify(pauseBody())), 2000),
      });
      const rel = released(s.dir);
      assert(rel, 'no RELEASED-chase written');
      assert(rel.released === false, `RELEASED-chase.released = ${rel.released}, expected false (disconnect failed)`);
    },
  },
  {
    ids: ['PIG-04'], name: 'PAUSE-chase present at start: never connects, writes RELEASED-chase',
    fn: async () => {
      const s = await L.scenario('p04-start', {
        args: ['--minutes', '0.05', '--fast'],
        pre: (dir) => fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify(pauseBody())),
      });
      const c = L.cmds(s.calls);
      assert(!c.includes('connect') && !c.includes('move-tile'), `sent while paused from the start: ${short(c)}`);
      assert(released(s.dir), 'no RELEASED-chase written');
    },
  },
  {
    ids: ['PIG-04'], name: 'the base driver\'s plain PAUSE does not pause the chase',
    fn: async () => {
      const s = await L.scenario('p04-plain', {
        args: ['--minutes', '0.1', '--fast'],
        pre: (dir) => fs.writeFileSync(path.join(dir, 'PAUSE'), JSON.stringify(pauseBody())),
        during: (child, dir) => setTimeout(() => fs.writeFileSync(path.join(dir, 'PAUSE'), JSON.stringify(pauseBody())), 2000),
      });
      const c = L.cmds(s.calls);
      const lastMove = c.lastIndexOf('move-tile'), firstDisc = c.indexOf('disconnect');
      assert(c.includes('connect') && lastMove >= 0, `chase did not run with a plain PAUSE present: ${short(c)}`);
      assert(firstDisc > lastMove && L.count(c, 'disconnect') === 1, `plain PAUSE caused a handback: ${short(c)}`);
      assert(L.evs(s.log, 'paused').length === 0, 'log says paused on a plain PAUSE');
      assert(!fs.existsSync(path.join(s.dir, 'RELEASED-chase')) && !fs.existsSync(path.join(s.dir, 'RELEASED')), 'a RELEASED file was written for a plain PAUSE');
    },
  },
  {
    ids: ['PIG-04'], name: 'pause.mjs --runner chase on a running chase: exits 0 with RELEASED-chase released:true',
    fn: async () => {
      let p;
      const s = await L.scenario('p04-pausejs', {
        args: ['--minutes', '0.3', '--fast'],
        during: (child, dir, race) => setTimeout(() => {
          p = L.run(L.PAUSE_JS, [dir, '30', '--runner', 'chase'], { cwd: dir, env: L.fakeEnv(race, dir), timeoutMs: 60000 });
        }, 2000),
      });
      const pr = await p;
      const rel = released(s.dir);
      assert(pr.code === 0, `pause.mjs exit ${pr.code}: ${short(pr.stdout + pr.stderr)}`);
      assert(rel && rel.released === true, `RELEASED-chase: ${short(rel)}`);
      assert(fs.existsSync(path.join(s.dir, 'PAUSE-chase')), 'pause.mjs --runner chase did not write PAUSE-chase');
      assert(!afterFirstDisconnect(L.cmds(s.calls)).includes('move-tile'), 'moved after pause.mjs handback');
    },
  },
  {
    ids: ['PIG-05'], name: 'end of --minutes: exactly one disconnect, last log lines disconnected + stop, exit 0',
    fn: async () => {
      const s = await L.scenario('p05-end', { args: ['--minutes', '0.05', '--fast'] });
      const c = L.cmds(s.calls);
      assert(s.res.code === 0, `exit ${s.res.code}`);
      assert(L.count(c, 'disconnect') === 1 && c[c.length - 1] === 'disconnect', `disconnects: ${short(c.slice(-4))} (count ${L.count(c, 'disconnect')})`);
      const tail = s.log.slice(-2).map((l) => l.event);
      assert(tail[0] === 'disconnected' && tail[1] === 'stop', `last two log lines: ${tail}`);
    },
  },
  ...['SIGTERM', 'SIGINT'].map((sig) => ({
    ids: ['PIG-05'], name: `${sig} mid-run: exactly one disconnect after the last move`,
    fn: async () => {
      const s = await L.scenario('p05-' + sig, { args: ['--minutes', '1', '--fast'], during: (child) => setTimeout(() => child.kill(sig), 2500) });
      const c = L.cmds(s.calls);
      assert(!s.res.timedOut, 'did not exit after the signal');
      assert(L.count(c, 'disconnect') === 1 && c[c.length - 1] === 'disconnect', `calls end: ${short(c.slice(-4))}, disconnects ${L.count(c, 'disconnect')}`);
    },
  })),
  {
    ids: ['PIG-05'], name: 'a crash (--crash-after, test only) ends in one disconnect, exit 1',
    fn: async () => {
      const s = await L.scenario('p05-crash', { args: ['--minutes', '1', '--fast', '--crash-after', '3'] });
      const c = L.cmds(s.calls);
      assert(L.evs(s.log, 'crashed').length === 1, `no crashed line (did --crash-after work?): ${short(s.log.map((l) => l.event))}`);
      assert(L.count(c, 'disconnect') === 1 && c[c.length - 1] === 'disconnect', `calls end: ${short(c.slice(-4))}`);
      assert(s.res.code === 1, `exit ${s.res.code}`);
    },
  },
  {
    ids: ['PIG-05'], name: 'failed final disconnect exits 1: end of --minutes, SIGTERM, SIGINT, crash',
    fn: async () => {
      const cases = [
        ['end', ['--minutes', '0.05', '--fast'], null],
        ['term', ['--minutes', '1', '--fast'], 'SIGTERM'],
        ['int', ['--minutes', '1', '--fast'], 'SIGINT'],
        ['crash', ['--minutes', '1', '--fast', '--crash-after', '3'], null],
      ];
      const bad = [];
      for (const [label, args, sig] of cases) {
        const s = await L.scenario('p05-fd-' + label, { world: { failDisconnect: true }, args, during: sig ? (ch) => setTimeout(() => ch.kill(sig), 2500) : undefined });
        const c = L.cmds(s.calls);
        if (s.res.code !== 1) bad.push(`${label}: exit ${s.res.code}`);
        if (L.count(c, 'disconnect') < 1) bad.push(`${label}: no disconnect tried`);
      }
      assert(bad.length === 0, bad.join('; '));
    },
  },
  {
    ids: ['PIG-05'], name: 'a run that never held the agent (connect refused) or lost it sends no disconnect',
    fn: async () => {
      for (const w of [{ refuseConnect: true }, { loseControlOn: 'move-tile' }]) {
        const s = await L.scenario('p05-nohold', { world: w, args: ['--minutes', '0.05', '--fast'] });
        const c = L.cmds(s.calls);
        assert(s.res.code === 1, `${JSON.stringify(w)}: exit ${s.res.code}`);
        assert(!c.includes('disconnect'), `${JSON.stringify(w)}: sent a disconnect it did not own: ${short(c)}`);
      }
    },
  },
];
