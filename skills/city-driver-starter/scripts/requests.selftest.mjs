#!/usr/bin/env node
// requests.selftest.mjs: checks `focus`, `go`, `back`, `sell-now`, `hold`, `release`, `pause`, `resume` and "takeback": false (0.6.0),
// with a real driver process against fake-city.mjs in temporary folders. No account, no network.
//   node requests.selftest.mjs        expect "requests selftest: N ok, 0 failed"
//   node requests.selftest.mjs go     only the groups whose name has "go" in it
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atPlace, checkConfig, HOLD_MAX_MS, readHeld, readHolds, readRequests, requestProblem, sellNowSale } from './driver.mjs';
process.env.CITY_STARTER_TEST = '1';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ONLY = process.argv[2] ?? '';
const TEMPS = [], KIDS = new Set();
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'driver req-')); TEMPS.push(d); return d; };
process.on('exit', () => { for (const k of KIDS) { try { k.kill('SIGKILL'); } catch { /* gone */ } } for (const d of TEMPS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });
let ok = 0, failed = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || !extra ? '' : `  (${String(extra).slice(0, 900)})`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20_000) => { const end = Date.now() + ms; for (;;) { let v = null; try { v = await f(); } catch { /* not yet */ } if (v) return v; if (Date.now() > end) return null; await sleep(40); } };
const iso = (ms) => new Date(Date.now() + ms).toISOString();

const MERCHANTS = [
  { name: 'Noodle Cart', source: 'outlet', position: { spaceId: 'central' }, offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 } },
  { name: 'Wood Buyer', source: 'npc', offer: { acceptsItemId: 'log', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 2 } },
  { name: 'Good Wood Buyer', source: 'npc', offer: { acceptsItemId: 'log', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 3 } },
  { name: 'Fish Buyer', source: 'npc', offer: { acceptsItemId: 'fish', acceptsQuantity: 1, paysItemId: 'crystal', paysQuantity: 7 } },
  { name: 'Rice Buyer', source: 'npc', offer: { acceptsItemId: 'ricebowl', acceptsQuantity: 1, paysItemId: 'crystal', paysQuantity: 2 } },
];
const src = (sourceId, skill, requiredLevel, failureReason = null) => ({ sourceId, skill, level: 30, requiredLevel, availableNodeIds: ['n'], failureReason, yields: `${sourceId}_item` });
const SOURCES = [src('wheat', 'farming', 1), src('rice', 'farming', 21), src('router', 'hacking', 11), src('pine', 'woodcutting', 1), src('vault', 'infiltration', 90, 'level_too_low')];
const world = (over = {}) => ({ agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: false, activeAction: null, activeModule: null }, connected: false, hunger: { state: 'normal', value: 10 },
  items: { crystal: 100, log: 2 }, loadAt: 100000, merchants: MERCHANTS, sources: SOURCES, ...over });
const CITY_READS = new Set(['context', 'needs', 'inventory', 'merchants', 'progression', 'areas', 'definition', 'lease-status', 'claimable']);

/** A driver folder with a fake City and, after start(), a real driver process. */
function folder({ cfg = { jobs: ['wheat'] }, w = world() } = {}) {
  const dir = tmp(), state = path.join(dir, 'world.json'), calls = path.join(dir, 'calls.log'), file = path.join(dir, 'driver.json');
  const put = (f, x) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(`${path.join(dir, f)}.t`, typeof x === 'string' ? x : JSON.stringify(x)); fs.renameSync(`${path.join(dir, f)}.t`, path.join(dir, f)); };
  put('world.json', w); put('driver.json', { agentId: 'agent-test-1', tickSeconds: 5, ...cfg });
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } }, json = (f) => { try { return JSON.parse(read(f)); } catch { return null; } };
  const env = { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: state, FAKE_CITY_CALLS: calls, PAUSE_WAIT_SECONDS: '20' };
  const log = () => read('log.jsonl').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
  const acts = () => read('calls.log').split('\n').filter(Boolean).map((l) => l.split(' ')).filter((a) => !CITY_READS.has(a[0])).map((a) => a.join(' '));
  let kid = null, end = null, err = '';
  const start = async (args = [], more = {}) => {
    kid = spawn(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', 'driver.json', ...(more.SLOW ? [] : ['--fast', '--ticks', '1000000']), ...args], { cwd: dir, env: { ...env, ...more }, stdio: ['ignore', 'ignore', 'pipe'] });
    KIDS.add(kid); kid.stderr.on('data', (d) => { err += d; }); end = new Promise((r) => kid.on('exit', (c) => { KIDS.delete(kid); r(c); }));
    await until(() => json('status.json')?.pid === kid.pid && json('status.json')?.doing);
  };
  const run = (line, more = {}) => new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), ...line.split(' ')], { cwd: dir, env: { ...env, ...more }, timeout: 90_000 }, (e, stdout, stderr) => {
    const lines = stdout.trim().split('\n'); resolve({ code: e ? e.code : 0, out: stdout, err: stderr, last: lines.at(-1), ends: lines.filter((l) => /^(not )?done: /.test(l)).length }); }));
  const requests = () => { try { return fs.readdirSync(path.join(dir, 'focus')).filter((n) => n.endsWith('.json') && !n.endsWith('.result.json')); } catch { return []; } };
  const results = () => { try { return fs.readdirSync(path.join(dir, 'focus')).filter((n) => n.endsWith('.result.json')).map((n) => json(`focus/${n}`)); } catch { return []; } };
  const result = (id, ms) => until(() => json(`focus/${id}.result.json`), ms);
  const ask = (q, id = `t${Math.random().toString(36).slice(2, 9)}`) => { put(`focus/${id}.json`, { v: 1, id, at: iso(0), ...q }); return id; };
  // the fake City writes the same file on every call, so a change is made again until it stays
  const change = async (fn, there) => { for (let i = 0; i < 40; i++) { const w = json('world.json'); if (w) { fn(w); put('world.json', w); } await sleep(120); const x = json('world.json'); if (x && there(x)) return; } };
  return { change, dir, file, put, read, json, log, acts, start, run, requests, results, result, ask, env, err: () => err, pid: () => kid.pid, kill: (s = 'SIGINT') => { kid.kill(s); return end; }, ended: () => end,
    ev: (name) => log().filter((e) => e.event === name), drop: (f) => fs.rmSync(path.join(dir, f), { force: true }) };
}
const good = (r) => r.code === 0 && r.ends === 1 && r.last.startsWith('done: ');
const no = (r) => r.code === 1 && r.ends === 1 && r.last.startsWith('not done: ') && /type: |the same command again|this command again/i.test(r.last);
const show = (r) => `${r.code} ${r.out.trim()} ${r.err.trim()}`;
const FOCUS = (minutes, job = 'router') => ({ kind: 'focus', jobs: [job], minutes, label: job });

