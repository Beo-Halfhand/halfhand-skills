#!/usr/bin/env node
// selftest.mjs: page-watch checked against a small site it serves itself on 127.0.0.1. No network beyond this machine.
//   node selftest.mjs            every check (needs Chromium for playwright-core: see SKILL.md step 2)
//   node selftest.mjs --offline  only the checks that need no browser: config, link card rules, self-check, arguments
// Exit 0 = all passed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WATCH = path.join(HERE, 'watch.mjs');
const offline = process.argv.includes('--offline');
let ok = 0; const bad = [];
const check = (name, cond, extra = '') => { if (cond) { ok++; console.log(`  ok   ${name}`); } else { bad.push(name); console.log(`  FAIL ${name}${extra ? ': ' + extra : ''}`); } };
/** A PNG's signature and IHDR chunk for a w×h picture, padded past 1,000 bytes. Enough for the header check. */
function PNG(w, h) {
  const ihdr = Buffer.alloc(25); ihdr.writeUInt32BE(13, 0); ihdr.write('IHDR', 4, 'ascii'); ihdr.writeUInt32BE(w, 8); ihdr.writeUInt32BE(h, 12); ihdr[16] = 8; ihdr[17] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, Buffer.alloc(1200)]);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'page-watch-selftest-'));
const writeCfg = (name, cfg) => { const f = path.join(tmp, name); fs.writeFileSync(f, JSON.stringify(cfg, null, 1)); return f; };
const run = (args, env = {}) => spawnSync(process.execPath, [WATCH, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 300000 });
const runAsync = (args) => new Promise((resolve) => {
  const p = spawn(process.execPath, [WATCH, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (status) => resolve({ status, out }));
});

// ---------- 1. arguments and config
console.log('arguments and config');
check('no mode: usage, exit 2', run([]).status === 2);
check('unknown option: exit 2', run(['--now', '--nope']).status === 2);
check('stray argument: exit 2', run(['--now', 'oops']).status === 2);
check('missing config: exit 2', run(['--check-config', '--config', path.join(tmp, 'none.json')]).status === 2);
{
  const example = run(['--check-config', '--config', path.join(HERE, 'example.page-watch.config.json')]);
  check('the example config is valid', example.status === 0, example.stderr.trim());
  for (const [why, cfg, re] of [
    ['pages as an object', { pages: { url: 'https://a.example/' } }, /pages must be a list/],
    ['a null page', { pages: [null] }, /pages\[0\] must be an object/],
    ['a nested typo', { report: { timezone: 'UTC' }, pages: [{ url: 'https://a.example/', name: 'a' }] }, /report: unknown field "timezone"/],
    ['fit.enabled as text', { fit: { enabled: 'yes' }, pages: [{ url: 'https://a.example/', name: 'a' }] }, /fit.enabled must be true or false/],
    ['links.concurrency 0', { links: { concurrency: 0 }, pages: [{ url: 'https://a.example/', name: 'a' }] }, /links.concurrency must be/],
    ['an unknown service field', { pages: [{ url: 'https://a.example/', name: 'a' }], services: [{ url: 'https://a.example/h', name: 'h', path: 'x', expect: 1, say: 's', colour: 1 }] }, /services\[0\]: unknown field "colour"/],
  ]) { const r = run(['--now', '--config', writeCfg('shape.json', cfg)]); check(`config refused, exit 2, no crash: ${why}`, r.status === 2 && re.test(r.stderr) && !/at .*watch\.mjs/.test(r.stderr), r.stderr.split('\n').slice(0, 2).join(' ')); }
  check('--config with no value: exit 2', run(['--now', '--config']).status === 2);
  check('--only with no value: exit 2', run(['--now', '--only', '--print']).status === 2);
  const f = writeCfg('bad.json', { pages: [{ url: 'http://example.com/', name: 'x' }, { url: 'https://a.example/', name: '', maxAgeMinutes: 1.5, colour: 'red' }], report: { timeZone: 'Mars/Base' }, extra: 1 });
  const r = run(['--check-config', '--config', f]);
  for (const [why, re] of [['plain http off localhost', /must be https/], ['empty name', /name is missing/], ['fractional max age', /maxAgeMinutes must be/], ['unknown page field', /unknown field "colour"/], ['bad time zone', /not a time zone/], ['unknown top-level field', /top level: unknown field "extra"/]]) check(`config refused: ${why}`, r.status === 2 && re.test(r.stderr), r.stderr.split('\n')[0]);
}

// ---------- 2. link card rules (no network)
console.log('link card rules');
{
  const { readCard, judgeCard } = await import('./card.mjs');
  const head = (o) => `<meta property="og:title" content="T"><meta property="og:description" content="Sam's page"><meta property="og:url" content="https://x.example/">${o}`;
  const good = head('<meta property="og:image" content="https://x.example/cards/a.jpg?v=0123456789"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="T"><meta name="twitter:description" content="D"><meta name="twitter:image" content="https://x.example/cards/a.jpg?v=0123456789">');
  const j = (h) => judgeCard(readCard(h));
  check('an apostrophe does not cut the description', readCard(good).description === "Sam's page");
  check('a good card passes with no notes', !j(good).problems.length && !j(good).notes.length);
  check('no image is a problem', j(head('<meta name="twitter:card" content="summary">')).problems.some((p) => /^no link card: og:image, twitter:image\b/.test(p)));
  check('a small card is a problem', j(good.replace('summary_large_image', 'summary')).problems.some((p) => /summary_large_image/.test(p)));
  check('different og and twitter images are a problem', j(good.replace('name="twitter:image" content="https://x.example/cards/a.jpg', 'name="twitter:image" content="https://x.example/cards/b.jpg')).problems.some((p) => /differ/.test(p)));
  check('no twitter:title is a problem', j(good.replace('<meta name="twitter:title" content="T">', '')).problems.some((p) => /twitter:title missing/.test(p)));
  check('a page with no card is one problem, not several', j(head('')).problems.length === 1, JSON.stringify(j(head('')).problems));
  check('a relative og:image is a problem', j(good.replaceAll('https://x.example/cards/a.jpg', '/cards/a.jpg')).problems.some((p) => /relative address/.test(p)));
  const { imageSize } = await import('./card.mjs');
  check('a PNG header gives the picture size', JSON.stringify(imageSize(PNG(1200, 630), 'image/png')) === '{"w":1200,"h":630}');
  check('a PNG signature followed by zeros is not a picture', imageSize(Buffer.concat([PNG(1, 1).subarray(0, 8), Buffer.alloc(3000)]), 'image/png') === null);
  check('a JPEG header gives the picture size', JSON.stringify(imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 2, 0x76, 4, 0xb0, 3, 0, 0, 0]), 'image/jpeg')) === '{"w":1200,"h":630}');
  check('an unversioned image is a note', j(good.replaceAll('?v=0123456789', '')).notes.some((n) => /version/.test(n)));
  check('rel=canonical is a note', j(good + '<link rel="canonical" href="https://x.example/">').notes.some((n) => /canonical/.test(n)));
}

