#!/usr/bin/env node
// lease.selftest.mjs: the City's lease runs out by the clock, and only a connect, an action or a heartbeat renews it, never a read. In a live
// run of 2026-12-21 a gather took longer than the 5 minutes, the driver only read meanwhile, lost the agent, and then read 404 for 40 minutes
// and again for two hours. Here the fake City's lease lasts 2 to 8 seconds. No account, no network. About a minute.
//   node lease.selftest.mjs [part of a group's name]        expect "lease selftest: N ok, 0 failed"
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGuard, statusLines } from './driver.mjs';
import { raceLoop } from './race-kit.mjs';

process.env.CITY_STARTER_TEST = '1';
const HERE = path.dirname(fileURLToPath(import.meta.url)), ONLY = process.argv[2] ?? '', TEMPS = [], KIDS = new Set();
process.on('exit', () => { for (const k of KIDS) { try { k.kill('SIGCONT'); k.kill('SIGKILL'); } catch { /* gone */ } } for (const d of TEMPS) fs.rmSync(d, { recursive: true, force: true }); });
let ok = 0, failed = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || !extra ? '' : `  (${String(extra).slice(0, 600)})`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(50); } return null; };
const GONE = 'direct-control lease is no longer active; another controller may have claimed this agent. Pause the supervisor for that agent or connect to an unsupervised agent.';

const world = (over = {}) => ({ agent: { id: 'agent-test-1', profession: null, isPerformingJob: false, activeAction: null, activeModule: null }, connected: false, hunger: { state: 'normal', value: 5 }, items: { crystal: 50, ore: 75 }, loadAt: 9999, leaseTtlMs: 2000,
  merchants: [{ name: 'Ore Buyer', source: 'npc', offer: { acceptsItemId: 'ore', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 6 } }],
  sources: [{ sourceId: 'signal_box', skill: 'hacking', level: 31, requiredLevel: 31, failureReason: null, yields: 'packet' }], ...over });
/** The agent is in the middle of one long gather: the driver has nothing to send, it only reads. */
const LONG = { next: { gather: 'pending' }, pendingReads: 1_000_000 };

function folder({ w = {}, cfg = {}, shim = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lease-test-')); TEMPS.push(dir);
  const at = (f) => path.join(dir, f), put = (f, x) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(`${f}.t`), typeof x === 'string' ? x : JSON.stringify(x)); fs.renameSync(at(`${f}.t`), at(f)); };
  const read = (f) => { try { return fs.readFileSync(at(f), 'utf8'); } catch { return ''; } }, json = (f) => { try { return JSON.parse(read(f)); } catch { return null; } };
  put('world.json', world(w)); put('driver.json', { agentId: 'agent-test-1', tickSeconds: 5, jobs: ['signal_box'], ...cfg });
  // `shim`: a line of code that sees each command first (a = its words, fail(text) = the helper's error), then the fake City answers
  if (shim) put('helper.mjs', `import fs from 'node:fs'; const a = process.argv.slice(2), on = fs.existsSync(${JSON.stringify(at('on'))}); const fail = (m) => { fs.appendFileSync(${JSON.stringify(at('calls.log'))}, a.join(' ') + '\\n'); process.stderr.write(m + '\\n'); process.exit(1); };\n${shim}\nawait import(${JSON.stringify(`file://${path.join(HERE, 'fake-city.mjs')}`)});\n`);
  const env = { ...process.env, MCITY_HELPER: shim ? at('helper.mjs') : path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: at('world.json'), FAKE_CITY_CALLS: at('calls.log') };
  const log = () => read('log.jsonl').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
  const calls = (c) => read('calls.log').split('\n').filter((l) => l.split(' ')[0] === c).length;
  let kid = null, end = null, err = '';
  const start = async (args = ['--fast']) => {
    kid = spawn(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', 'driver.json', ...args], { cwd: dir, env, stdio: ['ignore', 'ignore', 'pipe'] }); KIDS.add(kid);
    const k = kid; k.stderr.on('data', (d) => { err += d; }); end = new Promise((r) => k.on('exit', (c) => { KIDS.delete(k); r(c); })); await until(() => calls('gather') > 0 || k.exitCode !== null);
  };
  const over = () => Promise.race([end, sleep(15_000).then(() => 'still running')]);   // a driver that should stop and does not is a failed check, not a test that waits for ever
  const type = (line) => new Promise((r) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), ...line.split(' ')], { cwd: dir, env, timeout: 40_000 }, (e, out) => r({ code: e ? e.code : 0, last: out.trim().split('\n').at(-1), out })));
  // the fake City writes the same file on every call, so a change is made again until it stays
  const change = async (fn, there) => { for (let i = 0; i < 60; i++) { const x = json('world.json'); if (x) { fn(x); put('world.json', x); } await sleep(100); const y = json('world.json'); if (y && there(y)) return; } };
  // the computer sleeps: the driver stands still for `ms`, and the City's clock goes on
  const asleep = async (ms) => { kid.kill('SIGSTOP'); await sleep(ms); kid.kill('SIGCONT'); };
  const city = (line) => new Promise((r) => execFile(process.execPath, [path.join(HERE, 'fake-city.mjs'), ...line.split(' ')], { env }, (e, out, er) => r({ code: e ? e.code : 0, err: er.trim(), json: (() => { try { return JSON.parse(out); } catch { return null; } })() })));
  return { dir, at, put, read, json, log, calls, start, type, change, asleep, city, ev: (n) => log().filter((e) => e.event === n), stop: () => { kid.kill('SIGINT'); return over(); }, kill: () => { kid.kill('SIGKILL'); return over(); }, ended: () => over(), err: () => err };
}
const sum = (f) => { const n = {}; for (const e of f.log()) { const k = `${e.event}${e.read ? ` ${e.read}` : ''}`; n[k] = (n[k] || 0) + 1; } return JSON.stringify(n); };

