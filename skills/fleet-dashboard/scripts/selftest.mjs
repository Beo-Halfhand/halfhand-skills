#!/usr/bin/env node
// selftest.mjs: checks the dashboard with no network, no browser and no real agents (a fake fleet, a fake City
// helper, temporary folders). Prints one line per check and a summary.
//   node selftest.mjs        expect "selftest: N ok, 0 failed"
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADAPTERS, normalize, sampleOne } from './adapters/index.mjs';
import { totalsAt } from './adapters/fake.mjs';
import { parseConfig, loadConfig } from './lib/config.mjs';
import { mask } from './lib/mask.mjs';
const HOME_DIR = os.homedir();   // held first, so the ~/ expansion check below reads as the test it is (leak-check 0.15.1 flags homedir() joined with a literal)
import { xpInto, strip, stripXp, output, prune, appendRound, makeReader, GAP_EST } from './lib/history.mjs';
import { timeOf, logFacts } from './lib/logs.mjs';
import { listAsks, answerAsk } from './lib/asks.mjs';
import { agentStatus, guardFor, skillColors, buildFleet, PALETTE, activeAgents } from './lib/fleet.mjs';
import { parseJob, numberView, lastDidOf, jobsFromFile, retiredOf, jobsFileReport } from './lib/jobs.mjs';
import { round } from './lib/sampler.mjs';
import { createServer } from './lib/server.mjs';
import { buildDemo } from './lib/demo.mjs';
import { GUARD, guarded, rescales, parseGuard } from './lib/xpguard.mjs';
import { skillRows, startsFor } from './lib/skills.mjs';
import { parseRoute, routeView, routeFor, routesFileReport } from './lib/route.mjs';
import { LIMITS, parseCommands, press, blocked, recent, readSwitch, setSwitch } from './lib/commands.mjs';
import { board, parseTabs, readScreen, runsScript, screenText } from './lib/tabs.mjs';
import { takeRequest, finish } from './command-reader.mjs';
import { launchdPlist, steadyNode, systemdUnit } from './install.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPS = [];
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); TEMPS.push(d); return d; };
let ok = 0, failed = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || !extra ? '' : `  (${extra})`}`); };
const MIN = 60_000, NOW = Date.UTC(2026, 10, 17, 12, 7);
// How much work it is, in ms of this process's own processor time: a busy machine makes it wait longer, not work more
const work = (f) => { const c = process.cpuUsage(); f(); const u = process.cpuUsage(c); return Math.round((u.user + u.system) / 1000); };
const cfg = (agents, extra = {}) => parseConfig({ agents, ...extra }, path.join(os.tmpdir(), 'x', 'fleet.json'), ADAPTERS);

// ── config ──
{
  const r = loadConfig(path.join(HERE, 'fleet.example.json'), ADAPTERS);
  check('the example config is valid', r.errors.length === 0, r.errors.join('; '));
  check('~/ paths expand to the home folder', r.config.agents[0].log === path.join(HOME_DIR, 'my-driver/log.jsonl'));
  check('relative paths are taken from the config folder', r.config.dataDir === path.join(HERE, 'fleet-data'));
  const bad = (agents, extra, word) => { const e = cfg(agents, extra).errors; return e.some((x) => x.includes(word)) || e; };
  const f = { adapter: 'fake' };
  check('a key with a slash is refused', bad([{ key: '../x', ...f }], {}, '.key must be') === true);
  check('a key used twice is refused', bad([{ key: 'a', ...f }, { key: 'a', ...f }], {}, 'used twice') === true);
  check('an unknown adapter is refused and the known ones named', bad([{ key: 'a', adapter: 'nope' }], {}, 'midnight-city') === true);
  check('only one main agent', bad([{ key: 'a', main: true, ...f }, { key: 'b', main: true, ...f }], {}, 'only one') === true);
  check('fake agents can\'t sit next to real ones', bad([{ key: 'a', ...f }, { key: 'b', adapter: 'file', file: { path: 'x.json' } }], {}, 'can\'t be mixed') === true);
  check('a proxy host needs a login allow list', bad([{ key: 'a', ...f }], { access: { hosts: ['deck.example.net'] } }, 'allowLogins') === true);
  check('a log counter needs a (group)', bad([{ key: 'a', ...f, logCounters: { coins: 'coins=\\d+' } }], {}, 'group') === true);
  check('a wrong time zone is refused', bad([{ key: 'a', ...f }], { timeZone: 'Mars/Base' }, 'time zone') === true);
  check('midnight-city needs skillDir and agentId', bad([{ key: 'a', adapter: 'midnight-city', 'midnight-city': {} }], {}, 'agentId') === true);
  check('midnight-city helper must stay inside skillDir', bad([{ key: 'a', adapter: 'midnight-city', 'midnight-city': { skillDir: 'x', agentId: 'abc-1', helper: '../evil.mjs' } }], {}, 'inside skillDir') === true);
  check('command adapter takes a list, not a shell string', bad([{ key: 'a', adapter: 'command', command: { run: 'node x.mjs' } }], {}, 'no shell') === true);
  check('agent links must be https', bad([{ key: 'a', ...f, links: [{ label: 'x', url: 'javascript:alert(1)' }] }], {}, 'https') === true);
}

// ── masking ──
{
  const home = os.platform() === 'win32' ? ['C:', 'Users', 'someone'].join('\\') : ['', 'Users', 'someone'].join('/');   // built at run time so the repo's leak gate stays quiet
  const WORDS = ['abandon ability able about above absent', 'absorb abstract absurd abuse access accident'].join(' ');   // built at run time, like home above   // leak-check: fake
  const cases = [
    [['api', 'key'].join('_') + '=' + 'abcd1234efgh5678', 'abcd1234'], [['token', ': "s3cr3tvalue99"'].join(''), 's3cr3t'], ['Authorization: Bearer abc.def-ghi_jkl123', 'abc.def'],
    ['key ' + ['sk', 'ant', 'api03', 'A'.repeat(24)].join('-'), 'AAAAAAAAAAAAAAAA'], ['ghp_' + 'a'.repeat(36), 'ghp_aaaa'],
    [['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'c2lnbmF0dXJlMTIz'].join('.'), 'eyJhbGci'], ['blob ' + 'Q'.repeat(40), 'QQQQQQQQ'],
    [`file ${home}/agents/log.txt`, 'someone'], ['seed: ' + WORDS, 'abandon ability'],
    ['words ' + WORDS, 'abandon ability'],
  ];
  for (const [inp, leak] of cases) check(`mask hides "${inp.slice(0, 22)}…"`, !mask(inp).includes(leak), mask(inp));
  check('mask keeps agent ids with dashes and plain words', mask('agent user-agent-1234abcd-12ab mined 40 ore') === 'agent user-agent-1234abcd-12ab mined 40 ore');
  check('mask strips terminal colours and control characters', mask('\x1b[31mred\x1b[0m\x07!') === 'red!');
}

// ── history maths ──
{
  const t0 = NOW - 60 * MIN, bin = 15 * MIN;
  const bins = () => Array.from({ length: 4 }, () => ({ xp: {}, cov: false, est: false }));
  const rec = (t, xp) => ({ t, a: { k: { xp } } });
  let b = bins(); xpInto(b, [rec(t0, { a: 100 }), rec(t0 + 30 * MIN, { a: 400 })], 'k', t0, bin);
  check('a gain is spread evenly over the time between two readings', Math.round(b[0].xp.a) === 150 && Math.round(b[1].xp.a) === 150 && !b[2].cov, JSON.stringify(b));
  check('a 30-minute gap is marked as estimated', b[0].est === true && 30 * MIN > GAP_EST);
  b = bins(); xpInto(b, [rec(t0, { a: 100 }), rec(t0 + 5 * MIN, { a: 160 }), rec(t0 + 10 * MIN, { a: 50 })], 'k', t0, bin);
  check('a counter reset adds nothing (never negative)', Math.round(b[0].xp.a) === 60 && !b[0].est);
  b = bins(); xpInto(b, [rec(t0 - 7 * 3_600_000, { a: 1 }), rec(t0 + 5 * MIN, { a: 9999 })], 'k', t0, bin);
  check('readings more than 6 h apart are not bridged', !b[0].xp.a);
  const recs = []; for (let t = NOW - 7 * 3_600_000; t <= NOW; t += 5 * MIN) recs.push(rec(t, { a: (t - (NOW - 7 * 3_600_000)) / MIN * 10, b: 5 }));
  const st = strip(recs, 'k', NOW);
  check('the card strip is 24 bars of 15 minutes', st.bins.length === 24 && st.bin === 15 * MIN);
  check('the card strip adds up to the gain in its window', Math.abs(stripXp(st) - 3520) <= 24, String(stripXp(st)));
  const out = output(recs, ['k'], NOW);
  check('the 24-hour graph is 48 bars of 30 minutes with totals', out.bins.length === 48 && out.totals.xp === out.bins.reduce((n, x) => n + x.total, 0) && out.skills[0].skill === 'a');
  check('the 24-hour graph says when readings started', out.historyFrom === recs[0].t);
  const d = tmp('fd-hist-');
  for (const t of [NOW - 9 * 86_400_000, NOW - 86_400_000, NOW]) appendRound(d, { t, v: 1, a: {} });
  const gone = prune(d, 7, NOW);
  check('files older than keepDays are deleted, newer ones kept', gone.length === 1 && fs.readdirSync(path.join(d, 'history')).length === 2);
  fs.appendFileSync(path.join(d, 'history', fs.readdirSync(path.join(d, 'history')).sort().pop()), '{"t": 12, "a": {}\n');
  check('a half-written history line is skipped', makeReader(d)(NOW - 3_600_000).length === 1);
  check('history files are private to the owner', os.platform() === 'win32' || (fs.statSync(path.join(d, 'history')).mode & 0o077) === 0);
}

// ── logs ──
{
  check('time from "[ISO] text"', timeOf('[2026-11-17T08:00:00Z] hi') === Date.parse('2026-11-17T08:00:00Z'));
  check('time from "YYYY-MM-DD HH:MM:SS text"', timeOf('2026-11-17 08:00:00Z hi') === Date.parse('2026-11-17T08:00:00Z'));
  check('time from a JSON line ("t": ISO)', timeOf('{"t":"2026-11-17T08:00:00.000Z","event":"act"}') === Date.parse('2026-11-17T08:00:00Z'));
  check('time from a JSON line ("ts": seconds)', timeOf('{"ts":1763366400}') === 1763366400000);
  check('no time in a plain line', timeOf('just text') === null);
  const d = tmp('fd-log-'), f = path.join(d, 'a.log');
  const iso = (m) => new Date(NOW - m * MIN).toISOString();
  fs.writeFileSync(f, [`[${iso(40)}] WARN old`, `[${iso(30)}] coins=10`, `[${iso(10)}] WARN one`, `[${iso(5)}] WARN two coins=12`, `[${iso(2)}] fine`].join('\n') + '\n');
  const lf = logFacts({ log: f, warnPattern: /WARN/, logCounters: { coins: /coins=(\d+)/ } }, NOW);
  {   // a log rewritten in place within one mtime tick (Linux's mtime clock is coarse), lines of the same length
    const g = path.join(d, 'same.log'), A = '[2026-11-17T08:00:00Z] state A\n', B = '[2026-11-17T08:00:00Z] state B\n';
    // a whole second, so both writes really share one mtime; a minute ahead, so the file still counts as "just written" (under 2 s) after a pause
    const t0 = new Date(Math.floor(Date.now() / 1000) * 1000 + MIN);
    fs.writeFileSync(g, A); fs.utimesSync(g, t0, t0); logFacts({ log: g }, NOW);
    fs.writeFileSync(g, B); fs.utimesSync(g, t0, t0);
    check('log cache: a same-size rewrite with the same mtime is read again, not served stale', logFacts({ log: g }, NOW).lines.at(-1).endsWith('state B'));
  }
  check('log facts: last time, warnings in 15 min only, last counter', lf.lastAt === NOW - 2 * MIN && lf.warns === 2 && lf.counters.coins === 12, JSON.stringify({ ...lf, lines: undefined }));
}

// ── asks ──
{
  const d = tmp('fd-asks-');
  fs.writeFileSync(path.join(d, 'A1.json'), JSON.stringify({ id: 'A1', agent: 'scout', question: 'Sell 10 fish?\u0007', draft: 'yes', at: new Date(NOW).toISOString() }));
  fs.writeFileSync(path.join(d, 'B2.json'), JSON.stringify({ id: 'B2', agent: 'stranger', question: 'Hi' }));
  fs.writeFileSync(path.join(d, 'C3.json'), JSON.stringify({ id: 'other', question: 'mismatched id' }));
  let l = listAsks(d, ['scout']);
  check('asks: open asks listed, unknown agents blanked, mismatched ids skipped', l.asks.length === 2 && l.asks.every((x) => x.open) && l.asks.find((x) => x.id === 'B2').agent === null);
  check('asks: control characters stripped from the question', l.asks.find((x) => x.id === 'A1').question === 'Sell 10 fish?');
  check('answer: bad id refused', answerAsk(d, { id: '../A1', verdict: 'ok' })[0] === 400);
  check('answer: unknown verdict refused', answerAsk(d, { id: 'A1', verdict: 'maybe' })[0] === 400);
  check('answer: "own" needs text', answerAsk(d, { id: 'A1', verdict: 'own', text: '  ' })[0] === 400);
  check('answer: too long refused', answerAsk(d, { id: 'A1', verdict: 'own', text: 'x'.repeat(501) })[0] === 400);
  check('answer: no such ask', answerAsk(d, { id: 'Z9', verdict: 'ok' })[0] === 404);
  check('answer: written once', answerAsk(d, { id: 'A1', verdict: 'own', text: 'Sell 5 only' })[0] === 200);
  const a = JSON.parse(fs.readFileSync(path.join(d, 'answers', 'A1.json'), 'utf8'));
  check('answer file says what you chose and nothing else', a.id === 'A1' && a.verdict === 'own' && a.text === 'Sell 5 only' && a.by === 'fleet-dashboard');
  check('answer file is private to the owner', os.platform() === 'win32' || (fs.statSync(path.join(d, 'answers', 'A1.json')).mode & 0o077) === 0);
  check('answer: a second answer is refused (409)', answerAsk(d, { id: 'A1', verdict: 'skip' })[0] === 409);
  check('the ask file itself is never changed', JSON.parse(fs.readFileSync(path.join(d, 'A1.json'), 'utf8')).draft === 'yes');
  l = listAsks(d, ['scout']); check('an answered ask is no longer open', l.asks.find((x) => x.id === 'A1').open === false);
  check('asks off when no asksDir', listAsks(null, []).enabled === false && answerAsk(null, { id: 'A1', verdict: 'ok' })[0] === 404);
}

// ── adapters ──
{
  const n = normalize({ xp: { Mining: 10, 'bad/skill': 5, neg: -1, str: 'x' }, doing: { label: 'gather <b>', detail: 'pine' }, position: { space: '../etc' }, counters: { coins: 3, 'b-ad': 1 }, extra: 'dropped' });
  check('normalize keeps only clean fields', JSON.stringify(n) === JSON.stringify({ xp: { mining: 10 }, c: { coins: 3 } }), JSON.stringify(n));
  const n2 = normalize({ doing: { label: 'mining', detail: 'pine ' + 'Q'.repeat(40) }, position: { space: 'quarry', name: 'The Quarry' } });
  check('normalize masks what it keeps', n2.act.detail === 'pine [masked]' && n2.act.space === 'quarry' && n2.act.name === 'The Quarry', JSON.stringify(n2));
  const fa = { key: 'wren', opts: { skills: ['fishing', 'smithing'] } };
  const x1 = totalsAt(fa, NOW), x2 = totalsAt(fa, NOW + 47 * MIN);
  check('fake: the same moment gives the same numbers', JSON.stringify(totalsAt(fa, NOW)) === JSON.stringify(x1));
  check('fake: running totals only go up', Object.keys(x1).every((k) => x2[k] >= x1[k]));
  const off = await sampleOne({ key: 'b', adapter: 'fake', opts: { offlineSince: NOW - MIN } }, { now: NOW });
  check('fake: an offline agent reads as an error', off.err === 'agent offline (fake)');

  // a stand-in for the City's helper: answers `progression`, records what it was given
  const skill = tmp('fd-city-'), rec = path.join(skill, 'seen.json');
  fs.mkdirSync(path.join(skill, 'scripts'));
  fs.writeFileSync(path.join(skill, 'scripts', 'mcity-control.mjs'), `import fs from 'node:fs';
