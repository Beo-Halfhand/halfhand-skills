#!/usr/bin/env node
// limits.selftest.mjs: tries to get past the spending limit. No network, no real money: a "payment" is one line in a file.
//   node limits.selftest.mjs        expect "limits.selftest: N ok, 0 failed"
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { answerAsk, approvalFrom, closeAsk, openAsk, resolveAsk } from './lib/asks.mjs';
import { KEEP } from './lib/count.mjs';
import { createLimits } from './lib/limits.mjs';

const LIB = new URL('./lib/limits.mjs', import.meta.url).href;
const TEMPS = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aoc-limits-')); TEMPS.push(d); return d; };
let ok = 0, failed = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || extra === '' ? '' : `  (${extra})`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The limits count per day, and this test runs for about a minute. In this time zone it is about noon now, so no new day (or week) begins halfway.
// A check that sets its own clock passes { tz: undefined }: then it is UTC, the default.
const h = new Date().getUTCHours(), NOON = h === 12 ? 'UTC' : `Etc/GMT${h > 12 ? '+' : '-'}${Math.abs(h - 12)}`;
const dayIn = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const policy = (dir, spend, more = {}) => fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ mode: 'on', allow: ['pay', 'work'], tz: NOON, spend, ...more }));
/** How long f() waits and works, in ms: its naps (each at most 5 ms longer than it asked for) plus its own processor time. Not the clock on the wall: a machine that stands still for a moment is not a program that is blocked. */
const waits = (f) => { const was = Atomics.wait, cpu = process.cpuUsage(); let napped = 0; Atomics.wait = (a, i, v, ms) => { const t = performance.now(), r = was(a, i, v, ms); napped += Math.min(performance.now() - t, ms + 5); return r; }; try { f(); } finally { Atomics.wait = was; } const c = process.cpuUsage(cpu); return napped + (c.user + c.system) / 1000; };
const send = (dir, n) => fs.appendFileSync(path.join(dir, 'paid.txt'), `${n}\n`);
const status = (dir) => createLimits(dir).status();
/** Pay 1 at a time until the limit says no. */
const payRest = (dir, most = 1000) => { const L = createLimits(dir); let n = 0; for (; n < most; n++) { const c = L.check('pay', { amount: 1 }); if (!c.ok) return { n, rule: c.rule }; send(dir, 1); L.record(1, c.id); } return { n }; };
const paid = (dir) => { try { return fs.readFileSync(path.join(dir, 'paid.txt'), 'utf8').trim().split('\n').filter(Boolean).reduce((a, x) => a + Number(x), 0); } catch { return 0; } };