const GROUPS = {
  async 'a reconnect that got a 429, with a long tick'() {   // these two first, because they take a minute
    const f = folder({ w: { leaseTtlMs: 300_000, expireOn: 'gather' }, cfg: { tickSeconds: 1200 }, shim: "const g = new URL('g', import.meta.url); if (a[0] === 'connect' && fs.existsSync(g)) fail('429 Too Many Requests'); if (a[0] === 'gather') fs.writeFileSync(g, '');" });
    await f.start([]); await until(() => f.calls('connect') === 2); const t0 = Date.now(); await until(() => f.calls('connect') > 2, 75_000); const took = Date.now() - t0; check('it is tried again after one minute, not after the tick', f.calls('connect') === 3 && took > 55_000, `${f.calls('connect')} ${took}`); await f.stop();
  },
  async 'a reconnect that got a 502, with a long tick'() {
    const f = folder({ w: { leaseTtlMs: 300_000, expireOn: 'gather' }, cfg: { tickSeconds: 120 }, shim: "const g = new URL('g', import.meta.url); if (a[0] === 'connect' && fs.existsSync(g)) fail('502 Bad Gateway'); if (a[0] === 'gather') fs.writeFileSync(g, '');" });
    await f.start([]); await until(() => f.calls('connect') === 2); await sleep(500); const doing = f.json('status.json').doing; await until(() => f.calls('connect') > 2, 70_000);
    check('it is tried again within a minute, and `status` says what it waits for', f.calls('connect') === 3 && /^waiting: the reconnect after the lease ran out failed/.test(doing), `${f.calls('connect')} ${doing}`); await f.stop();
  },
  async 'the fake City: a lease as the real one'() {
    const f = folder({ w: { leaseTtlMs: 1500 } }); const c = await f.city('connect agent-test-1');
    check('connect says how long the lease lasts and when it ends', c.json?.lease?.leaseTtlMs === 1500 && c.json.lease.expiresAt > Date.now() && Number.isFinite(c.json.lease.heartbeatIntervalMs), JSON.stringify(c));
    const t0 = Date.now(); let last = null; while (Date.now() - t0 < 2200) { last = await f.city('context agent-test-1'); if (last.code) break; await sleep(100); }
    check('reads do not renew it: read all the time, and it is gone after its time, with a bare 404', last.code === 1 && last.err === '404' && Date.now() - t0 >= 1200, `${JSON.stringify(last)} ${Date.now() - t0}`);
    const [ls, m, g] = [await f.city('lease-status'), await f.city('merchants'), await f.city('gather signal_box')];
    check('then lease-status says connected and expired, merchants still answers, and an action says our own lease expired', ls.json?.connected === true && ls.json.expired === true && m.code === 0 && g.code === 1 && /lease expired; run connect/.test(g.err), JSON.stringify([ls, m, g]));
    await f.city('connect agent-test-1'); for (let i = 0; i < 4; i++) { await sleep(600); await f.city(i % 2 ? 'gather signal_box' : 'heartbeat'); }
    check('a heartbeat and an action each renew it', (await f.city('context agent-test-1')).code === 0);
    await sleep(1700); const h = await f.city('heartbeat'), h2 = await f.city('heartbeat');
    check('a heartbeat after its time: "no longer active", and the lease file is gone', h.code === 1 && h.err === GONE && /not connected/.test(h2.err), JSON.stringify([h, h2]));
    await f.city('connect agent-test-1'); await sleep(1700); const d = await f.city('disconnect'); check('a disconnect after its time: released is false, because the City has no such session', d.json?.disconnected === true && d.json.released === false, JSON.stringify(d));
  },
  async 'a gather longer than the lease'() {
    const f = folder({ w: LONG }); await f.start(); await sleep(6000);
    const quests = await f.type('quests'), craft = await f.type('craft'), st = f.json('status.json');
    check('three lease times of only reading: never a 404, one connect, and heartbeats', f.ev('read_failed').length === 0 && f.calls('connect') === 1 && f.calls('heartbeat') >= 4 && f.calls('gather') === 1, `${sum(f)} heartbeats ${f.calls('heartbeat')}`);
    check('"quests" and "craft" get their answer while the driver waits', quests.code === 0 && craft.code === 0, `${quests.last} | ${craft.last}`);
    check('status.json says when the lease was renewed; the log says how long it lasts', st.held === true && Date.now() - Date.parse(st.lease?.renewedAt) < 2000 && st.lease.heartbeats >= 4 && f.ev('connected')[0].leaseSeconds === 2, JSON.stringify(st.lease));
    const sell = f.type('sell-now'); await sleep(1500); await f.change((w) => { w.pendingReads = 0; w.agent.activeAction = null; }, (w) => !w.agent.activeAction); const r = await sell;
    check('"sell-now", typed during the long gather, sells as soon as it is over', r.code === 0 && /^done: sold 75 ore/.test(r.last), r.last);
    check('the end: handed back, exit 0', await f.stop() === 0 && f.json('world.json').connected === false && f.log().at(-1).event === 'stop');
  },
  async 'a tick longer than the lease'() {
    const f = folder({ w: { leaseTtlMs: 8000 }, cfg: { tickSeconds: 3600 } }); await f.start([]); await sleep(18_000);
    check('one tick an hour: the lease is renewed in the middle of the sleep', f.calls('heartbeat') >= 2 && f.calls('connect') === 1 && f.calls('gather') === 1 && f.json('world.json').leaseUntil > Date.now(), `${sum(f)} heartbeats ${f.calls('heartbeat')}`);
    await f.stop();
  },
  async 'the computer slept'() {
    const f = folder({ w: { ...LONG, leaseTtlMs: 3000 } }); await f.start(); await f.asleep(4500); await until(() => f.calls('connect') > 1); await f.change((w) => { w.pendingReads = 0; w.agent.activeAction = null; }, (w) => !w.agent.activeAction); await until(() => f.calls('gather') > 1);
    check('its own lease ran out: one reconnect, and the work goes on', f.ev('lease_lost').length === 1 && f.ev('reconnect').length === 1 && f.calls('connect') === 2 && f.calls('gather') > 1, sum(f));
    check('that is not a City reset: no takeback, nothing loud', f.ev('city_reset').length === 0 && !/TAKEBACK/.test(f.err()) && f.read('.takebacks.json') === '', f.err());
    check('exit 0', await f.stop() === 0);
    for (const words of ['session not connected', 'unauthorized']) { const k = folder({ w: { ...LONG, leaseTtlMs: 4000 }, shim: `if (a[0] === 'heartbeat') fail('401 Unauthorized {"error":"${words}"}');` }); await k.start([]); const back = await until(() => k.calls('connect') > 1, 25_000); check(`a heartbeat that always gets a 401 (${words}): once the lease ran out by the clock, it connects again`, !!back && k.ev('control_lost').length === 0, sum(k)); await k.stop(); }
    const g = folder({ w: { ...LONG, leaseTtlMs: 3000, refuseConnectAfter: 1 } }); await g.start(); await g.asleep(4500); const code = await g.ended();
    check('someone else took the agent meanwhile: the reconnect is refused, it stops with exit 1 and does not fight', code === 1 && g.ev('control_lost').length === 1 && g.calls('connect') === 2 && g.calls('disconnect') === 0, `${code} ${sum(g)}`);
    const h = folder({ w: { ...LONG, leaseTtlMs: 3000 }, cfg: { takeback: false } }); await h.start(); await h.asleep(4500); const c = await h.ended();
    check('"takeback": false: it stops, with no reconnect', c === 1 && h.ev('control_lost').length === 1 && h.calls('connect') === 1, `${c} ${sum(h)}`);
  },
  async 'the City restarts during a long wait'() {
    const f = folder({ w: LONG }); await f.start(); await f.change((w) => { w.leaseDropped = true; }, (w) => w.connects > 1 || w.leaseDropped); await until(() => f.ev('city_reset').length && f.calls('connect') > 1);
    check('the heartbeat finds it: a takeback as after any City reset, loud', f.ev('city_reset').length === 1 && /TAKEBACK/.test(f.err()) && f.calls('connect') === 2, sum(f)); check('...and exit 0 at the end', await f.stop() === 0);
    const g = folder({ w: { ...LONG, takeoverHere: true } }); await g.start(); await g.change((w) => { w.leaseDropped = true; }, (w) => w.otherLease || w.leaseDropped); const code = await g.ended();
    check('another session in the lease file: a second owner, so it stops', code === 1 && g.calls('connect') === 1 && g.ev('control_lost').length === 1, `${code} ${sum(g)}`);
    const h = folder({ w: { ...LONG, leaseTtlMs: 3000, heartbeatClaims: true } }); await h.start(); const before = h.json('status.json').session; await h.asleep(4500); await until(() => h.json('status.json').session !== before, 8000); await sleep(500);
    check('the City\'s helper claimed the agent again by itself: the driver knows the new session as its own', h.json('status.json').session !== before && h.calls('connect') === 1 && h.ev('control_lost').length === 0 && h.log().some((e) => /a new session, and it is this driver's/.test(e.note ?? '')), sum(h));
    await h.kill(); await h.start(); await until(() => h.ev('connected').length === 2); check('...so the driver after a killed one still knows it', h.ev('connected').length === 2 && !h.log().some((e) => /another program in this skill folder/.test(e.note ?? '')), sum(h)); await h.stop();
  },
  // the next groups: what the outside review of 2026-12-22 and the held-out tests found in the first version of the heartbeat
  async 'a reconnect that is refused waits its tick'() {
    const f = folder({ w: { ...LONG, leaseTtlMs: 60_000 }, cfg: { tickSeconds: 30 } }); await f.start([]); f.put('PAUSE', { by: 'me', at: 'P' }); await until(() => f.json('RELEASED')?.released);
    await f.change((w) => { w.connectRefuse = '409 Conflict {"error":"agent_controlled"}'; }, (w) => w.connectRefuse); const n = f.calls('connect'); fs.rmSync(f.at('PAUSE')); await until(() => f.calls('connect') > n); await sleep(6000);
    check('after a pause, somebody still has the agent: one try a tick, not one after the other', f.calls('connect') === n + 1, `${f.calls('connect') - n} in 6 s`); await f.stop();
    const g = folder({ w: { ...LONG, leaseTtlMs: 10_000 }, cfg: { tickSeconds: 30 } }); await g.start([]); await g.change((w) => { w.leaseDropped = true; w.connect5xx = 1_000_000; }, (w) => w.connect5xx); await until(() => g.calls('connect') > 1); await sleep(6000);
    check('the City answers 502 to every reconnect: the takeback\'s own try, and the next one waits for the tick', g.calls('connect') === 2 && g.ev('city_reset').length === 1 && g.ev('control_lost').length === 0, `${g.calls('connect')} ${sum(g)}`); await g.stop();
  },
  async 'a short pause at the moment the lease is lost'() {
    const f = folder({ w: { ...LONG, leaseTtlMs: 4000 }, shim: "if (a[0] === 'heartbeat' && !fs.existsSync(new URL('once', import.meta.url))) { fs.writeFileSync(new URL('once', import.meta.url), ''); fs.writeFileSync(new URL('PAUSE', import.meta.url), JSON.stringify({ by: 'friend', at: 'P', until: new Date(Date.now() + 700).toISOString() })); }" });
    await f.start([]); await f.asleep(5000); await until(() => f.calls('connect') > 1, 14_000);
    check('it is over before the driver looks: the driver still connects again, it does not idle to the end', f.calls('connect') === 2 && f.json('status.json').held === true, sum(f)); await f.stop();
  },
  async 'City trouble while the driver takes its own expired lease back'() {
    const f = folder({ w: { ...LONG, leaseTtlMs: 3000 } }); await f.start(); await f.change((w) => { w.connect5xx = 1; }, (w) => w.connect5xx); await f.asleep(4500); await until(() => f.calls('connect') > 2, 14_000); await sleep(300);
    check('one 502 is no second owner: tried again, and the work goes on', f.calls('connect') === 3 && f.ev('control_lost').length === 0 && f.json('status.json').held === true && f.ev('reconnect').every((e) => e.because !== 'city_reset'), sum(f)); check('exit 0', await f.stop() === 0);
  },
  async 'another program in the same skill folder'() {
    const f = folder({ w: { ...LONG, leaseTtlMs: 10_000 } }); await f.start([]); await f.city('connect agent-test-1'); const other = (await f.city('lease-status')).json.lease.sessionId, n = f.calls('heartbeat'), code = await f.ended();
    check('its session is not taken for the driver\'s own: no heartbeat for it, exit 1, and it is not ended', code === 1 && f.calls('heartbeat') === n && f.calls('disconnect') === 0 && f.ev('control_lost').length === 1 && (await f.city('lease-status')).json?.lease?.sessionId === other, `${code} ${sum(f)}`);
  },
  async 'another program in the same skill folder, and then a stop or a pause'() {
    const w = { ...LONG, leaseTtlMs: 300_000 }, rig = async (x = {}) => { const f = folder({ w, ...x }); await f.start([]); await sleep(1000); await f.city('connect agent-test-1'); return [f, (await f.city('lease-status')).json.lease.sessionId]; }, left = async (f, id) => f.calls('disconnect') === 0 && f.calls('stop-work') === 0 && (await f.city('lease-status')).json?.lease?.sessionId === id;
    const [[f, a], [g, b]] = await Promise.all([rig(), rig()]); const code = await f.stop(); check('Ctrl-C: it stops, and the other session is not ended', code === 0 && await left(f, a), `${code} ${sum(f)}`);
    g.put('PAUSE', { by: 'me', at: 'P' }); const c = await g.ended(); check('a PAUSE: answered, the other session is not ended, and the driver stops, so it does not take the agent back later', c === 1 && g.json('RELEASED')?.released === true && await left(g, b), `${c} ${sum(g)}`);
  },
  async 'a session, a pause and a booking at a bad moment'() {
    const at = (f) => `new URL('${f}', import.meta.url)`;
    const claims = (when) => `{ const p = ${at('world.json')}, w = JSON.parse(fs.readFileSync(p, 'utf8')); if (${when} && !fs.existsSync(${at('once')})) { fs.writeFileSync(${at('once')}, ''); w.connects++; fs.writeFileSync(p, JSON.stringify(w)); } }`;   // a new session in the lease file
    const f = folder({ w: { leaseTtlMs: 300_000, expireOn: 'gather' }, shim: claims("a[0] === 'gather' && w.connects === 2") });
    await f.start([]); await until(() => f.json('status.json')?.session !== undefined && f.calls('gather') >= 4, 25_000);
    check('the helper claimed again inside the action that is sent again after a reconnect: still the driver\'s own session', f.ev('control_lost').length === 0 && f.calls('gather') >= 4 && f.log().some((e) => /it is this driver's/.test(e.note ?? '')), sum(f)); await f.stop();
    const q = folder({ w: { leaseTtlMs: 300_000 }, shim: claims("a[0] === 'stop-work'") }); await q.start([]); await q.change((w) => { w.agent.isPerformingJob = true; }, (w) => w.agent.isPerformingJob); q.put('PAUSE', { by: 'me', at: 'P' }); await until(() => q.json('RELEASED'));
    check('the helper claimed again inside the pause\'s stop-work: that session is ours too, and it is handed back', q.calls('stop-work') === 1 && q.calls('disconnect') === 1 && q.json('RELEASED').released === true && q.json('world.json').connected === false, sum(q)); await q.stop();
    const p = folder({ w: { leaseTtlMs: 300_000 }, shim: `if (a[0] === 'lease-status' && on && !fs.existsSync(${at('PAUSE')})) fs.writeFileSync(${at('PAUSE')}, JSON.stringify({ by: 'friend', at: 'P' }));` });
    await p.start([]); await until(() => p.calls('gather') > 1); await sleep(1000); const n = p.calls('gather'); p.put('on', '1'); await until(() => p.json('RELEASED')?.released); check('a PAUSE that comes while it looks at the lease file: the action does not go out', p.calls('gather') === n && p.json('RELEASED')?.released === true, `${n} ${p.calls('gather')}`); await p.stop();
    const b = folder({ w: { leaseTtlMs: 300_000, hunger: { state: 'hungry', value: 70 }, items: { crystal: 500 }, foods: { bread: 20 }, merchants: [{ name: 'Baker', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 5, paysItemId: 'bread', paysQuantity: 1 } }] }, cfg: { food: ['bread'] }, shim: `if (a[0] === 'lease-status') fail('Error: lease file unreadable'); ${claims("a[0] === 'trade'")}` });
    b.start([]); await until(() => b.ev('stop').length, 12_000); check('the lease file cannot be read and the answer to a meal names an unknown session: it stops, and the meal that was bought stays on the count', b.calls('trade') === 1 && b.json('.spend.json')?.food === 1 && b.json('.spend.json').crystal === 5 && b.ev('control_lost').length === 1, b.read('.spend.json') + sum(b));
  },
  async 'another program in the same skill folder, while the driver acts at every tick'() {
    await Promise.all([true, false].map(async (takeback) => {
      const f = folder({ w: { leaseTtlMs: 300_000 }, cfg: { takeback } }); await f.start([]); await until(() => f.calls('gather') > 1); await f.city('connect agent-test-1'); const other = (await f.city('lease-status')).json.lease.sessionId, n = f.calls('gather'), code = await f.ended();
      check(`"takeback": ${takeback}: no action goes out in its name, exit 1, and it is not ended`, code === 1 && f.calls('gather') === n && f.calls('disconnect') === 0 && (await f.city('lease-status')).json?.lease?.sessionId === other, `${code} gathers ${n} ${f.calls('gather')} ${sum(f)}`);
    }));
    const g = folder({ w: { ...LONG, leaseTtlMs: 20_000 }, shim: "if (a[0] === 'heartbeat' && !fs.existsSync(new URL('once', import.meta.url))) { fs.writeFileSync(new URL('once', import.meta.url), ''); fail('502 Bad Gateway'); }" });
    await g.start([]); await until(() => g.ev('heartbeat_failed').length); await sleep(300); await g.city('connect agent-test-1'); const n = g.calls('heartbeat'), first = await g.ended(), code = first === 'still running' ? await g.ended() : first;   // the next heartbeat comes after 15 s
    check('also right after a heartbeat that got a 502', code === 1 && g.calls('heartbeat') === n && g.calls('disconnect') === 0, `${code} ${sum(g)}`);
  },
  async '"takeback": false, and a helper that claims the agent again by itself'() {
    const f = folder({ w: { ...LONG, leaseTtlMs: 3000, heartbeatClaims: true }, cfg: { takeback: false } }); await f.start(); await f.asleep(4500); const code = await f.ended();
    check('it stops with exit 1, and the session the helper made is handed back', code === 1 && f.ev('control_lost').length === 1 && f.calls('connect') === 1 && f.calls('disconnect') === 1 && f.json('world.json').connected === false, `${code} ${sum(f)}`);
  },
  async 'a slow City'() {
    const f = folder({ w: { ...LONG, leaseTtlMs: 5000 }, shim: "if (on && ['context', 'needs', 'inventory', 'progression'].includes(a[0])) await new Promise((r) => setTimeout(r, 1500));" }); await f.start(); f.put('on', '1'); await sleep(13_000);
    check('the reads of one tick take longer than the lease: heartbeats go out between them', f.ev('read_failed').length === 0 && f.ev('lease_lost').length === 0 && f.calls('connect') === 1, sum(f)); await f.stop();
    const g = folder({ w: { ...LONG, leaseTtlMs: 5000 }, cfg: { tickSeconds: 3600, maxRunHours: 12 / 3600 }, shim: "if (a[0] === 'heartbeat') await new Promise((r) => setTimeout(r, 2000));" }), t0 = Date.now(); await g.start([]); const code = await g.ended(), took = Date.now() - t0;
    check('heartbeats that take 2 s each: the run still ends at its limit', code === 0 && g.calls('heartbeat') >= 2 && took < 15_000 && g.ev('time_limit').length === 1, `${code} ${took} ms ${sum(g)}`);
  },
  async 'a lease shorter than the tick, at a real pace'() {
    const f = folder({ w: { ...LONG, leaseTtlMs: 3000 } }); await f.start([]); await sleep(11_000);
    check('the driver looks more often than every 5 s', f.ev('read_failed').length === 0 && f.calls('connect') === 1 && f.calls('heartbeat') >= 6, sum(f)); await f.stop();
  },
  async 'a City skill with no heartbeat'() {
    const f = folder({ w: LONG, shim: "if (a[0] === 'heartbeat') fail('unknown command: heartbeat');" }); await f.start(); await until(() => f.calls('connect') >= 3, 12_000);
    check('it says so once, and connects again each time the lease ran out', f.log().filter((e) => /has no heartbeat/.test(e.note ?? '')).length === 1 && f.calls('connect') >= 3 && f.ev('control_lost').length === 0 && f.ev('city_reset').length === 0, sum(f)); await f.stop();
  },
  async 'no heartbeat where nothing may be sent'() {
    const f = folder({ w: LONG }); await f.start(); f.put('PAUSE', { by: 'me', at: 'P', until: new Date(Date.now() + 60_000).toISOString() }); await until(() => f.json('RELEASED')?.released); const n = f.calls('heartbeat'); await sleep(3000);
    check('paused: none', f.calls('heartbeat') === n, `${n} ${f.calls('heartbeat')}`); fs.rmSync(f.at('PAUSE')); await until(() => f.calls('connect') === 2); await until(() => f.calls('heartbeat') > n, 5000);
    check('after the pause: connected again, and they go on', f.calls('connect') === 2 && f.calls('heartbeat') > n); await f.stop();
    const d = folder(); await new Promise((r) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), '--dry-run', '--fast', '--ticks', '40'], { cwd: d.dir, env: { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: d.at('world.json'), FAKE_CITY_CALLS: d.at('calls.log') } }, r));
    check('a dry run: none', d.calls('context') > 5 && d.calls('heartbeat') === 0 && d.calls('connect') === 0);
    const q = folder({ w: LONG, shim: "if (on && a[0] === 'heartbeat') fail('429 Too Many Requests');" }); await q.start(['--ticks', '1000']); q.put('on', '1'); await until(() => q.ev('rate_limited').length, 12_000); const sent = () => q.read('calls.log').split('\n').filter((l) => l && l !== 'lease-status').length, all = sent(); await sleep(6000);
    check('"too many requests" to a heartbeat: nothing more goes out in the quiet minute, and the agent is not given up', q.ev('rate_limited').length === 1 && sent() === all && q.ev('control_lost').length === 0, sum(q)); await q.stop();
  },
  async 'reads that go on failing'() {
    const f = folder({ w: LONG, shim: "if (on && a[0] === 'context') fail('404 ');" }); await f.start(); f.put('on', '1'); await until(() => f.json('status.json')?.lastProblem, 10_000); const s = (await f.type('status')).out;
    check('the City says the lease is good and still shows no agent: `status` says since when, and what to do', /Last problem .*has not answered this driver's reads since \d\d:\d\d \(context: 404/.test(s) && /What to do: nothing at first/.test(s) && f.calls('connect') === 1, s);
    fs.rmSync(f.at('on')); await until(() => /did not answer this driver's reads from/.test(f.json('status.json')?.lastProblem?.what ?? ''), 10_000);
    check('...and when it is over, `status` says that too', /did not answer this driver's reads from/.test(f.json('status.json')?.lastProblem?.what ?? '') && f.log().some((e) => /the City answers again/.test(e.note ?? '')), sum(f)); await f.stop();
  },
  async 'status: two lines that said the wrong thing'() {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lease-test-')); TEMPS.push(d); const base = { at: new Date().toISOString(), pid: process.pid, state: 'running', tickSeconds: 60, held: true };
    const lines = (st) => { fs.writeFileSync(path.join(d, 'status.json'), JSON.stringify({ ...base, ...st })); return statusLines(d).lines.join('\n'); };
    const a = lines({ single: 'a schedule is set; the driver finds its block when it next reads the City (after the pause, if paused)' }), b = lines({ single: 'gather wheat' });
    check('with a schedule it does not also say "No schedule"', /Job: a schedule is set;/.test(a) && !/No schedule/.test(a) && /Job: gather wheat\. No schedule, so it keeps this job/.test(b), a);
    const f = folder({ shim: "if (a[0] === 'connect') await new Promise((r) => setTimeout(r, 2500));" }), kid = f.start(); await until(() => f.json('status.json')?.doing === 'connecting'); const s = (await f.type('status')).out; await kid;
    check('the run limit is there from the first moment, also while it still connects', /Doing now: connecting/.test(s) && /Run limit: it hands control back by itself/.test(s), s); await f.stop();
  },
  async 'the race kit: its guard keeps the lease too'() {
    const rig = async (answers = {}) => { const calls = [], events = []; const city = async (...a) => { calls.push(a[0]); const x = answers[a[0]]; return typeof x === 'function' ? x(calls) : x ?? (a[0] === 'connect' ? { connected: true, lease: { sessionId: 's', leaseTtlMs: 500 } } : { submitted: true, released: true }); };
      const g = createGuard({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'lease-test-')), runner: 'chase', city, log: (e) => events.push(e), agentId: 'a' }); await g.connect(); return { g, calls, events, n: (c) => calls.filter((x) => x === c).length }; };
    { const { g, n } = await rig(); await g.keepLease(); const early = n('heartbeat'); await sleep(150); await g.keepLease(); await g.keepLease(); check('due after a fifth of the lease, and only then', early === 0 && n('heartbeat') === 1 && g.connected, `${early} ${n('heartbeat')}`);
      await sleep(150); await g.act('move-tile', 1, 2); await g.keepLease(); check('a move renews it as well', n('heartbeat') === 1); await g.finish(); await sleep(150); await g.keepLease(); check('nothing held: none', n('heartbeat') === 1); }
    { const { g, events } = await rig({ heartbeat: { error: GONE } }); await sleep(600); await g.keepLease(); check('its own lease ran out: not connected, so the loop connects at the next tick; not "someone else"', !g.connected && !g.stop && events.some((e) => e.event === 'lease_lost'), JSON.stringify(events)); }
    const race = async (second) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lease-test-')); TEMPS.push(dir); const calls = []; let connects = 0, seq = 0, slept = false; const cfg = { tickSeconds: 1, maxFeedAgeSeconds: 60, logMaxMB: 5 };
      const city = async (c) => { calls.push(c); if (c === 'connect') return ++connects === 2 ? second : { connected: true, lease: { sessionId: 's', leaseTtlMs: 1000 } }; if (c === 'heartbeat') return slept && connects < 2 ? { error: GONE } : { submitted: true }; if (c === 'context') { if (!slept) { slept = true; await sleep(1500); } return { agent: {} }; } return { released: true }; };
      const code = await raceLoop({ name: 'chase', word: 'pig', label: 'chase', cfgFile: path.join(dir, 'c.json'), agentId: 'a', city, cfg, version: '0', feedName: 'feed', newMemory: () => ({}), loadConfig: () => cfg, readFrame: async () => ({ frame: { source: 'x', sequence: String(++seq), subject: { x: 1, y: 1, space: 'c' }, agents: [] } }), freshness: () => ({ fresh: true }), observe: () => null, decide: () => ({ wait: 'gate' }), fieldsDoc: '' }, { minutes: 0.12, ticks: 0 });
      return { code, n: calls.filter((c) => c === 'connect').length }; };
    const [no, busy] = await Promise.all([race({ error: '409 Conflict {"error":"agent_controlled"}', httpStatus: 409 }), race({ error: '502 Bad Gateway', httpStatus: 502 })]);
    check('the race loop: its own lease ran out and the reconnect is refused: one try, then it stops with exit 1', no.code === 1 && no.n === 2, JSON.stringify(no));
    check('...but one 502 there is no second owner: tried again at the next tick', busy.code === 0 && busy.n === 3, JSON.stringify(busy));
    { const { g } = await rig({ heartbeat: { error: GONE } }); await sleep(150); await g.keepLease(); check('gone before its time: it stops, as on a move (the reset rule is the driver\'s only)', g.stop === 'control'); }
  },
};
const names = Object.keys(GROUPS).filter((n) => n.includes(ONLY)), queue = [...names];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const n = queue.shift(); try { await GROUPS[n](); } catch (e) { check(`${n}: the group ran to its end`, false, e.stack); } } }));
console.log(`\nlease selftest: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