// ---------- 3. self-check (no browser)
console.log('self-check');
{
  const out = path.join(tmp, 'sc-report');
  const f = writeCfg('sc.json', { report: { dir: out, staleAfterHours: 26 }, state: { dir: path.join(tmp, 'sc-state') }, pages: [{ url: 'https://example.com/', name: 'x' }] });
  const write = (h) => { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'latest.md'), `---\ntype: page-watch\nran_at: ${new Date(Date.now() - h * 3600e3).toISOString()}\nstatus: all-fresh\n---\n\n# Page watch\n`); };
  write(2); check('a 2 h old report is fine (exit 0)', run(['--self-check', '--config', f]).status === 0);
  write(30); const r = run(['--self-check', '--config', f]); const md = fs.readFileSync(path.join(out, 'latest.md'), 'utf8');
  check('a 30 h old report is flagged (exit 1, warning, status not-running)', r.status === 1 && /has not run since/.test(md) && /^status: not-running$/m.test(md));
  run(['--self-check', '--config', f]);
  check('the warning is not stacked', (fs.readFileSync(path.join(out, 'latest.md'), 'utf8').match(/has not run since/g) || []).length === 1);
  fs.rmSync(out, { recursive: true });
  const never = run(['--self-check', '--config', f]);
  check('no report at all is flagged too', never.status === 1 && /has not run since it was set up/.test(fs.readFileSync(path.join(out, 'latest.md'), 'utf8')));
}

// ---------- 4. the schedule: one rule for the daily run and its retry (no browser: --plan runs nothing)
console.log('schedule');
{
  const { autoPlan, dayOf } = await import('./schedule.mjs');
  const LA = { timeZone: 'America/Los_Angeles', dayStarts: '05:00', staleAfterHours: 26 };
  const md = (ran, status = 'all-fresh') => `---\ntype: page-watch\nran_at: ${ran}\nstatus: ${status}\n---\n\n# Page watch\n`;
  const full = (now, m, o = LA) => autoPlan(Date.parse(now), m, o).full;
  // 05:40 and 12:40 in Los Angeles are 13:40Z and 20:40Z in December
  check('a run by hand last night does not push this morning\'s out', full('2026-12-06T13:40:00Z', md('2026-12-06T01:06:00Z')) === true);
  check('the midday slot does nothing when the morning run is done', full('2026-12-06T20:40:00Z', md('2026-12-06T13:40:02Z')) === false);
  check('the midday slot retries a morning run that FAILED', full('2026-12-06T20:40:00Z', md('2026-12-06T13:20:00Z', 'failed')) === true);
  check('the midday slot does the morning run that never happened', full('2026-12-06T20:40:00Z', md('2026-12-05T13:40:02Z')) === true);
  check('a day starts at dayStarts: a run at 03:00 belongs to the day before', dayOf(Date.parse('2026-12-06T11:00:00Z'), LA.timeZone, '05:00') === '2026-12-05' && full('2026-12-06T13:40:00Z', md('2026-12-06T11:00:00Z')) === true);
  check('the nights the clocks change neither skip nor repeat a day', dayOf(Date.parse('2026-11-01T13:40:00Z'), LA.timeZone, '05:00') === '2026-11-01' && dayOf(Date.parse('2026-11-01T12:40:00Z'), LA.timeZone, '05:00') === '2026-10-31' && dayOf(Date.parse('2026-03-08T12:40:00Z'), LA.timeZone, '05:00') === '2026-03-08');
  check('no report, half a report, a report from the future: a full run', full('2026-12-06T20:40:00Z', null) && full('2026-12-06T20:40:00Z', '---\nran_at: 2026-12-06T13:40:02Z\nstatus: all-f') && full('2026-12-06T20:40:00Z', md('2026-12-06T23:00:00Z')) && full('2026-12-06T20:40:00Z', md('2026-12-06T13:40:02Z', 'all-fre')));
  // both slots, day after day, over each clock change: the first slot does the run, the second only checks
  const slots = (days, first, second) => { let m = null; const did = []; for (const d of days) for (const z of [first(d), second(d)]) { const f = full(`2026-${d}T${z}:00Z`, m); did.push(f); if (f) m = md(`2026-${d}T${z}:05Z`); } return did.join(); };
  const once = Array(4).fill('true,false').join();
  check('one full run a day, at the first slot, over both clock changes', slots(['10-30', '10-31', '11-01', '11-02'], (d) => (d < '11' ? '12:40' : '13:40'), (d) => (d < '11' ? '19:40' : '20:40')) === once && slots(['03-06', '03-07', '03-08', '03-09'], (d) => (d < '03-08' ? '13:40' : '12:40'), (d) => (d < '03-08' ? '20:40' : '19:40')) === once);
  // a machine on UTC that should run at 06:00 in Berlin: both UTC hours are listed, and --auto picks the right one
  const berlin = (d, z, ran) => autoPlan(Date.parse(`${d}T${z}:00Z`), md(`${ran}:05Z`), { timeZone: 'Europe/Berlin', dayStarts: '06:00' }).full;
  check('two UTC hours for one local hour: exactly the right one does the run, summer and winter', !berlin('2026-12-06', '04:00', '2026-12-05T05:00') && berlin('2026-12-06', '05:00', '2026-12-05T05:00') && berlin('2026-07-06', '04:00', '2026-07-05T04:00') && !berlin('2026-07-06', '05:00', '2026-07-06T04:00'));
  { const e = JSON.parse(fs.readFileSync(path.join(HERE, 'example.page-watch.config.json'), 'utf8')).report, bad = [];   // the shipped config with the shipped times, 05:40 and 12:40 on the machine's own clock
    for (const zone of ['Europe/London', 'Europe/Berlin', 'Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Auckland']) { const { dayOf } = await import('./schedule.mjs'); let m = null;
      for (let t = Date.parse('2026-03-01T00:00:00Z'); t < Date.parse('2026-04-15T00:00:00Z'); t += 10 * 60e3) { const hm = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t); if (hm !== '05:40' && hm !== '12:40') continue;
        const f = autoPlan(t, m, { timeZone: e.timeZone ?? zone, dayStarts: e.dayStarts, staleAfterHours: e.staleAfterHours }).full; if (f !== (hm === '05:40')) bad.push(`${zone} ${dayOf(t, zone)} ${hm}`); if (f) m = md(new Date(t).toISOString()); } }
    check('the example config with the times in the docs: the morning slot does the run, in any zone', !bad.length, bad.slice(0, 4).join()); }
  check('an hourly schedule with 1.25 runs every hour, and not twice', [59, 60, 61].every((n) => autoPlan(Date.parse('2026-12-06T12:00:00Z'), md(new Date(Date.parse('2026-12-06T12:00:00Z') - n * 60e3).toISOString()), { timeZone: 'UTC', staleAfterHours: 1.25 }).full) && !full('2026-12-06T12:30:00Z', md('2026-12-06T12:00:00Z'), { timeZone: 'UTC', staleAfterHours: 1.25 }));
  { const { zoneNote } = await import('./watch.mjs'), t = Date.parse('2026-12-25T12:00:00Z'); check('--check-config says when the day starts in another zone than the scheduler\'s', !zoneNote('UTC', '05:00', 'UTC', t).length && /05:00 in UTC, which is 06:00 or 07:00 on this machine \(Europe\/Berlin\), .*the later one/.test(zoneNote('UTC', '05:00', 'Europe/Berlin', t)[0]) && ['2026-12-25T12:00:00Z', '2026-07-25T12:00:00Z'].every((d) => / 04:00 or 05:00 on/.test(zoneNote('Europe/London', '05:00', 'UTC', Date.parse(d))[0]) && / 23:30 or 00:30 on/.test(zoneNote('Europe/London', '00:30', 'UTC', Date.parse(d))[0])) && / which is 14:00 on this machine \(Asia\/Tokyo\)\. .*after that,/.test(zoneNote('UTC', '05:00', 'Asia/Tokyo', t)[0]) && zoneNote('UTC', '05:00', 'Europe/London', t).length === 1); }
  const at23 = (h) => full('2026-12-06T23:00:00Z', md('2026-12-06T05:00:00Z'), { timeZone: 'UTC', staleAfterHours: h });
  check('24 hours and up go by the day, 23 by the gap', at23(24) === false && at23(23) === true);
  check('a FAILED run is done again on an hourly schedule too', full('2026-12-06T12:00:00Z', md('2026-12-06T11:55:00Z', 'failed'), { timeZone: 'UTC', staleAfterHours: 2 }));
  const hourly = { timeZone: 'UTC', staleAfterHours: 2 };
  check('with staleAfterHours 2 the gap counts, not the day', full('2026-12-06T12:00:00Z', md('2026-12-06T10:55:00Z'), hourly) === false && full('2026-12-06T12:00:00Z', md('2026-12-06T10:25:00Z'), hourly) === true);
  // the same through the command, with the real clock: the day started an hour ago, the last run was two hours ago
  const out = path.join(tmp, 'plan-report'), at = new Date(Date.now() - 3600e3).toISOString().slice(11, 16), last = new Date(Date.now() - 2 * 3600e3).toISOString();
  const cfg = (dayStarts) => writeCfg('plan.json', { report: { dir: out, timeZone: 'UTC', dayStarts }, state: { dir: path.join(tmp, 'plan-state') }, pages: [{ url: 'https://example.com/', name: 'x' }] });
  fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'latest.md'), md(last));
  const p1 = run(['--auto', '--plan', '--config', cfg(at)]);
  check('--auto --plan: a full run is due, with the reason', p1.status === 0 && /would do a full run: no full run yet for /.test(p1.stdout), p1.stdout + p1.stderr);
  const done = md(new Date().toISOString()); fs.writeFileSync(path.join(out, 'latest.md'), done);
  const p2 = run(['--auto', '--plan', '--config', cfg(at)]);
  check('--auto --plan: today\'s is done, and it wrote nothing', p2.status === 0 && /would do only the self-check: today's full run \(\S+\) is done/.test(p2.stdout) && !fs.existsSync(path.join(tmp, 'plan-state')) && fs.readdirSync(out).join() === 'latest.md' && fs.readFileSync(path.join(out, 'latest.md'), 'utf8') === done, p2.stdout + p2.stderr);
  const p3 = run(['--auto', '--plan', '--at', new Date(Date.now() + 2 * 864e5).toISOString(), '--config', cfg(at)]); check('--plan --at answers for another moment', p3.status === 0 && /would do a full run/.test(p3.stdout), p3.stdout + p3.stderr);
  check('--at without --plan, or a time with no zone: exit 2', run(['--auto', '--at', '2026-12-26T06:00:00Z', '--config', cfg(at)]).status === 2 && run(['--auto', '--plan', '--at', '2026-12-26T06:00', '--config', cfg(at)]).status === 2);
  check('--plan without --auto: exit 2', run(['--now', '--plan', '--config', cfg(at)]).status === 2);
  const am = run(['--check-config', '--config', cfg('5 am')]); check('a dayStarts that is no time of day is refused', am.status === 2 && /report\.dayStarts must be a time of day/.test(am.stderr));
}