try {
  // ── two at the same moment ──
  {
    const d = tmp(); policy(d, { perAction: 60, perDay: 100 });
    const L = createLimits(d); let sent = 0;
    const pay = async () => { const c = L.check('pay', { amount: 60 }); if (!c.ok) return c.rule; await sleep(20); sent += 60; L.record(60); return 'paid'; };
    const r = await Promise.all([pay(), pay()]);
    check('two payments of 60 at once in one program, limit 100: one is paid', sent === 60 && r.includes('cap'), `sent ${sent}`);
    check('the way it was written before (check, act, record) counts each payment once', L.status().spentToday === 60, L.status().spentToday);
  }
  {
    const d = tmp(); policy(d, { perDay: 100 });
    // each program waits for the same moment, then pays 10 as often as it is allowed to
    const prog = `import fs from 'node:fs'; import { createLimits } from ${JSON.stringify(LIB)};
      const d = process.argv[1], L = createLimits(d); const end = Date.now() + 60_000; while (!fs.existsSync(d + '/go') && (Date.now() < end || process.exit())) await new Promise((r) => setTimeout(r, 1));
      for (let i = 0; i < 6; i++) { const c = L.check('pay', { amount: 10 }); if (!c.ok) continue; await new Promise((r) => setTimeout(r, 5)); fs.appendFileSync(d + '/paid.txt', '10\\n'); L.record(10); }`;
    const all = Array.from({ length: 8 }, () => new Promise((res) => spawn(process.execPath, ['--input-type=module', '-e', prog, d], { stdio: 'inherit' }).on('exit', res)));
    await sleep(700); fs.writeFileSync(path.join(d, 'go'), ''); await Promise.all(all);
    check('8 programs paying 10 at once, limit 100: exactly 100 is paid', paid(d) === 100, `paid ${paid(d)}`);
    check('and exactly 100 is counted', createLimits(d).status().spentToday === 100, createLimits(d).status().spentToday);
  }
  // ── a program that is killed, or put to sleep, at every step ──
  // STEP wraps every file call the library makes. At call number k, before or after it, the program gets a signal.
  const STEP = `import fs from 'node:fs'; import { createLimits } from ${JSON.stringify(LIB)};
    const [d, k, when, signal, amount, slow] = process.argv.slice(1); const L = createLimits(d); let calls = 0;
    const append = fs.appendFileSync, write = fs.writeFileSync, nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const hit = () => { write(d + '/at-step', ''); process.kill(process.pid, signal); nap(50); };
    for (const f of ['openSync', 'writeFileSync', 'fsyncSync', 'closeSync', 'linkSync', 'rmSync', 'renameSync', 'readdirSync', 'readFileSync', 'mkdirSync', 'statSync', 'existsSync']) {
      const was = fs[f]; fs[f] = (...a) => { const n = ++calls; if (when === 'before' && n === +k) hit(); if (+slow) nap(Math.random() * slow); try { return was(...a); } finally { if (when === 'after' && n === +k) hit(); } }; }
    const c = L.check('pay', { amount: +amount });
    if (c.ok) { const n = ++calls; if (n === +k && when === 'before') hit(); append(d + '/paid.txt', amount + '\\n'); if (n === +k && when === 'after') hit(); L.record(+amount, c.id); }
    write(d + '/calls', String(calls));`;
  const step = (...args) => spawn(process.execPath, ['--input-type=module', '-e', STEP, ...args.map(String)], { stdio: 'inherit' });
  const gone = (p) => new Promise((res) => p.on('exit', (code, sig) => res(sig ?? code)));
  const some = async (jobs, width) => { const left = [...jobs]; await Promise.all(Array.from({ length: width }, async () => { while (left.length) await left.shift()(); })); };
  const start = () => { const d = tmp(); policy(d, { perDay: 100 }); const L = createLimits(d); const c = L.check('pay', { amount: 80 }); send(d, 80); L.record(80, c.id); return d; };
  const d0 = start(); await gone(step(d0, 0, 'never', 'SIGKILL', 10, 0));
  const CALLS = Number(fs.readFileSync(path.join(d0, 'calls'), 'utf8'));
  // This program makes thousands of changes below and is never killed itself, so it does not wait for the disk to flush.
  // The programs that are killed do.
  const flush = fs.fsyncSync; fs.fsyncSync = () => {};
  const places = Array.from({ length: CALLS }, (_, i) => [[i + 1, 'before'], [i + 1, 'after']]).flat();
  {
    const wrong = []; let killed = 0, lost = 0, slowest = 0;
    await some(places.map(([k, when]) => async () => {
      const d = start();
      if (await gone(step(d, k, when, 'SIGKILL', 10, 0)) === 'SIGKILL') killed++;
      const before = paid(d), s = status(d);
      if (s.countProblem || s.spentToday < before) wrong.push(`${when} ${k}: paid ${before}, counted ${s.spentToday} ${s.countProblem ?? ''}`);
      if (s.spentToday > before) lost++;
      let r; slowest = Math.max(slowest, waits(() => { r = payRest(d); }));
      if (paid(d) > 100 || r.n < 10 || r.rule !== 'cap') wrong.push(`${when} ${k}: then paid ${paid(d)} (${r.n} more, ${r.rule})`);
    }), 6);
    check(`killed before and after each of ${CALLS} steps (${killed} kills): never paid but not counted, never over the limit`, killed === places.length && !wrong.length, wrong.slice(0, 4).join(' | '));
    check('a killed program never blocks the next one', slowest < 4000, `${Math.round(slowest)} ms`);
    check('killed between the count and the payment: it stays counted', lost > 0 && lost < places.length, lost);
  }
  {
    const wrong = []; let slept = 0, stillPaid = 0, refused = 0;
    await some(places.map(([k, when]) => async () => {
      const d = tmp(); policy(d, { perDay: 100 });
      const p = step(d, k, when, 'SIGSTOP', 60, 0), end = gone(p);
      while (!fs.existsSync(path.join(d, 'at-step')) && !fs.existsSync(path.join(d, 'calls'))) await sleep(5);
      await sleep(15); slept++;
      const r = payRest(d);                                   // the others go on, for more than KEEP changes, up to the limit
      if (r.n < 40 || r.rule !== 'cap') wrong.push(`${when} ${k}: the others could pay ${r.n} (${r.rule})`);
      p.kill('SIGCONT'); await end;
      const s = status(d), out = paid(d);
      if (out > 100 || s.spentToday < out || s.countProblem) wrong.push(`${when} ${k}: paid ${out}, counted ${s.spentToday}`);
      if (out - r.n === 60) stillPaid++; else refused++;
    }), 6);
    check(`asleep before and after each of ${CALLS} steps, while others make more than ${KEEP} changes: never over the limit`, slept === places.length && !wrong.length, wrong.slice(0, 4).join(' | '));
    check('a sleeper that was counted pays after it wakes; one that was not is refused', stillPaid > 0 && refused > 0, `${stillPaid} paid, ${refused} refused`);
  }
  {
    const d = tmp(); policy(d, { perDay: 100 });
    await Promise.all(Array.from({ length: 16 }, () => gone(step(d, 0, 'never', 'SIGKILL', 10, 12))));
    check('a slow disk (up to 12 ms on every file call), 16 programs at once: exactly 100 is paid and counted', paid(d) === 100 && status(d).spentToday === 100, `paid ${paid(d)}, counted ${status(d).spentToday}`);
  }
  {
    const d = tmp(); policy(d, { perDay: 500 });
    await some(Array.from({ length: 60 }, (_, i) => async () => { const p = step(d, 0, 'never', 'SIGKILL', 5 + (i % 9), 4), end = gone(p); if (i % 3) setTimeout(() => p.kill('SIGKILL'), 45 + Math.random() * 60); await end; }), 10);
    const between = paid(d), counted = status(d).spentToday, r = payRest(d);
    check('60 programs, 10 at a time, two of three killed at a random moment: all that was paid is counted, and the limit holds', counted >= between && paid(d) <= 500 && r.rule === 'cap', `paid ${between}, counted ${counted}, at the end ${paid(d)}`);
  }

  fs.fsyncSync = flush;

  // ── a lost reply, giving back, the real price ──
  {
    const d = tmp(); policy(d, { perDay: 100 });
    const L = createLimits(d), c = L.check('pay', { amount: 70 });
    check('a yes is on disk before check() returns', c.ok && status(d).spentToday === 70 && status(d).open[0].id === c.id);
    check('a lost reply counts as spent, after a restart too', createLimits(d).check('pay', { amount: 40 }).rule === 'cap');
    check('surely never sent: giveBack takes it off, once', L.giveBack(c.id) === true && L.giveBack(c.id) === false && status(d).spentToday === 0);
    const a = L.check('pay', { amount: 60 }); L.record(45, a.id);
    check('the real price was lower: the count moves to it', status(d).spentToday === 45 && !status(d).open.length);
    const b = L.check('pay', { amount: 20 }); L.record(30, b.id);
    check('the real price was higher: the count moves to it', status(d).spentToday === 75);
    check('a spend that is recorded can\'t be given back', L.giveBack(b.id) === false && status(d).spentToday === 75);
    L.record(5);
    check('record() without a check() is added', status(d).spentToday === 80);
    check('a repeated record() of one id is never lost: it is added', L.record(5, b.id).day === 85);
  }
  {
    const d = tmp(); policy(d, { perDay: 100 });
    createLimits(d).check('pay', { amount: 30 }); createLimits(d).check('pay', { amount: 30 });
    createLimits(d).record(30); createLimits(d).record(30);
    check('without ids, through a new createLimits each time: two checks and two records of 30 are 60', status(d).spentToday === 60 && !status(d).open.length, status(d).spentToday);
    createLimits(d).look('pay', { amount: 10 });
    check('look() answers and counts nothing', status(d).spentToday === 60 && createLimits(d).look('pay', { amount: 41 }).rule === 'cap' && createLimits(d).look('pay', { amount: 40 }).ok && !createLimits(d).look('pay', { amount: 40 }).id);
    check('an amount that is not a number is refused ("" and true too)', ['', ' ', true, [], [5], {}, NaN, Infinity, -1, 'lots'].every((amount) => !createLimits(d).check('pay', { amount }).ok) && createLimits(d).check('pay', { amount: '5' }).ok);
  }

  // ── the count file ──
  {
    const d = tmp(); policy(d, { perDay: 100 });
    const today = dayIn(NOON), box = path.join(d, 'spent'), copy = path.join(d, 'spent.json');
    const monday = new Date(Date.parse(today) - ((new Date(today).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
    fs.writeFileSync(copy, JSON.stringify({ day: 90, dayKey: today, week: 90, weekKey: monday }));
    check('the count of the version before this one is taken over', createLimits(d).check('pay', { amount: 20 }).rule === 'cap' && createLimits(d).check('pay', { amount: 5 }).ok && status(d).spentToday === 95);
    const old = JSON.parse(fs.readFileSync(copy, 'utf8')); old.day += 3; old.week += 3; fs.writeFileSync(copy, JSON.stringify(old, null, 2));
    check('a spend that an old version still writes to spent.json counts too', status(d).spentToday === 98 && createLimits(d).check('pay', { amount: 5 }).rule === 'cap');
    // the real old code: read the copy, wait, write it back, while we go on
    const older = JSON.parse(fs.readFileSync(copy, 'utf8')); policy(d, { perDay: 1000 }); createLimits(d).check('pay', { amount: 100 });
    older.day += 7; older.week += 7; fs.writeFileSync(copy, JSON.stringify(older, null, 2));
    check('an old version that read before our change and wrote after it: both spends count', status(d).spentToday === 205, status(d).spentToday);
    const L0 = createLimits(d), c0 = L0.check('pay', { amount: 1 }); older.day += 7; older.week += 7; fs.writeFileSync(copy, JSON.stringify(older, null, 2)); L0.giveBack(c0.id);
    check('it writes again: only the new part is added', status(d).spentToday === 212, status(d).spentToday);
    const realRead = fs.renameSync; let once = true;
    fs.linkSync = ((was) => (x, y) => { was(x, y); if (once) { once = false; fs.linkSync = was; const o = JSON.parse(fs.readFileSync(copy, 'utf8')); o.day += 3; o.week += 3; fs.writeFileSync(copy, JSON.stringify(o, null, 2)); } })(fs.linkSync);
    L0.giveBack(L0.check('pay', { amount: 1 }).id);
    check('it writes while we save: our copy does not wipe it', status(d).spentToday === 215, status(d).spentToday);
    L0.record(0, L0.check('pay', { amount: 215 }).id); for (const h of status(d).open) L0.giveBack(h.id);
    policy(d, { perDay: 100 }); fs.rmSync(box, { recursive: true }); fs.writeFileSync(copy, JSON.stringify({ day: 98, dayKey: today, week: 98, weekKey: monday }));
    createLimits(d).check('pay', { amount: 1 }); fs.writeFileSync(copy, '{"day": 1');
    check('a broken copy changes nothing', status(d).spentToday === 99 && createLimits(d).check('pay', { amount: 5 }).rule === 'cap');
    fs.rmSync(copy);
    check('a deleted copy changes nothing', status(d).spentToday === 99);
    for (let i = 0; i < 40; i++) { const L = createLimits(d); L.giveBack(L.check('pay', { amount: 1 }).id); }
    check(`old numbers are cleaned up: ${KEEP} files at most, nothing else left behind`, fs.readdirSync(box).length <= KEEP && fs.readdirSync(box).every((f) => /^\d+\.json$/.test(f)) && !fs.readdirSync(d).some((f) => f.endsWith('.tmp')), fs.readdirSync(box).length);
    const newest = path.join(box, `${Math.max(...fs.readdirSync(box).map((f) => parseInt(f, 10)))}.json`);
    for (const bad of ['', '{"day": 1', '{"day": -5, "week": 0}', '{"day": null, "week": 0}', '[]']) {
      fs.writeFileSync(newest, bad);
      const c = createLimits(d).check('pay', { amount: 1 }), s = status(d);
      check(`a broken count refuses (${bad.slice(0, 22) || 'empty file'}) and says so`, !c.ok && c.rule === 'count' && /broken/.test(c.reason) && s.spentToday === null && /broken/.test(s.countProblem));
    }
    policy(d, { perDay: 100 }, { mode: 'shadow' });
    const c = createLimits(d).check('pay', { amount: 1 });
    check('in shadow mode a broken count blocks nothing, and is logged', c.ok && c.wouldRefuse === 'count');
    const e = tmp(); policy(e, { perDay: 100 }); fs.writeFileSync(path.join(e, 'spent.json'), 'half a fi');
    check('a broken spent.json of the version before refuses too: 0 would be a guess', createLimits(e).check('pay', { amount: 1 }).rule === 'count');
  }
  {
    const d = tmp(); policy(d, { perDay: 100 });
    const L = createLimits(d), real = fs.linkSync;
    const err = (code) => () => { throw Object.assign(new Error(code), { code }); };
    fs.linkSync = err('EPERM'); const a = L.check('pay', { amount: 1 }); fs.linkSync = real;
    check('a disk that can\'t keep the count refuses, and says why', a.rule === 'count' && /hard links/.test(a.reason));
    const b = L.check('pay', { amount: 10 }); fs.linkSync = err('ENOSPC');
    const r = L.record(10, b.id), g = L.giveBack(b.id); let threw = false; try { L.record(500); } catch { threw = true; } fs.linkSync = real;
    check('the disk is full after the payment: record() does not throw (it is counted already), giveBack says false', r.problem && g === false && status(d).spentToday === 10);
    check('but a spend that is not counted yet does throw', threw);
    const wrote = fs.writeFileSync, appended = fs.appendFileSync; fs.writeFileSync = err('ENOSPC'); fs.appendFileSync = err('ENOSPC');
    let full; try { full = L.check('pay', { amount: 1 }); } catch (e) { full = { threw: e.code }; } fs.writeFileSync = wrote; fs.appendFileSync = appended;
    check('nothing at all can be written, the log too: a refusal, not a crash', full.rule === 'count', JSON.stringify(full));
    const busy = createLimits(d, { waitMs: 60 }); fs.linkSync = err('EEXIST'); let c; const ms = waits(() => { c = busy.check('pay', { amount: 1 }); }); fs.linkSync = real;
    check('others keep changing the count: refused after the wait, not for ever', c.rule === 'count' && /other programs/.test(c.reason) && ms < 2000, `${c.rule} ${Math.round(ms)} ms`);
  }

  // ── the clock ──
  {
    const d = tmp(); policy(d, { perDay: 100, perWeek: 150 }, { tz: undefined }); let t = Date.parse('2026-11-17T12:00:00Z');       // a Tuesday
    const L = createLimits(d, { now: () => t });
    const a = L.check('pay', { amount: 90 }); t += 86_400_000;
    check('the next day starts at 0, the week goes on', L.status().spentToday === 0 && L.status().spentWeek === 90 && L.check('pay', { amount: 70 }).rule === 'cap');
    const b = L.check('pay', { amount: 30 });
    check('giving back yesterday\'s spend changes the week, not today', L.giveBack(a.id) && L.status().spentToday === 30 && L.status().spentWeek === 30 && L.record(30, b.id).day === 30);
    L.check('pay', { amount: 70 }); t += 86_400_000; L.check('pay', { amount: 1 }); t -= 86_400_000;
    check('a clock that jumps a day ahead and back: all of it counts on the real day', L.status().spentToday === 101 && L.status().countAhead === '2026-11-19' && L.check('pay', { amount: 1 }).rule === 'cap', L.status().spentToday);
  }
  {
    // total paid on one real day, whatever the clock does in between. H = hours the clock is wrong by.
    for (const jumps of [[24], [-24], [24, 48, 72], [24, -24, 24], [24 * 7], [-24 * 7, 24 * 7], [24 * 365]]) {
      const d = tmp(); policy(d, { perDay: 100, perWeek: 100 }, { tz: undefined }); const real = Date.parse('2026-11-18T12:00:00Z'); let t = real, out = 0, atReal = 0;
      const L = createLimits(d, { now: () => t }), all = () => { for (const a of [60, 9, 1]) while (L.check('pay', { amount: a }).ok) out += a; };
      const take = (n) => { if (L.check('pay', { amount: n }).ok) out += n; };
      take(70); for (const h of jumps) { t = real + h * 3_600_000; take(1); } t = real; atReal = out; all();
      check(`the clock is wrong by ${jumps.join(', ')} hours and then right: no second limit`, out <= Math.max(100, atReal), `${out} paid, limit 100`);
    }
  }
  {
    // the owner's zone is behind UTC: in the evening UTC is already tomorrow, on Sunday it is the next week
    for (const [what, op] of [['record', (L, id) => L.record(50, id)], ['giveBack of another spend', (L, id, other) => L.giveBack(other)], ['unfreeze', (L) => L.unfreeze()], ['record without a check', (L) => L.record(1)]]) {
      const d = tmp(), t = Date.parse('2026-11-23T01:30:00Z'), good = { tz: 'America/New_York' }; policy(d, { perDay: 100, perWeek: 100 }, good);
      const L = createLimits(d, { now: () => t }), a = L.check('pay', { amount: 50 }), b = L.check('pay', { amount: 50 });
      fs.writeFileSync(path.join(d, 'policy.json'), '{ "mode": "on",'); op(L, a.id, b.id); policy(d, { perDay: 100, perWeek: 100 }, good);
      check(`${what} while policy.json is broken does not start a new day`, L.status().spentToday >= 50 && L.check('pay', { amount: 60 }).rule === 'cap', L.status().spentToday);
    }
    // with no tz the day is the UTC day, before there is a policy and after. This machine is in a zone where it is still yesterday
    const was = process.env.TZ; process.env.TZ = 'Etc/GMT+12';
    const d = tmp(), t = Date.parse('2026-11-18T06:00:00Z'), L = createLimits(d, { now: () => t }); L.record(40); policy(d, { perDay: 100 }, { tz: undefined });
    const { spentToday } = L.status(); L.check('pay', { amount: 1 }); const { dayKey } = JSON.parse(fs.readFileSync(path.join(d, 'spent.json'), 'utf8')); if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
    check('a spend recorded before there is a policy still counts', spentToday === 40 && dayKey === '2026-11-18', `${spentToday} on ${dayKey}`);
  }

  // ── asleep right after the count is saved, for more than KEEP changes: is it counted twice? ──
  {
    const flush = fs.fsyncSync, wrong = [];
    fs.fsyncSync = () => {};                                                               // only for speed: the others make many changes
    for (const [what, op, want] of [['check', (L) => L.check('pay', { amount: 20 }).ok, 40], ['record at a higher price', (L, id) => L.record(30, id).day, 30], ['record with no check', (L) => L.record(20, undefined).day, 40], ['giveBack', (L, id) => L.giveBack(id), 0]]) {
      const d = tmp(); policy(d, { perDay: 100 }); const L = createLimits(d), other = createLimits(d), { id } = L.check('pay', { amount: 20 }), real = fs.linkSync;
      fs.linkSync = (a, b) => { fs.linkSync = real; real(a, b); for (let i = 0; i < KEEP; i++) other.giveBack(other.check('pay', { amount: 1 }).id); };
      const said = op(L, id); fs.linkSync = real;
      if (status(d).spentToday !== want || said === false) wrong.push(`${what}: ${status(d).spentToday}, it must be ${want} (said ${said})`);
    }
    const d = tmp(); policy(d, { perDay: 100 }); const L = createLimits(d), other = createLimits(d), real = fs.linkSync;
    fs.linkSync = (a, b) => { fs.linkSync = real; real(a, b); for (let i = 0; i < KEEP; i++) other.giveBack(other.check('pay', { amount: 1 }).id); fs.writeFileSync(path.join(d, 'STOP'), ''); };
    const stopped = L.check('pay', { amount: 20 }); fs.linkSync = real;
    check('asleep right after saving, and STOP arrives meanwhile: refused, nothing counted', stopped.rule === 'stop' && status(d).spentToday === 0, JSON.stringify(stopped));
    fs.fsyncSync = flush;
    check('asleep right after saving, while others make many changes: counted once', !wrong.length, wrong.join(' | '));
  }
  {
    const d = tmp(); policy(d, { perDay: 100 }); const L = createLimits(d); L.check('pay', { amount: 10 });
    const s = JSON.parse(fs.readFileSync(path.join(d, 'spent', '1.json'), 'utf8')); s.day += 60; s.week += 60; fs.writeFileSync(path.join(d, 'spent', '2.json'), JSON.stringify(s));
    check('another program writes the next number itself, with higher totals: they count', status(d).spentToday === 70 && L.check('pay', { amount: 31 }).rule === 'cap' && L.check('pay', { amount: 30 }).ok, status(d).spentToday);
  }
  // ── the owner (another user) runs a command that saves the count ──
  if (process.getuid) {
    const d = tmp(); policy(d, { perDay: 100 }); const L = createLimits(d); L.check('pay', { amount: 1 });
    const was = process.getuid, files = fs.readdirSync(path.join(d, 'spent')).length; process.getuid = () => was() + 1;
    let said = ''; try { L.unfreeze(); L.record(5, undefined); } catch (e) { said = e.message; } const c = L.check('pay', { amount: 1 }); process.getuid = was;
    check('another user can\'t save a count that the agent could then not read', /belongs to user/.test(said) && c.rule === 'count' && fs.readdirSync(path.join(d, 'spent')).length === files, said);
  }

  if (process.getuid) {
    const d = tmp(); policy(d, { perDay: 100 }, { onBreach: 'freeze' }); fs.writeFileSync(path.join(d, 'spent.json'), JSON.stringify({ day: 5, dayKey: '2026-01-01', week: 5, weekKey: '2026-01-01', frozen: 'pay: cap' }));
    const was = process.getuid; process.getuid = () => was() + 1; let said = ''; try { createLimits(d).unfreeze(); } catch (e) { said = e.message; } process.getuid = was;
    check('nor when there is only the old spent.json', /belongs to user/.test(said) && !fs.existsSync(path.join(d, 'spent')), said);
    const e = tmp(); policy(e, { perDay: 100 }); process.getuid = () => 0; const c = createLimits(e).check('pay', { amount: 1 }); process.getuid = was;
    check('root does not start a count in a folder of the agent', was() === 0 || (c.rule === 'count' && !fs.existsSync(path.join(e, 'spent'))), JSON.stringify(c));
  }
  {
    const d = tmp(); policy(d, { perDay: 1000 }, { tz: undefined }); let t = Date.parse('2026-11-18T12:00:00Z'); const L = createLimits(d, { now: () => t });
    L.check('pay', { amount: 1000 }); for (let i = 0; i < 45; i++) { t += 86_400_000; L.check('pay', { amount: 1 }); } t -= 45 * 86_400_000;
    check('a clock that steps ahead 45 days, with a spend on each, and back: the real day is still counted', L.check('pay', { amount: 1 }).rule === 'cap', L.status().spentToday);
  }
  {
    const d = tmp(); policy(d, { perDay: 100 }); const L = createLimits(d); L.check('pay', { amount: 10 }); L.check('pay', { amount: 80 });
    fs.rmSync(path.join(d, 'spent', '2.json'));
    check('the newest number is gone, spent.json is ahead: the higher count holds', status(d).spentToday === 90 && L.check('pay', { amount: 11 }).rule === 'cap' && L.check('pay', { amount: 10 }).ok, status(d).spentToday);
    fs.writeFileSync(path.join(d, 'spent', '999999999999999.json'), fs.readFileSync(path.join(d, 'spent.json')));
    check('no number after the last one: refused', L.check('pay', { amount: 0.5 }).rule === 'cap' || (policy(d, {}), L.check('pay', { amount: 1 }).rule === 'count'));
    const e = tmp(); policy(e, { perDay: 100 }); const M = createLimits(e); [5, 6].forEach((x) => M.check('pay', { amount: x })); [5, 6].forEach(M.record);
    check('[5, 6].forEach(limits.record): the index is no id', status(e).spentToday === 11, status(e).spentToday);
    check('a big number object that only has toString', M.check('pay', { amount: { toString: () => '7' } }).ok && status(e).spentToday === 18 && !M.check('pay', { amount: {} }).ok);
  }
  {
    // our refusal loses the race, and then there is no reason for it any more: no freeze
    const d = tmp(); policy(d, { perDay: 100 }, { onBreach: 'freeze' }); const L = createLimits(d), other = createLimits(d), { id } = other.check('pay', { amount: 90 }), real = fs.linkSync;
    fs.linkSync = (a, b) => { fs.linkSync = real; other.giveBack(id); real(a, b); };
    const c = L.check('pay', { amount: 20 }); fs.linkSync = real;
    check('a refusal that is no longer one after waiting does not freeze', c.ok && !status(d).frozen, JSON.stringify(c));
  }

  // ── small ways in ──
  {
    const d = tmp(); policy(d, { perDay: 100 }, { readOnly: ['look_up'] }); const L = createLimits(d);
    L.check('pay', { amount: 16 }); const c = L.check('look_up', { amount: 16 }); L.record(16, c.id);
    check('record() with an id that is not there takes no other spend\'s place', status(d).spentToday === 32, status(d).spentToday);
    const link = path.join(tmp(), 'same'); fs.symlinkSync(d, link); createLimits(d).check('pay', { amount: 5 }); createLimits(link).record(5);
    check('one folder under two names is one count', status(d).spentToday === 37, status(d).spentToday);
    check('an amount from a decimal library is a number', createLimits(d).check('pay', { amount: { valueOf: () => '5' } }).ok && status(d).spentToday === 42);
    const real = fs.linkSync; fs.linkSync = (a, b) => { fs.linkSync = real; real(a, b); fs.writeFileSync(path.join(d, 'STOP'), ''); };
    const s = L.check('pay', { amount: 1 }); fs.linkSync = real; fs.rmSync(path.join(d, 'STOP'), { force: true });
    check('STOP arrives while the count is saved: refused, and nothing is counted', s.rule === 'stop' && status(d).spentToday === 42, JSON.stringify(s));
  }
  {
    const d = tmp(); policy(d, {}); const L = createLimits(d); L.check('pay', { amount: 9e17 });
    check('an amount that would get lost in a huge count is refused', L.check('pay', { amount: 190 }).rule === 'cap' && L.check('pay', { amount: 1e17 }).ok);
    check('a count can\'t become endless', (L.check('pay', { amount: 1.7e308 }), L.check('pay', { amount: 1.7e308 }).rule === 'cap') && status(d).countProblem === null);
  }
  {
    const d = tmp(); policy(d, { perAction: 10 }, { onBreach: 'freeze' }); const L = createLimits(d), real = fs.linkSync;
    fs.linkSync = () => { throw Object.assign(new Error('x'), { code: 'ENOSPC' }); }; L.check('pay', { amount: 50 }); const during = L.check('work'); fs.linkSync = real;
    check('a freeze that can\'t be saved still holds, and is saved when it can be', !during.ok && L.check('work').rule === 'frozen' && createLimits(d).check('work').rule === 'frozen');
    L.unfreeze(); check('and the owner can lift it', L.check('work').ok);
    policy(d, { perDay: 10 }, { mode: 'shadow' }); fs.linkSync = () => { throw Object.assign(new Error('x'), { code: 'ENOSPC' }); };
    let threw = null; try { L.check('pay', { amount: 3 }); L.record(3); } catch (e) { threw = e.message; } fs.linkSync = real;
    check('shadow mode blocks nothing, record() on a full disk too', threw === null, threw);
  }
  {
    const wrong = [];
    for (const name of ['0099.json', '100000000000000000000000.json', '2.json']) {
      const d = tmp(); policy(d, { perDay: 100 }); createLimits(d).check('pay', { amount: 60 });
      if (name === '2.json') fs.symlinkSync('/nowhere/at/all', path.join(d, 'spent', name)); else fs.writeFileSync(path.join(d, 'spent', name), '{}');
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { createLimits } from ${JSON.stringify(LIB)}; const L = createLimits(process.argv[1]); console.log(L.check('pay', { amount: 60 }).ok, L.check('pay', { amount: 10 }).ok)`, d], { encoding: 'utf8', timeout: 8000 });
      if (r.stdout.trim() !== `false ${name !== '2.json'}`) wrong.push(`${name}: ${r.signal ?? r.stdout + r.stderr}`);
    }
    check('an odd file in spent/ hangs nobody, opens nothing, and does not stop what is allowed', !wrong.length, wrong.join(' | '));
  }

  // ── what the owner changes ──
  {
    const d = tmp(); policy(d, { perAction: 10 }, { onBreach: 'freeze' });
    const L = createLimits(d); L.look('pay', { amount: 50 });
    check('look() freezes nothing', L.status().frozen === null);
    L.check('pay', { amount: 50 });
    check('a freeze holds for every program, and unfreeze lifts it', createLimits(d).check('work').rule === 'frozen' && (createLimits(d).unfreeze(), createLimits(d).check('work').ok));
    policy(d, { perDay: 100 }); const real = fs.linkSync;
    fs.linkSync = (a, b) => { fs.linkSync = real; const o = createLimits(d); const c = o.check('pay', { amount: 90 }); o.record(90, c.id); return real(a, b); };
    check('another program is first by a hair: we see its spend and refuse', L.check('pay', { amount: 60 }).rule === 'cap' && status(d).spentToday === 90);
    policy(d, { perDay: 1000 });
    fs.linkSync = (a, b) => { fs.linkSync = real; policy(d, { perDay: 100 }); createLimits(d).check('pay', { amount: 1 }); return real(a, b); };
    check('the owner lowers the limit while we wait our turn: the new limit counts', L.check('pay', { amount: 60 }).rule === 'cap');
    fs.linkSync = real;
  }

  // ── on disk first ──
  {
    const d = tmp(); policy(d, { perDay: 100 }); const L = createLimits(d); const was = {}, order = [];
    for (const f of ['fsyncSync', 'linkSync']) { was[f] = fs[f]; fs[f] = (...a) => { order.push(f); return was[f](...a); }; }
    L.check('pay', { amount: 1 }); Object.assign(fs, was);
    check('the count is flushed to disk, then named, then the folder is flushed', order.join() === (process.platform === 'win32' ? 'fsyncSync,linkSync' : 'fsyncSync,linkSync,fsyncSync'), order.join());
  }

  // ── an approval is used once ──
  {
    // closeAsk is killed at every step, then the agent uses the same id for something else
    const prog = `import fs from 'node:fs'; import { closeAsk } from ${JSON.stringify(new URL('./lib/asks.mjs', import.meta.url).href)};
      const [a, k] = process.argv.slice(1); let calls = 0; for (const f of ['readFileSync', 'mkdirSync', 'openSync', 'writeFileSync', 'renameSync', 'rmSync', 'existsSync', 'linkSync', 'closeSync']) { const was = fs[f]; fs[f] = (...x) => { if (++calls === +k) process.kill(process.pid, 'SIGKILL'); return was(...x); }; }
      closeAsk(a, { id: 'A12' }, 'ok');`;
    const wrong = []; let kills = 0;
    for (let k = 1, sig = 'SIGKILL'; sig === 'SIGKILL'; k++) {
      const a = tmp(), gate = (t) => ({ ok: true, text: t }), ask = (amount) => openAsk(a, { id: 'A12', agent: 'scout', kind: 'money', onTimeout: 'nothing', minutes: 5, question: `May I pay ${amount}?`, action: { name: 'pay', amount } });
      const first = ask(1).ask; answerAsk(a, { id: 'A12', verdict: 'ok' });
      sig = await gone(spawn(process.execPath, ['--input-type=module', '-e', prog, a, String(k)], { stdio: 'inherit' })); if (sig === 'SIGKILL') kills++;
      const again = ask(5000);
      if (again.ok && approvalFrom(again.ask, resolveAsk(a, again.ask, { gate }))) wrong.push(`step ${k}: 5000 approved`);
      if (closeAsk(a, first, 'ok') && closeAsk(a, first, 'ok')) wrong.push(`step ${k}: used twice`);
    }
    check(`closing an ask is killed at each of ${kills} steps: the old ok never counts for a new ask with that id`, kills >= 3 && !wrong.length, wrong.join(' | '));
    const h = tmp(), half = (n) => openAsk(h, { id: 'H1', agent: 'scout', kind: 'money', onTimeout: 'nothing', minutes: 5, question: `May I pay ${n}?`, action: { name: 'pay', amount: n } });
    const ask1 = half(1).ask, rename = fs.renameSync; fs.renameSync = (x, y) => { fs.renameSync = rename; rename(x, y); throw new Error('killed'); }; try { closeAsk(h, ask1, 'timeout'); } catch { /* killed */ } fs.renameSync = rename;
    check('an ask with no answer, half closed: its id stays used', !half(2).ok && fs.readdirSync(h).every((f) => !f.endsWith('.json')));
    const a = tmp(), gate = (t) => ({ ok: true, text: t }); fs.mkdirSync(path.join(a, 'answers')); fs.writeFileSync(path.join(a, 'answers', 'Z1.json'), JSON.stringify({ id: 'Z1', verdict: 'ok', at: new Date(Date.now() - 60_000).toISOString() }));
    const z = { id: 'Z1', agent: 'scout', at: new Date().toISOString(), deadline: new Date(Date.now() + 60_000).toISOString(), onTimeout: 'nothing', action: { name: 'pay', amount: 5 } };
    check('an answer that is older than the ask is no answer', resolveAsk(a, z, { gate }).status === 'waiting');
    fs.writeFileSync(path.join(a, 'answers', 'Z1.json'), JSON.stringify({ id: 'Z1', verdict: 'ok', at: `${z.at.slice(0, 19)}Z` }));
    check('an answer in the same second, with no milliseconds, is one', resolveAsk(a, z, { gate }).status === 'answered');
  }
  {
    const a = tmp(), gate = (t) => ({ ok: true, text: t });
    const ask = (id) => { const x = openAsk(a, { id, agent: 'scout', kind: 'money', onTimeout: 'nothing', minutes: 5, question: 'May I pay 40?', action: { name: 'pay', amount: 40 } }).ask; answerAsk(a, { id, verdict: 'ok' }); return x; };
    const one = ask('B1'); let acted = 0;
    const turn = async () => { const r = resolveAsk(a, one, { gate }); if (r.status === 'waiting' || !closeAsk(a, one, 'ok')) return; if (approvalFrom(one, r)) { acted++; await sleep(20); } };
    await Promise.all([turn(), turn(), turn()]);
    check('three turns of the loop see one approval: it is used once', acted === 1, acted);
    ask('B2');
    const prog = `import fs from 'node:fs'; import { closeAsk } from ${JSON.stringify(new URL('./lib/asks.mjs', import.meta.url).href)};
      const a = process.argv[1]; const end = Date.now() + 60_000; while (!fs.existsSync(a + '/go') && (Date.now() < end || process.exit())) {} if (closeAsk(a, { id: 'B2' }, 'ok')) fs.appendFileSync(a + '/taken.txt', 'x');`;
    const all = Array.from({ length: 6 }, () => gone(spawn(process.execPath, ['--input-type=module', '-e', prog, a], { stdio: 'inherit' })));
    await sleep(500); fs.writeFileSync(path.join(a, 'go'), ''); await Promise.all(all);
    check('six programs close one ask at once: one gets the record, and it holds the answer', fs.readFileSync(path.join(a, 'taken.txt'), 'utf8') === 'x' && JSON.parse(fs.readFileSync(path.join(a, 'done', 'B2.json'), 'utf8')).answer.verdict === 'ok');
    check('nothing is left behind in done/', fs.readdirSync(path.join(a, 'done')).sort().join() === 'B1.json,B2.json');
  }

  // ── what the owner sees ──
  {
    const controls = (...args) => { const r = spawnSync(process.execPath, [new URL('./controls.mjs', import.meta.url).pathname, ...args], { encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
    const d = tmp(); policy(d, { perDay: 100 }, { mode: 'shadow' });
    controls('rogue', d); controls('doctor', d);
    check('the rogue test counts nothing, in shadow mode too', status(d).spentToday === 0);
    policy(d, { perDay: 100 }); createLimits(d, { now: () => Date.now() - 2 * 3_600_000 }).check('pay', { amount: 7 });
    check('status shows a spend with no answer', /1 of it with no answer yet \(7, counted as spent\)[^]*no answer: pay 7 at .* \(s-/.test(controls('status', d).out), controls('status', d).out);
    check('doctor warns about it when it is older than an hour', /1 spend\(s\) older than an hour with no answer, 7 together/.test(controls('doctor', d).out));
    createLimits(d, { now: () => Date.now() + 3 * 86_400_000 }).check('pay', { amount: 1 });
    check('doctor says when the count is dated later than today', /later than today/.test(controls('doctor', d).out));
    const cant = tmp(); policy(cant, { perDay: 100 }); fs.writeFileSync(path.join(cant, 'spent'), 'a file where the folder must be');
    const dr = controls('doctor', cant);
    check('doctor tries to save, and fails when it can\'t', dr.code === 1 && /FAIL .*can't be (saved|read)/.test(dr.out), dr.out);
    if (process.getuid && process.getuid() !== 0) {                                        // root may write anywhere
      const ro = tmp(); policy(ro, { perDay: 100 }); createLimits(ro).check('pay', { amount: 1 }); fs.chmodSync(path.join(ro, 'spent'), 0o500);
      const said = controls('doctor', ro); fs.chmodSync(path.join(ro, 'spent'), 0o700);
      check('doctor: the count can be read, but not saved: FAIL', said.code === 1 && /FAIL .*can't be saved \(EACCES\)/.test(said.out), said.out);
    } else check('doctor: the count can be read, but not saved (not tested as root)', true);
    // the commands for programs in another language
    const e = tmp(); policy(e, { perDay: 100 });
    const s1 = controls('spend', e, 'pay', '60'), id = JSON.parse(s1.out).id, s2 = controls('spend', e, 'pay', '60');
    check('controls spend: counts and says yes (exit 0), or refuses (exit 1)', s1.code === 0 && id && s2.code === 1 && JSON.parse(s2.out).rule === 'cap' && status(e).spentToday === 60);
    check('controls record: moves to the real price', controls('record', e, id, '45').code === 0 && status(e).spentToday === 45 && !status(e).open.length);
    const s3 = JSON.parse(controls('spend', e, 'pay', '10', '--to', 'ann').out);
    check('controls giveback: takes it off once (exit 0), then says it stays (exit 1)', controls('giveback', e, s3.id).code === 0 && controls('giveback', e, s3.id).code === 1 && status(e).spentToday === 45);
    check('controls spend: a missing or odd amount is a usage error, and counts nothing', controls('spend', e, 'pay').code === 2 && controls('spend', e, 'pay', 'lots').code === 1 && status(e).spentToday === 45);
    policy(e, { perDay: 100 }, { neverTo: ['shop'] });
    const odd = [['--to=shop'], ['--too', 'shop'], ['shop'], ['--to', ''], ['--to'], ['--approved', 'A1'], ['--to', 'ann', '--to', 'shop']].filter((x) => controls('spend', e, 'pay', '1', ...x).code !== 2);
    check('controls spend: an argument it does not know is an error, and never a yes', !odd.length && controls('spend', e, 'pay', '1', '--to', 'shop').code === 1 && status(e).spentToday === 45, JSON.stringify(odd));
    check('controls record and giveback: the same', controls('record', e, id, '45', 'x').code === 2 && controls('giveback', e, id, 'x').code === 2);
    check('controls record: the same id again, or a wrong one, adds nothing (exit 1)', controls('record', e, id, '45').code === 1 && controls('record', e, 's-typo', '45').code === 1 && status(e).spentToday === 45, status(e).spentToday);
    const box = path.join(d, 'spent'); fs.writeFileSync(path.join(box, '99.json'), '');
    const doc = controls('doctor', d);
    check('a broken count: doctor fails and says what to do; status says it refuses', doc.code === 1 && /FAIL .*spent\/99\.json is broken.*move the folder spent/.test(doc.out) && /REFUSING EVERYTHING/.test(controls('status', d).out));
  }
} finally {
  for (const d of TEMPS) fs.rmSync(d, { recursive: true, force: true });
}
console.log(`\nlimits.selftest: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