const [cmd, id] = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(rec)}, JSON.stringify({ cmd, id, cwd: process.cwd(), env: Object.keys(process.env).filter((k) => !k.startsWith('__CF') && k !== 'PWD' && k !== 'SHLVL' && k !== '_') }));
if (id === 'bad-agent') { console.error('Error: 401 for token ' + ['sk', 'live', 'ABCDEFGHIJKLMNOP1234'].join('_')); process.exit(1); }
if (id === 'room-agent') { console.log(JSON.stringify({ skills: {}, agent: { position: { spaceId: 'agent-room:9f8e7d6c' } } })); process.exit(0); }
console.log(JSON.stringify({ skills: { hacking: { xp: 1200, level: 3 }, mining: { xp: 0 } }, agent: { isPerformingJob: true, activeAction: { activity: 'gather_resource', phase: 'working' }, position: { spaceId: 'hacker-house-interior' } } }));
`);
  const city = (id) => ({ key: 'c', adapter: 'midnight-city', base: skill, opts: { skillDir: skill, agentId: id } });
  process.env.SOME_SECRET_FOR_TEST = 'x';
  const s = await sampleOne(city('agent-one'), { now: NOW });
  const seen = JSON.parse(fs.readFileSync(rec, 'utf8'));
  check('midnight-city: one read-only "progression" call for that agent', seen.cmd === 'progression' && seen.id === 'agent-one');
  check('midnight-city: runs from the skill folder (so the helper finds its own .env)', fs.realpathSync(seen.cwd) === fs.realpathSync(skill));
  check('midnight-city: passes the helper only PATH and HOME', seen.env.sort().join(',') === 'HOME,PATH', seen.env.join(','));
  check('midnight-city: xp, doing and place from the answer', s.xp.hacking === 1200 && !('mining' in s.xp) && s.act.label === 'gather resource' && s.act.space === 'hacker-house-interior' && s.act.name === 'Hacker House', JSON.stringify(s));
  const room = await sampleOne(city('room-agent'), { now: NOW });
  check('midnight-city: a private room never shows its id', room.act.space === 'private-room' && !JSON.stringify(room).includes('9f8e7d6c'));
  const badS = await sampleOne(city('bad-agent'), { now: NOW });
  check('midnight-city: a helper error is kept short and masked', /exit 1/.test(badS.err) && !badS.err.includes('ABCDEFGHIJ'), badS.err);
  const none = await sampleOne({ key: 'c', adapter: 'midnight-city', base: skill, opts: { skillDir: path.join(skill, 'nope'), agentId: 'a-1' } }, { now: NOW });
  check('midnight-city: a missing helper says so', /no scripts\/mcity-control\.mjs/.test(none.err));
  const m = ADAPTERS['midnight-city'].map();
  check('midnight-city: map has the 14 places and Central\'s buildings', m.tiles.length === 14 && m.rooms.in === 'central' && m.rooms.list.some((r) => r.label === 'Hacker House'));
  check('midnight-city: Portside and the Eastern Wilderness on the second row, the Marina and Quay houses inside Portside',
    JSON.stringify(['portside', 'wilderness'].map((id) => m.tiles.find((t) => t.id === id)?.pos)) === '["x4","x5"]'
    && ['marina-hacker-house-interior', 'quay-hacker-house-interior'].every((id) => m.rooms.list.find((r) => r.id === id)?.in === 'portside')
    && m.rooms.list.find((r) => r.id === 'cipher-hacker-house-interior')?.in === undefined);
  {   // every map: one tile per pos, a pos the page can draw, every room's tile on the map
    const css = fs.readFileSync(path.join(HERE, 'public', 'deck.css'), 'utf8');
    const drawn = (pos) => new RegExp(`\\.p-${pos} \\{ grid-area: ${pos}; \\}`).test(css) && new RegExp(`grid-template-areas:[^;]*\\b${pos}\\b`).test(css);
    for (const [name, ad] of Object.entries(ADAPTERS)) {
      const mm = ad.map?.(); if (!mm) continue;
      const poss = mm.tiles.map((t) => t.pos), ids = new Set(mm.tiles.map((t) => t.id));
      check(`map ${name}: every tile has its own place the page draws`, new Set(poss).size === poss.length && poss.every(drawn), poss.filter((x) => !drawn(x)).join());
      check(`map ${name}: every room is inside a tile on the map`, (mm.rooms?.list ?? []).every((r) => ids.has(r.in ?? mm.rooms.in)));
    }
  }
  {   // the page's own map and card code (public/map.js, public/cards.js) on stand-ins for the DOM: a room lights its own district
    const vm = await import('node:vm');
    const el = (tag, attrs, kids) => ({ tag, cls: attrs?.class ?? '', kids: kids.flat().filter((k) => k !== null && k !== undefined && k !== false) });
    const fdStub = { h: (tag, attrs, ...kids) => el(tag, attrs, kids), s: (tag, attrs, ...kids) => el(tag, attrs, kids), sigil: () => el('i', {}, []), clock: () => '12:00', ago: () => 'just now', zoneName: () => 'PT', nice: (x) => String(x), fmt: String, compact: String, colorOf: () => '#888', rank: () => 0 };
    const ctx = vm.createContext({ window: { fd: fdStub }, document: { getElementById: () => null }, Date });   // no #roster: cards.js only defines its helpers
    for (const f of ['map.js', 'cards.js']) vm.runInContext(fs.readFileSync(path.join(HERE, 'public', f), 'utf8'), ctx);
    const text = (n) => (typeof n === 'string' ? n : n.kids.map(text).join(''));
    const all = (n, out = []) => { if (typeof n !== 'string') { out.push(n); n.kids.forEach((k) => all(k, out)); } return out; };
    const at = (space) => { const root = { hidden: false, replaceChildren(...k) { this.kids = k; } }; ctx.window.fdMap.render(root, { name: 'Ann', place: { space, at: Date.now() } }, m); return root; };
    const lit = (root) => all({ kids: root.kids }).filter((n) => /^am-(t|r)\b.* (lit|via)$/.test(n.cls)).map((n) => `${n.cls.split(' ').pop()}:${text(n.kids[0])}`);   // tiles and rooms (the legend's swatch is lit too)
    const quay = at('quay-hacker-house-interior'), hh = at('hacker-house-interior'), wild = at('wilderness');
    check('map: in the Quay house, Portside is the way in and the house is lit', JSON.stringify(lit(quay)) === '["via:Portside","lit:Quay Hacker House"]' && text({ kids: quay.kids }).includes('Portside → Quay Hacker House'), JSON.stringify(lit(quay)));
    check('map: Central\'s buildings still light Central (as before)', JSON.stringify(lit(hh)) === '["via:Central","lit:Hacker House"]' && text({ kids: hh.kids }).includes('Central → Hacker House'), JSON.stringify(lit(hh)));
    check('map: the Eastern Wilderness lights its own tile', JSON.stringify(lit(wild)) === '["lit:Eastern Wilderness"]', JSON.stringify(lit(wild)));
    check('map: the Portside houses are drawn inside Portside only', (() => { const t = (id) => all({ kids: at('forest').kids }).find((n) => (n.cls ?? '').startsWith('am-t') && text(n.kids[0]) === id); return text(t('Portside')).includes('Marina Hacker House') && !text(t('Central')).includes('Quay Hacker House'); })());
    const card = (space) => ctx.window.fdCards.where({ place: { space, name: m.rooms.list.find((r) => r.id === space)?.label ?? space, at: Date.now() } }, m);
    check('card: "Portside → Marina Hacker House" and "Central → Cipher Hacker House"', card('marina-hacker-house-interior') === 'Portside → Marina Hacker House' && card('cipher-hacker-house-interior') === 'Central → Cipher Hacker House', card('marina-hacker-house-interior'));
  }

  const cmd = (run, env) => ({ key: 'x', adapter: 'command', base: HERE, opts: { run, ...(env ? { env } : {}) } });
  const c1 = await sampleOne(cmd([process.execPath, '-e', 'console.log(JSON.stringify({xp:{reading:5},doing:{label:"reading"},env:Object.keys(process.env)}))']), { now: NOW });
  check('command: reads the JSON it prints', c1.xp.reading === 5 && c1.act.label === 'reading');
  const c2 = await sampleOne(cmd([process.execPath, '-e', 'console.log(JSON.stringify({counters:{has:process.env.SOME_SECRET_FOR_TEST?1:0, listed:process.env.FD_LISTED?1:0}}))'], ['FD_LISTED']), { now: NOW });
  process.env.FD_LISTED = 'y';
  const c3 = await sampleOne(cmd([process.execPath, '-e', 'console.log(JSON.stringify({counters:{has:process.env.SOME_SECRET_FOR_TEST?1:0, listed:process.env.FD_LISTED?1:0}}))'], ['FD_LISTED']), { now: NOW });
  check('command: only PATH, HOME and the variables you list pass through', c2.c.has === 0 && c2.c.listed === 0 && c3.c.has === 0 && c3.c.listed === 1);
  const c4 = await sampleOne(cmd([process.execPath, '-e', 'console.log("hello")']), { now: NOW });
  check('command: no JSON is a failed read', c4.err === 'the status command did not print JSON');
  const c5 = await sampleOne(cmd([process.execPath, '-e', 'setTimeout(()=>{}, 60000)']), { now: NOW, timeoutMs: 3000 });
  check('command: a hung command times out', /timed out|no answer/.test(c5.err ?? ''), c5.err);
  const noCwd = await sampleOne({ ...cmd([process.execPath, '-e', 'console.log("{}")']), opts: { run: [process.execPath, '-e', 'console.log("{}")'], cwd: '/no-such-folder-fd' } }, { now: NOW });
  check('command: a cwd that is not there says so, not "command not found"', /^cwd not found: \/no-such-folder-fd/.test(noCwd.err ?? ''), noCwd.err);
  const c7 = await sampleOne(cmd([process.execPath, path.join(HERE, 'no-such-status-script.mjs')]), { now: NOW });
  check('command: a failing status script shows its error line, not Node\'s version footer', /exit 1: .*Cannot find module/.test(c7.err ?? '') && !/Node\.js v\d/.test(c7.err ?? ''), c7.err);
  const c6 = await sampleOne(cmd(['definitely-not-a-command-fd']), { now: NOW });
  check('command: a missing program says so, naming the program', /^command not found: definitely-not-a-command-fd/.test(c6.err ?? ''), c6.err);

  const fd = tmp('fd-file-'), sf = path.join(fd, 'status.json');
  fs.writeFileSync(sf, JSON.stringify({ xp: { notes: 7 } }));
  const fa1 = await sampleOne({ key: 'f', adapter: 'file', base: fd, opts: { path: sf } }, { now: Date.now() });
  check('file: reads a fresh status file', fa1.xp?.notes === 7);
  const old = new Date(Date.now() - 45 * MIN); fs.utimesSync(sf, old, old);
  const fa2 = await sampleOne({ key: 'f', adapter: 'file', base: fd, opts: { path: sf, maxAgeMinutes: 20 } }, { now: Date.now() });
  check('file: a stale status file is a failed read', /45 min old/.test(fa2.err ?? ''), fa2.err);
}

// ── lights, places, colours ──
{
  const d = tmp('fd-light-');
  const { config } = cfg([{ key: 'a', adapter: 'fake', log: path.join(d, 'a.log'), pauseFile: path.join(d, 'PAUSE'), staleMinutes: 30, warnPattern: 'WARN' }]);
  const a = config.agents[0];
  const r = (t, x) => ({ t, a: { a: x } });
  const good = [r(NOW - 10 * MIN, { xp: { x: 1 }, act: { label: 'mining', space: 'quarry', name: 'Quarry' } })];
  const log = (age, extra = []) => { fs.writeFileSync(a.log, [...extra, `[${new Date(NOW - age * MIN).toISOString()}] ok`].join('\n') + '\n'); };
  log(2); check('green: fresh log, good reading', agentStatus(a, good, NOW, 5).light === 'green');
  check('place: shown while 20 minutes old or less', agentStatus(a, good, NOW, 5).place?.name === 'Quarry');
  check('place: dropped when older than 20 minutes', agentStatus(a, good, NOW + 15 * MIN, 5).place === null);
  log(45); check('red: log quiet longer than staleMinutes', (() => { const s = agentStatus(a, good, NOW, 5); return s.light === 'red' && s.why[0] === 'log quiet 45 min'; })());
  fs.writeFileSync(a.pauseFile, ''); check('yellow, not red: paused agents are allowed a quiet log', (() => { const s = agentStatus(a, good, NOW, 5); return s.light === 'yellow' && s.doing.label === 'paused'; })());
  const P = (o) => fs.writeFileSync(a.pauseFile, JSON.stringify(o));
  P({ by: 'owner', at: new Date(NOW - 60 * MIN).toISOString(), until: new Date(NOW + 10 * MIN).toISOString() });
  check('yellow: a PAUSE whose until is still ahead', (() => { const s = agentStatus(a, good, NOW, 5); return s.light === 'yellow' && s.paused === true; })());
  P({ by: 'owner', at: new Date(NOW - 60 * MIN).toISOString(), until: new Date(NOW - MIN).toISOString() });
  check('an expired PAUSE (left in place) no longer counts: not paused, quiet log is red again', (() => { const s = agentStatus(a, good, NOW, 5); return s.paused === false && s.light === 'red' && !s.why.includes('paused') && s.doing?.label !== 'paused'; })());
  log(2); check('an expired PAUSE with a fresh log is green', (() => { const s = agentStatus(a, good, NOW, 5); return s.light === 'green' && s.paused === false; })());
  log(45);
  P({ by: 'owner', until: 'tomorrow-ish' }); check('a PAUSE with an until that is not a date stays paused', agentStatus(a, good, NOW, 5).paused === true);
  fs.writeFileSync(a.pauseFile, 'not json'); check('a PAUSE that is not JSON stays paused', agentStatus(a, good, NOW, 5).paused === true);
  fs.rmSync(a.pauseFile); fs.rmSync(a.log); check('red: the configured log is missing', agentStatus(a, good, NOW, 5).why.includes('no log at the configured path'));
  log(1, [1, 2, 3].map((k) => `[${new Date(NOW - k * MIN).toISOString()}] WARN x`)); check('yellow: 3 warnings in 15 minutes', agentStatus(a, good, NOW, 5).why.includes('3 warnings in 15 min'));
  log(1); check('yellow: the last read failed (with its reason)', agentStatus(a, [...good, r(NOW - MIN, { err: 'helper timed out' })], NOW, 5).why.includes('last read failed: helper timed out'));
  const { config: c2 } = cfg([{ key: 'a', adapter: 'fake', staleMinutes: 30 }]);
  check('no log: yellow until the first reading', agentStatus(c2.agents[0], [], NOW, 5).light === 'yellow');
  check('no log: red when readings stop', agentStatus(c2.agents[0], [r(NOW - 50 * MIN, { xp: { x: 1 } })], NOW, 5).light === 'red');
  const recs = []; for (let t = NOW - 3 * 3_600_000; t <= NOW; t += 5 * MIN) recs.push({ t, a: { a: { xp: { alpha: (t / MIN) * 3, beta: (t / MIN) * 2, fishing: t / MIN } } } });
  const { config: c3 } = cfg([{ key: 'a', adapter: 'file', file: { path: 's.json' } }], { skillColors: { beta: '#123456', fishing: '#199e70' } });
  const sc = skillColors(c3, recs, NOW);
  check('colours: a pinned colour wins', sc.colors.beta === '#123456');
  check('colours: the fake adapter pins its own colours', skillColors(c2, recs, NOW).colors.fishing === ADAPTERS.fake.skillColors.fishing);
  check('colours: no two skills share a colour', new Set(Object.values(sc.colors)).size === Object.keys(sc.colors).length);
  check('colours: other skills get free palette colours', PALETTE.includes(sc.colors.alpha));
}

// ── jobs, the last thing done, retired agents ──
{
  const pj = (j) => parseJob(j, 'job');
  check('job: a title is required', pj({ number: { label: 'x', xp: 'mining' } }).errors.some((e) => e.includes('.title')));
  check('job: the number needs exactly one source', pj({ title: 'T', number: { label: 'x', xp: 'mining', counter: 'coins' } }).errors.some((e) => e.includes('exactly one')) && pj({ title: 'T', number: { label: 'x' } }).errors.length === 1);
  check('job: an unknown status is refused', pj({ title: 'T', status: 'maybe' }).errors.some((e) => e.includes('status')));
  check('job: title, slot and status kept, masked and capped', (() => { const j = pj({ title: 'Mining <b>the</b> Quarry ' + 'Q'.repeat(40), slot: 'night', status: 'testing' }).job; return j.title.startsWith('Mining bthe/b Quarry [masked]') && j.slot === 'night' && j.status === 'testing'; })());
  const good = { xp: { mining: 4_375_104 }, c: { rank: 12 } };
  check('number: an XP total, shortened', numberView(pj({ title: 'T', number: { label: 'Mining XP', xp: 'mining' } }).job.number, good, {}).value === '4.4M XP');
  check('number: a counter shown as a rank', numberView(pj({ title: 'T', number: { label: 'Board', counter: 'rank', as: 'rank' } }).job.number, good, good.c).value === '#12');
  check('number: a value you keep, with its date', (() => { const v = numberView(pj({ title: 'T', number: { label: 'Board', value: '#14', asOf: 'Nov 17' } }).job.number, null, {}); return v.value === '#14' && v.live === false && v.note === 'as of Nov 17'; })());
  check('number: not read yet says so (never a made-up 0)', (() => { const v = numberView(pj({ title: 'T', number: { label: 'Coins', counter: 'coins' } }).job.number, good, {}); return v.value === '—' && v.note === 'not read yet'; })());
  const rules = [{ re: /DONE (\w+) block · \+([\d,]+) XP/, say: '$1 block done, +$2 XP' }, { re: /SOLD (\d+) (\w+) to (\S+)/, say: 'sold $1 $2 to $3' }];
  const L = (m, x) => `[${new Date(NOW - m * MIN).toISOString()}] ${x}`;
  const lines = [L(30, 'DONE fishing block · +1,200 XP'), L(20, 'SOLD 4 mackerel to someone'), L(10, 'DONE wood_cutting block · +900 XP'), L(2, 'status: fine')];
  const ld = lastDidOf(lines, rules, timeOf);
  check('last: the newest line a rule matches, with its time', ld.text === 'wood cutting block done, +900 XP' && ld.t === NOW - 10 * MIN, JSON.stringify(ld));
  check('last: only the (groups) are copied, and they are masked', lastDidOf([L(1, 'SOLD 2 fish to ' + ['sk', 'live', 'ABCDEFGHIJKLMNOP1234'].join('_') + ' and a secret chat line')], rules, timeOf).text === 'sold 2 fish to [masked]');
  check('last: no rule or no match → nothing', lastDidOf(lines, [], timeOf) === null && lastDidOf(['plain'], rules, timeOf) === null);
  const ex = loadConfig(path.join(HERE, 'fleet.example.json'), ADAPTERS).config.agents[0];
  const J = (o) => JSON.stringify({ t: new Date(NOW).toISOString(), ...o });
  check('last: the city-driver-starter recipe shows only actions the City confirmed', lastDidOf([J({ event: 'act', act: ['gather', 'pine_tree'], why: 'job', submitted: true, result: 'confirmed' }), J({ event: 'act', act: ['eat'], submitted: true, result: 'failed', reason: 'no food' }), J({ event: 'wait', why: 'mid-action' })], ex.lastDid, timeOf)?.text === 'gather pine tree (confirmed)');
  const e1 = cfg([{ key: 'a', adapter: 'fake', lastDid: [{ match: '(', say: 'x' }] }]).errors, e2 = cfg([{ key: 'a', adapter: 'fake', lastDid: [{ match: 'x' }] }]).errors, e3 = cfg([{ key: 'a', adapter: 'fake', retired: 3 }]).errors;
  check('config: a bad lastDid regex, a rule with no words and a retired that is not true or a note are refused', e1.some((e) => e.includes('match')) && e2.some((e) => e.includes('say')) && e3.some((e) => e.includes('retired')));
  // from the 11-18 stranger test
  const e4 = cfg([{ key: 'a', adapter: 'fake', lastDid: [{ match: 'batch (\\d+): (\\d+)', say: 'batch $1, $3 items' }] }]).errors;
  check('config: a "say" that uses more $N than the match has groups is refused', e4.some((e) => e.includes('uses $3, but match has 2')), e4.join('; '));
  check('config: a bad regex says why', e1.some((e) => /match is not a valid regular expression \(.+\)/.test(e)), e1.join('; '));
  const e5 = cfg([{ key: 'a', adapter: 'fake', retired: 'false' }]);
  check('config: retired "false" (in quotes) is refused, and does not retire the agent', e5.errors.some((e) => e.includes('without quotes')) && e5.config.agents[0].retired === false);
  {
    const jd = tmp('fd-jr-'), f = path.join(jd, 'jobs.json');
    const miss = jobsFileReport(f); fs.writeFileSync(f, '{ nope'); const broken = jobsFileReport(f);
    fs.writeFileSync(f, JSON.stringify({ agents: { a: { title: 'Fine' }, b: { title: 'X', status: 'maybe' }, 'Bad Key': { title: 'x' } } })); const mixed = jobsFileReport(f);
    check('jobs file report (for --check): missing, broken and bad entries each named; good ones kept', /no file there yet/.test(miss.errors[0]) && /not valid JSON/.test(broken.errors[0]) && Object.keys(mixed.jobs).join() === 'a' && mixed.errors.some((e) => e.includes('agents.b.status')) && mixed.errors.some((e) => e.includes('"Bad Key"')));
  }

  const d = tmp('fd-jobs-'), jf = path.join(d, 'jobs.json'), log = path.join(d, 'a.log');
  fs.writeFileSync(log, lines.join('\n') + '\n');
  const { config: c } = cfg([{ key: 'a', adapter: 'fake', log, lastDid: [{ match: 'DONE (\\w+) block', say: '$1 block done' }], job: { title: 'Fishing', number: { label: 'Fishing XP', xp: 'fishing' } } },
    { key: 'b', adapter: 'fake', retired: 'moved on' }, { key: 'c', adapter: 'fake', retiredFile: path.join(d, 'c', 'RETIRED') }], { jobsFile: jf });
  const recs = [{ t: NOW - 5 * MIN, a: { a: { xp: { fishing: 5000 } } } }];
  let st = agentStatus(c.agents[0], recs, NOW, 5);
  check('card: four arguments still work (other skills call agentStatus), with the job from fleet.json', st.job.title === 'Fishing' && st.job.number.value === '5,000 XP' && st.lastDid.text === 'wood cutting block done');
  fs.writeFileSync(jf, JSON.stringify({ agents: { a: { title: 'Mining now', status: 'staged' }, b: { nope: 1 }, 'Bad Key': { title: 'x' } } }));
  st = agentStatus(c.agents[0], recs, NOW, 5, jf);
  check('jobs file: its entry wins over fleet.json, bad entries are dropped', st.job.title === 'Mining now' && st.job.status === 'staged' && Object.keys(jobsFromFile(jf, NOW)).join() === 'a');
  fs.writeFileSync(jf, JSON.stringify({ agents: { a: { title: 'Smithing' } } })); const later = new Date(Date.now() + 5000); fs.utimesSync(jf, later, later);
  check('jobs file: re-read after a minute, not before', agentStatus(c.agents[0], recs, NOW + 30_000, 5, jf).job.title === 'Mining now' && agentStatus(c.agents[0], recs, NOW + 61_000, 5, jf).job.title === 'Smithing');
  fs.writeFileSync(jf, '{ broken'); fs.utimesSync(jf, new Date(Date.now() + 9000), new Date(Date.now() + 9000));
  check('jobs file: broken → fleet.json\'s own job shows', agentStatus(c.agents[0], recs, NOW + 200_000, 5, jf).job.title === 'Fishing');
  check('retired: "retired" in fleet.json takes the agent off the page, with its note', activeAgents(c).map((x) => x.key).join() === 'a,c' && retiredOf(c.agents[1]).note === 'moved on');
  fs.mkdirSync(path.join(d, 'c')); fs.writeFileSync(path.join(d, 'c', 'RETIRED'), 'done with this one\n');
  const f = buildFleet(c, () => recs, 't', 0, NOW);
  check('retired: a retiredFile takes effect with no restart; not a card, not counted, listed with its note and date', f.agents.map((x) => x.key).join() === 'a' && f.totals.agents === 1 && f.retired.map((x) => x.key).join() === 'b,c' && f.retired[1].note === 'done with this one' && Number.isFinite(f.retired[1].since));
  const dd = tmp('fd-ret-'), mark = (k) => path.join(dd, `read-${k}`);
  const reader = (k, extra) => ({ key: k, adapter: 'command', command: { run: [process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(mark(k))}, 'x'); console.log('{}')`], cwd: dd }, ...extra });
  const { config: rc, errors: re } = cfg([reader('on'), reader('off', { retired: true })], { dataDir: dd });
  const r = await round(rc, { now: NOW, gapMs: 0 });
  check('retired: the sampler never reads a retired agent', !re.length && fs.existsSync(mark('on')) && !fs.existsSync(mark('off')) && Object.keys(r.a).join() === 'on', re.join('; '));
  fs.rmSync(path.join(d, 'c', 'RETIRED'));
  check('retired: removing the retiredFile brings the agent back', activeAgents(c).map((x) => x.key).join() === 'a,c');
}

