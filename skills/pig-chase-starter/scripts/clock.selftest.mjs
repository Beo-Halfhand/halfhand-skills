#!/usr/bin/env node
// clock.selftest.mjs: how old is the pig reading of the race's own feed? fōmz's feed carries two times. nowMs is when the race last read
// the City. collection.serverMs is when its server gave the answer, so it goes on when the race stops reading. This checks that the
// runner counts with serverMs, that a feed without it works as before, and that serverMs never lets an older reading through.
// No network beyond localhost, no account, no agent. Needs city-driver-starter next to this skill, like selftest.mjs.
//   node clock.selftest.mjs
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseFeed, feedFreshness, decide, driverStatus } from './chase.mjs';
import { serve } from './fake-race.mjs';
import { fresh, load, save, cityWorld } from './fake-world.mjs';
process.env.CITY_STARTER_TEST = '1';

const exec = promisify(execFile), here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) pass++; else { fail++; console.log(`FAIL ${name} ${extra}`); } };
if (!driverStatus.mod) { console.log(`FAIL: ${driverStatus.error}`); process.exit(1); }

// ---------- the numbers: a feed as the race sends it, with times in seconds before T ----------
const T = 1_798_333_640_000, LIMIT = 120_000, me = { id: 'a1', name: 'Mo', position: { spaceId: 'central', x: 0, y: 0 } };
const doc = ({ source, now, server, race = null }) => ({
  ...(now === undefined ? {} : { nowMs: typeof now === 'number' ? T - now * 1000 : now }),
  latest: { sourceMs: T - source * 1000, sequence: '1', pig: { spaceId: 'central', x: 0, y: 0 }, agents: [me] },
  ...(server === undefined ? {} : { collection: server === null || typeof server === 'object' ? server : { serverMs: typeof server === 'number' ? T - server * 1000 : server } }),
  race,
});
const isFresh = (d, clockOff = 0) => feedFreshness(parseFeed(doc(d)), { now: T + clockOff * 1000, maxAgeMs: LIMIT });

ok(isFresh({ source: 6, now: 2, server: 0 }).fresh, 'the feed as it is on a normal day: fresh');
{ const r = isFresh({ source: 304, now: 300, server: 0 }, -300);
  ok(!r.fresh, 'the race stopped reading 5 minutes ago and this computer\'s clock is 5 minutes slow: the reading is refused');
  ok(/304 s old/.test(r.why ?? ''), 'and the reason names its real age', r.why); }
ok(!isFresh({ source: 304, now: 300, server: 0 }).fresh, 'the race stopped reading 5 minutes ago, with a right clock: refused');
ok(isFresh({ source: 100, now: 98, server: 0 }).fresh && !isFresh({ source: 124, now: 118, server: 0 }).fresh, 'the limit counts from the server\'s time: 100 s is fine, 124 s is not');
ok(isFresh({ source: 6, now: undefined, server: 0 }).fresh, 'a feed with only serverMs can be judged');

// a feed without the collection part: as before
ok(isFresh({ source: 4, now: 0 }).fresh, 'no collection part: a current reading is fresh');
ok(!isFresh({ source: 200, now: 0 }).fresh, 'no collection part: an old reading is refused');
ok(!isFresh({ source: 304, now: 300 }).fresh, 'no collection part: a cached copy is refused by this computer\'s clock');
ok(!isFresh({ source: 4, now: undefined }).fresh, 'neither time: it cannot tell, so no');
for (const bad of [null, {}, { serverMs: null }, { serverMs: String(T) }, { serverMs: -1 }, { serverMs: 0 }, { serverMs: 1e300 }]) {
  const f = parseFeed(doc({ source: 4, now: 0, server: bad }));
  ok(f.nowMs === T && feedFreshness(f, { now: T, maxAgeMs: LIMIT }).fresh, `a collection part without a usable time (${JSON.stringify(bad)}) counts as none`, String(f.nowMs)); }

// serverMs never lets a reading through that was refused as too old without it (nowMs is never before the reading it is about, so those are left out)
{ const steps = [-200, -60, 0, 5, 60, 119, 121, 200, 400], loose = [];
  for (const source of steps) for (const now of steps) for (const server of steps) for (const off of [-300, -100, 0, 100, 300])
    if (isFresh({ source, now, server }, off).fresh && !isFresh({ source, now }, off).fresh && server >= 0 && now <= source) loose.push([source, now, server, off].join('/'));
  ok(loose.length === 0, 'serverMs never lets through a reading that was refused as too old', loose.slice(0, 4).join(' ')); }

// ---------- what else counts with the feed's time ----------
const cfg = { reissueTiles: 2, gate: null, moveDelaySeconds: 2.5, lapLeadTiles: 10, followGapTiles: 3 };
const lap = [...Array(40).keys()].map((x) => ({ x, y: 0 })).concat([...Array(40).keys()].map((x) => ({ x: 39 - x, y: 1 })));
const aim = (d) => decide({ feed: parseFeed(doc(d)), agentId: 'a1', ctx: { agent: {} }, last: null, cfg, lap, lapAt: 0 }).act;
ok(JSON.stringify(aim({ source: 6, now: 2, server: 0 })) === '["move-tile",24,0]', 'riding the loop: the aim counts the reading\'s whole age (6 s and 2.5 s to start walking is 17 tiles, and 7 ahead)', JSON.stringify(aim({ source: 6, now: 2, server: 0 })));
ok(JSON.stringify(aim({ source: 4, now: 0 })) === '["move-tile",20,0]', 'riding the loop, no collection part: as before', JSON.stringify(aim({ source: 4, now: 0 })));
{ const race = { id: 'r', gateMs: T + 60_000, startMs: null }, at = (d) => decide({ feed: parseFeed(doc({ ...d, race })), agentId: 'a1', ctx: { agent: {} }, last: null, cfg: { ...cfg, gate: [30, 5] } }).act;
  ok(JSON.stringify(at({ source: 1000, now: 996, server: 0 })) === '["move-tile",30,5]', 'a minute before the gate time by the server\'s clock it goes to the gate, though the race last read the City 16 minutes ago', JSON.stringify(at({ source: 1000, now: 996, server: 0 }))); }