const GROUPS = {
  async 'parts: files nobody should trust'() {
    const d = tmp(), now = Date.now(), put = (n, t, age = 0) => { fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); fs.writeFileSync(path.join(d, n), t); if (age) fs.utimesSync(path.join(d, n), (now - age) / 1000, (now - age) / 1000); };
    const one = (n) => readHolds(d, now).find((h) => h.name === n), about = (a, b) => Math.abs(Date.parse(a) - b) < 3000;
    check('no holds folder: nobody holds', readHolds(d).length === 0 && readHeld(d) === null);
    put('holds/ok.json', JSON.stringify({ by: 'ok', at: 'A', until: iso(60_000) })); put('holds/old.json', JSON.stringify({ until: iso(-1000) }));
    check('a good hold holds, and one whose time passed does not', one('ok').expired === false && one('ok').at === 'A' && one('old').expired === true);
    put('holds/bad.json', '{"until": "20'); put('holds/nountil.json', '{"by":"x"}'); put('holds/nozone.json', JSON.stringify({ until: '2099-01-01T10:00:00' })); put('holds/list.json', '[1]'); put('holds/empty.json', '');
    check('a file that is not JSON, has no until, or an until with no zone: holds until 12 hours after its file time', ['bad', 'nountil', 'nozone', 'list', 'empty'].every((n) => one(n).expired === false && one(n).bad && about(one(n).until, now + HOLD_MAX_MS)), JSON.stringify(readHolds(d, now)));
    put('holds/oldbad.json', 'x', HOLD_MAX_MS + 5000); check('...and not longer', one('oldbad').expired === true);
    put('holds/long.json', JSON.stringify({ until: iso(9 * 86_400_000) })); check('a hold of nine days ends after 12 hours', about(one('long').until, now + HOLD_MAX_MS));
    put('holds/Our Race.JSON', JSON.stringify({ until: iso(60_000) })); put('holds/race.tmp', 'x'); check('every .json file counts, whatever its name; a .tmp file does not', one('Our Race') && !one('race.tmp') && !one('race'));
    put('PAUSE', JSON.stringify({ by: 'me', at: 'P', until: iso(30_000) })); const h = readHeld(d, now);
    check('PAUSE and holds together: PAUSE gives the "for", the last end counts', h.for === 'P' && h.pause.by === 'me' && h.holds.length >= 6 && Date.parse(h.until) >= now + HOLD_MAX_MS - 3000, JSON.stringify(h));
    const q = (o) => requestProblem({ kind: 'focus', jobs: ['a'], minutes: 5, ...o });
    check('a request another program wrote wrong is refused: kind, minutes, jobs, an option as id, a place not on the list', q({}) === null && [{ kind: 'x' }, { minutes: 0 }, { minutes: 121 }, { minutes: '5' }, { jobs: [] }, { jobs: ['a', 'b'] }, { jobs: ['--x'] }, { mode: 'fight' }, { kind: 'go', place: 'wilds' }, { kind: 'go' }].every((o) => q(o)) && requestProblem(null) && requestProblem([]) && !requestProblem({ kind: 'go', place: 'forest', minutes: 3 }) && !requestProblem({ kind: 'focus', mode: 'work', minutes: 3 }));
    put('focus/a1.json', JSON.stringify({ ...FOCUS(1), at: iso(-5000) })); put('focus/a2.json', JSON.stringify({ ...FOCUS(1), at: iso(9 * 60_000) }), 8000); put('focus/a3.json', 'no', 60_000); put('focus/a4.json', 'no'); put('focus/.hidden.json', '{}'); put('focus/a5.result.json', '{}');
    const rs = readRequests(d, now);
    check('waiting requests: oldest first; a time in the future becomes the file\'s; a young unreadable one is looked at again later', rs.map((r) => r.id).join() === 'a3,a2,a1' && rs[0].bad && rs[1].filedAt <= now, JSON.stringify(rs));
    const area = (id, spaceId, x, y) => ({ id, spaceId, anchor: { spaceId, x, y } }), plaza = area('central-plaza', 'central', 71, 62), house = area('hacker-house-interior', 'hacker-house-interior', 24, 46);
    check('arrived: the right space and nothing under way; far from the anchor of a long house still counts', atPlace({ position: { spaceId: 'hacker-house-interior', x: 229, y: 40 }, activeAction: null }, house) && !atPlace({ position: { spaceId: 'hacker-house-interior', x: 24, y: 46 }, activeAction: { kind: 'move_to' } }, house) && !atPlace({ position: { spaceId: 'central', x: 24, y: 46 } }, house) && !atPlace({}, house));
    check('arrived at the plaza: within 25 tiles, not 26, and not with no tile', atPlace({ position: { spaceId: 'central', x: 96, y: 62 } }, plaza) && !atPlace({ position: { spaceId: 'central', x: 97, y: 62 } }, plaza) && !atPlace({ position: { spaceId: 'central', x: 71, y: 88 } }, plaza) && !atPlace({ position: { spaceId: 'central' } }, plaza));
    const s = (items, o) => sellNowSale({ inventory: { items, foodItemIds: ['ricebowl'] }, merchants: { merchants: MERCHANTS } }, checkConfig(o));
    check('sell-now picks: the best buyer, whole batches, above the floor', s({ log: 23 }, { keepAtLeast: { log: 10 } })?.act.join(' ') === 'trade Good Wood Buyer log 10');
    check('sell-now never: a kept item, crystal, food with no sell line, food under keepFood, or with "sell never"', !s({ fish: 9 }, { keep: ['fish'] }) && !s({ crystal: 500 }, {}) && !s({ ricebowl: 90 }, {}) && s({ ricebowl: 25 }, { sell: { over: 100, keepFood: 20 } })?.qty === 5 && !s({ ricebowl: 20 }, { sell: { over: 100, keepFood: 20 } }) && !s({ fish: 9 }, { sell: 'never' }));
  },
  async 'refusals with no driver'() {
    const f = folder();
    for (const line of ['focus hacking 5', 'go central 5', 'sell-now']) { const r = await f.run(line); check(`${line}: no driver runs, so nothing is filed, and it says how to start one`, no(r) && /no driver runs/.test(r.last) && /--config driver\.json/.test(r.last) && f.requests().length === 0, show(r)); }
    const b = await f.run('back'); check('back with no driver: done, nothing to end', good(b) && /nothing to end/.test(b.last), show(b));
    for (const line of ['focus', 'focus hacking', 'focus 30 hacking', 'focus hacking 0', 'focus hacking 121', 'focus hacking x', 'focus hacking 5 rice 5', 'go', 'go central', 'go wilds 5', 'go central 121', 'back now', 'sell-now fish', 'hold race', 'hold RACE 5', 'hold a/b 5', 'hold con 5', 'hold race 721', 'release', 'release a/b', 'pause', 'pause 0', 'pause 1441', 'pause 5 10', 'resume now', 'focus hacking 5 --fast']) {
      const r = await f.run(line); if (!(no(r) && !f.requests().length && !fs.existsSync(path.join(f.dir, 'holds')) && !fs.existsSync(path.join(f.dir, 'PAUSE')))) check(`refused: ${line}`, false, show(r)); else ok++; }
    const h = await f.run('hold race 30'), j = f.json('holds/race.json'); check('hold with no driver: done at once, the file has by, at and until', good(h) && j.by === 'race' && Math.abs(Date.parse(j.until) - Date.now() - 30 * 60_000) < 5000 && /release race/.test(h.last), show(h));
    const l = await f.run('holds'); check('holds names it and how to end it', good(l) && /race: until/.test(l.out) && /release race/.test(l.last), show(l));
    const p = await f.run('pause 60'); check('pause with no driver: done, and PAUSE is the owner\'s', good(p) && f.json('PAUSE')?.by === 'owner', show(p));
    const r = await f.run('resume'); check('resume ends the pause, and says the other hold is still there', good(r) && !fs.existsSync(path.join(f.dir, 'PAUSE')) && /race still holds/.test(r.last), show(r));
    f.put('holds/other.json', { by: 'other', at: 'x', until: iso(600_000) });
    const q = await f.run('release race'); check('release removes only that file', good(q) && !f.json('holds/race.json') && f.json('holds/other.json') && /other still holds/.test(q.last), show(q));
    const q2 = await f.run('release race'); check('release of one that is not there: done, and it says so', good(q2) && /no hold "race"/.test(q2.last), show(q2));
    f.put('PAUSE', { by: 'friend', at: 'x', until: iso(600_000) });
    for (const line of ['pause 5', 'resume']) { const x = await f.run(line); check(`${line} never touches the pause of someone else`, no(x) && /friend/.test(x.last) && f.json('PAUSE')?.by === 'friend', show(x)); }
    const g = folder(), z = await g.run('hold con 5'); check('a name Windows keeps for itself is refused', no(z) && /Windows/.test(z.last), show(z));
  },
  async 'focus: start, end, and the plan again'() {
    const f = folder({ cfg: { schedule: [{ name: 'farming', mode: 'gather', jobs: ['wheat'], minutes: 40 }, { name: 'wood', mode: 'gather', jobs: ['pine'], minutes: 20 }] } });
    await f.start(); await until(() => f.acts().includes('gather wheat'));
    await until(() => f.json('status.json').block); const before = Date.parse(f.json('status.json').block.endsAt), t0 = Date.now();
    const r = await f.run('focus hack 0.08'); check('focus: done once the driver has started it, with the end and how to end it earlier', good(r) && /hacking/.test(r.last) && /Until \d\d:\d\d/.test(r.last) && /type: .*back/.test(r.last), show(r));
    const st = await f.run('status'); check('status says what was asked for, and that the plan waits', /What you asked for: focus on hacking/.test(st.out) && /The plan waits: block 1 of 2/.test(st.out), st.out);
    const res = await until(() => f.results().find((x) => x.kind === 'focus'));
    check('the focus ends by itself: done, with its times, and the request file is gone', res?.state === 'done' && Math.abs(Date.parse(res.endedAt) - Date.parse(res.startedAt) - 4800) < 2500 && !f.requests().length, JSON.stringify(res));
    const n = f.acts().length; await until(() => f.acts().slice(n).includes('gather wheat'));
    const a = f.acts(), i = a.indexOf('gather router'); check('it did the other job, then the plan\'s own job again', i > 0 && a.slice(i).includes('gather wheat') && !a.slice(i, a.indexOf('gather wheat', i)).some((x) => x !== 'gather router'), a.slice(i - 1).join('|').slice(0, 400));
    const after = Date.parse(f.json('status.json').block.endsAt), used = Date.parse(res.endedAt) - Date.parse(res.startedAt);
    check('the block clock stood still: the block ends later by just the focus', Math.abs(after - before - used) < 1500 && Date.now() - t0 > used, `${after - before} against ${used}`);
    check('the block did not start again', f.ev('block_start').length === 1, JSON.stringify(f.ev('block_start')));
    check('only the six actions, connect and disconnect were sent', f.acts().every((x) => /^(connect|gather) /.test(x)), f.acts().join('|').slice(0, 300));
    const code = await f.kill(); check('the driver stops cleanly', code === 0, f.err());
  },
  async 'focus: a block that had little left keeps it'() {
    const f = folder({ cfg: { schedule: [{ name: 'farming', mode: 'gather', jobs: ['wheat'], minutes: 1 }, { name: 'wood', mode: 'gather', jobs: ['pine'], minutes: 1 }] } });
    f.put('driver.json', { agentId: 'agent-test-1', tickSeconds: 5, schedule: [{ name: 'farming', mode: 'gather', jobs: ['wheat'], minutes: 1 }, { name: 'wood', mode: 'gather', jobs: ['pine'], minutes: 1 }] });
    await f.start(); const id = f.ask(FOCUS(0.1)); const r = await f.result(id), left = Date.parse(f.json('status.json').block.endsAt) - Date.now();
    check('after a 6 s focus the 60 s block still has nearly all of its time', r.state === 'done' && left > 48_000, String(left));
    // a hold does not stop the clock
    await until(() => !f.json('status.json').want); await sleep(400); const e0 = Date.parse(f.json('status.json').block.endsAt); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(3000) }); await until(() => f.ev('resumed').length); const g0 = f.acts().length; await until(() => f.acts().length > g0 + 2);
    check('a hold does not stop the block clock', Date.parse(f.json('status.json').block.endsAt) === e0, `${e0} ${f.json('status.json').block?.endsAt}`);
    await f.kill();
  },
  async 'focus: no schedule, profession work before and during'() {
    const f = folder({ cfg: { jobs: ['wheat'] }, w: world() }); await f.start(); await until(() => f.acts().includes('gather wheat'));
    const r = await f.run('focus work 0.05'); check('focus work: the profession', good(r), show(r)); await until(() => f.results().length);
    const back = await until(() => f.acts().slice(f.acts().indexOf('work') + 1).includes('gather wheat'));
    check('after a focus on work, the plan stops the work and gathers again, also with no schedule', !!back && f.acts().includes('work'), f.acts().join('|').slice(-400));
    await f.kill();
    const g = folder({ cfg: { mode: 'work' } }); await g.start(); await until(() => g.acts().includes('work')); const id = g.ask(FOCUS(0.06)); await g.result(id);
    const m = g.acts().lastIndexOf('gather router'); const w = await until(() => g.acts().slice(m).includes('work')); check('a focus on a job in work mode, then work again', m > 0 && !!w, g.acts().join('|').slice(-300)); await g.kill();
  },
  async 'back and the queue'() {
    const f = folder(); await f.start();
    const z = await f.run('back'); check('back with nothing to end: done, and says so', good(z) && /nothing to end/.test(z.last), show(z));
    const r = await f.run('focus hacking 30'); check('a long focus starts', good(r), show(r));
    for (const line of ['focus farming 5', 'go central 5']) { const x = await f.run(line); check(`${line}: refused while a focus of 30 minutes runs, and it says how to end it`, no(x) && /busy/.test(x.last) && /type: .*back/.test(x.last) && f.requests().length === 1, show(x)); }
    const ids = [1, 2, 3, 4, 5].map((i) => f.ask(FOCUS(1, 'pine'), `q${i}`));
    const s = await f.run('sell-now'); check('five wait already: the sixth is refused', no(s) && /5 requests wait/.test(s.last), show(s));
    const b = await f.run('back'); check('back ends the running one', good(b) && /ended/.test(b.last), show(b));
    const rs = await Promise.all(ids.map((i) => f.result(i))); check('...and every one that waits: cancelled, never started', rs.every((x) => x.state === 'cancelled' && x.startedAt === null) && f.results().find((x) => x.kind === 'focus' && x.startedAt)?.state === 'cancelled', JSON.stringify(rs));
    const n = f.acts().length; await until(() => f.acts().length > n + 2); check('then the plan again, nothing of the queue', f.acts().slice(n + 1).every((x) => x === 'gather wheat'), f.acts().slice(n).join('|'));
    // two windows at once: never more than five
    f.put('holds/x.json', { by: 'x', at: 'x', until: iso(60_000) }); await until(() => f.json('RELEASED')?.released);
    const many = await Promise.all(Array.from({ length: 7 }, () => f.run('focus pine 1', { PAUSE_WAIT_SECONDS: '0' })));
    check('seven windows at once: five requests wait, two are refused', many.filter(good).length === 5 && many.filter(no).length === 2 && f.requests().length === 5, many.map((x) => x.last).join(' / '));
    check('a request during a hold says who holds the agent, and that it waits', many.filter(good).every((x) => /waits \(x holds the agent\)/.test(x.last)), many.map((x) => x.last).join(' / '));
    const bb = await f.run('back'); check('back works during a hold too', good(bb) && /ended/.test(bb.last) && f.requests().length === 0, show(bb));
    await f.kill();
  },
  async 'expiry, old files, bad files, events'() {
    const env = { CITY_STARTER_REQUEST_SECONDS: '2' }, f = folder({ w: world({ agent: { id: 'agent-test-1', isPerformingJob: false, activeAction: null, activeModule: { locksCommonActions: true } } }) });
    f.put('focus/early.json', { v: 1, id: 'early', ...FOCUS(1), at: iso(-1000) }); f.put('focus/wrong.json', { v: 1, kind: 'focus', minutes: 999, jobs: ['a'], at: iso(0) });
    await f.start([], env);
    check('a request from before the start never starts', (await f.result('early'))?.state === 'interrupted' && !f.acts().some((a) => /^gather/.test(a)));
    check('a request file that is not valid: failed, with the reason', (await f.result('wrong'))?.state === 'failed' && /minutes/.test(f.json('focus/wrong.result.json').why));
    const id = f.ask(FOCUS(1)), r = await f.result(id); check('an event has the agent: the request waits, then expires, and never starts', r.state === 'expired' && r.startedAt === null && Date.parse(r.endedAt) - Date.parse(r.filedAt) >= 2000 && !f.acts().some((a) => /^gather/.test(a)), JSON.stringify(r));
    check('...it never started', !f.ev('request_start').length);
    await f.change((w) => { w.agent.activeModule = null; }, (w) => !w.agent.activeModule); check('the event ends: the next one starts and is done', (await f.result(f.ask(FOCUS(0.05))))?.state === 'done', JSON.stringify(f.results()));
    await f.kill();
    const h = folder(); h.put('PAUSE', { by: 'owner', at: 'x', until: iso(3600_000) }); await h.start(); const x = await h.run('focus hacking 5');
    check('a pause that ends in an hour: refused, and it says how to end the pause', no(x) && /type: .*resume/.test(x.last) && !h.requests().length, show(x)); await h.kill();
  },
  async 'hold and pause during a focus'() {
    const f = folder(); await f.start(); const id = f.ask(FOCUS(30)); await until(() => f.acts().includes('gather router'));
    const r = await f.run('hold race 5'), n = f.acts().length;
    check('hold: done only after RELEASED answers this very hold', good(r) && f.json('RELEASED')?.released === true && f.json('RELEASED')?.holds?.race === f.json('holds/race.json').at, show(r));
    check('the focus is interrupted, with the name of the hold', f.json(`focus/${id}.result.json`)?.state === 'interrupted' && /race/.test(f.json(`focus/${id}.result.json`).why));
    const r2 = await f.run('pause 5'); check('a pause on top: done, RELEASED answers the pause too', good(r2) && f.json('RELEASED').for === f.json('PAUSE').at && f.json('RELEASED').holds.race, show(r2));
    const st = await f.run('status'); check('status names the pause and the hold', /Paused by owner/.test(st.out) && /Held by "race"/.test(st.out), st.out);
    await f.run('resume'); await sleep(700); check('the pause ends, the hold does not: nothing is sent', f.acts().slice(n).every((a) => /^disconnect/.test(a)) && f.json('RELEASED')?.holds?.race && !f.ev('resumed').length, f.acts().slice(n).join('|'));
    await f.run('release race'); const back = await until(() => f.acts().slice(n).includes('gather wheat')); check('the last hold ends: the driver takes the agent again, and does the plan, not the old focus', !!back && !f.acts().slice(n).includes('gather router') && !fs.existsSync(path.join(f.dir, 'RELEASED')), f.acts().slice(n).join('|'));
    await f.kill();
    const g = folder(); g.put('holds/bad.json', 'not json'); await g.start(); await sleep(600);
    check('a hold file that can\'t be read, there before the start: the agent is never taken', !g.acts().some((a) => /^(connect|gather)/.test(a)) && g.json('RELEASED')?.released === true && /holds\/bad\.json/.test(g.json('status.json').lastProblem?.what ?? ''), g.acts().join('|'));
    g.drop('holds/bad.json'); check('...and it is taken when that file is gone', !!(await until(() => g.acts().includes('gather wheat')))); await g.kill();
    const h = folder({ w: world({ failDisconnect: true }) }); await h.start(); const x = await h.run('hold race 5', { PAUSE_WAIT_SECONDS: '2' });
    check('the hand-back fails: not done, do not connect, and the hold stays', no(x) && /Do not connect/.test(x.last) && h.json('holds/race.json') && h.json('RELEASED').released === false, show(x)); await h.kill('SIGKILL');
  },
  async 'go: walks, arrives, stays, comes back'() {
    const f = folder({ w: world({ walkReads: 3 }) }); await f.start(); await until(() => f.acts().includes('gather wheat'));
    const r = await f.run('go central 0.05'); check('go: done when the walk started', good(r) && /Central Plaza/.test(r.last), show(r));
    const res = await until(() => f.results()[0]); check('it arrives, stays, and ends: done', res?.state === 'done' && f.ev('arrived').length === 1 && Date.parse(res.endedAt) - Date.parse(f.ev('arrived')[0].t ?? f.ev('arrived')[0].at ?? res.startedAt) >= 2500, JSON.stringify([res, f.ev('arrived')]));
    const a = f.acts(), i = a.indexOf('move-area central-plaza'); check('move-area was sent once, with the area\'s id, and nothing while it walked and stayed', i > 0 && a.filter((x) => /^move-area/.test(x)).length === 1, a.join('|').slice(-300));
    const n = a.length; await until(() => f.acts().length > i + 1); check('then the plan again', f.acts()[i + 1] === 'gather wheat', f.acts().slice(i).join('|')); void n;
    const st = f.json('world.json'); check('the agent was really at the plaza', st.agent.position?.spaceId === 'central' && st.agent.position.x === 71, JSON.stringify(st.agent));
    await f.kill();
    const g = folder({ w: world({ walkReads: 1, items: { crystal: 100, noodles: 3 }, hunger: { state: 'hungry', value: 90 }, next: {} }), cfg: { jobs: ['wheat'], food: ['noodles'] } });
    g.put('world.json', { ...world({ walkReads: 1, items: { crystal: 100, noodles: 3 } }) }); await g.start(); const id = g.ask({ kind: 'go', place: 'hacker-house', minutes: 0.1, label: 'x' }); await until(() => g.ev('arrived').length);
    const fed = () => g.acts().some((x) => /^eat/.test(x)); await g.change((w) => { w.hunger = { state: 'hungry', value: 90 }; }, (w) => w.hunger.state === 'hungry' || fed()); const e = await until(fed); await g.result(id);
    check('hacker-house is the house inside, not its door; hungry while it stays: it eats', g.acts().includes('move-area hacker-house-interior') && !!e, g.acts().join('|').slice(-200)); await g.kill();
  },
  async 'go: what goes wrong'() {
    const env = { CITY_STARTER_WALK_SECONDS: '2' };
    { const f = folder({ w: world({ walkNeverArrives: true }) }); await f.start([], env); const id = f.ask({ kind: 'go', place: 'forest', minutes: 5, label: 'the Forest' }), r = await f.result(id), n = f.acts().length;
      const p = await until(() => f.acts().slice(n).includes('gather wheat')); check('a walk that never arrives: failed, and the plan takes over from the walk', r.state === 'failed' && /did not arrive/.test(r.why) && !!p && f.acts().filter((x) => /^move-area/.test(x)).length === 1, `${JSON.stringify(r)} ${f.acts().slice(-4).join('|')}`); await f.kill(); }
    { const f = folder({ w: world({ walkReads: 1, walkEndsAt: { spaceId: 'central', x: 109, y: 86 } }) }); await f.start([], env); const r = await f.result(f.ask({ kind: 'go', place: 'central', minutes: 5, label: 'x' })); check('it ends in the same space but at the Hacker House door: not arrived', r.state === 'failed' && !f.ev('arrived').length, JSON.stringify(r)); await f.kill(); }
    { const f = folder({ w: world({ closedAreas: ['forest'] }) }); await f.start(); const x = await f.run('go forest 5'); check('a closed place is refused, nothing filed', no(x) && /closed/.test(x.last) && !f.requests().length && !f.results().length, show(x));
      const r = await f.result(f.ask({ kind: 'go', place: 'forest', minutes: 5, label: 'x' })); check('...and the driver checks it itself before the walk', r.state === 'failed' && /closed/.test(r.why) && !f.acts().some((a) => /^move-area/.test(a)), JSON.stringify(r)); await f.kill(); }
    { const f = folder({ w: world({ areasCloseAfter: { forest: 1 } }) }); await f.start(); const x = await f.run('go forest 5'); check('a place that closes between the command and the walk: failed, no walk', /closed/.test(x.last + JSON.stringify(f.results())) && !f.acts().some((a) => /^move-area/.test(a)), show(x)); await f.kill(); }
    { const f = folder({ w: world({ next: { 'move-area': 'failed:busy_crossing' } }) }); await f.start(); const x = await f.run('go central 5'); const r = f.results()[0]; check('the City refuses the walk: failed at once, with its reason', r?.state === 'failed' && /busy_crossing/.test(r.why), `${show(x)} ${JSON.stringify(r)}`); await f.kill(); }
    { const f = folder({ w: world({ walkNeverArrives: true }) }); await f.start(); const id = f.ask({ kind: 'go', place: 'forest', minutes: 5, label: 'x' }); await until(() => f.acts().includes('move-area forest')); const b = await f.run('back'), n = f.acts().length; const p = await until(() => f.acts().slice(n - 1).includes('gather wheat'));
      check('back during the walk: cancelled, and the plan replaces the walk', good(b) && f.json(`focus/${id}.result.json`).state === 'cancelled' && !!p, show(b)); await f.kill(); }
    { const f = folder({ w: world({ walkNeverArrives: true }) }); await f.start(); const id = f.ask({ kind: 'go', place: 'forest', minutes: 5, label: 'x' }); await until(() => f.acts().includes('move-area forest')); const h = await f.run('hold race 0.02'), n = f.acts().length; await until(() => f.ev('resumed').length); await sleep(800);
      check('a hold during the walk: interrupted; after it the driver leaves a walk alone that may be the owner\'s', good(h) && f.json(`focus/${id}.result.json`).state === 'interrupted' && !f.acts().slice(n).some((a) => /^(gather|move-area)/.test(a)), f.acts().slice(n - 2).join('|')); await f.kill(); }
    { const f = folder({ w: world({ areasFail: true }) }); await f.start([], env); const x = await f.run('go forest 5'); check('the City does not show the places: nothing is filed', no(x) && !f.requests().length, show(x)); const r = await f.result(f.ask({ kind: 'go', place: 'forest', minutes: 5, label: 'x' })); check('...and the driver never walks blind', r.state === 'failed' && !f.acts().some((a) => /^move-area/.test(a)), JSON.stringify(r)); await f.kill(); }
    { const f = folder({ w: world({ leaseGoneOn: 'move-area', walkReads: 1 }) }); await f.start(); const r = await f.result(f.ask({ kind: 'go', place: 'forest', minutes: 0.02, label: 'x' })); check('the City drops the lease at the very call: taken back, and the walk is sent again', r.state === 'done' && f.ev('city_reset').length === 1, `${JSON.stringify(r)} ${f.acts().join('|').slice(-200)}`); await f.kill(); }
  },
  async 'go: the City is down at the very call'() {
    const f = folder({ w: world({ cityResetOn: 'areas', connect5xxAfterReset: 2, walkReads: 1 }) }); await f.start([], { CITY_STARTER_RESET_RETRY_MS: '20000' });
    const r = await f.result(f.ask({ kind: 'go', place: 'forest', minutes: 0.02, label: 'x' }));
    check('the lease is dropped and the reconnect fails at first: the walk is sent after the reconnect that works', r?.state === 'done' && f.ev('arrived').length === 1 && f.ev('wait').some((e) => /reconnect after the City reset failed/.test(e.why)), `${JSON.stringify(r)} ${f.acts().join('|').slice(-200)}`); await f.kill();
  },
  async 'sell-now'() {
    const items = { crystal: 10, log: 23, fish: 9, odd: 5, ricebowl: 30 }, mk = (cfg, w = {}) => folder({ cfg: { jobs: ['wheat'], ...cfg }, w: world({ items: { ...items }, foodItemIds: ['ricebowl'], ...w }) });
    const trades = (f) => f.acts().filter((a) => /^trade/.test(a));
    { const f = mk({ keepAtLeast: { log: 8 } }); await f.start(); const r = await f.run('sell-now'), t = trades(f).join('|');
      check('sell-now: one sale for each item, the best buyer, above the floor, no food without a sell line', good(r) && t.includes('trade Good Wood Buyer log 15') && t.includes('trade Fish Buyer fish 9') && trades(f).length === 2, `${show(r)} ${t}`);
      check('it says what it sold, and the result file has the same list', /15 log/.test(r.last) && /9 fish/.test(r.last) && f.results()[0].sold.length === 2, JSON.stringify(f.results()));
      const r2 = await f.run('sell-now'); check('again: nothing left to sell, and it says so', good(r2) && /nothing was sold/.test(r2.last) && trades(f).length === 2, show(r2)); await f.kill(); }
    { const f = mk({ sell: { over: 1000, keepFood: 20 }, keep: ['fish'] }); await f.start(); const r = await f.run('sell-now'); check('with a sell line: food only above keepFood; a kept item stays', good(r) && trades(f).includes('trade Rice Buyer ricebowl 10') && !trades(f).some((x) => /fish/.test(x)), trades(f).join('|')); await f.kill(); }
    { const f = mk({ sell: 'never' }); await f.start(); const r = await f.run('sell-now'); check('sell never: refused, and it says how to sell again', no(r) && /sell never/.test(r.last) && !f.results().length, show(r)); const x = await f.result(f.ask({ kind: 'sell-now' })); check('...and the driver sells nothing by itself either', x.state === 'done' && x.sold.length === 0 && !trades(f).length, JSON.stringify(x)); await f.kill(); }
    { const f = mk({}, { next: { trade: 'failed:shop_closed' } }); await f.start(); const r = await f.run('sell-now'); check('a refused sale is not in the list of what was sold', f.results()[0].sold.length === 1 && /the City refused it: log/.test(f.results()[0].why) && good(r), `${show(r)} ${JSON.stringify(f.results())}`); await f.kill(); }
    { const f = mk({}); await f.start(); await f.run('focus hacking 30'); const r = await f.run('sell-now'); check('during a focus: it sells, and the focus goes on', good(r) && trades(f).length === 2 && f.json('status.json').want?.kind === 'focus', show(r)); await f.kill(); }
    { const f = mk({}, { walkNeverArrives: true }); await f.start(); f.ask({ kind: 'go', place: 'forest', minutes: 60, label: 'the Forest' }); await until(() => f.json('status.json').want); const r = await f.run('sell-now'); check('during a long go: refused', no(r) && !trades(f).length, show(r)); await f.kill(); }
    { // the settings change between two sales: the second one is judged by the new ones. A slow fake City gives the time to change them
      const f = mk({}); const slow = path.join(f.dir, 'slow.mjs'); fs.writeFileSync(slow, `import { execFileSync, spawnSync } from 'node:child_process'; import fs from 'node:fs'; const a = process.argv.slice(2); const r = spawnSync(process.execPath, [${JSON.stringify(path.join(HERE, 'fake-city.mjs'))}, ...a], { encoding: 'utf8' }); if (a[0] === 'trade' && a[2] === 'log') { const c = JSON.parse(fs.readFileSync(${JSON.stringify(f.file)}, 'utf8')); c.keep = ['fish']; fs.writeFileSync(${JSON.stringify(f.file)}, JSON.stringify(c)); } process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status);`);
      await f.start([], { MCITY_HELPER: slow }); const r = await f.run('sell-now', { MCITY_HELPER: slow }); check('"keep all fish" typed during the round: the fish are not sold', trades(f).some((x) => /log/.test(x)) && !trades(f).some((x) => /fish/.test(x)), `${show(r)} ${trades(f).join('|')}`); await f.kill(); }
  },
  async 'stopping'() {
    const f = folder(); await f.start(); const id = f.ask(FOCUS(30)), w = f.ask(FOCUS(5, 'pine'), 'zz'); await until(() => f.acts().includes('gather router')); const code = await f.kill();
    check('Ctrl+C during a focus: the running and the waiting request are interrupted, after the agent was handed back', code === 0 && f.json(`focus/${id}.result.json`)?.state === 'interrupted' && f.json(`focus/${id}.result.json`).startedAt && f.json(`focus/${w}.result.json`)?.state === 'interrupted' && f.acts().at(-1).startsWith('disconnect'), JSON.stringify(f.results()));
    const g = folder(); await g.start(); g.ask(FOCUS(30), 'kk'); await until(() => g.acts().includes('gather router')); await g.kill('SIGKILL'); const n = g.acts().length; await g.start(); const r = await g.result('kk'); await until(() => g.acts().slice(n).includes('gather wheat'));
    check('killed in the middle: the next start closes the old focus and never runs it again', r.state === 'interrupted' && !g.acts().slice(n).includes('gather router'), JSON.stringify(r)); await g.kill();
  },
  async '"takeback": false'() {
    const go = async (takeback, w) => { const f = folder({ cfg: { jobs: ['wheat'], ...(takeback === null ? {} : { takeback }) }, w: world(w) }); await f.start(); const code = await Promise.race([f.ended(), until(() => f.acts().filter((a) => /^connect/.test(a)).length > 1, 8000).then(() => 'again')]); if (code === 'again') await f.kill(); return { code, connects: f.acts().filter((a) => /^connect/.test(a)).length, f }; };
    for (const [what, w] of [['a City reset', { cityResetOn: 'context' }], ['"lease is no longer active"', { leaseGoneOn: 'gather' }], ['its own lease that ran out', { expireOn: 'gather' }]]) {
      const a = await go(null, w); check(`${what}, the normal way: the agent is taken back`, a.code === 'again', `${a.code} ${a.connects}`);
      const b = await go(false, w); check(`${what}, with takeback false: it stops, exit 1, control_lost, no reconnect`, b.code === 1 && b.connects === 1 && b.f.ev('control_lost').length === 1, `${b.code} ${b.connects} ${b.f.err()}`); }
    const f = folder({ cfg: { jobs: ['wheat'], takeback: false } }); await f.start(); await until(() => f.acts().includes('gather wheat')); await f.run('pause 0.02'); const c = await until(() => f.acts().filter((a) => /^connect/.test(a)).length === 2);
    check('a pause that ended is not a takeback: it connects again', !!c, f.acts().join('|').slice(-200)); check('takeback is no longer named as "not active"', !/not active[^.]*takeback/.test(f.err()), f.err()); await f.kill();
  },
};
/** The fake City with one thing changed: `js` runs before each call, with a (the call), reply(stdout) and fail(text), edit(fn) for the world, and n(key) to count. */
function patched(f, js) {
  const file = path.join(f.dir, 'patched.mjs'), w = JSON.stringify(path.join(f.dir, 'world.json'));
  fs.writeFileSync(file, `import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; const a = process.argv.slice(2), DIR = ${JSON.stringify(f.dir)};
const note = (extra = '') => fs.appendFileSync(DIR + '/times.log', Date.now() + ' ' + a.join(' ') + extra + '\\n');
const reply = (v) => { note(' *'); fs.appendFileSync(process.env.FAKE_CITY_CALLS, a.join(' ') + '\\n'); process.stdout.write(JSON.stringify(v)); process.exit(0); }, fail = (t) => { note(' *'); fs.appendFileSync(process.env.FAKE_CITY_CALLS, a.join(' ') + '\\n'); process.stderr.write(t); process.exit(1); };
const edit = (fn) => { const w = JSON.parse(fs.readFileSync(${w}, 'utf8')); fn(w); fs.writeFileSync(${w}, JSON.stringify(w)); }, n = (k) => { let c = 0; try { c = Number(fs.readFileSync(DIR + '/n.' + k, 'utf8')); } catch {} fs.writeFileSync(DIR + '/n.' + k, String(c + 1)); return c + 1; };
${js}
note(); const r = spawnSync(process.execPath, [${JSON.stringify(path.join(HERE, 'fake-city.mjs'))}, ...a], { encoding: 'utf8' }); process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status);`);
  return { MCITY_HELPER: file };
}
const times = (f) => f.read('times.log').split('\n').filter(Boolean).map((l) => { const [t, ...w] = l.split(' '); return { t: Number(t), call: w.join(' ') }; }).filter((x) => !/^lease-status/.test(x.call));   // lease-status is read on this computer: no call to the City
const PENDING = "reply({ submitted: true, outcome: { status: 'pending', reason: 'no event' } })";
Object.assign(GROUPS, {
  async 'review: a sale on its way'() {
    // the first trade is slow: it stays on its way (the agent walks to the shop) for some reads, then the items go
    const slow = (cancel) => `const q = DIR + '/trade.json', has = () => { try { return JSON.parse(fs.readFileSync(q, 'utf8')); } catch { return null; } };
if (a[0] === 'trade' && a[2] !== 'crystal') { ${cancel ? '' : ''} fs.appendFileSync(DIR + '/sent.log', a[2] + ' ' + a[3] + '\\n'); fs.writeFileSync(q, JSON.stringify({ item: a[2], qty: Number(a[3]), left: 4 })); edit((w) => { w.agent.activeAction = { kind: 'trade', phase: 'traveling' }; }); ${PENDING}; }
if (a[0] === 'context') { const t = has(); if (t) { if (--t.left <= 0) { fs.rmSync(q); fs.appendFileSync(DIR + '/did.log', t.item + ' ' + t.qty + '\\n'); edit((w) => { w.items[t.item] -= t.qty; w.items.crystal += 10; w.agent.activeAction = null; }); } else fs.writeFileSync(q, JSON.stringify(t)); } }`;
    const f = folder({ w: world({ items: { crystal: 5, fish: 100, log: 50 } }), cfg: { jobs: [], mode: 'work', keepAtLeast: { fish: 50 } } }), env = patched(f, slow()); await f.start([], env);
    const r = await f.run('sell-now', env), sent = f.read('sent.log').trim().split('\n'), did = f.read('did.log').trim().split('\n');
    check('a sale that walks to the shop: the round waits for it, so every item is really sold, once', good(r) && sent.length === 2 && did.join() === sent.join() && f.json('world.json').items.fish === 50 && f.json('world.json').items.log === 0, `${show(r)} sent ${sent} did ${did} ${JSON.stringify(f.json('world.json').items)}`); await f.kill();
    // a sale that is never seen to end: typed twice, sent once
    const g = folder({ w: world({ items: { crystal: 5, fish: 100 } }), cfg: { jobs: ['wheat'], keepAtLeast: { fish: 50 } } }), e2 = patched(g, `if (a[0] === 'trade') ${PENDING};`); await g.start([], { ...e2, SLOW: '1' });
    const one = await g.run('sell-now', e2), two = await g.run('sell-now', e2), trades = times(g).filter((x) => /^trade/.test(x.call));
    check('a sale still not known, and "sell-now" again: it is not sent a second time, and the answer says it may still happen', trades.length === 1 && [one, two].every((x) => good(x) && /no new sale is confirmed/.test(x.last) && /fish/.test(x.last)), `${trades.length} ${one.last} / ${two.last}`); await g.kill();
  },
  async 'review: too many requests'() {
    const quiet = async (name, js, q, cfg = {}) => { const f = folder({ cfg: { jobs: ['wheat'], ...cfg }, w: world({ items: { crystal: 5, fish: 9, log: 20 } }) }), env = patched(f, js); await f.start([], { ...env, SLOW: '1' }); f.ask(q); const hit = await until(() => times(f).find((x) => /\*$/.test(x.call))); await sleep(9000);
      const later = times(f).filter((x) => hit && x.t > hit.t); check(`429 ${name}: no call in the next 9 seconds, and the log says rate_limited`, hit && later.length === 0 && f.ev('rate_limited').length === 1, `${JSON.stringify(later.slice(0, 5))} ${f.ev('rate_limited').length}`);
      const n = times(f).length; const h = await f.run('hold race 5', env); check(`...and a hold is still answered then (${name})`, good(h) && times(f).length > n, show(h)); await f.kill(); };
    await Promise.all([quiet('to areas, for a go', "if (a[0] === 'areas') fail('429 Too Many Requests');", { kind: 'go', place: 'forest', minutes: 5 }), quiet('to a sale', "if (a[0] === 'trade') fail('429 Too Many Requests');", { kind: 'sell-now' }),
      quiet('to the bag after a sale', "if (a[0] === 'trade') n('t'); if (a[0] === 'inventory' && fs.existsSync(DIR + '/n.t')) fail('429 Too Many Requests');", { kind: 'sell-now' }), quiet('to the walk', "if (a[0] === 'move-area') fail('429 Too Many Requests');", { kind: 'go', place: 'forest', minutes: 5 })]);
  },
  async 'review: who holds the agent'() {
    { const f = folder({ w: world({ failDisconnect: true }) }); await f.start(); const p = f.run('hold race 5', { PAUSE_WAIT_SECONDS: '30' }); await until(() => f.json('RELEASED')?.released === false); await f.kill(); const r = await p;
      check('the hand-back fails and the driver stops: "hold" never says done', no(r) && /Do not connect/.test(r.last) && f.json('status.json').held === true, show(r));
      const r2 = await f.run('pause 5', { PAUSE_WAIT_SECONDS: '1' }); check('...nor does a pause typed later', no(r2), show(r2)); }
    { const w = world(); w.connected = true; const f = folder({ w }); const env = patched(f, "if (a[0] === 'lease-status' && !fs.existsSync(DIR + '/n.gone')) reply({ connected: true, lease: { sessionId: 'the-race' } });");
      f.put('holds/race.json', { by: 'race', at: 'H', until: iso(60_000) }); await f.start([], env); const rel = await until(() => f.json('RELEASED')); await sleep(500);
      check('a race program has the agent and a hold; the driver starts: it never disconnects the race, and RELEASED is true (it holds nothing)', rel?.released === true && rel.holds?.race === 'H' && !f.acts().some((a) => /^(disconnect|connect|stop-work)/.test(a)), f.acts().join('|')); await f.kill('SIGKILL'); }
    { const f = folder(); await f.start(); await until(() => f.json('status.json').session); await f.kill('SIGKILL'); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(60_000) }); const n = f.acts().length; await f.start(); await until(() => f.json('RELEASED')?.released);
      check('the session is the one of this folder\'s own dead driver: it is handed back', f.acts().slice(n).some((a) => /^disconnect/.test(a)), f.acts().slice(n).join('|')); await f.kill(); }
    { const f = folder(), old = { by: 'owner', at: iso(-7200_000), until: iso(-3600_000) }; f.put('PAUSE', old); fs.mkdirSync(path.join(f.dir, 'PAUSE.tmp')); const r = await f.run('pause 60');
      check('the pause can\'t be written: not done, also when an old PAUSE lies there', no(r) && f.json('PAUSE').at === old.at, show(r)); }
    { const f = folder(); fs.mkdirSync(path.join(f.dir, 'holds')); fs.symlinkSync('loop.json', path.join(f.dir, 'holds', 'loop.json')); await f.start([], { SLOW: '1' }); await sleep(1500); const lines = f.log().length; await sleep(2500); const grew = f.log().length - lines, code = await Promise.race([f.kill(), sleep(8000).then(() => 'deaf')]);
      check('a hold file that can\'t even be looked at: it holds, the driver rests, and Ctrl+C works', grew < 3 && code === 0 && readHolds(f.dir)[0].expired === false, `${grew} lines, exit ${code}`); if (code === 'deaf') await f.kill('SIGKILL'); }
    { const f = folder(); f.put('holds/Race.json', { by: 'x', at: 'old', until: iso(60_000) }); await f.run('hold race 5'); const names = fs.readdirSync(path.join(f.dir, 'holds')); check('Race.json and "hold race": one file, with the name that was typed, where letter case does not count', names.includes('race.json') && (names.length === 1 || names.length === 2), names.join()); }
    { const f = folder({ cfg: { takeback: false }, w: world({ expireOn: 'gather' }) }); await f.start(); await f.ended(); const st = await f.run('status'); check('takeback false and its own lease ran out: nothing says that someone else took the agent', !/omething else/.test(f.err() + st.out) && /takeback/.test(f.err()), `${f.err()} ${st.out}`); }
  },
  async 'review: back, clocks and stops'() {
    { const f = folder({ w: world({ items: { crystal: 5, fish: 50, log: 40 } }) }), env = patched(f, `if (a[0] === 'trade') { edit((w) => { w.agent.activeAction = { kind: 'trade', phase: 'traveling' }; }); ${PENDING}; }`); await f.start([], { ...env, SLOW: '1' }); f.ask({ kind: 'sell-now' }, 'sell'); await until(() => f.acts().some((a) => /^trade/.test(a))); const t0 = Date.now(); const b = await f.run('back', env), took = Date.now() - t0, r = await f.result('sell');
      check('"back" while a sale is on its way: answered within seconds, the round is cancelled, the next item is not sent', good(b) && took < 6000 && r.state === 'cancelled' && /Not known yet/.test(r.why) && f.acts().filter((a) => /^trade/.test(a)).length === 1, `${took} ms ${show(b)} ${JSON.stringify(r)}`); await f.kill(); }
    { const f = folder(), env = patched(f, "if (a[0] === 'progression' && fs.existsSync(DIR + '/focus/hack.json') && n('b') === 1) fs.writeFileSync(DIR + '/focus/zback.json', JSON.stringify({ v: 1, id: 'zback', kind: 'back', at: new Date().toISOString() }));"); await f.start([], env); f.ask(FOCUS(5), 'hack'); const r = await f.result('hack'); await f.result('zback');
      check('"back" during the last read before the focus sends its first job: that job is not sent', r.state === 'cancelled' && !f.acts().some((a) => /^gather (node_rack|crypto_terminal|router)/.test(a)), `${JSON.stringify(r)} ${f.acts().join('|').slice(-200)}`); await f.kill(); }
    { const f = folder(); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(60_000) }); await f.start(); await until(() => f.json('RELEASED')?.released); check('a hold from before the start, and nobody is connected: nothing at all is sent, also no disconnect', !f.acts().some((a) => /^(disconnect|connect|stop-work|gather)/.test(a)), f.acts().join('|')); await f.kill(); }
    { const f = folder(); await f.start(); await until(() => f.json('status.json')?.held === true); await f.kill('SIGKILL'); const r = await f.run('hold race 5'); check('the driver was killed while it had the agent: "hold" does not say done, and says how to hand it back', no(r) && /start the driver/.test(r.last), show(r)); }
    { const f = folder({ w: world({ items: { crystal: 5, fish: 5 } }) }), env = patched(f, "if (a[0] === 'merchants' && fs.existsSync(DIR + '/focus') && fs.readdirSync(DIR + '/focus').some((x) => /^sell\\.json$/.test(x)) && n('b') === 1) fs.writeFileSync(DIR + '/focus/zback.json', JSON.stringify({ v: 1, id: 'zback', kind: 'back', at: new Date().toISOString() }));"); await f.start([], env); f.ask({ kind: 'sell-now' }, 'sell'); const b = await f.result('zback');
      check('"back" while the driver still reads for the sale: nothing is sold', f.json('focus/sell.result.json').state === 'cancelled' && b.ended === 1 && !f.acts().some((a) => /^trade/.test(a)), `${JSON.stringify([b, f.json('focus/sell.result.json')])} ${f.acts().join('|').slice(-200)}`); await f.kill(); }
    { const f = folder(), env = patched(f, "if (a[0] === 'areas' && n('b') === 1) fs.writeFileSync(DIR + '/focus/zback.json', JSON.stringify({ v: 1, id: 'zback', kind: 'back', at: new Date().toISOString() }));"); await f.start([], env); f.ask({ kind: 'go', place: 'forest', minutes: 5 }, 'walk'); const r = await f.result('walk'); await f.result('zback');
      check('"back" while the driver looks at the places: the walk is not sent', r.state === 'cancelled' && !f.acts().some((a) => /^move-area/.test(a)), JSON.stringify(r)); await f.kill(); }
    { // the computer's clock goes back three hours during a focus
      const f = folder(), shim = path.join(f.dir, 'clock.mjs'); fs.writeFileSync(shim, `import fs from 'node:fs'; const real = Date.now, F = ${JSON.stringify(path.join(f.dir, 'back'))}, D = Date; const off = () => (fs.existsSync(F) ? -3 * 3600_000 : 0); globalThis.Date = class extends D { constructor(...x) { x.length ? super(...x) : super(real() + off()); } static now() { return real() + off(); } };`);
      await f.start([], { NODE_OPTIONS: `--import="${shim.replace(/ /g, '%20').replace(/^/, 'file://')}"` }); const id = f.ask(FOCUS(0.08)); await until(() => f.json('status.json').want); fs.writeFileSync(path.join(f.dir, 'back'), ''); const r = await f.result(id, 12_000);
      check('the clock is set back three hours during a focus: the focus still ends after its minutes', r?.state === 'done', JSON.stringify([r, f.json('status.json')?.want])); await f.kill('SIGKILL'); }
    { const f = folder({ w: world({ agent: { id: 'agent-test-1', isPerformingJob: false, activeAction: null, activeModule: null } }) }), env = patched(f, "if (a[0] === 'move-area') fail('502 Bad Gateway');"); await f.start([], env); const r = await f.result(f.ask({ kind: 'go', place: 'forest', minutes: 5 })); check('a 502 to the walk, and the agent does not walk: failed soon, not after 10 minutes; never sent twice', r?.state === 'failed' && f.acts().filter((a) => /^move-area/.test(a)).length === 1, JSON.stringify(r)); await f.kill(); }
    { const f = folder({ cfg: { jobs: ['wheat'] } }); await f.start(); f.ask({ kind: 'focus', mode: 'work', minutes: 30, label: 'work' }); await until(() => f.acts().includes('work')); await f.run('hold race 0.03'); const n = f.acts().length; await f.change((w) => { w.agent.isPerformingJob = true; w.agent.activeAction = { kind: 'job' }; }, (w) => w.agent.isPerformingJob); await until(() => f.ev('resumed').length); await sleep(1200);
      check('after a hold that ended a focus: work the owner started by hand is left alone', !f.acts().slice(n).some((a) => /^(stop-work|gather)/.test(a)), f.acts().slice(n).join('|')); await f.kill(); }
  },
});
Object.assign(GROUPS, {
  async 'second look: sales'() {
    const pend = `if (a[0] === 'trade') ${PENDING};`, trades = (f) => times(f).filter((x) => /^trade/.test(x.call)), w = () => world({ items: { crystal: 5, fish: 100 } }), cfg = { jobs: ['wheat'], keepAtLeast: { fish: 50 }, tickSeconds: 60 };
    { const f = folder({ w: w(), cfg }), env = patched(f, pend); await f.start([], { ...env, SLOW: '1' }); const all = []; for (let i = 0; i < 5; i++) all.push(await f.run('sell-now', env));
      check('"sell-now" five times in a row while the first sale may still happen: one sale is sent, not a second one that goes below the floor', trades(f).length === 1 && all.every((x) => good(x) && /no new sale is confirmed/.test(x.last)), `${trades(f).length} ${all.at(-1).last}`);
      await f.run('hold race 0.05', env); await until(() => f.ev('resumed').length, 15_000); const r = await f.run('sell-now', env); check('...also not after a hold', trades(f).length === 1 && good(r), `${trades(f).length} ${show(r)}`); await f.kill(); }
    { const f = folder({ w: w(), cfg: { ...cfg, jobs: [], mode: 'work', tickSeconds: 5 } }), env = patched(f, pend); await f.start([], { ...env, SLOW: '1' }); await f.run('sell-now', env); await f.change((x) => { x.items.fish = 110; }, (x) => x.items.fish === 110); fs.writeFileSync(path.join(f.dir, 'driver.json'), JSON.stringify({ ...f.json('driver.json'), sell: { over: 60 } })); await sleep(13_000);
      check('the plan itself does not sell the rest either, with another number, while that sale is on its way', trades(f).length === 1, trades(f).map((x) => x.call).join('|')); await f.kill(); }
    { const f = folder({ w: world({ items: { crystal: 5, fish: 50, log: 40 } }), cfg: { jobs: ['wheat'] } }), env = patched(f, `if (a[0] === 'trade') { edit((w) => { w.agent.activeAction = { kind: 'trade', phase: 'traveling' }; }); ${PENDING}; }`); await f.start([], { ...env, SLOW: '1' }); const p = f.run('sell-now', env); await until(() => trades(f).length); await sleep(9500); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(60_000) }); const r = await p;
      check('a hold while a sale is on its way: "sell-now" does not say that the request waits', !/request waits/.test(r.last) && /may still be sold|hold/.test(r.last), show(r)); await f.kill(); }
    { const f = folder({ w: world({ items: { crystal: 5, fish: 50, log: 40 } }), cfg: { jobs: ['wheat'] } }), env = patched(f, `if (a[0] === 'trade') { edit((w) => { w.agent.activeAction = { kind: 'trade', phase: 'traveling' }; }); ${PENDING}; }`); await f.start([], { ...env, SLOW: '1' }); f.ask({ kind: 'sell-now' }, 'sell'); await until(() => trades(f).length); await f.kill(); check('Ctrl+C while a sale is on its way: the result says the driver stopped, not that it lost the agent', /driver is stopping/.test(f.json('focus/sell.result.json')?.why), JSON.stringify(f.json('focus/sell.result.json'))); }
  },
  async 'three more'() {
    { const f = folder(); const d = await f.start(); f.put('PAUSE', { by: 'owner', at: 'P', until: iso(600_000) }); await until(() => f.json('RELEASED')?.released); const pid = f.json('status.json').pid; process.kill(pid, 'SIGSTOP'); const r = await f.run('hold race 5', { PAUSE_WAIT_SECONDS: '2' }); process.kill(pid, 'SIGCONT');
      check('RELEASED answers the pause, not yet this hold (the driver hangs): "hold" does not say done', no(r), show(r)); await f.kill(); }
    { const f = folder(); await f.start(); await until(() => f.json('status.json')?.session); await f.kill('SIGKILL'); await f.change((w) => { w.failDisconnect = true; }, (w) => w.failDisconnect); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(600_000) }); await f.start(); await until(() => f.json('RELEASED')?.released === false && f.json('status.json').paused); await f.kill('SIGKILL'); const st = f.json('status.json');
      check('two drivers killed one after the other: the sign of the first session is still there', st.held === true && typeof st.session === 'string', JSON.stringify([st.held, st.session])); }
    { const f = folder(), env = patched(f, `if (a[0] === 'move-area') fail('502 Bad Gateway'); if (a[0] === 'context' && fs.existsSync(DIR + '/times.log') && /move-area/.test(fs.readFileSync(DIR + '/times.log', 'utf8'))) { const c = n('c'); edit((w) => { w.agent.activeAction = c === 3 ? { kind: 'move_to', phase: 'traveling' } : null; if (c >= 6) w.agent.position = { spaceId: 'forest', x: 34, y: 60 }; }); }`); await f.start([], env); const r = await f.result(f.ask({ kind: 'go', place: 'forest', minutes: 0.02 }));
      check('after a 502: still, still, walking, still, still, there: the walk is done, not failed', r?.state === 'done', JSON.stringify(r)); await f.kill(); }
  },
  async 'third look'() {
    const trades = (f) => times(f).filter((x) => /^trade/.test(x.call)).map((x) => x.call);
    { // the City takes the order, answers 502, and the sale lands much later
      const f = folder({ w: world({ items: { crystal: 5, fish: 100, log: 100 } }), cfg: { jobs: ['wheat'], keepAtLeast: { fish: 50 }, sell: { over: 20 }, tickSeconds: 5 } }), env = patched(f, "if (a[0] === 'trade' && a[2] === 'fish') fail('502 Bad Gateway');"); await f.start([], { ...env, SLOW: '1' }); await until(() => trades(f).some((x) => / fish /.test(x))); await sleep(16_000); await f.run('sell-now', env);
      check('the plan\'s own sale answered with a 502: it is not sent again, not by the plan and not by "sell-now"', trades(f).filter((x) => / fish /.test(x)).length === 1, trades(f).join('|'));
      await f.kill(); }
    { const f = folder({ w: world({ items: { crystal: 5, fish: 100 } }), cfg: { jobs: ['wheat'], sell: { over: 50 }, tickSeconds: 5 } }), env = patched(f, `if (a[0] === 'trade' && a[2] === 'fish') ${PENDING};`); await f.start([], { ...env, SLOW: '1' }); await until(() => trades(f).length); await f.change((w) => { w.items.log = 100; }, (w) => w.items.log >= 100); const ok = await until(() => trades(f).some((x) => / log /.test(x)), 14_000);
      check('a sale of fish is on its way: the plan still sells the logs meanwhile', ok && trades(f).filter((x) => / fish /.test(x)).length === 1, trades(f).join('|')); await f.kill(); }
    { const f = folder({ w: world({ failDisconnect: true }) }); await f.start(); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(60_000) }); await until(() => f.json('RELEASED')?.released === false); await f.kill(); await f.run('release race'); await f.change((w) => { w.failDisconnect = false; }, (w) => !w.failDisconnect); await f.start(); await until(() => f.json('status.json')?.session); await f.kill(); const r = await f.run('hold two 5');
      check('a hand-back that failed long ago, then a clean run: "hold" says done again', good(r) && f.json('status.json').held === false, show(r)); }
    { const f = folder({ w: world({ failDisconnect: true }) }); await f.start(); await until(() => f.json('status.json')?.session); await f.kill('SIGKILL'); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(600_000) }); await f.start([], { SLOW: '1' }); await until(() => f.json('RELEASED')?.released === false); await f.change((w) => { w.failDisconnect = false; }, (w) => !w.failDisconnect); await f.kill();
      check('the last try at the stop works: RELEASED says so to the hold that waits', f.json('RELEASED')?.released === true && f.json('RELEASED').holds?.race === 'H' && f.json('world.json').connected === false, JSON.stringify(f.json('RELEASED'))); }
    { const f = folder({ cfg: { jobs: ['wheat'], tickSeconds: 600 } }), env = patched(f, "if (a[0] === 'disconnect' && n('d') === 1) fail('429 Too Many Requests');"); await f.start([], { ...env, SLOW: '1' }); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(600_000) }); await until(() => f.json('RELEASED')?.released === false); const t0 = Date.now(); const ok = await until(() => f.json('RELEASED')?.released === true, 90_000), took = Date.now() - t0;
      check('429 to the hand-back with a 10-minute tick: tried again after one minute, not after ten', ok && took > 50_000 && took < 75_000, String(took)); await f.kill(); }
  },
  async 'second look: quiet and dead drivers'() {
    { const f = folder({ cfg: { jobs: ['wheat'] } }), env = patched(f, "if (a[0] === 'disconnect') fail('429 Too Many Requests');"); await f.start([], { ...env, SLOW: '1' }); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(60_000) }); await until(() => times(f).some((x) => /^disconnect/.test(x.call))); await sleep(12_000);
      check('429 to the hand-back: it is not sent again every 5 seconds', times(f).filter((x) => /^disconnect/.test(x.call)).length === 1 && f.ev('rate_limited').length === 1 && f.json('RELEASED').released === false, `${times(f).filter((x) => /^disconnect/.test(x.call)).length} ${f.ev('rate_limited').length}`); await f.kill(); }
    { const f = folder({ cfg: { jobs: ['wheat'] } }), env = patched(f, "if (a[0] === 'gather') fail('429 Too Many Requests');"); await f.start([], { ...env, SLOW: '1' }); const hit = await until(() => f.ev('rate_limited').length && times(f).length); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(60_000) }); await until(() => f.json('RELEASED')?.released); const later = times(f).slice(hit).map((x) => x.call);
      check('a hold in the quiet minute: only the hand-back goes out, no read', later.length === 1 && /^disconnect/.test(later[0]), later.join('|')); await f.kill(); }
    { const f = folder({ cfg: { jobs: ['wheat'] } }), shim = path.join(f.dir, 'clock.mjs'); fs.writeFileSync(shim, `import fs from 'node:fs'; const real = Date.now, F = ${JSON.stringify(path.join(f.dir, 'back'))}, D = Date; const off = () => (fs.existsSync(F) ? -3 * 3600_000 : 0), P = performance.now.bind(performance), J = ${JSON.stringify(path.join(f.dir, 'jump'))}; performance.now = () => P() + (fs.existsSync(J) ? 61_000 : 0); globalThis.Date = class extends D { constructor(...x) { x.length ? super(...x) : super(real() + off()); } static now() { return real() + off(); } };`);
      const env = patched(f, "if (a[0] === 'gather' && n('g') === 1) fail('429 Too Many Requests');"); await f.start([], { ...env, SLOW: '1', NODE_OPTIONS: `--import="file://${shim.replace(/ /g, '%20')}"` }); await until(() => f.ev('rate_limited').length); const n = times(f).length; fs.writeFileSync(path.join(f.dir, 'back'), ''); await sleep(1500); const still = times(f).length; fs.writeFileSync(path.join(f.dir, 'jump'), ''); const went = await until(() => times(f).length > n, 70_000);
      check('429, then the clock goes back three hours: the driver goes on after its minute, not after three hours', still === n && went, `${n} ${still} ${times(f).length}`); await f.kill('SIGKILL'); }
    { const f = folder(); await f.start(); await until(() => f.json('status.json')?.session); await f.kill('SIGKILL'); await f.change((w) => { w.failDisconnect = true; }, (w) => w.failDisconnect); f.put('holds/race.json', { by: 'race', at: 'H', until: iso(600_000) }); await f.start(); await until(() => f.json('RELEASED')?.released === false); await f.kill(); const st = f.json('status.json'), r = await f.run('hold two 5');
      check('a killed driver, then one that could not hand its session back: the sign stays, and "hold" does not say done', st.held === true && !!st.session && no(r), `${st.held} ${st.session} ${show(r)}`);
      await f.change((w) => { w.failDisconnect = false; }, (w) => !w.failDisconnect); const n = f.acts().length; await f.start(); await until(() => f.json('RELEASED')?.released); check('...and the next driver really gives it back', f.acts().slice(n).some((a) => /^disconnect/.test(a)) && f.json('world.json').connected === false, f.acts().slice(n).join('|')); await f.kill(); check('...after which the sign is gone', f.json('status.json').held === false, JSON.stringify(f.json('status.json').held)); }
    { const f = folder(); fs.mkdirSync(path.join(f.dir, 'focus'), { recursive: true }); execFileSync('mkfifo', [path.join(f.dir, 'focus', 'pipe.json')]); await f.start(); await until(() => f.acts().length > 3, 6000); const code = await Promise.race([f.kill(), sleep(6000).then(() => 'deaf')]); check('a file in focus/ that is no file (a pipe): the driver works on and can be stopped', code === 0 && f.acts().length > 3, `${code} ${f.acts().length}`); if (code === 'deaf') await f.kill('SIGKILL'); }
  },
});
const names = Object.keys(GROUPS).filter((n) => n.includes(ONLY)), queue = [...names];
await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) { const n = queue.shift(); try { await GROUPS[n](); } catch (e) { check(`${n}: the group ran to its end`, false, e.stack); } } }));
console.log(`\nrequests selftest: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