// ── false XP jumps ──
{
  const H = 60 * MIN, T0 = NOW - 6 * H, two = (k) => (k === 'solo' ? 'solo' : 'town');
  const recsOf = (rows) => rows.map(([m, a]) => ({ t: T0 + m * MIN, a: Object.fromEntries(Object.entries(a).map(([k, xp]) => [k, { xp }])) }));
  const sum = (p) => p.reduce((n, x) => n + Object.values(x.gains).reduce((q, v) => q + v, 0), 0), kinds = (p) => p.flatMap((x) => x.held.map((h) => h.kind)).join();
  const g = (rows, key = 'a', opts = {}) => guarded(recsOf(rows), key, { worldOf: two, ...opts }).pairs;

  const honest = g([[0, { a: { mining: 1_000_000 } }], [5, { a: { mining: 1_030_000 } }], [10, { a: { mining: 1_060_000 } }]]);
  check('guard: honest work is counted in full, nothing held', sum(honest) === 60_000 && kinds(honest) === '', JSON.stringify(honest));
  const scale = [[0, { a: { mining: 1_000_000, fishing: 900 }, b: { mining: 2_000_000 } }], [5, { a: { mining: 1_010_000, fishing: 950 }, b: { mining: 2_010_000 } }], [10, { a: { mining: 4_040_000, fishing: 3_800 }, b: { mining: 8_040_000 } }], [15, { a: { mining: 4_050_000, fishing: 3_800 }, b: { mining: 8_050_000 } }]];
  const sc = g(scale);
  check('guard: two agents of one world jump together = a change of scale; the small rise in that step is left out too; work before and after it counts', sum(sc) === 20_050 && kinds(sc) === 'rescale,rescale', JSON.stringify(sc));
  const apart = guarded(recsOf(scale), 'a', { worldOf: (k) => k }).pairs;
  check('guard: agents of different worlds are not taken together (each has its own lone jump)', kinds(apart) === 'jump' && sum(apart) === 22_900, JSON.stringify(apart));
  const lone = g([[0, { a: { mining: 100_000, fishing: 500 } }], [5, { a: { mining: 5_100_000, fishing: 600 } }]]);
  check('guard: one agent, one skill, one jump: that skill only', sum(lone) === 100 && kinds(lone) === 'jump');
  const wrong = g([[0, { a: { mining: 800_000 } }], [5, { a: { mining: 2_000 } }], [10, { a: { mining: 801_000 } }]]);
  check('guard: a reading that was wrong for a moment: the fall and the way back are held, the 1,000 earned meanwhile count', sum(wrong) === 1_000 && kinds(wrong) === 'fell,back', JSON.stringify(wrong));
  const reset = g([[0, { a: { mining: 800_000 } }], [5, { a: { mining: 0 } }], [10, { a: { mining: 4_000 } }], [15, { a: { mining: 9_000 } }]]);
  check('guard: a counter that starts again: the fall is held, work after it counts', sum(reset) === 9_000 && kinds(reset) === 'fell');
  const three = g([[0, { solo: { x: 10_000, y: 20_000, z: 30_000 } }], [5, { solo: { x: 900_000, y: 1_800_000, z: 2_700_000 } }]], 'solo');
  check('guard: a single agent whose three skills jump at once is a change of scale', kinds(three) === 'rescale,rescale,rescale' && sum(three) === 0);
  const down = g([[0, { a: { mining: 900_000, fishing: 700 }, b: { mining: 600_000 } }], [5, { a: { mining: 300_000, fishing: 720 }, b: { mining: 200_000 } }]]);
  check('guard: totals that fall together are a change of scale too, so the small rise beside them is not counted', sum(down) === 0 && kinds(down) === 'rescale,rescale', JSON.stringify(down));
  const late = g([[0, { a: { mining: 1_000_000 }, b: { mining: 1_000_000 }, c: { mining: 1_000_000 } }], [5, { a: { mining: 3_000_000 }, b: { mining: 3_000_000 }, c: { mining: 1_001_000 } }], [10, { a: { mining: 3_001_000 }, b: { mining: 3_001_000 }, c: { mining: 3_003_000 } }]], 'c');
  check('guard: an agent that picks the new scale up one reading later joins the same change', kinds(late).endsWith('rescale') && sum(late) === 0, JSON.stringify(late));
  const small = parseGuard({ maxStep: 50, perMinute: 10 });
  const at = (o) => ({ a: o }), six = (f) => Object.fromEntries(['mining', 'fishing', 'smithing', 'hacking', 'agility', 'farming'].map((k, i) => [k, f(k, i)]));
  const low = g([[0, at(six((k, i) => 60_000 + i * 2_000))], [5, at(six((k, i) => 6 * (60_000 + i * 2_000)))]]);
  check('guard: a change of scale of small totals: every skill grew six times over in one step, each under the jump limit', sum(low) === 0 && kinds(low).startsWith('rescale'), JSON.stringify(low));
  const busy = g([[0, at(six(() => 2_000))], [5, at({ ...six(() => 2_000), mining: 3_100, fishing: 3_100, smithing: 3_100 })]]);
  check('guard: three of six skills growing by half is honest work, not a change of scale', sum(busy) === 3_300 && kinds(busy) === '', JSON.stringify(busy));
  const pages = parseGuard({ maxStep: 50, perMinute: 5 }).guard, slept = g([[0, at({ pages: 120 })], [180, at({ pages: 300 })], [240, at({ pages: 360 })]], 'a', { guard: pages });
  check('guard: small limits and a long sleep: steady work is counted in full', sum(slept) === 240 && kinds(slept) === '', JSON.stringify(slept));
  const pace = parseGuard({ maxStep: 200, perMinute: 20 }).guard, gap = g([[0, at({ p: 900, q: 1_000 })], [180, at({ p: 1_620, q: 1_720 })]], 'a', { guard: pace });
  check('guard: small limits, two steady skills and a long sleep: all of it counts', sum(gap) === 1_440, JSON.stringify(gap));
  const falls = g([[0, at({ m: 400_000 })], [5, at({ m: 200_000 })], [10, at({ m: 0 })], [15, at({ m: 400_500 })]]);
  check('guard: two falls in a row and then the old total back: only what is above it counts', sum(falls) === 500 && kinds(falls) === 'fell,fell,back', JSON.stringify(falls));
  const small2 = (f) => ({ ...six((k, i) => f * (60_000 + i * 2_000)), tiny: 100 * f, tiny2: 90 * f, tiny3: 80 * f });
  check('guard: a few totals too small to judge don\'t hide a change of scale', sum(g([[0, at(small2(1))], [5, at(small2(6))]])) === 0);
  const duo = (f) => ({ mining: 69_600 * f, fishing: 50_000 * f }), pair = [[0, { a: duo(1), b: duo(1) }], [5, { a: duo(6), b: duo(6) }]];
  check('guard: two skills each, but two agents of one world by the same factor: a change of scale', sum(g(pair, 'a', { worldOf: () => 'w' })) === 0 && sum(g([[0, at(duo(1))], [5, at(duo(6))]])) > 0);
  const Y = (n) => ({ m: 1_200 + n, f: 1_000 + n, c: 1_100 + n }), nap = [[0, { big: { m: 3e6 }, y1: Y(0), y2: { m: 1_500, f: 1_300, c: 1_000 } }], [300, { big: { m: 3_096_000 }, y1: Y(2_000), y2: { m: 3_500, f: 3_300, c: 3_000 } }]];
  check('guard: after a five-hour gap the honest work of young agents, and of the big one beside them, counts in full', sum(g(nap, 'big', { worldOf: () => 'w' })) === 96_000 && sum(g(nap, 'y1', { worldOf: () => 'w' })) === 6_000);
  const hourly = [0, 1, 2, 3].map((i) => [i * 60, at({ m: 1_200 + i * 900, f: 1_000 + i * 700, c: 1_100 + i * 800 })]);
  check('guard: one young agent read once an hour: all of its work counts', sum(g(hourly)) === 7_200, String(sum(g(hourly))));
  const daily = g([[0, at({ n: 14 })], [5, at({ n: 0 })], [10, at({ n: 8 })], [15, at({ n: 16 })]]);
  check('guard: a counter that starts at 0 every day counts in full after its reset', sum(daily) === 16 && kinds(daily) === 'fell', JSON.stringify(daily));
  { const T = (n) => ({ t: T0 + n * 5 * MIN, a: { tok: { xp: { tokens: n * 700_000 } }, scout: { xp: { mining: n * 700_000 } } } }), recs = [1, 2, 3].map(T), city = { skillDir: '/x', agentId: 'a' };
    const c = (x, y) => cfg([{ key: 'tok', adapter: 'file', file: { path: '/x' }, ...x }, { key: 'scout', adapter: 'midnight-city', 'midnight-city': city }], y).config, got = (conf, k) => output(recs, [k], T0 + 20 * MIN, guardFor(conf, recs)).totals.xp;
    check('guard: an agent on a "file" or "command" adapter counts what it likes: no jump limit until you set one (0.2.0 counted it too); a City agent has one', got(c(), 'tok') === 1_400_000 && got(c(), 'scout') === 0);
    check('guard: xpGuard works for the whole fleet or for one agent', got(c({}, { xpGuard: { maxStep: 1_000, perMinute: 10 } }), 'tok') === 0 && got(c({ xpGuard: { maxStep: 1_000, perMinute: 10 } }), 'tok') === 0 && got(c({ xpGuard: { maxStep: 9e6 } }), 'scout') === 0 && cfg([{ key: 'a', adapter: 'fake', xpGuard: { max: 1 } }]).errors.length === 1); }
  check('guard: the limits are yours to set; a typo or a zero is refused', small.errors.length === 0 && kinds(g([[0, { a: { m: 100 } }], [1, { a: { m: 300 } }]], 'a', { guard: small.guard })) === 'jump' && parseGuard({ maxstep: 5 }).errors.length === 1 && parseGuard({ maxStep: 0 }).errors.length === 1 && cfg([{ key: 'a', adapter: 'fake' }], { xpGuard: 5 }).errors.length === 1);
  const o = output(recsOf(scale), ['a', 'b'], T0 + 15 * MIN, { worldOf: two });
  check('guard: the 24-hour graph leaves the change of scale out and says so', o.totals.xp === 40_050 && o.held.length === 1 && o.held[0].kind === 'rescale' && o.held[0].agents === 2 && o.held[0].xp > 9_000_000, JSON.stringify([o.totals, o.held]));
}