// ---------- the whole runner against the made-up race and City ----------
const { serveCitySocket } = await import(path.join(path.dirname(driverStatus.file), 'fake-city-socket.mjs'));
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pigclock-')), starter = path.dirname(driverStatus.file);
process.env.FAKE_WORLD = path.join(tmp, 'world.json');
const server = await serve({ reset: true, noRace: true }), url = `http://127.0.0.1:${server.address().port}/api/live`;
function folder(name, world, config = {}) {
  save({ ...fresh({ noRace: true }), ...world });
  const dir = path.join(tmp, name); fs.mkdirSync(dir);
  for (const f of ['driver.mjs', 'race-kit.mjs', 'pause.mjs']) fs.copyFileSync(path.join(starter, f), path.join(dir, f));
  fs.copyFileSync(path.join(here, 'chase.mjs'), path.join(dir, 'chase.mjs'));
  fs.writeFileSync(path.join(dir, 'chase.json'), JSON.stringify({ agentId: 'user-agent-testagent', tickSeconds: 5, ...config }));
  return dir;
}
const line = (dir, ...args) => [path.join(dir, 'chase.mjs'), '--config', path.join(dir, 'chase.json'), ...args];
const env = { ...process.env, MCITY_HELPER: path.join(here, 'fake-city.mjs'), PIG_FEED_URL: url };
// It runs until it has done what the test waits for, never for a number of seconds: a slow machine only needs longer. The 2 minutes are there against a hang
async function chase(name, world) {
  const dir = folder(name, world), kid = spawn(process.execPath, line(dir, '--minutes', '10', '--fast'), { env, cwd: dir, stdio: 'ignore' }), end = new Promise((r) => kid.on('close', r));
  const look = () => {
    let log = []; try { log = fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { /* not there yet, or half a line */ }
    return { moves: load().calls.filter((c) => c.startsWith('move-tile')).length, stale: log.filter((l) => l.event === 'wait' && /stale feed/.test(l.why)).length };
  };
  for (const until = Date.now() + 120_000; Date.now() < until; await new Promise((r) => setTimeout(r, 50))) { const s = look(); if (s.moves >= 3 || s.stale >= 3) break; }
  kid.kill('SIGTERM'); const code = await end; return { code, ...look() };
}
{ const r = await chase('stopped', { serverAheadMs: 600_000 });
  ok(r.moves === 0 && r.stale > 0 && r.code === 0, 'a run: the race stopped reading 10 minutes ago by its server\'s clock: no move, and the log says stale feed', JSON.stringify(r)); }
{ const r = await chase('normal', { serverAheadMs: 2_000 });
  ok(r.moves > 0 && r.stale === 0 && r.code === 0, 'a run: serverMs 2 s after the last reading, as on a normal day: it chases', JSON.stringify(r)); }
{ const r = await chase('older', {});
  ok(r.moves > 0 && r.stale === 0 && r.code === 0, 'a run: a feed without the collection part: it chases as before', JSON.stringify(r)); }

// the schedule, one look each: the gate time is a minute away by the server's clock, and the race last read the City 16 minutes ago
const soon = () => ({ oldNowMs: 1_000_000, race: { id: 'race-fake', gateMs: Date.now() + 60_000, startMs: null } });
const once = (dir, args, more = {}) => exec(process.execPath, line(dir, ...args), { env: { ...env, ...more }, cwd: dir, timeout: 120_000 }).then((r) => r.stdout, (e) => `exit ${e.code} ${e.stdout}${e.stderr}`);
{ const out = await once(folder('next', { ...soon(), serverAheadMs: 0 }), ['next']), m = /"minutesToGate": (-?\d+)/.exec(out)?.[1];
  ok(m !== undefined && Number(m) <= 1, '`next` counts the minutes to the gate with the server\'s time', out); }
{ const sock = await serveCitySocket({ world: () => { const w = load(); return cityWorld(w, { pig: { x: 10, y: 10 }, people: [{ id: w.me.id, name: w.me.name, x: 24, y: 26 }] }); }, everyMs: 150 });
  const S = { CITY_SOCKET_URL: `ws://127.0.0.1:${sock.address().port}/ws` }, dir = folder('socket', { ...soon(), serverAheadMs: 0 }, { gate: [20, 21] });
  const out = await once(dir, ['--dry-run'], S);
  ok(/"city-socket"/.test(out) && /"move-tile",\s*20,\s*21\b/.test(out), 'the pig from the City\'s socket, the schedule from the race: it goes to the gate by the server\'s time', out);
  save({ ...load(), serverAheadMs: undefined, oldNowMs: 0 }); const old = await once(dir, ['--dry-run'], S);
  ok(/"city-socket"/.test(old) && /"move-tile",\s*20,\s*21\b/.test(old), 'the same with a feed without the collection part', old);
  sock.close(); }

server.close(); fs.rmSync(tmp, { recursive: true, force: true });
console.log(`clock selftest: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