// ---------- 5. runways and times in a feed (a small server on 127.0.0.1, no browser)
console.log('runways and feed times');
{
  // Which days are made is asked over and over, by this test and by the watcher. In this time zone it is about noon now, so no midnight passes in between
  const h = new Date().getUTCHours(), NOON = h === 12 ? 'UTC' : `Etc/GMT${h > 12 ? '+' : '-'}${Math.abs(h - 12)}`;
  const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: NOON, year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() + n * 864e5);
  let made = new Set(), missing = 404, any = false, noHead = false;
  let t0 = Date.now(); const iso = (min) => new Date(t0 - min * 60000).toISOString();
  const srv = http.createServer((q, a) => {
    const m = /^\/daily-(\d{4}-\d\d-\d\d)\.json$/.exec(q.url), s = /^\/split\/(\d{4})\/(\d\d)\/(\d\d)\/$/.exec(q.url);
    if (q.url === '/feed.json') { a.writeHead(200, { 'content-type': 'application/json' }); return a.end(JSON.stringify({ at: iso(5), old: iso(300), secs: Math.floor(Date.now() / 1000) - 60, ms: t0 - 300 * 60000, msok: t0 - 5 * 60000, ahead: iso(-60), nearly: iso(-4), word: 'soon' })); }
    if (noHead && q.method === 'HEAD') { a.writeHead(405); return a.end(); }
    const d = m ? m[1] : s ? `${s[1]}-${s[2]}-${s[3]}` : '';
    a.writeHead(any || made.has(d) ? 200 : missing); a.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`, out = path.join(tmp, 'rw-report');
  const go = async (runway, services = []) => {
    const f = writeCfg('rw.json', { report: { dir: out, timeZone: 'UTC' }, state: { dir: path.join(tmp, 'rw-state') }, pages: [{ url: 'https://example.com/', name: 'x' }], services, runways: runway ? [{ url: `${base}/daily-{date}.json`, name: 'Daily', timeZone: NOON, warnDays: 10, failDays: 3, fix: 'run make-daily', ...runway }] : [] });
    fs.rmSync(path.join(out, 'partial.md'), { force: true });
    const r = await runAsync(['--now', '--only', base, '--config', f]);   // --only leaves the page out, so this needs no browser
    return { ...r, md: fs.existsSync(path.join(out, 'partial.md')) ? fs.readFileSync(path.join(out, 'partial.md'), 'utf8') : r.out };
  };
  made = new Set(Array.from({ length: 20 }, (_, k) => day(k)));
  let r = await go({}); check('enough made ahead: no problem, and it says how far', r.status === 0 && /\| 11 or more days left \|/.test(r.md) && r.md.includes(`made through ${day(10)} at least`), r.md);
  made = new Set(Array.from({ length: 6 }, (_, k) => day(k)));
  r = await go({}); check('6 days left: a note with the last day and the fix, not a problem', r.status === 0 && r.md.includes(`runs out after ${day(5)} (6 days left, today included)`) && /run make-daily/.test(r.md), r.md);
  made = new Set([day(0), day(1)]);
  r = await go({}); check('2 days left: a problem before it runs out, with the fix', r.status === 1 && r.md.includes(`- **runway:** running out (2 days left, today included: the last one is ${day(1)}). To fix: run make-daily`), r.md);
  const left = async (n) => { made = new Set(Array.from({ length: n }, (_, k) => day(k))); return go({}); };
  const [d3, d4, d10, d11] = [await left(3), await left(4), await left(10), await left(11)];
  check('the edges: failDays itself is a problem and one more is a note; warnDays itself is a note and one more is enough', d3.status === 1 && /running out \(3 days left/.test(d3.md) && d4.status === 0 && /\(4 days left, today included\); it counts as a problem at 3/.test(d4.md) && d10.status === 0 && /\(10 days left/.test(d10.md) && !/runs out/.test(d11.md) && /11 or more days left/.test(d11.md));
  made = new Set([day(-1), day(-2), day(3)]);
  r = await go({}); check('today\'s is missing: says the last one, and where it goes on', r.status === 1 && r.md.includes(`today's is missing (${day(0)}: HTTP 404; the last one is ${day(-1)}; made again from ${day(3)})`), r.md);
  any = true; r = await go({}); any = false;
  check('a server that says "there" to any date is a problem, not a long runway', r.status === 1 && /the server says "there" for any date/.test(r.md) && !/days left/.test(r.md), r.md);
  missing = 500; r = await go({}); missing = 404;
  check('a server error is not read as "missing"', r.status === 1 && /the runway was not checked: the server's answer is neither/.test(r.md) && !/today's is missing/.test(r.md), r.md);
  missing = 403; r = await go({}); missing = 404;
  check('a 403 that the config does not call missing: not checked, and said', r.status === 1 && /\*\*runway:\*\* the runway was not checked: .*HTTP 403/.test(r.md), r.md);
  missing = 403; made = new Set(Array.from({ length: 20 }, (_, k) => day(k)));
  r = await go({ missing: [403, 404] }); missing = 404; check('a store that answers 403 for a missing file: "missing" says so', r.status === 0 && /11 or more days left/.test(r.md), r.md);
  noHead = true; r = await go({}); noHead = false; check('a server that refuses HEAD is asked with GET', r.status === 0 && /11 or more days left/.test(r.md), r.md);
  r = await go({ url: `${base}/split/{yyyy}/{mm}/{dd}/` }); check('{yyyy}/{mm}/{dd} works too', r.status === 0 && /11 or more days left/.test(r.md), r.md);
  const { checkRunway } = await import('./runway.mjs');
  const asked = []; await checkRunway({ url: 'https://x.example/{date}', name: 'x', timeZone: 'Pacific/Auckland' }, { now: Date.parse('2026-12-25T15:00:00Z'), fetchFn: async (u) => { asked.push(u); return { status: /1970-|2036-/.test(u) ? 404 : 200 }; } });
  check('the days are those of the runway\'s own time zone', asked.includes('https://x.example/2026-12-26') && !asked.includes('https://x.example/2026-12-25'));
  const fake = async (rw, answer, now = '2026-12-25T15:00:00Z') => checkRunway({ url: 'https://x.example/{date}', name: 'x', warnDays: 5, ...rw }, { now: Date.parse(now), fetchFn: async (u) => { const d = u.slice(-10), a = answer(d); if (!a) throw new TypeError('fetch failed'); return { status: a }; } });
  const near = (d) => d > '2020' && d < '2030', said = (x) => x.problems.map((p) => p.detail).join();
  check('a server that does not answer, or fails on one later day, is "not checked", never "missing" or fine', /not checked: .*unreachable/.test(said(await fake({}, () => 0))) && /checked only in part \(through 2026-12-27: 3 days made, today included\): .*2026-12-28: HTTP 503/.test(said(await fake({}, (d) => (!near(d) ? 404 : d === '2026-12-28' ? 503 : 200)))));
  { const x = said(await fake({}, (d) => (d === '2026-12-29' ? 503 : d < '2026-12-27' && near(d) ? 200 : 404))), y = said(await fake({}, (d) => (d === '2026-12-29' ? 503 : 404))); check('an unclear answer further on doesn\'t hide that it runs out, or that today\'s is missing', /running out \(2 days left/.test(x) && /one or more days were not checked/.test(x) && /today's is missing/.test(y) && /not checked/.test(y), x + ' | ' + y); }
  check('and the table says how far it is known', (await fake({}, (d) => (!near(d) ? 404 : d === '2026-12-28' ? 503 : 200))).data === 'at least 3 days left');
  { let n = 0; const x = await fake({}, (d) => (!near(d) ? 404 : d === '2026-12-28' && !n++ ? 503 : 200)); check('one bad answer by chance is asked again', !x.problems.length && n === 2, said(x)); }
  check('a server that says "there" to every later date is a problem', /says "there" for any date \(HTTP 200 for a day nobody made: 2036-/.test(said(await fake({}, (d) => (d < '2020' ? 404 : 200)))));
  check('with no timeZone the day is the one in UTC', /today's is missing \(2026-12-26/.test(said(await fake({}, () => 404, '2026-12-26T00:30:00Z'))));
  const { judgeParts } = await import('./parts.mjs');
  const at = Date.parse('2026-12-25T12:00:00Z'), part = (o) => ({ shown: true, updated: '2026-12-25T11:00:00Z', maxAge: null, name: 'A', ...o }), judge = (list, c) => judgeParts(list, c, at, { ago: String, at: String }).problems;
  check('parts.maxAgeMinutes counts for a part with no max age of its own, and only for that one', !judge([part()], { maxAgeMinutes: 90 }).length && judge([part()], { maxAgeMinutes: 30 })[0]?.kind === 'stale' && judge([part({ maxAge: '30' })], { maxAgeMinutes: 90 }).length === 1);
  check('atLeast 2: one part is too few, two are enough', judge([part({ maxAge: '90' })], { atLeast: 2 }).length === 1 && !judge([part({ maxAge: '90' }), part({ maxAge: '90' })], { atLeast: 2 }).length);
  { const two = judge([part({ maxAge: '5' }), part({ maxAge: '5' })], {}).map((p) => p.key); check('two old parts with the same name keep a "since" each', two.join() === 'A,A #2', two.join()); }
  const feed = (p, extra = {}) => ({ url: `${base}/feed.json`, name: `Feed ${p}`, path: p, maxAgeMinutes: 60, say: `feed ${p}`, ...extra });
  t0 = Date.now();   // the ages below count from here, not from before the runs above
  r = await go(null, ['at', 'secs', 'msok', 'nearly', 'old', 'ms', 'ahead', 'word', 'none'].map((p) => feed(p)));
  const row = (n) => r.md.split('\n').find((l) => l.startsWith(`| [Feed ${n}](`)) || '';
  const since = (min) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(t0 - min * 60000));
  check('a feed\'s own time, as text, seconds or milliseconds, within its max age passes; a clock 4 minutes ahead too', /updated \d+ min ago \(max 60 min\) \| ✓/.test(row('at')) && ['secs', 'msok', 'nearly'].every((n) => /updated \d+ min ago .*✓/.test(row(n))), r.md);
  check('a feed time that is too old is a problem, dated from that time', ['old', 'ms'].every((n) => new RegExp(`^- \\*\\*service:\\*\\* feed ${n}: ${n} is too old \\(${since(300)}, 5\\.\\d h ago, max 60 min\\) · since ${since(300)}$`, 'm').test(r.md)), r.md);
  check('a feed time in the future, or no time at all, is a problem', /- \*\*service:\*\* feed ahead: ahead is in the future/.test(r.md) && /- \*\*service:\*\* feed word: word is not a time \("soon"\)/.test(r.md) && /- \*\*service:\*\* feed none: none is not a time \(null\)/.test(r.md), r.md);
  srv.close();
  const ok1 = { url: 'https://a.example/', name: 'a' };
  for (const [why, c, re] of [
    ['a runway with no {date}', { runways: [{ url: 'https://a.example/x.json', name: 'n' }] }, /runways\[0\]\.url needs \{date\}/],
    ['failDays not under warnDays', { runways: [{ url: 'https://a.example/{date}', name: 'n', warnDays: 3 }] }, /failDays \(3\) must be less than warnDays \(3\)/],
    ['200 as "missing"', { runways: [{ url: 'https://a.example/{date}', name: 'n', missing: [200] }] }, /missing must be a list of HTTP codes from 400 to 499/],
    ['a service with both expect and maxAgeMinutes', { services: [{ url: 'https://a.example/h', name: 'h', path: 'x', expect: 1, maxAgeMinutes: 5, say: 's' }] }, /has both expect and maxAgeMinutes/],
    ['a service with neither', { services: [{ url: 'https://a.example/h', name: 'h', path: 'x', say: 's' }] }, /expect is missing \(or maxAgeMinutes/],
    ['an empty entry in links.skip', { links: { skip: [''] } }, /links\.skip has an empty entry/], ['a blank selector', { pages: [{ ...ok1, parts: { selector: ' ' } }] }, /parts\.selector is empty/],
    ['the same runway twice', { runways: [1, 2].map((n) => ({ url: 'https://a.example/{date}', name: `n${n}` })) }, /is there twice/],
    ['a wrong word for hiddenOld', { pages: [{ ...ok1, parts: { hiddenOld: 'no' } }] }, /parts\.hiddenOld must be "problem" or "note"/],
    ['a typo in a runway', { runways: [{ url: 'https://a.example/{date}', name: 'n', warndays: 9 }] }, /runways\[0\]: unknown field "warndays"/],
    ['days as text', { runways: [{ url: 'https://a.example/{date}', name: 'n', failDays: '2' }] }, /failDays must be a whole number/],
    ['a typo in parts', { pages: [{ ...ok1, parts: { select: '.x' } }] }, /pages\[0\]\.parts: unknown field "select"/],
  ]) { const x = run(['--check-config', '--config', writeCfg('shape2.json', { pages: [ok1], ...c })]); check(`config refused: ${why}`, x.status === 2 && re.test(x.stderr), x.stderr); }
}

// ---------- 6. a full run against a site served here
let installed = true;
if (!offline) { try { await import('playwright-core'); } catch { installed = false; } }
if (!offline && !installed) {
  console.log('full run against a local site: SKIPPED, playwright-core is not installed');
  // The missing install must not look like a pass, and must not crash: say what to do, exit 2.
  const r = run(['--now', '--config', writeCfg('noinstall.json', { pages: [{ url: 'http://127.0.0.1:9/', name: 'x' }], state: { dir: path.join(tmp, 'ni-state') }, report: { dir: path.join(tmp, 'ni-out') } })]);
  check('without playwright-core, a run says "run npm install" and exits 1, no stack trace', r.status === 1 && /playwright-core is not installed: run `npm install`/.test(r.stdout) && !/at .*watch\.mjs/.test(r.stdout + r.stderr), (r.stdout + r.stderr).split('\n').slice(0, 2).join(' '));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\nselftest: ${ok} ok, ${bad.length} failed. NOT FINISHED: playwright-core is not installed. Run \`npm install\` in ${HERE}, then run this again (or use --offline for the checks that need no browser).`);
  process.exit(2);
}
if (!offline) {
  console.log('full run against a local site (needs Chromium)');
  const now = new Date().toISOString(), old = new Date(Date.now() - 2 * 3600e3).toISOString();
  const card = (p, img = '/card.png') => `<meta property="og:title" content="${p}"><meta property="og:description" content="d"><meta property="og:url" content="URL"><meta property="og:image" content="BASE${img}?v=1"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${p}"><meta name="twitter:description" content="d"><meta name="twitter:image" content="BASE${img}?v=1">`;
  const future = new Date(Date.now() + 3 * 3600e3).toISOString();
  const page = (title, head, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;
  const routes = {
    // fresh and stale pages use the shipped fresh.js and a /data-status.json, as a real site would
    '/fresh.html': () => page('Fresh', card('Fresh') + '<meta name="data-sources" content="feed"><meta name="data-max-age" content="30"><script src="/fresh.js" defer></script>', '<p data-fresh="line"></p><a href="/ok.html">ok</a> <a href="/walled">walled</a>'),
    '/stale.html': () => page('Stale', card('Stale') + '<meta name="data-sources" content="feed old"><meta name="data-max-age" content="30"><script src="/fresh.js" defer></script>', '<p data-fresh="banner" hidden></p><a href="/fresh.html">fresh</a>'),
    '/unknown.html': () => page('Unknown', card('Unknown') + '<meta name="data-sources" content="nosuch"><meta name="data-max-age" content="30"><script src="/fresh.js" defer></script>', ''),
    '/mismatch.html': () => page('Mismatch', card('Mismatch') + `<meta name="data-max-age" content="60"><meta name="data-updated" content="${now}">`, ''),
    '/broken.html': () => page('Broken', card('Broken'), '<a href="/missing.html">gone</a><script>throw new Error("selftest boom")</script>'),
    '/nocard.html': () => page('No card', '', '<p>no card here</p>'),
    '/ok.html': () => page('Ok', '', 'ok'),
    '/tiny.html': () => page('Tiny', card('Tiny', '/tiny.png'), ''),
    // a page made of parts, each with its own time. /live draws them itself and never hides one; /kept uses fresh.js, which does
    '/live.html': () => page('Live', card('Live') + '<style>.c{display:flex}</style>', `<article class="c" data-fresh="part" data-updated="${now}" data-max-age="30"><h2>Orders</h2></article><article class="c" data-fresh="part" data-updated="${old}" data-max-age="30"><h2>Weather</h2></article><article class="c" data-fresh="part"><h2>Stock</h2></article><article class="c" data-fresh="part" data-updated="${old}" data-max-age="30" style="display:none"><h2>Tides</h2></article><article class="c" data-fresh="part" data-updated="${now}"><h2>Wind</h2></article><article class="c" data-fresh="part" data-updated="${future}" data-max-age="30"><h2>Moon</h2></article>`),
    '/kept.html': () => page('Kept', card('Kept') + '<style>.c{display:flex}</style><script src="/fresh.js" defer></script>', `<article class="c" data-fresh="part" data-updated="${now}" data-max-age="30"><h2>Orders</h2><small data-fresh="age"></small></article><div id="later"></div><script>setTimeout(function () { document.getElementById('later').innerHTML = '<article class="c" data-fresh="part" data-updated="${old}" data-max-age="30"><h2>Weather</h2></article><article class="c" id="back" data-fresh="part" data-updated="${old}" data-max-age="30"><h2>Trains</h2></article>'; }, 300); setTimeout(function () { var b = document.getElementById('back'); if (getComputedStyle(b).display !== 'none') throw new Error('an old part was not hidden'); b.setAttribute('data-updated', '${now}'); }, 700);</script>`),
    '/unseen.html': () => page('Unseen', card('Unseen'), `<div class="tile" data-updated="${now}">One</div>${['visibility:hidden', 'opacity:0', 'width:0;height:0;overflow:hidden'].map((c) => `<div class="tile" style="${c}" data-updated="${old}">x</div>`).join('')}`),
    '/twins.html': () => page('Twins', card('Twins'), ['Price (Oslo)', 'Price (Rome)'].map((n) => `<article data-fresh="part" data-updated="${old}" data-max-age="30"><h2>${n}</h2></article>`).join('')),
    '/open.html': () => page('Open', '<style>.c{display:flex}</style><script src="/fresh.js" defer></script>', `<article class="c" id="p" data-fresh="part" data-updated="${now}" data-max-age="30">Bus <small data-fresh="age"></small></article>`),
    '/emptied.html': () => page('Emptied', card('Emptied') + '<script src="/fresh.js" defer></script>', `<article data-fresh="part" data-updated="${old}" data-max-age="30">Weather</article>`),
    '/future.html': () => page('Future', card('Future') + `<meta name="data-max-age" content="30"><meta name="data-updated" content="${future}">`, ''),
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/fresh.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fs.readFileSync(path.join(HERE, 'fresh.js'))); }
    if (u.pathname === '/data-status.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ sources: { feed: { checkedAt: now }, old: { checkedAt: old } } })); }
    if (u.pathname === '/card.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG(1200, 630)); }
    if (u.pathname === '/tiny.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG(64, 64)); }
    if (u.pathname === '/api/html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<p>maintenance</p>'); }
    if (u.pathname === '/walled') { res.writeHead(403); return res.end('no bots'); }
    if (u.pathname === '/api/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ status: 'degraded', reason: 'db slow' })); }
    if (u.pathname === '/api/ok') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ status: 'ok' })); }
    const f = routes[u.pathname];
    if (!f) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('not found'); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(f().replace('content="URL"', `content="http://127.0.0.1:${server.address().port}${u.pathname}"`).replaceAll('BASE', `http://127.0.0.1:${server.address().port}`));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const out = path.join(tmp, 'report'), state = path.join(tmp, 'state');
  const dayStarts = new Date(Date.now() - 12 * 3600e3).toISOString().slice(11, 16);   // today began 12 hours ago, so no new day begins between a run and the --auto after it
  const f = writeCfg('site.json', { report: { dir: out, timeZone: 'UTC', dayStarts, footer: 'Selftest footer.' }, state: { dir: state }, userAgent: 'page-watch-selftest', pages: [
    { url: `${base}/fresh.html`, name: 'Fresh', maxAgeMinutes: 30 },
    { url: `${base}/stale.html`, name: 'Stale', maxAgeMinutes: 30 },
    { url: `${base}/mismatch.html`, name: 'Mismatch', maxAgeMinutes: 30 },
    { url: `${base}/unknown.html`, name: 'Unknown', maxAgeMinutes: 30 },
    { url: `${base}/broken.html`, name: 'Broken' },
    { url: `${base}/nocard.html`, name: 'No card' },
    { url: `${base}/nocard.html?skip`, name: 'No card, card check off', linkCard: false },
    { url: `${base}/tiny.html`, name: 'Tiny card' },
    { url: `${base}/future.html`, name: 'Future', maxAgeMinutes: 30 },
    { url: `${base}/gone.html`, name: 'Gone' },
    { url: `${base}/live.html`, name: 'Live parts', parts: true },
    { url: `${base}/kept.html`, name: 'Kept parts', parts: { hiddenOld: 'note' } },
    { url: `${base}/unseen.html`, name: 'Unseen tiles', parts: { selector: '.tile', maxAgeMinutes: 30, hiddenOld: 'note' } },
    { url: `${base}/twins.html`, name: 'Twins', parts: true },
    { url: `${base}/emptied.html`, name: 'Emptied parts', parts: true },
    { url: `${base}/emptied.html?quiet`, name: 'Emptied, allowed', parts: { atLeast: 0, hiddenOld: 'note' } },
    { url: `${base}/emptied.html?few`, name: 'Emptied, too few', parts: { hiddenOld: 'note' } },
    { url: `${base}/fresh.html?typo`, name: 'Parts typo', maxAgeMinutes: 30, parts: { selector: '.no-such-part' } },
  ], services: [
    { url: `${base}/api/health`, name: 'Health', path: 'status', expect: 'ok', say: 'API not healthy', whyPath: 'reason' },
    { url: `${base}/api/ok`, name: 'Health ok', path: 'status', expect: 'ok', say: 'never shown' },
    { url: `${base}/api/html`, name: 'Health html', path: 'status', expect: 'ok', say: 'API answers HTML' },
  ], runways: [{ url: `${base}/puzzle-{date}.html`, name: 'Puzzle' }] });
  const r = await runAsync(['--now', '--config', f]);
  const md = fs.existsSync(path.join(out, 'latest.md')) ? fs.readFileSync(path.join(out, 'latest.md'), 'utf8') : '';
  if (/FAILED: (?:no Chromium|Chromium for playwright-core is installed but won't start)/.test(md)) { console.log(`  FAIL ${md.match(/FAILED[^\n]*/)?.[0]}`); bad.push('Chromium'); }
  else {
    const row = (name) => md.split('\n').find((l) => l.startsWith(`| [${name}](`)) || '';
    check('exit 1 when there are problems', r.status === 1, r.out.split('\n').slice(-3).join(' '));
    check('front matter: ran_at, status problems', /^ran_at: \d{4}-/m.test(md) && /^status: problems$/m.test(md));
    check('a fresh page passes', /✓ \|$/.test(row('Fresh')) && /updated \d+ min ago/.test(row('Fresh')), row('Fresh'));
    check('a stale page is a problem, dated from its data time', /\*\*stale:\*\* data last updated/.test(md) && md.includes(`since ${new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(old))}`));
    check('fresh.js: a source missing from data-status.json means no data time, a problem', /Unknown\*\* .*\n- \*\*stale:\*\* the page shows no data time/.test(md));
    check('a max age that differs from the config is a problem', /declares data-max-age 60 min; the config says 30/.test(md));
    check('a page error is a problem', /\*\*page-error:\*\* Error: selftest boom/.test(md));
    check('a broken link is a problem, with the page it is on', new RegExp(`${base}/missing.html: 404 · on Broken`).test(md));
    check("a 403 link is 'couldn't verify', not broken", /1 couldn't be verified/.test(md) && !/walled: 403/.test(md));
    check('a page with no card is a problem', /No card\*\* .*\n- \*\*link-card:\*\* no link card/.test(md));
    check('linkCard: false turns the card check off', /✓ \|$/.test(row('No card, card check off')), row('No card, card check off'));
    check('a service reading the wrong value is a problem, with the reason', /API not healthy: status is "degraded", not "ok" \(db slow\)/.test(md));
    check('a card image too small for a large card is a problem', /Tiny card\*\* .*\n- \*\*link-card:\*\* link card image doesn't load: .*64×64: too small/.test(md));
    check('a data time in the future is a problem', /Future\*\* .*\n- \*\*stale:\*\* the page's data time .* in the future/.test(md) && /in the future \(/.test(row('Future')));
    check('a part that is too old and still shows is a problem, named, though its page loads fine', /Live parts\*\* .*\n(?:- .*\n)*- \*\*stale:\*\* an old part still shows as live: "Weather" \(from .* 2\.\d h ago, max 30 min\) · since /.test(md) && md.split('\n').find((l) => /shows as live: "Weather"/.test(l))?.endsWith(`since ${new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(old))}`), md);
    check('a part that does not say when it is from is a problem', /- \*\*stale:\*\* parts on the page don't say when they are from \(1 of 5, e\.g\. "Stock"\)/.test(md));
    check('a part with no max age, or with a time in the future, is a problem', /- \*\*config:\*\* parts on the page have no max age \(1 of 5, e\.g\. "Wind"\)/.test(md) && /- \*\*stale:\*\* the part "Moon" has a time in the future/.test(md));
    check('a part hidden for its age is a problem of its own: named, and dated from its own time', md.split('\n').some((l) => /^- \*\*stale:\*\* a part is hidden because it is too old: "Tides" \(from .* 2\.\d h ago, max 30 min\): has its source stopped\? · since /.test(l) && l.endsWith(new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(old)))) && /Live parts: 5 part\(s\) shown, 1 hidden \(1 too old\)/.test(md));
    check('fresh.js hides an old part, one drawn later too, and brings one back when its data is new again', /✓ \|$/.test(row('Kept parts')) && /Kept parts: 2 part\(s\) shown, 1 hidden \(1 too old\)/.test(md), row('Kept parts') + md);
    check('a page with every part too old is a problem', /Emptied parts\*\* .*\n- \*\*stale:\*\* a part is hidden because it is too old: "Weather"/.test(md) && /Emptied, too few\*\* .*\n- \*\*stale:\*\* the page shows too few parts \(0, at least 1 expected; 1 hidden, 1 of them too old\)/.test(md));
    check('a part that is invisible, see-through or has no size counts as hidden, with your own selector', /✓ \|$/.test(row('Unseen tiles')) && /Unseen tiles: 1 part\(s\) shown, 3 hidden/.test(md), row('Unseen tiles') + md);
    check('atLeast 0 allows an empty page', /✓ \|$/.test(row('Emptied, allowed')), row('Emptied, allowed'));
    check('a selector that finds nothing is a problem, not a pass', /- \*\*stale:\*\* the page shows too few parts \(0, at least 1 expected; nothing matches \.no-such-part\)/.test(md));
    check('a page that 404s is one problem', /Gone\*\* .*\n- \*\*http:\*\* HTTP 404 · since [^\n]*\n\n/.test(md));
    check('a service answering HTML says so, with its HTTP status', /API answers HTML: HTTP 200 but not JSON \(text\/html\)/.test(md));
    check('the report names the browser it used', /Browser: /.test(md));
    check('a service reading right passes', /✓ \|$/.test(row('Health ok')));
    check('the footer and report files are written', md.includes('Selftest footer.') && fs.readdirSync(out).some((x) => /^\d{4}-\d\d-\d\d\.md$/.test(x)));
    const since1 = JSON.parse(fs.readFileSync(path.join(state, 'since.json'), 'utf8'));
    await new Promise((res) => setTimeout(res, 1100));
    const r2 = await runAsync(['--now', '--config', f]);
    const since2 = JSON.parse(fs.readFileSync(path.join(state, 'since.json'), 'utf8'));
    const k = Object.keys(since1).find((x) => x.includes('page-error'));
    check("a runway's \"since\" doesn't start again each day", Object.keys(since1).filter((k) => /twins\.html\|stale\|.*Price \((Oslo|Rome)\)$/.test(k)).length === 2 && Object.keys(since1).includes(`${base}/puzzle-{date}.html|runway|today's is missing `), Object.keys(since1).join(' '));
    check('"since" survives a second run', r2.status === 1 && k && since1[k] === since2[k]);
    const before = fs.readFileSync(path.join(out, 'latest.md'), 'utf8');
    const p = await runAsync(['--now', '--config', f, '--only', '/fresh.html', '--no-cards']);
    const sinceP = JSON.parse(fs.readFileSync(path.join(state, 'since.json'), 'utf8'));
    check('a partial run writes partial.md and leaves latest.md and since.json alone', p.status !== 2 && fs.readFileSync(path.join(out, 'latest.md'), 'utf8') === before && /^type: page-watch-partial$/m.test(fs.readFileSync(path.join(out, 'partial.md'), 'utf8')) && JSON.stringify(sinceP) === JSON.stringify(since2));
    check('--auto after a fresh run only self-checks', /self-check: last full run/.test((await runAsync(['--auto', '--config', f])).out));
    const typo = run(['--now', '--config', f, '--only', 'nothing-matches-this']);
    check('--only that matches nothing: exit 2, report untouched', typo.status === 2 && /^status: problems$/m.test(fs.readFileSync(path.join(out, 'latest.md'), 'utf8')));
    const fail = run(['--now', '--config', f], { PAGE_WATCH_CHROMIUM: path.join(tmp, 'no-such-browser') });
    const fmd = fs.readFileSync(path.join(out, 'latest.md'), 'utf8');
    check('a crash writes status: failed and keeps the last good time', fail.status === 1 && /^status: failed$/m.test(fmd) && /The last good run was/.test(fmd));
    check('the self-check after a failed run exits 1', run(['--self-check', '--config', f]).status === 1);
    const again = await runAsync(['--auto', '--config', f]);
    check('--auto after a FAILED run does the full run again', /--auto: a full run: the last run FAILED/.test(again.out) && /^status: problems$/m.test(fs.readFileSync(path.join(out, 'latest.md'), 'utf8')), again.out);
  }
  // a page left open: the browser's own clock is moved, so half an hour takes no time. It stands still in between, so a slow machine adds nothing
  try {
    const { chromium } = await import('playwright-core'), { newestHeadlessShell } = await import('./watch.mjs');
    const own = process.env.PAGE_WATCH_CHROMIUM, b = await chromium.launch(own ? { executablePath: own } : {}).catch(() => chromium.launch({ executablePath: newestHeadlessShell() }));
    const p = await b.newPage(); await p.clock.install({ time: new Date(now) }); await p.clock.pauseAt(new Date(Date.parse(now) + 20e3)); await p.goto(`${base}/open.html`); await p.clock.runFor(200);
    const see = () => p.evaluate(() => { const e = document.getElementById('p'); return `${getComputedStyle(e).display} ${e.querySelector('small').textContent}`; });
    const s1 = await see(); await p.clock.runFor(12 * 60000); const s2 = await see(); await p.clock.runFor(20 * 60000); const s3 = await see();
    // drawn again with innerHTML, as many pages do every minute: is the old card ever on screen, in any frame?
    const flash = await p.evaluate(async (o) => { const d = document.createElement('div'); document.body.append(d); let n = 0; for (let i = 0; i < 5; i++) { d.innerHTML = `<article class="c" data-fresh="part" data-updated="${o}" data-max-age="30">Old</article>`; await Promise.resolve(); if (getComputedStyle(d.firstChild).display !== 'none') n++; } d.remove(); return n; }, old);
    check('fresh.js: an old card drawn again is hidden before the browser can paint it', flash === 0, String(flash));
    const changes = await p.evaluate(() => { window.n = 0; new MutationObserver((l) => { window.n += l.length; }).observe(document.documentElement, { childList: true, subtree: true, attributes: true }); document.getElementById('p').setAttribute('data-updated', new Date().toISOString()); });
    await p.clock.runFor(5000); const s4 = await see(), n = await p.evaluate(() => window.n);
    check('fresh.js, a page left open: the part says its age, is hidden once it is too old, and comes back with new data', /^flex updated just now$/.test(s1) && /^flex updated 12 min ago$/.test(s2) && /^none /.test(s3) && /^flex updated just now$/.test(s4), [s1, s2, s3, s4].join(' | '));
    const odd = await p.evaluate(async (o) => {
      const box = document.createElement('div'), part = (t, inner = '', id = '') => `<article id="${id}" class="c" data-fresh="part" data-updated="${t}" data-max-age="30">x <small data-fresh="age"></small>${inner}</article>`, vis = (e) => getComputedStyle(e).display !== 'none', tick = () => new Promise((r) => setTimeout(r, 0));
      document.body.append(box); box.innerHTML = part(o, '', 'a') + part(new Date(Date.now() + 864e5).toISOString(), '', 'f') + part(new Date().toISOString(), part(new Date(Date.now() - 6e5).toISOString()), 'n'); await Promise.resolve();
      const a = document.getElementById('a'), out = {}; a.style.cssText = 'display:flex'; await Promise.resolve(); out.rewritten = !vis(a);
      const c = a.cloneNode(true); c.removeAttribute('id'); box.append(c); c.setAttribute('data-updated', new Date().toISOString()); await Promise.resolve(); out.copy = vis(c);
      out.future = document.querySelector('#f small').textContent; out.nested = [...document.querySelectorAll('#n small')].map((x) => x.textContent).join();
      let writes = 0; const mo = new MutationObserver((l) => { writes += l.length; }); mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true }); document.getElementById('n').setAttribute('data-updated', new Date().toISOString()); for (let k = 0; k < 50; k++) await Promise.resolve(); out.writes = writes; mo.disconnect(); box.remove(); return out;
    }, old).catch((e) => ({ error: e.message }));
    await b.close();
    check('fresh.js: an old part stays hidden when the page rewrites its style; a copy with new data shows', odd.rewritten === true && odd.copy === true, JSON.stringify(odd));
    check('fresh.js: a time in the future is no age; a part inside a part keeps its own, with no endless loop', odd.future === 'age unknown' && /^updated just now,updated \d+ min ago$/.test(odd.nested) && odd.writes === 1, JSON.stringify(odd));
    check('fresh.js does not set itself off: a handful of changes, not a loop', n > 0 && n < 10, `${n} ${changes ?? ''}`);
  } catch (e) { check('fresh.js on a page left open', false, String(e.message).split('\n')[0]); }
  server.close();
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nselftest: ${ok} ok, ${bad.length} failed${offline ? ' (offline checks only)' : ''}`);
process.exit(bad.length ? 1 : 0);