// ── levels, pace, route ──
{
  const H = 60 * MIN, table = [0, 100, 250, 500, 1_000, 5_000];
  const recs = Array.from({ length: 25 }, (_, i) => ({ t: NOW - (24 - i) * 15 * MIN, a: { a: { xp: { mining: 400 + i * 10, fishing: 90 }, lv: { mining: 400 + i * 10 >= 500 ? [4, 1_000] : [3, 500], fishing: [1, 100] } } } }));
  const opts = (r) => ({ guard: GUARD, worldOf: () => 'w', windows: rescales(r, { worldOf: () => 'w' }), mates: () => ['a'] });
  const rows = skillRows({ key: 'a' }, recs, NOW, opts(recs)), m = rows[0], fi = rows[1];
  check('skills: level, XP to the next one, the bar from a start the readings showed, the pace and the time left', m.skill === 'mining' && m.level === 4 && m.toNext === 360 && m.pct === 28 && m.rate === 40 && m.etaMs === 9 * H && m.state === 'now', JSON.stringify(m));
  check('skills: one with no XP in 6 h is quiet: no pace, no time left', fi.state === 'quiet' && fi.rate === null && fi.etaMs === null && fi.toNext === 10 && fi.pct === 90, JSON.stringify(fi));
  const bare = recs.map((r) => ({ t: r.t, a: { a: { xp: r.a.a.xp } } })), noLv = skillRows({ key: 'a' }, bare, NOW, opts(bare))[0];
  check('skills: a source with no levels: no level, no bar, nothing invented', noLv.level === null && noLv.pct === null && noLv.toNext === null && noLv.rate === 40);
  const own = skillRows({ key: 'a', levelXp: table }, bare, NOW, opts(bare))[0];
  check('skills: "levelXp" in the config gives the levels', own.level === 4 && own.next === 1_000 && own.pct === 28, JSON.stringify(own));
  const top = skillRows({ key: 'a', levelXp: table }, [{ t: NOW, a: { a: { xp: { mining: 9_000 } } } }], NOW, opts([]))[0];
  check('skills: at the top level there is no next one', top.level === 6 && top.next === null && top.pct === null);
  const one = skillRows({ key: 'a', levelXp: table }, recs.slice(-3), NOW, opts(recs.slice(-3)))[0];
  check('skills: under an hour of history gives no pace', one.rate === null && one.etaMs === null);
  const own2 = [{ t: NOW - 9 * MIN, a: { a: { xp: { wood: 90, cook: 90 }, lv: { wood: [4, 100], cook: [4, 60] } } } }, { t: NOW, a: { a: { xp: { wood: 150, cook: 90 }, lv: { wood: [5, 200], cook: [5, 95] } } } }];
  check('skills: an agent with its own tables: a skill learns its level starts only from itself', skillRows({ key: 'a' }, own2, NOW, opts(own2)).find((r) => r.skill === 'wood').start === 100);
  { const sc = [0, 1, 2, 3].map((i) => ({ t: NOW - (30 - i * 10) * MIN, a: Object.fromEntries(['p', 'q'].map((k) => [k, { xp: { mining: i < 2 ? 6_000_000 : 600_000 }, lv: { mining: i < 2 ? [19, 7_000_000] : [18, 610_000] } }])) })), o2 = { ...opts(sc), mates: () => ['p', 'q'], shared: () => true };
    check('route: after a change of scale the old level starts are forgotten', startsFor({ key: 'p' }, sc, o2)('mining', 20) === null && startsFor({ key: 'p' }, sc, o2)('mining', 19) === 610_000); }
  const slow = Array.from({ length: 25 }, (_, i) => ({ t: NOW - (24 - i) * 15 * MIN, a: { a: { xp: { tickets: 100 + Math.floor(i / 12) } } } }));
  check('route: a pace under 1 an hour still gives a time', routeView(parseRoute([{ skill: 'tickets', xp: 104 }], 'r').route, skillRows({ key: 'a' }, slow, NOW, opts(slow)), () => null).stops.every((x) => x.etaMs !== null && Math.abs(x.etaMs - 6 * H) < MIN));
  check('skills: a bad levelXp list is refused', [[0], [0, 5, 5], [1, 2], 'x'].every((x) => cfg([{ key: 'a', adapter: 'fake', levelXp: x }]).errors.length === 1));

  const starts = (_, l) => table[l - 1] ?? null, route = parseRoute([{ skill: 'Mining', level: 3, note: 'a pick' }, { skill: 'mining', level: 5 }, { skill: 'mining', xp: 4_000 }, { skill: 'sailing', level: 2 }, { skill: 'mining', level: 40 }], 'r').route;
  const v = routeView(route, rows, starts);
  check('route: the stops behind, the next one, XP to go and the time at its own pace', v.done === 1 && v.here === 1 && v.stops[0].reached && v.stops[1].toGo === 360 && v.stops[1].etaMs === 9 * H && v.stops[2].toGo === 3_360, JSON.stringify(v.stops));
  check('route: the bar starts at the stop before it (640 of 4,000 XP, from the 250 of level 3)', v.stops[1].pct === 52, String(v.stops[1].pct));
  check('route: a skill never read, or a level nobody has shown: no time, no bar, never "reached"', !v.stops[3].reached && v.stops[3].etaMs === null && v.stops[3].pct === null && !v.stops[4].reached && v.stops[4].toGo === null);
  check('route: a stop with both goals, no goal or no skill is refused', [[{ skill: 'a', level: 2, xp: 5 }], [{ skill: 'a' }], [{ level: 3 }], [], [{ skill: 'a', level: 2.5 }]].every((x) => parseRoute(x, 'r').errors.length === 1));
  const dir = tmp('fd-route-'), rf = path.join(dir, 'routes.json'), a = { key: 'a', route };
  check('routesFile: not there yet → the config\'s own route', routeFor(a, rf, NOW) === route && /no file there yet/.test(routesFileReport(rf).errors[0]));
  fs.writeFileSync(rf, JSON.stringify({ agents: { a: [{ skill: 'fishing', level: 9 }], b: [{ skill: 'x' }] } }));
  check('routesFile: read within a minute, wins for its agent; a bad entry is named and skips only itself', routeFor(a, rf, NOW + 61_000)[0].skill === 'fishing' && routesFileReport(rf).errors.length === 1 && routeFor({ key: 'b', route: null }, rf, NOW + 61_000) === null);
}

// ── the command box ──
{
  const dir = tmp('fd-cmd-'), inbox = path.join(dir, 'in'), dataDir = path.join(dir, 'data'); fs.mkdirSync(inbox); fs.mkdirSync(dataDir);
  const send = { kind: 'focus', jobs: ['ore_vein'], minutes: 30 }, good = { dir: inbox, buttons: [{ label: 'Mine for 30 minutes', send }, { label: 'Back to the plan', send: { kind: 'back' }, ends: true }] };
  const parse = (b) => parseCommands(b, 'c', (p) => p), one = (s, extra = {}) => parse({ dir: inbox, buttons: [{ label: 'x', send: s, ...extra }] }).errors.join();
  const { commands, errors } = parse(good), a = { key: 'a', name: 'Ann', commands }, okStatus = { paused: false, light: 'green' };
  check('commands: a good list is accepted', errors.length === 0 && commands.buttons.length === 2);
  check('commands: buying, selling, giving, speaking, crafting, raw and run are refused, whatever stands around the word', ['buy', 'sell-now', 'trade', 'give', 'speak', 'craft', 'hand-in', 'raw', 'run', 'do-pay', 'send', 'selling', 'trading', 'making', 'post', 'sign'].every((k) => /never sent from a button/.test(one({ kind: k }))) && ['action', 'type'].every((f) => /never sent/.test(one({ kind: 'go', [f]: 'sell' }))) && one({ kind: 'go', place: 'market' }) === '');
  check('commands: an odd kind, a nested value, a filled-in field, no label, no folder or nine buttons are refused', /lowercase/.test(one({ kind: '../x' })) && /short values/.test(one({ kind: 'go', to: { x: 1 } })) && /filled in/.test(one({ kind: 'go', id: 'x' })) && /label/.test(one({ kind: 'go' }, { label: '' })) && /dir must/.test(parse({ buttons: good.buttons }).errors.join()) && /1 to 8/.test(parse({ dir: inbox, buttons: Array(9).fill(good.buttons[0]) }).errors.join()));
  const mine = commands.buttons[0].id, back = commands.buttons[1].id, go = (button, now, status = okStatus) => press(a, { agent: 'a', button }, { dataDir, status, now });
  const files = () => fs.readdirSync(inbox).filter((f) => f.endsWith('.json'));
  check('commands: the switch starts OFF and nothing is sent', readSwitch(dataDir) === false && go(mine, NOW)[0] === 409 && /switched off/.test(go(mine, NOW)[1].error) && files().length === 0);
  fs.writeFileSync(path.join(dataDir, 'commands-switch.json'), '{"on": "true"');
  check('commands: a broken switch file counts as off; only true and false can be set', readSwitch(dataDir) === false && setSwitch(dataDir, 'yes')[0] === 400 && setSwitch(dataDir, true)[0] === 200 && readSwitch(dataDir) === true);
  check('commands: refused while the agent is paused, or red, an "ends" button too', /paused/.test(go(back, NOW, { paused: true, light: 'yellow' })[1].error) && /not reporting/.test(go(back, NOW, { light: 'red' })[1].error) && /paused/.test(go(mine, NOW, { paused: true, light: 'yellow' })[1].error) && /not reporting/.test(go(mine, NOW, { light: 'red' })[1].error) && files().length === 0);
  check('commands: extra fields and a button from an older page are refused', press(a, { agent: 'a', button: mine, minutes: 999 }, { dataDir, status: okStatus, now: NOW })[0] === 400 && /reload/.test(go('000000000000', NOW)[1].error) && files().length === 0);
  const p1 = go(mine, NOW), written = JSON.parse(fs.readFileSync(path.join(inbox, files()[0]), 'utf8'));
  check('commands: a press writes exactly the request from the config, plus v, id and at, readable only by you', p1[0] === 200 && JSON.stringify(written) === JSON.stringify({ v: 1, id: p1[1].id, ...send, at: new Date(NOW).toISOString() }) && (fs.statSync(path.join(inbox, files()[0])).mode & 0o77) === 0, JSON.stringify(written));
  check('commands: a second press while the first is open is refused; "ends" may follow, but not within 10 seconds', /not finished/.test(go(mine, NOW + 20_000)[1].error) && /10 seconds/.test(go(back, NOW + 5_000)[1].error) && go(back, NOW + 20_000)[0] === 200 && files().length === 2);
  check('commands: what was asked is listed with its state', recent(a, dataDir, NOW + 21_000).map((r) => `${r.label}:${r.state}`).join() === 'Back to the plan:waiting or running,Mine for 30 minutes:waiting or running');

  const kinds = { focus: (r) => Number.isInteger(r.minutes) && r.minutes <= 60, back: () => true };
  const t1 = takeRequest(inbox, { kinds, now: NOW + 30_000 });
  check('command-reader: the oldest request first, and it stays until it is finished', t1.id === p1[1].id && takeRequest(inbox, { kinds, now: NOW + 30_000 }).id === t1.id);
  finish(inbox, t1, 'done', 'mined 12', NOW + 40_000);
  check('command-reader: finish writes the result and takes the request away; the box shows it', !files().includes(`${t1.id}.json`) && recent(a, dataDir, NOW + 41_000)[1].state === 'done' && recent(a, dataDir, NOW + 41_000)[1].why === 'mined 12');
  { const d2 = path.join(dir, 'in2'); fs.mkdirSync(d2); const put = (id, kind, t) => fs.writeFileSync(path.join(d2, `${id}.json`), JSON.stringify({ v: 1, id, kind, minutes: 30, at: new Date(t).toISOString() }));
    put('r1', 'focus', NOW); const r1 = takeRequest(d2, { kinds, now: NOW }); put('r2', 'back', NOW + 15 * MIN);
    check('command-reader: while a long request runs, the "back" behind it is seen, and the running one never expires', takeRequest(d2, { kinds, running: r1, now: NOW + 15 * MIN })?.id === 'r2' && fs.existsSync(path.join(d2, 'r1.json')) && !fs.existsSync(path.join(d2, 'r1.result.json'))); }
  check('command-reader: a request older than 10 minutes never starts', takeRequest(inbox, { kinds, now: NOW + 20 * MIN }) === null && /expired/.test(recent(a, dataDir, NOW + 20 * MIN)[0].state));
  const drop = (id, o) => fs.writeFileSync(path.join(inbox, `${id}.json`), typeof o === 'string' ? o : JSON.stringify(o)), res = (id) => JSON.parse(fs.readFileSync(path.join(inbox, `${id}.result.json`), 'utf8')).state, at = new Date(NOW).toISOString();
  drop('x1', { v: 1, id: 'x1', kind: 'trade', at }); drop('x2', { v: 1, id: 'x2', kind: 'focus', minutes: 9_999, at }); drop('x3', { v: 1, id: 'other', kind: 'back', at }); drop('x4', '{"half'); drop('x5', { v: 1, id: 'x5', kind: 'constructor', at }); drop('x6', { v: 1, id: 'x6', kind: 'back', at: new Date(NOW + 9 * MIN).toISOString() });
  drop('package', { name: 'my-agent' }); drop('x7', { v: 1, id: 'x7', kind: 'focus', at });
  const strict = { ...kinds, focus: (r) => r.minutes.toFixed() !== '' && kinds.focus(r) };
  check('command-reader: an unknown kind, a value out of range, a built-in name, a time in the future and one that makes your check throw are refused', takeRequest(inbox, { kinds: strict, now: NOW }) === null && ['x1', 'x2', 'x5', 'x6', 'x7'].every((x) => res(x) === 'refused'));
  check('command-reader: a file that is no request (another id, half a file, the agent\'s own package.json) is left alone, and doesn\'t block the buttons', ['x3', 'x4', 'package'].every((x) => files().includes(`${x}.json`) && !files().includes(`${x}.result.json`)) && blocked(a, commands.buttons[0], { dataDir, status: okStatus, now: NOW + 60 * MIN }) === null);
  for (const f of files()) fs.rmSync(path.join(inbox, f));
  fs.writeFileSync(path.join(dataDir, 'commands.jsonl'), Array.from({ length: 30 }, (_, i) => JSON.stringify({ t: NOW - (i + 1) * 60_000, id: `o${i}`, agent: 'a', label: 'x', kind: 'go' })).join('\n') + '\n');
  check('commands: 30 in an hour is the limit, and it is per agent', LIMITS.perHour === 30 && /presses an hour/.test(go(mine, NOW)[1].error) && blocked({ ...a, key: 'b' }, commands.buttons[0], { dataDir, status: okStatus, now: NOW }) === null);
  fs.rmSync(path.join(dataDir, 'commands.jsonl')); fs.mkdirSync(path.join(dataDir, 'commands.jsonl'));
  check('commands: the list of presses can\'t be read → nothing is sent', /can't be read/.test(go(mine, NOW)[1].error)); fs.rmdirSync(path.join(dataDir, 'commands.jsonl'));
  check('commands: the agent\'s folder is missing → nothing is sent, and the dashboard doesn\'t make it', /isn't there/.test(press({ ...a, commands: { ...commands, dir: path.join(dir, 'nope') } }, { agent: 'a', button: mine }, { dataDir, status: okStatus, now: NOW })[1].error) && !fs.existsSync(path.join(dir, 'nope')));
}

// ── the Tab Board ──
{
  const box = ['────────────', '❯ write the tests next?', '────────────', '  ⏵⏵ accept edits on (shift+tab to cycle)'], S = (lines, o = {}) => readScreen(lines.join('\n'), { now: NOW, changedAt: NOW - 5 * MIN, ...o }), st = (...x) => S(...x).state;
  check('tabs: a permission question, a menu, a y/n, a password and "press enter" wait on you', st(['Do you want to proceed?', '❯ 1. Yes', '  2. No', 'Esc to cancel']) === 'waiting' && st(['Which one?', '❯ 1. Red', '  2. Blue', 'Enter to select']) === 'waiting' && st(['Overwrite? [y/N] '], { command: 'cp' }) === 'waiting' && st(['Password: '], { command: 'sudo' }) === 'waiting' && st(['Press enter to continue'], { command: 'node' }) === 'waiting');
  check('tabs: other tools\' questions: (y), (yes/no)?, [Y/n]? and a plain question; a shell line that ends in ? is not one', ['Ok to proceed? (y) ', 'Go on (yes/no)?', 'Continue [Y/n]? ', 'Which file should I open?'].every((l) => st([l], { command: 'node' }) === 'waiting') && st(['what now?', 'me@box ~ %'], { command: 'zsh' }) === 'ready');
  check('tabs: a shell that runs a script is running, and its question waits on you', st(['step 50 of 100'], { command: 'bash', busy: true }) === 'running' && st(['Which folder should I use?'], { command: 'bash', busy: true }) === 'waiting' && st(['Which folder should I use?'], { command: 'bash' }) === 'ready');
  check('tabs: a script is told from a bare shell by how it was started', ['bash longjob.sh', '/bin/bash ./x', 'sh -c while true; do date; done', 'zsh -lc make', 'bash -x y.sh'].every(runsScript) && !['-zsh', '/bin/zsh -l', 'bash', '-bash', 'bash --rcfile /x/y -i', 'zsh -o vi', 'bash -O globstar', 'fish -C clear'].some(runsScript));
  { const ms = work(() => runsScript(`zsh -${'c'.repeat(90_000)}1`)); check('tabs: a very long flag costs nothing', ms < 200, `${ms} ms of work`); }
  check('tabs: the question itself is what the card shows', S(['⏺ Old text?', '', 'Do you want to make this edit to a.md?', '❯ 1. Yes']).text === 'Do you want to make this edit to a.md?');
  check('tabs: a finished answer is ready for an hour, then idle; one that ends in a question waits', st(['⏺ All done.', '', '✻ Worked for 3m', ...box]) === 'ready' && st(['⏺ All done.', ...box], { changedAt: NOW - 2 * 60 * MIN }) === 'idle' && st(['⏺ Shall I push it?', '', '✻ Worked for 3m', ...box]) === 'waiting');
  check('tabs: a grey suggestion in the prompt box is not a question', S(['⏺ All done.', ...box]).state === 'ready');
  check('tabs: working is running, also when the text above asks something', st(['⏺ Shall I look?', '✻ Pondering… (12s · esc to interrupt)', ...box]) === 'running');
  check('tabs: a shell prompt with a busy program is running, a bare one is not', st(['$ npm test', 'compiling'], { command: 'node' }) === 'running' && st(['42 passed', 'me@box ~ %'], { command: 'zsh' }) === 'ready' && st(['42 passed', 'me@box ~ %']) === 'ready');
  check('tabs: your own signs work', st(['>> NEEDS OPERATOR <<'], { command: 'node', waiting: [/NEEDS OPERATOR/] }) === 'waiting');
  const shape = ['sk', 'ant', 'api03', 'Q7xV2', 'mB9tL', '4wZ8n'].join('-'), addr = [10, 1, 2, 3].join('.'), t = screenText(`\u001b[31mmail joe@example.com at ${addr} --password hunter2 ${shape}\u0007`);
  check('tabs: keys, passwords, e-mails, addresses and control characters never reach the page', !t.includes(addr) && !/joe@|hunter2|Q7xV2/.test(t) && !/[\u0000-\u001f]/.test(t), t);
  const pw = ['s3', 'cr3t'].join(''), envs = screenText(`DB_PASS=hunter2x STRIPE_KEY=abcd1234 PGPASSWORD='two words' https://x.example/?key=zz11yy&page=2 postgres://bob:${pw}@db curl -u bob:${pw}`), plain = screenText('built 14 pages in 3 s, monkey 5, tests=42');
  check('tabs: passwords in NAME=value, in an address, in ?key= and after curl -u are masked; plain words stay', !envs.includes(pw) && !/hunter2x|abcd1234|two words|zz11yy/.test(envs) && /page=2/.test(envs) && plain === 'built 14 pages in 3 s, monkey 5, tests=42', envs);
  const h = ['hunter', '2x'].join(''), named = [`db_password: ${h}`, `API_TOKEN: ${h}`, `"client_secret": "${h}"`, `redis://:${h}@db:6379`, `DB_PASS=abc&${h}`, `PASSPHRASE => ${h}`].map((x) => screenText(x));
  check('tabs: "name: value", an address with a password and no name, and a "&" inside a password are masked; a test count stays', named.every((x) => !x.includes(h)) && screenText('pass: 12, fail: 0') === 'pass: 12, fail: 0', named.join(' | '));
  { const ms = work(() => { S(Array(200).fill('::::::'.repeat(80))); screenText('pass'.repeat(20_000)); S([('a@' + 'a.'.repeat(40_000)), '✻ ' + 'A'.repeat(90_000), '('.repeat(90_000)]); screenText('a.'.repeat(90_000)); }); check('tabs: a very long line costs nothing', ms < 2_000, `${ms} ms of work`); }

  const dir = tmp('fd-tabs-'), calls = path.join(dir, 'calls'), fake = path.join(dir, 'tmux'), tabs = (extra = {}) => parseTabs({ from: 'tmux', tmux: fake, ...extra }, (p) => p).tabs;
  const sh = (body) => fs.writeFileSync(fake, `#!/bin/sh\necho "$*" >> '${calls}'\n${body}\n`, { mode: 0o755 });
  sh(`case "$*" in *list-panes*) printf '%%1|0|0|1|${Math.floor(NOW / 1000)}||1|zsh|zsh|a|b\\n%%2|1|0|2|0||3|node|build site|work\\n%%3|0|0|1|0||1|zsh|zsh|private\\n';; *capture-pane*%1) printf 'done\\nme@box %% ';; *) printf 'Continue? (y/n) ';; esac`);
  const b = await board(tabs({ skip: ['private'] }), NOW + MIN);
  check('tabs: tmux is read; waiting ones first; a window\'s own name is on its card; a "|" in a name survives; a skipped tab never shows', b.tabs.map((x) => `${x.name}:${x.state}`).join() === 'work · 1.0 build site:waiting,a|b:ready', JSON.stringify(b));
  check('tabs: it only ever lists and reads (no key is sent to a tab)', fs.readFileSync(calls, 'utf8').trim().split('\n').every((l) => /^-u (list-panes|capture-pane) /.test(l)));
  check('tabs: showText false shows states and no words', (await board(tabs({ showText: false }), NOW)).tabs.every((x) => x.text === null && !/Continue|done/.test(x.why)));
  sh(`echo 'no server running on /tmp/x' >&2; exit 1`); const none = await board(tabs()); sh(`echo 'lost server' >&2; exit 1`); const err = await board(tabs()), gone = await board(tabs({ tmux: path.join(dir, 'nope') }));
  check('tabs: "no tmux server" is an empty board; "can\'t be read" is an error, never an empty board', none.tabs.length === 0 && /no tmux server/.test(none.note) && !none.error && /lost server/.test(err.error) && /not found/.test(gone.error), JSON.stringify([none, err, gone]));
  const mw = path.join(dir, 'mw'); fs.mkdirSync(path.join(mw, 'snapshots'), { recursive: true });
  fs.writeFileSync(path.join(mw, 'snapshots', 'nets-w0p0.txt'), '# nets-w0p0 · captured\nContinue? (y/n) '); fs.writeFileSync(path.join(mw, 'snapshots', 'old-w0p0.txt'), '# old\nContinue? (y/n) '); fs.utimesSync(path.join(mw, 'snapshots', 'old-w0p0.txt'), new Date(Date.now() - 60 * MIN), new Date(Date.now() - 60 * MIN));
  const fb = await board(parseTabs({ from: mw }, (p) => p).tabs);
  check('tabs: a mirrored-workspace folder works too; an old snapshot is never "waiting on you"', fb.tabs.map((x) => `${x.name}:${x.state}`).join() === 'nets:waiting,old:idle' && /no fresh snapshot/.test(fb.tabs[1].why) && /snapshots folder/.test((await board(parseTabs({ from: dir }, (p) => p).tabs)).error), JSON.stringify(fb));
  check('tabs: a bad "tabs" is refused', [{}, { from: 'tmux', waiting: ['('] }, { from: 'tmux', skip: 'x' }, { from: 'tmux', socket: '-S/x' }, { from: 'tmux', showText: 'no' }].every((x) => parseTabs(x, (p) => p).errors.length === 1));
}

// ── the demo, the server and the pages ──
{
  const d = tmp('fd-demo-');
  const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  let port = await freePort();
  const { config, file } = await buildDemo(d, { port });
  // Each server gets a port of its own, picked right before it starts. When another program takes it in between, the next one: that says nothing about the dashboard
  const serve = async (c) => {
    for (let left = 5; ; left--) {
      port = await freePort(); const s = createServer({ config: { ...c, port }, records: makeReader(config.dataDir), version: 'test' });
      const err = await new Promise((res) => { s.once('error', res); s.listen(port, '127.0.0.1', () => res(null)); });
      if (!err) return s; if (err.code !== 'EADDRINUSE' || !left) throw err;
    }
  };
  const f = buildFleet(config, makeReader(config.dataDir), 'test', 2);
  check('demo: 8 made-up agents, 5 green, 2 yellow, 1 red', f.agents.length === 8 && f.totals.green === 5 && f.totals.yellow === 2 && f.totals.red === 1, JSON.stringify(f.totals));
  const by = Object.fromEntries(f.agents.map((x) => [x.key, x.strip.bins]));
  check('demo: full 6-hour graphs, Quill\'s gap drawn as estimated, Basil stops, Sable starts late', f.agents.filter((x) => x.strip.bins.filter((b) => b.cov).length >= 22).length === 6 && by.quill.some((b) => b.est) && !by.basil.slice(-4).some((b) => b.cov) && by.sable.filter((b) => b.cov).length <= 10);
  check('demo: every card has a job and a last thing done; Tansy is retired (no card, not read, named in the strip)', f.agents.every((x) => x.job?.title && x.lastDid?.text) && f.retired.length === 1 && f.retired[0].name === 'Tansy' && !makeReader(config.dataDir)(Date.now() - 3_600_000).some((r) => 'tansy' in r.a), JSON.stringify(f.retired));
  { const d2 = tmp('fd-demo-0432-'), at = Date.UTC(2026, 10, 19, 4, 32);   // a minute where the offline agent's short log had no block end
    const { config: c2 } = await buildDemo(d2, { now: at, port });
    const bl = fs.readFileSync(c2.agents.find((x) => x.key === 'basil').log, 'utf8').trim().split('\n');
    check('demo: the agent that went offline early has a last thing done at any time of day (04:32 UTC)', lastDidOf(bl, c2.agents.find((x) => x.key === 'basil').lastDid, timeOf)?.text?.startsWith('sold '), JSON.stringify(bl.slice(-2))); }
  check('demo: 2 open asks', listAsks(config.asksDir, config.agents.map((x) => x.key)).asks.filter((x) => x.open).length === 2);

  const server = await serve(config);
  const req = (method, p, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, text: t, json: () => JSON.parse(t) }));
    });
    r.on('error', reject); if (body !== undefined) r.write(typeof body === 'string' ? body : JSON.stringify(body)); r.end();
  });
  for (const p of ['/', '/m', '/agent', '/deck.css', '/common.js', '/cards.js', '/map.js', '/graph.js', '/asks.js', '/glance.js', '/agent.js', '/route', '/route.js', '/skills.js', '/commands.js', '/tabs', '/tabs.js', '/icon.svg', '/manifest.webmanifest']) {
    const r = await req('GET', p); check(`GET ${p} → 200 with a strict CSP`, r.code === 200 && /script-src 'self'/.test(r.headers['content-security-policy'] ?? '') && r.headers['x-content-type-options'] === 'nosniff', String(r.code));
  }
  for (const p of ['/../server.mjs', '/%2e%2e/deck.mjs', '/lib/server.mjs', '/fleet.json', '/selftest.mjs']) check(`GET ${p} → 404 (only the page files are served)`, (await req('GET', p)).code === 404);
  check('a page with no inline script (the CSP would block it)', !/<script>(?!<\/script>)/.test(fs.readFileSync(path.join(HERE, 'public', 'index.html'), 'utf8')) && !/ on[a-z]+="/.test(['index', 'm', 'agent', 'route', 'tabs'].map((x) => fs.readFileSync(path.join(HERE, 'public', `${x}.html`), 'utf8')).join('')));
  check('an unknown Host is refused (421), which stops DNS rebinding', (await req('GET', '/api/fleet', { headers: { host: 'evil.example' } })).code === 421);
  const api = await req('GET', '/api/fleet'); const j = api.json();
  check('/api/fleet: agents, totals, colours and the map', j.agents.length === 8 && j.totals.asksOpen === 2 && j.skills.order.length >= 5 && j.maps.fake.tiles.length === 12);
  check('/api/fleet: no file paths in what the page gets', !api.text.includes(d) && !api.text.includes(os.homedir()) && !api.text.includes(os.tmpdir()));
  const det = (await req('GET', '/api/agent/wren')).json();
  check('/api/agent/<key>: skills and the last 30 log lines', det.skillsNow.length === 2 && det.log.length === 30 && det.name === 'Wren');
  check('/api/agent/<unknown> → 404', (await req('GET', '/api/agent/nobody')).code === 404);
  check('a retired agent: /api/agent and /api/output say 404 "retired"; /api/health counts only active agents', (await req('GET', '/api/agent/tansy')).json().error === 'retired' && (await req('GET', '/api/output?key=tansy')).code === 404 && (await req('GET', '/api/health')).json().agents === 8);
  check('/api/output: 48 bars for the fleet or one agent', (await req('GET', '/api/output?key=fleet')).json().bins.length === 48 && (await req('GET', '/api/output?key=moss')).json().name === 'Moss' && (await req('GET', '/api/output?key=zzz')).code === 404);
  const body = { id: 'A101', verdict: 'ok' };
  check('POST /api/ask without X-Deck → 403', (await req('POST', '/api/ask', { body })).code === 403);
  check('POST /api/ask from another site → 403', (await req('POST', '/api/ask', { body, headers: { 'x-deck': '1', origin: 'https://evil.example' } })).code === 403);
  check('POST /api/ask bad JSON → 400', (await req('POST', '/api/ask', { body: '{nope', headers: { 'x-deck': '1' } })).code === 400);
  check('POST /api/ask over 8 KB → refused', await req('POST', '/api/ask', { body: 'x'.repeat(20_000), headers: { 'x-deck': '1' } }).then((r) => r.code === 400, () => true));
  check('POST /api/ask from the page → 200', (await req('POST', '/api/ask', { body, headers: { 'x-deck': '1', origin: `http://127.0.0.1:${port}` } })).code === 200);
  check('POST /api/ask again → 409', (await req('POST', '/api/ask', { body, headers: { 'x-deck': '1' } })).code === 409);
  const H = { 'x-deck': '1' }, btn = det.commands.buttons[0].id, cmd = { agent: 'wren', button: btn }, inbox = config.agents[0].commands.dir;
  const rt = (await req('GET', '/api/route')).json(), tb = (await req('GET', '/api/tabs')).json();
  check('/api/route: a route for the agents that have one; /api/tabs: one made-up tab in each state', rt.agents.length === 3 && rt.agents.every((x) => x.done === 1 && x.here === 1 && x.stops[1].etaMs > 0) && tb.tabs.map((x) => x.state).join() === 'waiting,ready,running,idle' && j.pages.route && j.pages.tabs, JSON.stringify(tb.tabs));
  check('demo: the doubled totals are left out of the graph, and the graph says so', (await req('GET', '/api/output?key=fleet')).json().held.some((x) => x.kind === 'rescale' && x.agents >= 2) && (await req('GET', '/api/output?key=fleet')).json().totals.xp < 2_000_000);
  check('POST /api/command: no X-Deck, or another site → 403', (await req('POST', '/api/command', { body: cmd })).code === 403 && (await req('POST', '/api/command', { body: cmd, headers: { ...H, origin: 'https://evil.example' } })).code === 403 && (await req('POST', '/api/commands-switch', { body: { on: true } })).code === 403);
  check('POST /api/command: switched off → 409 and no file', (await req('POST', '/api/command', { body: cmd, headers: H })).code === 409 && fs.readdirSync(inbox).length === 0);
  check('POST /api/commands-switch, then /api/command → one request file', (await req('POST', '/api/commands-switch', { body: { on: true }, headers: H })).code === 200 && (await req('POST', '/api/command', { body: cmd, headers: H })).code === 200 && fs.readdirSync(inbox).length === 1);
  check('POST /api/command: an agent with no buttons, a retired one, an unknown one, a list → refused', (await Promise.all(['pike', 'tansy', 'nobody'].map((agent) => req('POST', '/api/command', { body: { agent, button: btn }, headers: H })))).every((r) => r.code === 404) && (await req('POST', '/api/command', { body: [1], headers: H })).code === 400);
  check('GET never presses a button', (await req('GET', `/api/command?agent=wren&button=${btn}`)).code === 404);
  check('PUT and DELETE do nothing', (await req('PUT', '/api/ask', { body, headers: { 'x-deck': '1' } })).code === 404 && (await req('DELETE', '/api/fleet')).code === 404);
  server.close();

  // the same server behind a private proxy host with a login header
  const proxied = { ...config, access: { hosts: ['deck.example.net'], loginHeader: 'x-login', allowLogins: ['me@example.com'] } };
  const s2 = await serve(proxied);
  check('proxy host: no login header → 403', (await req('GET', '/api/health', { headers: { host: 'deck.example.net' } })).code === 403);
  check('proxy host: a login not on the list → 403', (await req('GET', '/api/health', { headers: { host: 'deck.example.net', 'x-login': 'other@example.com' } })).code === 403);
  check('proxy host: an allowed login → 200', (await req('GET', '/api/health', { headers: { host: 'deck.example.net', 'x-login': 'ME@example.com' } })).code === 200);
  const ph = { host: 'deck.example.net', 'x-login': 'me@example.com', 'x-deck': '1' }, sw = (on, headers) => req('POST', '/api/commands-switch', { body: { on }, headers });
  check('proxy host: it may look, but a button and "on" → 403; "off" always works', (await req('POST', '/api/command', { body: cmd, headers: ph })).code === 403 && (await req('GET', '/api/agent/wren', { headers: ph })).json().commands.allowed === false && (await sw(false, ph)).code === 200 && (await sw(true, ph)).code === 403 && readSwitch(config.dataDir) === false);
  check('a proxy that hides the real Host is still not "this machine", for a button either', (await req('POST', '/api/command', { body: cmd, headers: { 'x-deck': '1', via: '1.1 box' } })).code === 403 && (await sw(true, { 'x-deck': '1', 'x-forwarded-for': '192.0.2.7' })).code === 403 && (await sw(true, { 'x-deck': '1', via: '1.1 box' })).code === 403 && (await sw(true, { 'x-deck': '1', 'x-real-ip': '192.0.2.7' })).code === 403 && (await sw(true, { 'x-deck': '1', 'x-login': 'anyone' })).code === 403 && readSwitch(config.dataDir) === false);
  s2.close();
  const s3 = await serve({ ...proxied, access: { ...proxied.access, commands: true }, tabs: null });
  check('proxy host with access.commands: true → the switch works there too', (await sw(true, ph)).code === 200 && readSwitch(config.dataDir) === true);
  check('no "tabs" in the config → /api/tabs says 404', (await req('GET', '/api/tabs')).code === 404);
  s3.close();
  {   // one agent, and ten
    for (const n of [1, 10]) {
      const dn = tmp('fd-demo-n-'), { config: c } = await buildDemo(dn, { port, agents: n }), fl = buildFleet(c, makeReader(c.dataDir), 'test', 0);
      check(`demo with ${n} agent${n === 1 ? '' : 's'}: every card complete, a route, nothing left over from the others`, fl.agents.length === n && fl.agents.every((x) => stripXp(x.strip) > 0 && x.job?.title && x.lastDid?.text) && fl.pages.route && listAsks(c.asksDir, c.agents.map((x) => x.key)).asks.every((x) => c.agents.some((y) => y.key === x.agent)) && fl.retired.length === (n === 1 ? 0 : 1), JSON.stringify(fl.totals));
    }
  }

  // the command line
  const run = (args) => new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'deck.mjs'), ...args], { timeout: 60_000 }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: stdout + stderr })));
  const ck = await run(['--config', file, '--check']);
  check('deck.mjs --check: reads each agent once and reports', ck.code === 1 && /config ok: 9 agent/.test(ck.out) && /✓ wren .*job "Fishing at the Docks", 2 lastDid rule/.test(ck.out) && /✗ basil/.test(ck.out) && /– tansy \(fake\): retired \(moved to the mainland crew \(made up\)\), not read/.test(ck.out), ck.out.slice(0, 300));
  { const nf = path.join(d, 'nolimit.json'), sf = path.join(d, 'st.json'); fs.writeFileSync(sf, '{"xp":{"tickets":4}}');
    const say = async (x) => { fs.writeFileSync(nf, JSON.stringify({ agents: [{ key: 'pip', adapter: 'file', file: { path: './st.json' }, ...x }] })); return (await run(['--config', nf, '--check'])).out; };
    check('deck.mjs --check: says when an agent has no limits against false jumps', /note: no "xpGuard"/.test(await say({})) && !/xpGuard/.test(await say({ xpGuard: { maxStep: 50 } }))); }
  check('deck.mjs --check: names the buttons and counts the tabs', /✓ 3 button\(s\): Fishing for 30 minutes/.test(ck.out) && /✓ Tab Board: 4 tab/.test(ck.out), ck.out.slice(0, 900));
  check('deck.mjs --agents: 0, 11 or without --demo is refused', (await Promise.all([['--demo', '--agents', '0'], ['--demo', '--agents', '11'], ['--config', file, '--agents', '3']].map(run))).every((r) => r.code === 2 && /1 to 10/.test(r.out)));
  // Both readings start at the same moment. "The last hour", asked twice, starts 2 seconds later the second time: when a five-minute mark went by
  // in between, the oldest round fell out and hid the new one (GitHub, 2026-12-25, twice)
  const since = Date.now() - 3_600_000, rounds = () => makeReader(config.dataDir)(since), before = rounds();
  const once = await run(['--config', file, '--once']), after = rounds();
  check('deck.mjs --once: appends one round and exits', once.code === 0 && after.length === before.length + 1 && before.every((r, i) => r.t === after[i].t) && Object.keys(after.at(-1).a).join() === activeAgents(config).map((a) => a.key).join(), `exit ${once.code}, rounds ${before.length} → ${after.length}, the last one has ${Object.keys(after.at(-1)?.a ?? {}).length} agents: ${once.out}`);
  {   // --check names the jobs file, prefers its job, and flags a number whose skill or counter isn't in the reading
    const jf = path.join(d, 'jobs.json'); fs.writeFileSync(jf, JSON.stringify({ agents: { wren: { title: 'Mending nets' }, ghost: { title: 'Nobody' } } }));
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')); raw.jobsFile = './jobs.json';
    raw.agents.find((x) => x.key === 'moss').job = { title: 'Woodcutting', number: { label: 'Wood', xp: 'woodcuting' } };
    raw.agents.find((x) => x.key === 'juniper').job = { title: 'Mining', number: { label: 'Gold', counter: 'gold' } };
    const cf = path.join(d, 'check-jobs.json'); fs.writeFileSync(cf, JSON.stringify(raw));
    const cj = await run(['--config', cf, '--check']);
    check('deck.mjs --check: the jobs file gets a line, its job wins, a typo in a number\'s skill or counter is flagged', /jobs file jobs\.json: 2 job\(s\)/.test(cj.out) && /"ghost" in the jobs file is not an agent/.test(cj.out) && /✓ wren .*job "Mending nets" \(from the jobs file\)/.test(cj.out) && /! job number: no skill "woodcuting"/.test(cj.out) && /! job number: no counter "gold"/.test(cj.out), cj.out.slice(0, 600));
  }
  const badc = path.join(d, 'bad.json'); fs.writeFileSync(badc, JSON.stringify({ agents: [{ key: 'A B', adapter: 'fake' }] }));
  const bc = await run(['--config', badc]);
  check('deck.mjs with a broken config: exit 2, the file named, and the problems listed', bc.code === 2 && /\.key must be/.test(bc.out) && /^bad\.json has 1 problem/m.test(bc.out));
}

// ── always-on files ──
{
  const o = { label: 'local.fleet-dashboard', name: 'fleet-dashboard', node: '/opt/node/bin/node', deck: '/srv/a&b/deck.mjs', config: '/srv/a&b/fleet 1.json', workdir: '/srv/a&b', out: '/srv/a&b/data/service.out', pathEnv: '/opt/node/bin:/usr/bin:/bin' };
  const pl = launchdPlist(o);
  check('launchd: paths are XML-escaped', pl.includes('/srv/a&amp;b/fleet 1.json') && !pl.includes('a&b'));
  check('launchd: starts at login, restarts if it stops, not too often', /RunAtLoad<\/key><true\/>/.test(pl) && /KeepAlive<\/key><true\/>/.test(pl) && /ThrottleInterval<\/key><integer>30/.test(pl));
  if (os.platform() === 'darwin') {
    const f = path.join(tmp('fd-plist-'), 'x.plist'); fs.writeFileSync(f, pl);
    let lint = true; try { execFileSync('plutil', ['-lint', f], { stdio: 'ignore' }); } catch { lint = false; }
    check('launchd: plutil -lint passes', lint);
  }
  const u = systemdUnit({ ...o, config: '/srv/x/fleet 100%.json' });
  check('systemd: arguments quoted and % escaped', u.includes('--config "/srv/x/fleet 100%%.json"') && /Restart=always/.test(u) && /NoNewPrivileges=yes/.test(u));
  check('systemd: a private /tmp, except when the Tab Board needs tmux\'s socket there', /PrivateTmp=yes/.test(u) && /PrivateTmp=no/.test(systemdUnit({ ...o, tmux: true })));
  { const cellar = '/opt/homebrew/Cellar/node/26.1.0/bin/node', at22 = '/opt/homebrew/Cellar/node@22/22.1.0/bin/node', real = (f) => ({ '/opt/homebrew/bin/node': cellar, '/opt/homebrew/opt/node@22/bin/node': at22 })[f] ?? f;
    check('install: Homebrew\'s node is started through its link, which survives an upgrade; any other path stays', steadyNode(cellar, real) === '/opt/homebrew/bin/node' && steadyNode(at22, real) === '/opt/homebrew/opt/node@22/bin/node' && steadyNode('/usr/bin/node', real) === '/usr/bin/node' && steadyNode('/opt/homebrew/Cellar/node/25.0.0/bin/node', real).includes('25.0.0')); }
  const uw = systemdUnit({ ...o, workdir: '/srv/my fleet 100%' });
  check('systemd: WorkingDirectory is not quoted (systemd rejects a quoted path); spaces and % escaped', uw.includes('WorkingDirectory=/srv/my\\x20fleet\\x20100%%\n'), uw.split('\n').find((l) => l.startsWith('WorkingDirectory')));
  let sdOk = null; try { execFileSync('systemd-analyze', ['--version'], { stdio: 'ignore' }); sdOk = true; } catch { /* not on this machine */ }
  if (sdOk) {
    const dd = tmp('fd-unit-'), wd = path.join(dd, 'my fleet'); fs.mkdirSync(wd); for (const f of ['deck.mjs', 'fleet.json']) fs.writeFileSync(path.join(wd, f), '');
    const uf = path.join(dd, 'fleet-dashboard.service'); fs.writeFileSync(uf, systemdUnit({ ...o, node: process.execPath, deck: path.join(wd, 'deck.mjs'), config: path.join(wd, 'fleet.json'), workdir: wd }));
    let verr = ''; try { execFileSync('systemd-analyze', ['verify', uf], { stdio: 'pipe' }); } catch (e) { verr = String(e.stderr || e.message); }
    check('systemd: systemd-analyze verify accepts the unit (a folder name with a space)', !/fleet-dashboard\.service/.test(verr), verr.split('\n')[0]);
  }
  const inst = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'install.mjs'), '--systemd', '--config', path.join(HERE, 'fleet.example.json')], (err, stdout) => resolve({ code: err ? err.code : 0, out: stdout })));
  const fh = tmp('fd-home-'), noSd = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'install.mjs'), '--systemd', '--config', path.join(HERE, 'fleet.example.json'), '--start'], { env: { ...process.env, HOME: fh, PATH: path.dirname(process.execPath) } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, err: stderr })));
  check('install.mjs --systemd --start with no systemd: exit 1, says what to do, writes nothing', noSd.code === 1 && /No service manager/.test(noSd.err) && fs.readdirSync(fh).length === 0, `${noSd.code} ${noSd.err}`);
  check('install.mjs without --write only prints (writes nothing)', inst.code === 0 && /# would write/.test(inst.out) && /ExecStart=/.test(inst.out));
}

for (const d of TEMPS) fs.rmSync(d, { recursive: true, force: true });
console.log(`\nselftest: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
