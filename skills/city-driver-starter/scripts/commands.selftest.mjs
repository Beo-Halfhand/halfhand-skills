#!/usr/bin/env node
// commands.selftest.mjs: checks the plain commands of 0.6.0 (`schedule`, `block`, `keep`, `sell`, ...) and the settings they write,
// against fake-city.mjs in temporary folders. No account, no network.
//   node commands.selftest.mjs        expect "commands selftest: N ok, 0 failed"
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gitBlobSha, oddNames, sellingChanged, takeDriverLock, bestBuyer, checkConfig, checkKeepAtLeast, decide, describeSell, joinSeen, pickSource, PLACES, PLAIN, sale, SETTINGS_SHAPE, spareOf, statusLines } from './driver.mjs';
process.env.CITY_STARTER_TEST = '1';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPS = [];
const tmp = (prefix = 'driver cmd-') => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TEMPS.push(d); return d; };   // a space in the path, as on many Windows computers
let ok = 0, failed = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || !extra ? '' : `  (${String(extra).slice(0, 500)})`}`); };
const throws = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };

const MERCHANTS = [
  { name: 'Noodle Cart', source: 'outlet', position: { spaceId: 'central' }, offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 } },
  { name: 'Wood Buyer', source: 'npc', position: { spaceId: 'forest' }, offer: { acceptsItemId: 'log', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 2 } },
  { name: 'Good Wood Buyer', source: 'npc', position: { spaceId: 'central' }, offer: { acceptsItemId: 'log', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 3 } },
  { name: 'Fish Buyer', source: 'npc', position: { spaceId: 'portside' }, offer: { acceptsItemId: 'fish', acceptsQuantity: 1, paysItemId: 'crystal', paysQuantity: 7 } },
];
const src = (sourceId, skill, requiredLevel, failureReason = null) => ({ sourceId, skill, level: 30, requiredLevel, availableNodeIds: ['n'], failureReason, yields: `${sourceId}_item` });
const SOURCES = [src('wheat', 'farming', 1), src('rice', 'farming', 21), src('melon', 'farming', 31, 'level_too_low'), src('router', 'hacking', 11), src('relay', 'hacking', 11), src('pine', 'woodcutting', 1), src('wreck', 'scavenging', 1), src('vault', 'infiltration', 41, 'level_too_low')];
const world = (over = {}) => ({ agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: false, activeAction: null, activeModule: null }, connected: false, hunger: { state: 'normal', value: 10 },
  items: { crystal: 100, fish: 40, log: 12, odd_stone: 9 }, loadAt: 500, merchants: MERCHANTS, sources: SOURCES, knownItems: ['silver_ring'], ...over });
const PLAN = { schedule: [{ name: 'farming', mode: 'gather', jobs: ['rice'], minutes: 40 }, { name: 'hacking', mode: 'gather', jobs: ['router'], minutes: 20 }] };

/** A driver folder with a fake City. run(words) -> { code, out, last, err, calls (of this command), cfg, changed } */
function folder({ cfg = { jobs: ['wheat'] }, w = world(), raw = null, name = 'driver.json' } = {}) {
  const dir = tmp(), state = path.join(dir, 'world.json'), calls = path.join(dir, 'calls.log'), file = path.join(dir, name);
  fs.writeFileSync(state, JSON.stringify(w));
  if (raw !== null) fs.writeFileSync(file, raw); else if (cfg) fs.writeFileSync(file, JSON.stringify({ agentId: 'agent-test-1', tickSeconds: 60, ...cfg }, null, 2) + '\n');
  const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : '');
  const env = { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: state, FAKE_CITY_CALLS: calls };
  const raw1 = (args, more = {}) => new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), ...args], { cwd: dir, env: { ...env, ...more }, timeout: 60_000 }, (e, stdout, stderr) => resolve({ code: e ? e.code : 0, out: stdout, err: stderr })));
  const run = async (line, more) => {
    const words = Array.isArray(line) ? line : line.split(' '), was = read(name), n = read('calls.log').length;
    const r = await raw1([...(name === 'driver.json' ? [] : ['--config', name]), ...words], more), lines = r.out.trim().split('\n');
    let c = null; try { c = JSON.parse(read(name)); } catch { /* broken on purpose */ }
    return { ...r, last: lines.at(-1), ends: lines.filter((l) => /^(not )?done: /.test(l)).length, calls: read('calls.log').slice(n).trim().split('\n').filter(Boolean), cfg: c, changed: read(name) !== was };
  };
  return { dir, file, read, run, raw1, setWorld: (x) => fs.writeFileSync(state, JSON.stringify(x)), backups: () => { try { return fs.readdirSync(path.join(dir, 'backups')); } catch { return []; } } };
}
const good = (r) => r.code === 0 && r.ends === 1 && r.last.startsWith('done: ');
const no = (r) => r.code === 1 && r.ends === 1 && r.last.startsWith('not done: ') && !r.changed && /type: |node (driver|pause)\.mjs|type the (same )?command again/i.test(r.last);
const show = (r) => `${r.code} ${r.out.trim()} ${r.err.trim()}`;

// ---- the parts on their own ----
const noKeep = { keep: new Set(), keepAtLeast: {} };
check('floor: only what is above it may go', spareOf('fish', 25, { ...noKeep, keepAtLeast: { fish: 20 } }) === 5 && spareOf('fish', 20, { ...noKeep, keepAtLeast: { fish: 20 } }) === 0 && spareOf('fish', 3, { ...noKeep, keepAtLeast: { fish: 20 } }) === 0);
check('floor: a kept item never goes, whatever its floor says', spareOf('fish', 900, { keep: new Set(['fish']), keepAtLeast: { fish: 1 } }) === 0);
check('floor: an item called like a built-in word has no floor by accident', spareOf('constructor', 7, noKeep) === 7);
check('best buyer: the one that pays the most per item', bestBuyer('log', MERCHANTS)?.name === 'Good Wood Buyer' && bestBuyer('odd_stone', MERCHANTS) === null);
{ const at = (items, o) => sale(items, MERCHANTS, new Set(), 'log', { over: 0, ...o });
  check('sale: whole batches only, from above the floor', at({ log: 23 }, { keepAtLeast: { log: 10 } })?.act?.[3] === 10, JSON.stringify(at({ log: 23 }, { keepAtLeast: { log: 10 } })));
  check('sale: 4 above the floor is not a batch of 5: no sale', !at({ log: 14 }, { keepAtLeast: { log: 10 } })); }
check('checkKeepAtLeast refuses what is not a whole number, an item id or an object', ['20', 1.5, -1, null].every((v) => throws(() => checkKeepAtLeast({ fish: v }))) && throws(() => checkKeepAtLeast(['fish'])) && throws(() => checkKeepAtLeast({ 'a b': 1 })));
check('sell: "never" is a setting; any other word is refused', checkConfig({ sell: 'never' }).sell === 'never' && /never/.test(throws(() => checkConfig({ sell: 'Never' })) ?? '') && describeSell('never').startsWith('never'));
check('spend, tools, quests, takeback: accepted, with defaults when left out', (() => { const c = checkConfig({}); return c.spend.crystalFloor === 100 && c.spend.foodPerDay === 10 && c.tools.perDay === 1 && c.quests === 'ask' && c.takeback === true && c.spend.crystalPerDay === null && checkConfig({ spend: { crystalPerDay: 50 } }).spend.crystalFloor === 100; })());
check('spend, tools, quests, takeback: a wrong value or field stops the start, in words', [{ spend: { foodPerDay: -1 } }, { spend: { crystal: 5 } }, { tools: { buy: 'axe' } }, { tools: { perDay: 1.5 } }, { quests: 'yes' }, { takeback: 'true' }, { tools: [] }].every((c) => throws(() => checkConfig(c))));
{ const now = Date.parse('2026-12-16T12:00:00Z'), old = [{ id: 'a', open: true, at: '2026-12-16T11:00:00Z' }, { id: 'b', open: true, at: '2026-12-15T11:59:00Z' }, { id: 'c', open: true, at: '2026-12-16T11:00:00Z' }];
  const j = joinSeen([{ id: 'c', open: false }], old, now);
  check('remembered sources: the newest answer wins, a missing one stays, one from 24 hours ago is dropped', j.map((r) => `${r.id}${r.open}`).join() === 'cfalse,atrue', JSON.stringify(j)); }
{ const rows = [{ id: 'x', skill: 'mining', level: 11, open: true }, { id: 'y', skill: 'mining', level: 11, open: true }, { id: 'z', skill: 'mining', level: 21, open: false, why: 'level_too_low' }];
  check('a skill word: the best open source, the first one at the same level', pickSource('mine', rows).id === 'x' && pickSource('Mining,', rows).id === 'x');
  check('a skill the agent has, with no place on the list: the answer says places can be full', /all its spots are taken/.test(throws(() => pickSource('hack', rows, undefined, new Set(['hacking']))) ?? '')); }
{ const base = { notes: [], context: { agent: { activeAction: null } }, needs: { hunger: { state: 'normal' } }, merchants: { merchants: MERCHANTS }, progression: { capabilities: { sources: SOURCES } } }, cfg = (o) => ({ ...checkConfig(o) });
  const full = { ...base, notes: [], inventory: { items: { log: 900, crystal: 5 }, load: { state: 'overburdened', heaviestItem: 'log' } } };
  check('"sell": "never": a full bag sends no sale, and the reason says what to do', /sell 100/.test(decide(full, cfg({ sell: 'never' })).wait ?? ''), JSON.stringify(decide(full, cfg({ sell: 'never' }))));
  check('...and the same bag without it does sell (so the check above can fail)', decide({ ...full, notes: [] }, cfg({})).act?.[0] === 'trade');
  check('the heaviest item is at its floor: the next one is sold', decide({ ...full, notes: [], inventory: { items: { log: 900, fish: 30 }, load: { state: 'loaded', heaviestItem: 'log' } }, merchants: { merchants: MERCHANTS.slice(1) } }, cfg({ keepAtLeast: { log: 900 } })).act?.[2] === 'fish'); }

// ---- schedule ----
{ const f = folder(), r = await f.run('schedule farming 40 hacking 20');
  check('schedule: two blocks with the best open place of each skill', good(r) && JSON.stringify(r.cfg.schedule) === JSON.stringify(PLAN.schedule) && r.cfg.jobs === undefined && r.cfg.mode === undefined, show(r));
  check('schedule: the places and their levels are printed', /farming: rice \(a level 21 place\)/.test(r.out) && /hacking: router \(a level 11 place\)/.test(r.out), r.out);
  check('schedule: the old file is in backups/, and no lock file is left', f.backups().length === 1 && !fs.existsSync(path.join(f.dir, '.settings.lock')));
  check('schedule: it only reads (never connects, no action)', r.calls.every((c) => c.startsWith('progression ')), r.calls.join('; '));
  const again = await f.run('schedule farming 40 hacking 20');
  check('schedule again: "set like this already", nothing written, still done', good(again) && !again.changed && /already/.test(again.last) && f.backups().length === 1, show(again)); }
for (const [line, want] of [['schedule farm 40, then hack 20 min', 'rice:40 router:20'], ['schedule Farming 40min and hacking 20', 'rice:40 router:20'], ['schedule work 30 wood 10', 'work:30 pine:10'], ['schedule farm 10 farm 20', 'rice:10 rice:20'], ['schedule relay 15 wheat 5', 'relay:15 wheat:5']]) {
  const r = await folder().run(line);
  check(`"${line}" is understood`, good(r) && r.cfg.schedule.map((b) => `${b.jobs[0] ?? 'work'}:${b.minutes}`).join(' ') === want && new Set(r.cfg.schedule.map((b) => b.name)).size === r.cfg.schedule.length, show(r)); }
{ const r = await folder({ cfg: PLAN }).run('schedule mining'), s = await folder({ cfg: PLAN }).run('schedule hacking'), w = await folder({ cfg: PLAN }).run('schedule work');
  check('schedule with one skill: one job all the time, and the old plan is gone', good(s) && s.cfg.schedule === undefined && s.cfg.jobs.join() === 'router' && s.cfg.mode === 'gather', show(s));
  check('schedule work: profession work, no City read', good(w) && w.cfg.mode === 'work' && w.calls.length === 0, show(w));
  check('schedule with a skill this agent has no place for: refused, the plan stays', no(r) && r.cfg.schedule.length === 2, show(r)); }
for (const [line, why] of [['schedule', /say what/], ['schedule farming 40 hacking', /no number of minutes after "hacking"/], ['schedule 40 farming', /skill comes first/], ['schedule farming 0 hacking 20', /1 to 1440/], ['schedule farming 1441 hacking 20', /1 to 1440/], ['schedule farming 1.5 hacking 20', /whole number/], ['schedule melon 10 farm 10', /closed to this agent.*level_too_low/], ['schedule infiltration 10 farm 10', /no place for infiltration.*level_too_low/], ['schedule framing 10 farm 10', /"framing" is not a skill.*farming/], [`schedule ${'farm 1 '.repeat(25).trim()}`, /at most 24/], ['schedule farm 10 --fast', /does not go with/]]) {
  const r = await folder({ cfg: PLAN }).run(line);
  check(`"${line.slice(0, 40)}" is refused, with the reason and what to type`, no(r) && why.test(r.last), show(r)); }

// ---- a place that is full is not on the City's list ----
{ const f = folder({ w: world({ sources: SOURCES.filter((s) => s.sourceId !== 'rice') }) });
  const r = await f.run('schedule farm 10 hack 10');
  check('no list from the driver yet: the City is asked three times, and the answer says a better place may be full', good(r) && r.calls.length === 3 && /higher one may be full/.test(r.out) && r.cfg.schedule[0].jobs[0] === 'wheat', show(r));
  f.setWorld(world()); await f.raw1(['--config', 'driver.json', '--fast', '--ticks', '1']);
  const st = JSON.parse(f.read('status.json'));
  check('the running driver writes what it saw, for whom, and the settings it knows', st.sources.some((s) => s.id === 'rice' && Date.parse(s.at)) && st.agentId === 'agent-test-1' && st.settings === SETTINGS_SHAPE && st.bagCounts.fish === 40, JSON.stringify(st).slice(0, 400));
  f.setWorld(world({ sources: SOURCES.filter((s) => s.sourceId !== 'rice') }));
  const b = await f.run('schedule farm 10 hack 10');
  check('rice is full now, but the driver saw it: rice is chosen, after one read', good(b) && b.cfg.schedule[0].jobs[0] === 'rice' && b.calls.length === 1 && /rice \(a level 21 place\), from the driver's list/.test(b.out), show(b));
  await f.raw1(['--config', 'driver.json', '--fast', '--ticks', '1']);
  check('a restart of the driver does not forget rice', JSON.parse(f.read('status.json')).sources.some((s) => s.id === 'rice'));
  f.setWorld(world({ sources: SOURCES.map((s) => (s.sourceId === 'rice' ? { ...s, failureReason: 'level_too_low' } : s)) }));
  const c = await f.run('schedule farm 10 hack 10');
  check('the City shows rice as closed now: the newest answer wins', good(c) && c.cfg.schedule[0].jobs[0] === 'wheat', show(c)); }
{ const f = folder({ w: world({ hidden: true }) });
  const st = (o) => fs.writeFileSync(path.join(f.dir, 'status.json'), JSON.stringify({ agentId: 'agent-test-1', sourcesAt: new Date(Date.now() - 23 * 3_600_000).toISOString(), sources: [{ id: 'rice', skill: 'farming', level: 21, open: true }], ...o }));
  const env = { FAKE_CITY_HIDE: '1' };
  f.setWorld(world({ agent: { ...world().agent, id: 'somebody-else' } }));   // the fake City answers 404 for our agent
  const none = await f.run('schedule farming', env); check('the City answers 404 and there is no list: refused', no(none) && /no list from the last 24 hours/.test(none.last), show(none));
  st({}); const yes = await f.run('schedule farming', env); check('the City answers 404: the driver\'s list, 23 hours old, is used', good(yes) && yes.cfg.jobs[0] === 'rice', show(yes));
  st({ sourcesAt: new Date(Date.now() - 25 * 3_600_000).toISOString() }); const old = await f.run('schedule hacking', env); check('...25 hours old: refused', no(old), show(old));
  st({ agentId: 'another-agent' }); const other = await f.run('schedule farming 10 farm 20', env); check('...a list for another agent: refused', no(other), show(other)); }

// ---- block, blocks ----
for (const [line, want] of [['block hacking 30', '40 30'], ['block 2 30', '40 30'], ['block hack to 30', null], ['block farm 10 min', '10 20'], ['blocks 20 40', '20 40'], ['blocks 20, 40', '20 40'], ['block add wood 5', '40 20 5'], ['block add lunch fish 5', null], ['block add Lunch wood 5', '40 20 5'], ['block off farming', '20'], ['block off 2', '40'], ['block add farm 5', '40 20 5'], ['block add work 5', '40 20 5']]) {
  const r = await folder({ cfg: PLAN }).run(line);
  check(`"${line}": ${want ? `minutes ${want}` : 'refused'}`, want ? good(r) && r.cfg.schedule.map((b) => b.minutes).join(' ') === want && !throws(() => checkConfig(r.cfg)) : no(r), show(r)); }
{ const f = folder({ cfg: PLAN }); await f.run('block add farm 5'); const r = await f.run('block add farm 6');
  check('block add: a name that is taken gets a number', r.cfg.schedule.map((b) => b.name).join() === 'farming,hacking,farming-2,farming-3', show(r)); }
for (const [line, why] of [['block', /say the block/], ['block fishing 30', /no block "fishing".*1 = farming \(40 min\)/], ['block 3 30', /no block/], ['block 0 30', /no block/], ['block farming', /say the block/], ['blocks 20', /2 blocks and you gave 1 number\./], ['blocks', /every block/], ['block add wood', /say the skill/], ['block add craft 10', /say craft, the recipe/], ['block add hacking wood 5', /already/], ['block add 5 wood 5', /can't be a block's name/], ['block off', /say which/], ['block off fishing', /no block/]]) {
  const r = await folder({ cfg: PLAN }).run(line);
  check(`"${line}" is refused, with the reason and what to type`, no(r) && why.test(r.last), show(r)); }
{ const one = { schedule: [PLAN.schedule[0]] }, full = { schedule: Array.from({ length: 24 }, (_, i) => ({ name: `b${i}`, jobs: ['rice'], minutes: 5 })) };
  const a = await folder({ cfg: one }).run('block off farming'), b = await folder().run('block add wood 5'), c = await folder().run('blocks 20 40'), d = await folder({ cfg: full }).run('block add wood 5'), e = await folder({ cfg: one }).run('block add hack 5');
  check('block off: the only block stays', no(a) && /only block/.test(a.last), show(a));
  check('block add and blocks with no plan: refused, "say the whole plan", and the City is not asked', no(b) && no(c) && /whole plan/.test(b.last) && b.calls.length === 0, show(b));
  check('block add with one job (round 4 stranger test): the example keeps the job the agent has and adds the block asked for', /the job you have now first\. For example, type: .*schedule [\w.-]+ 30 wood 5 \(30 is only an example/.test(b.last) && !/farming 40 hacking 20/.test(b.last), show(b));
  check('block add: a 25th block is refused', no(d) && /the most/.test(d.last), show(d));
  check('block add works on a plan of one block', good(e) && e.cfg.schedule.length === 2, show(e)); }

// ---- keep, sell, run-hours ----
{ const f = folder({ cfg: { jobs: ['wheat'], keep: ['log'] } });
  const a = await f.run('keep 20 fish'); check('keep 20 fish', good(a) && a.cfg.keepAtLeast.fish === 20 && a.cfg.keep.join() === 'log', show(a));
  const b = await f.run('keep all fish'); check('keep all fish replaces the 20', good(b) && b.cfg.keep.join() === 'log,fish' && b.cfg.keepAtLeast === undefined, show(b));
  const c = await f.run('keep 5 fish'); check('keep 5 fish replaces "all"', good(c) && c.cfg.keep.join() === 'log' && c.cfg.keepAtLeast.fish === 5, show(c));
  const d = await f.run('keep off fish'); check('keep off fish', good(d) && d.cfg.keepAtLeast === undefined && d.calls.length === 0, show(d));
  const e = await f.run('keep off fish'); check('keep off for an item that is not kept: refused, and it lists what is kept', no(e) && /Kept now: log/.test(e.last), show(e));
  const g = await f.run('keep all Silver Ring'); check('an item in two words, not in the bag, known to the City', good(g) && g.cfg.keep.includes('silver_ring') && g.calls.some((x) => x === 'definition item silver_ring'), show(g)); }
for (const [line, why] of [['keep', /start|say how many/], ['keep 20', /which item/], ['keep fish 20', /keep 20 fish/], ['keep 1.5 fish', /whole number/], ['keep 0 fish', /from 1/], ['keep -5 fish', /from 1/], ['keep 1e2 fish', /whole number/], ['keep 20 fsh', /no item called "fsh"/], ['keep 20 stone', /Did you mean: odd_stone/], ['keep 20 crystal', /crystal is never sold/], ['sell', /say one number/], ['sell 1', /from 2/], ['sell 1000001', /1000000/], ['sell lots', /whole number/], ['sell fish 20', /say one number/], ['run-hours', /0.5 to 720/], ['run-hours 0', /0.5 to 720/], ['run-hours 721', /0.5 to 720/], ['run-hours ten', /0.5 to 720/]]) {
  const r = await folder({ cfg: PLAN }).run(line);
  check(`"${line}" is refused, with the reason and what to type`, no(r) && why.test(r.last), show(r)); }
{ const down = await folder({ w: world({ definitionFails: true }) }).run('keep 20 silver_ring');
  check('keep: the City can\'t confirm the item: refused, "try again"', no(down) && /can't be checked/.test(down.last), show(down));
  const f = folder({ cfg: { jobs: ['wheat'], sell: { over: 100, keepFood: 55 } } });
  const a = await f.run('sell 200'); check('sell 200 keeps the food reserve', good(a) && a.cfg.sell.over === 200 && a.cfg.sell.keepFood === 55, show(a));
  const b = await f.run('sell never'); check('sell never: saved, and it says crystal stops and the food reserve is gone', good(b) && b.cfg.sell === 'never' && /no crystal/.test(b.last) && /55 is no longer set/.test(b.last), show(b));
  const c = await f.run('sell full'); check('sell full', good(c) && c.cfg.sell === null, show(c));
  const d = await f.run('run-hours 1.5'); check('run-hours 1.5', good(d) && d.cfg.maxRunHours === 1.5, show(d));
  check('no setting command asked the City for anything', [a, b, c, d].every((x) => x.calls.length === 0)); }

// ---- a running driver obeys the two new rules ----
{ const f = folder({ cfg: { jobs: ['wheat'], keepAtLeast: { fish: 30 }, sell: { over: 5, keepFood: 0 } }, w: world({ items: { crystal: 5, fish: 40 } }) });
  await f.raw1(['--config', 'driver.json', '--fast', '--ticks', '4']); const left = JSON.parse(f.read('world.json')).items.fish;
  check('a run with keepAtLeast fish 30: 10 of 40 are sold, 30 stay', left === 30, left);
  const g = folder({ cfg: { jobs: ['wheat'], sell: 'never' }, w: world({ items: { crystal: 5, fish: 400, log: 400 }, loadAt: 10 }) });
  await g.raw1(['--config', 'driver.json', '--fast', '--ticks', '4']);
  check('a run with "sell": "never": no trade is sent', !/^trade /m.test(g.read('calls.log')) && /^gather /m.test(g.read('calls.log')), g.read('calls.log').slice(0, 300));
}

// ---- the file: a 0.5.0 file, Windows, mistakes, two at once ----
{ const old = JSON.parse(fs.readFileSync(path.join(HERE, 'driver.example.json'), 'utf8')), c = checkConfig({ ...old, agentId: 'agent-test-1' });
  check('a 0.5.0 driver.json loads as before: no floor, no limit for a day', JSON.stringify(c.keepAtLeast) === '{}' && c.spend.crystalPerDay === null && c.sell.over === 100);
  const f = folder({ cfg: { ...old, agentId: 'agent-test-1' } }); const r = await f.run('run-hours 24');
  check('...and a command that changes nothing leaves its bytes alone', good(r) && !r.changed, show(r)); }
{ const r = await folder({ raw: '\uFEFF{\r\n  "agentId": "agent-test-1",\r\n  "jobs": ["wheat"]\r\n}\r\n' }).run('sell 200'); check('a file saved by Notepad (BOM, CRLF) is read and changed', good(r) && r.cfg.sell.over === 200, show(r));
  const b = await folder({ raw: '{ "skillDir": "C:\\Users\\ana\\city", "agentId": "agent-test-1" }' }).run('sell 200'); check('a Windows path with single backslashes: refused, in plain words', no(b) && /setup/.test(b.last), show(b));
  const c = await folder({ raw: '{ "agentId": "agent-test-1", }' }).run('sell 200'); check('a broken file: refused, untouched', no(c), show(c));
  const d = await folder({ cfg: null }).run('sell 200'); check('no settings file: refused, and nothing is created', no(d) && /there is no driver.json/.test(d.last), show(d));
  const e = folder({ name: 'night plan.json' }), er = await e.run('sell 200'); check('--config with a space in the name: changed, and every "type:" names it in quotes', good(er) && /--config night plan\.json|--config "night plan\.json"/.test(er.last), show(er));
  const g = await folder({ cfg: { jobs: ['wheat'], tickSeconds: 1 } }).run('sell 200'); check('another setting in the file is wrong: refused, and it names that one', no(g) && /tickSeconds/.test(g.last), show(g)); }
{ const f = folder({ cfg: PLAN }), rs = await Promise.all(['sell 200', 'run-hours 8', 'keep 20 fish', 'keep all log', 'block farming 11', 'block hacking 12'].map((l) => f.run(l))), c = JSON.parse(f.read('driver.json'));
  check('six commands at the same moment: every change is there', rs.every((r) => r.code === 0) && c.sell.over === 200 && c.maxRunHours === 8 && c.keepAtLeast.fish === 20 && c.keep.join() === 'log' && c.schedule.map((b) => b.minutes).join() === '11,12', JSON.stringify(c)); }
{ const f = folder(); fs.writeFileSync(path.join(f.dir, '.settings.lock'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  const t = new Date(Date.now() - 120_000); fs.utimesSync(path.join(f.dir, '.settings.lock'), t, t);
  const r = await f.run('sell 200'); check('a lock file left from two minutes ago does not block', good(r), show(r)); }

// ---- what the stranger test of 2026-12-16 found ----
{ const p = (cfg, w = world()) => folder({ cfg: { jobs: ['wheat'], ...cfg }, w }).run('prices');
  const nv = await p({ sell: 'never' }), all = await p({ keep: ['fish'] }), food = await p({ food: ['fish'], sell: { over: 5, keepFood: 30 } }), full = await p({ food: ['fish'] }), plain = await p({});
  check('prices with sell never: says the driver sells none of it', good(nv) && /The driver sells none of it/.test(nv.last) && /The agent has 100 crystal now/.test(nv.last), show(nv));
  check('prices with keep all fish: only the log counts as sellable', good(all) && /fish: .*Your settings keep it\./.test(all.out) && /sell about 5 crystal of it/.test(all.last), show(all));
  check('prices with a food reserve of 30: 10 of 40 fish', good(food) && /sell 10 of it: 67 crystal/.test(food.out), show(food));
  check('prices with no sell line: food is kept, and it says it is food', good(full) && /keep it \(it is food\)/.test(full.out), show(full));
  const line = await p({ sell: { over: 50 } }); check('prices with a sell line of 50: 40 fish and 12 logs are not sold now, and it says why', good(line) && /fish: .*only when there are more than 50: not now/.test(line.out) && /sell about 0 crystal of it now/.test(line.last), show(line));
  const k = folder(), k1 = await k.run('keep 20 fish'), k2 = await k.run('keep 200 fish'), k3 = await k.run('keep all fish'); check('a second keep says what it was before', !/Before/.test(k1.last) && /Before, it kept 20\./.test(k2.last) && /Before, it kept 200\./.test(k3.last), k2.last);
  check('prices with no keeps: no extra words about the settings', good(plain) && !/Your settings/.test(plain.out), show(plain)); }
{ const f = folder({ cfg: PLAN }), a = await f.run('schedule wood 30'), b = await f.run('schedule farm 30 hack 30'), c = await f.run('schedule wood 10 farm 10');
  check('a new plan says which plan it replaces', /replaces the old plan \(farming 40 min, then hacking 20 min/.test(a.last) && /replaces the old plan \(woodcutting 30 min, again and again\)/.test(b.last) && /replaces/.test(c.last), `${a.last} | ${b.last}`); }
{ const f = folder({ cfg: { jobs: ['wheat'], keep: ['log'], keepAtLeast: { fish: 20 }, sell: { over: 100 } } }); await f.raw1(['--config', 'driver.json', '--fast', '--ticks', '1']);
  const st = JSON.parse(f.read('status.json')); check('status.json has the selling rules in words', /more than 100/.test(st.rules) && /all log, 20 fish/.test(st.rules), st.rules);
  const L = statusLines(f.dir, Date.now(), { alive: () => true }).lines; fs.writeFileSync(path.join(f.dir, 'status.json'), JSON.stringify({ ...st, state: 'running', endAt: new Date(Date.now() + 86_400_000).toISOString() }));
  const M = statusLines(f.dir, Date.now(), { alive: () => true }).lines.join('\n');
  check('status: the selling rules, and a run limit that says "tomorrow"', /^Selling: an item is sold when/m.test(M) && /by itself at \d\d:\d\d tomorrow/.test(M), `${M} ${L.length}`);
  fs.writeFileSync(path.join(f.dir, 'PAUSE'), JSON.stringify({ by: 'owner', until: new Date(Date.now() + 600_000).toISOString() }));
  const h = await f.run('holds'); check('holds during a pause: says paused, never "no holds"', good(h) && /your pause, by owner: until/.test(h.out) && /end your pause, type: .*resume/.test(h.last) && !/no holds/.test(h.last), show(h)); }

// ---- the outside review of 2026-12-16 (H1, H2, M1 to M7, L1 to L10) ----
{ const dead = spawnSync(process.execPath, ['-e', '']).pid; let lost = 0, wrong = 0;
  for (let i = 0; i < 6; i++) { const f = folder(); fs.writeFileSync(path.join(f.dir, '.settings.lock'), JSON.stringify({ pid: dead, at: new Date().toISOString() }) + '\n');
    const ids = ['fish', 'log', 'odd_stone', 'silver_ring', 'noodles'], rs = await Promise.all(ids.map((x, k) => f.run(`keep ${k + 2} ${x}`))), c = JSON.parse(f.read('driver.json'));
    ids.forEach((x, k) => { if (good(rs[k]) && c.keepAtLeast?.[x] !== k + 2) lost++; if (!good(rs[k])) wrong++; }); }
  check('H1: a lock left by a dead command, then five commands at once, six times: no "done" is lost', lost === 0 && wrong === 0, `lost ${lost}, refused ${wrong}`);
  const d = tmp(), f = path.join(d, 'x.lock'), old = JSON.stringify({ pid: dead, id: 'a' }); fs.writeFileSync(f, old);
  const a = takeDriverLock(f, { pid: 111111, alive: (p) => p === 111111, strict: true });   // the fast one breaks the dead lock and has its own now
  const mark = fs.readdirSync(d).filter((n) => n.endsWith('.old')).length;
  const b = takeDriverLock(f, { pid: 222222, alive: (p) => p === 111111, strict: true });
  check('H1: after a dead lock is taken over, the next one is told who has it, and no marker stays', a === null && b === 111111 && mark === 0 && JSON.parse(fs.readFileSync(f, 'utf8')).pid === 111111, `${a} ${b} ${mark}`);
  check('H1: a folder that can\'t be written to is never "you have the lock"', (() => { try { return takeDriverLock(path.join(d, 'no-such-folder', 'x.lock'), { strict: true }) !== null; } catch { return true; } })()); }
{ const u = (cfg, holds = {}) => { const d = tmp(), b = path.join(d, 'backups', '2026-12-16T00-00-00-000Z'); fs.mkdirSync(path.join(b, 'starter'), { recursive: true });
    if (Object.keys(holds).length) { fs.mkdirSync(path.join(d, 'holds')); for (const [n, j] of Object.entries(holds)) fs.writeFileSync(path.join(d, 'holds', `${n}.json`), JSON.stringify(j)); }
    fs.copyFileSync(path.join(HERE, 'driver.mjs'), path.join(d, 'driver.mjs')); fs.writeFileSync(path.join(b, 'starter', 'driver.mjs'), 'old\n');
    fs.writeFileSync(path.join(b, 'update.json'), JSON.stringify({ starter: { folder: fs.realpathSync(d), from: '0.5.0', to: '0.6.0', files: { 'driver.mjs': { from: 'x', to: gitBlobSha(fs.readFileSync(path.join(d, 'driver.mjs'))) } } } }));
    fs.writeFileSync(path.join(d, 'driver.json'), JSON.stringify({ agentId: 'agent-test-1', ...cfg }));
    return new Promise((ok) => execFile(process.execPath, ['driver.mjs', 'update', '--undo'], { cwd: d }, (e, out) => ok({ code: e ? e.code : 0, out, back: fs.readFileSync(path.join(d, 'driver.mjs'), 'utf8') === 'old\n' }))); };
  const a = await u({ keepAtLeast: { fish: 20 } }), b = await u({ sell: 'never' }), c = await u({ sell: { over: 100 } });
  check('H2: update --undo to 0.5.0 with a floor: refused, and it says what to type', a.code === 1 && !a.back && /keep all fish/.test(a.out), a.out);
  check('H2: ...with sell never: refused; with neither: it goes back', b.code === 1 && !b.back && /sell full/.test(b.out) && c.code === 0 && c.back, `${b.out} ${c.out}`);
  // round 4: 0.5.0 has no "takeback": false and no holds/
  const later = new Date(Date.now() + 3_600_000).toISOString(), past = new Date(Date.now() - 60_000).toISOString();
  const e = await u({ takeback: false }), g = await u({}, { race: { by: 'race', until: later } }), h = await u({}, { race: { by: 'race', until: past } }), k = await u({ takeback: true });
  check('R4: update --undo to 0.5.0 with "takeback": false: refused, and it says which line to take out', e.code === 1 && !e.back && /"takeback": false/.test(e.out), e.out);
  check('R4: ...with a hold on: refused, and it says what to type', g.code === 1 && !g.back && /node driver\.mjs release race/.test(g.out), g.out);
  check('R4: ...a hold whose time has passed, or "takeback": true: it goes back', h.code === 0 && h.back && k.code === 0 && k.back, `${h.out} ${k.out}`);
  // outside review of round 4, L3: a plan where every block crafts: "block off" would refuse the last block, so it says to set a plan; "takeback": false alone is not "Also"
  const m = await u({ schedule: [{ mode: 'craft', recipe: 'saw_planks', minutes: 20 }] });
  check('R4 review L3: ...every block crafts: refused, and it says to set a plan, not "block off 1"', m.code === 1 && !m.back && /schedule farming 40 hacking 20/.test(m.out) && !/block off 1/.test(m.out), m.out);
  check('R4 review L3: ..."takeback": false alone: one plain step, no "Also"', !/Also open/.test(e.out) && /Open driver\.json and take out/.test(e.out), e.out); }
{ const f = folder({ cfg: { jobs: ['wheat'], sell: { over: 5 } } }), cfg = checkConfig(JSON.parse(f.read('driver.json')));
  check('M1: the selling rules are read again before a sale', sellingChanged(f.file, cfg) === false && (await f.run('sell never')).code === 0 && sellingChanged(f.file, cfg) === true);
  // end to end: the helper changes the settings while the driver reads the shops, after it read the settings
  const g = folder({ cfg: { jobs: ['wheat'], sell: { over: 5, keepFood: 0 } } }), h = path.join(g.dir, 'slow.mjs');
  fs.writeFileSync(h, `import fs from 'node:fs'; import { spawnSync } from 'node:child_process';\nif (process.argv[2] === 'merchants') { const c = JSON.parse(fs.readFileSync(${JSON.stringify(g.file)}, 'utf8')); c.sell = 'never'; fs.writeFileSync(${JSON.stringify(g.file)}, JSON.stringify(c)); }\nconst r = spawnSync(process.execPath, [${JSON.stringify(path.join(HERE, 'fake-city.mjs'))}, ...process.argv.slice(2)], { encoding: 'utf8' }); process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exitCode = r.status;`);
  await g.raw1(['--config', 'driver.json', '--fast', '--ticks', '3'], { MCITY_HELPER: h });
  check('M1: "sell never" while the driver reads: no trade goes out', !/^trade /m.test(g.read('calls.log')) && /selling settings were changed/.test(g.read('log.jsonl')), g.read('calls.log')); }
{ const f = folder(); fs.writeFileSync(path.join(f.dir, 'other.json'), f.read('driver.json')); fs.writeFileSync(path.join(f.dir, 'status.json'), JSON.stringify({ settings: SETTINGS_SHAPE, config: 'driver.json', tickSeconds: 60, pid: process.pid, at: new Date().toISOString(), state: 'running' }));
  const r = await f.run('sell 200 --config other.json'), s = await f.run('sell 200');
  check('M2: another settings file than the running driver\'s: it says so', good(r) && /running driver uses driver\.json, not other\.json/.test(r.last) && /Your running driver uses it/.test(s.last), `${r.last} | ${s.last}`); }
{ const f = folder({ cfg: { jobs: ['wheat'], sell: { over: 100 } } }), a = await f.run('keep 200 fish'), b = await f.run('sell 300'), c = await f.run('sell 100');
  check('M3: a floor above the sell line: a warning with a better line', /Careful: .*sell 300/.test(a.last) && !/Careful/.test(b.last) && /Careful/.test(c.last), `${a.last} | ${b.last}`); }
check('M4: a setting name in the wrong case, and a name that is there twice, are said', oddNames('{"keepatleast":{"fish":1},"a":{"sell":1,"sell":2},"sell":null,"sell":{"over":5}}').length === 2 && oddNames(fs.readFileSync(path.join(HERE, 'driver.example.json'), 'utf8')).length === 0 && oddNames('{"my note":"x \\"sell\\": y"}').length === 0);
{ const f = folder({ cfg: { jobs: ['wheat'], keepatleast: { fish: 20 } } }), r = await f.raw1(['--config', 'driver.json', '--fast', '--dry-run', '--once']), s = await f.run('sell 200');
  check('M4: ...in a dry run and in a command', /the name is "keepAtLeast"/.test(r.err) && good(s) && /the name is "keepAtLeast"/.test(s.out), `${r.err} ${s.out}`); }
{ const f = folder({ w: world({ agent: { ...world().agent, id: 'x' } }) }); fs.writeFileSync(path.join(f.dir, 'status.json'), JSON.stringify({ sourcesAt: new Date().toISOString(), sources: [{ id: 'others_melon', skill: 'farming', level: 99, open: true }] }));
  const r = await f.run('schedule farming'); check('M5: a list that names no agent is not used', no(r) && !/others_melon/.test(r.out) && /leave it running/.test(r.last), show(r)); }
{ const f = folder({ cfg: { mode: 'work' } }); await f.raw1(['--config', 'driver.json', '--fast', '--ticks', '2']); check('M6: a driver in work mode writes the list of sources too', JSON.parse(f.read('status.json')).sources?.length === SOURCES.length); }
{ const f = folder(), was = f.read('driver.json'); fs.mkdirSync(path.join(f.dir, 'backups')); for (let i = 10; i < 22; i++) fs.writeFileSync(path.join(f.dir, 'backups', `driver.json.2099-01-${i}T00-00-00-000Z`), 'later');
  const r = await f.run('sell 200'); check('M7: the new safety copy stays, also when older ones have a later date', good(r) && f.backups().some((n) => fs.readFileSync(path.join(f.dir, 'backups', n), 'utf8') === was), f.backups().join()); }
{ const e = folder({ name: 'my file.json' }), r = await e.run('sell 200'); check('L1: a file name with a space is in quotes in what to type', /--config "my file\.json"$/.test(r.last), r.last);
  const o = folder(), away = tmp(), x = await new Promise((ok) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), 'holds', '--config', o.file], { cwd: away }, (_, out) => ok(out))); check('L2: the pause line names the settings\' folder, not this one', x.includes(`--config "${o.file}" pause 60`) || x.includes(`--config "${path.join(fs.realpathSync(o.dir), 'driver.json')}" pause 60`), x); }
{ const f = folder({ cfg: { schedule: [{ jobs: ['pine'], minutes: 5 }, { mode: 'work', minutes: 5 }, { name: 'lunch and dinner', jobs: ['rice'], minutes: 5 }] } }), a = await f.run('block pine 30 min'), b = await f.run('block work 31'), c = await f.run(['block', 'lunch and dinner', '32']), d = await f.run('block lunch and dinner 33');
  check('L3: a block is found by the name the list shows, also with "and" in it', [a, b, c, d].every(good) && d.cfg.schedule.map((x) => x.minutes).join() === '30,31,33', show(a) + show(d)); }
{ const f = folder(), r = await f.raw1(['kepp', '20', 'fish']), u = await f.run('KEEP 20 fish'), o = await f.raw1(['--ticks', '5', 'keep', '20', 'fish']);
  check('L5: a wrong command ends with "not done:", exit 2; capital letters are fine', r.code === 2 && /^not done: there is no command "kepp"/m.test(r.out) && good(u) && o.code === 2 && /^not done: /m.test(o.out), r.out + show(u) + o.out); }
if (process.platform !== 'win32' && process.getuid?.() !== 0) { const f = folder(); fs.chmodSync(f.file, 0o600); await f.run('sell 200'); const m = fs.statSync(f.file).mode & 0o777; fs.chmodSync(f.file, 0o444); const r = await f.run('sell 300');
  const g = folder(), real = path.join(g.dir, 'real.json'); fs.renameSync(g.file, real); fs.symlinkSync(real, g.file); const l = await g.run('sell 200');
  check('L4, L6: the file keeps its permissions, a read-only file is refused in plain words with no new copy, a link stays a link', m === 0o600 && no(r) && /read-only/.test(r.last) && f.backups().length === 1 && good(l) && fs.lstatSync(g.file).isSymbolicLink() && JSON.parse(fs.readFileSync(real, 'utf8')).sell.over === 200, show(r) + f.backups().length); }
{ const bad = { name: 'Odd Cart', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 }, trade: { merchantName: 'Odd Cart', itemId: 'fish', minQuantity: 3, batchMultiple: 3 } };
  const d = decide({ notes: [], context: { agent: {} }, needs: { hunger: { state: 'hungry' } }, inventory: { items: { crystal: 50, fish: 40 }, load: {} }, merchants: { merchants: [bad] }, progression: { capabilities: { sources: SOURCES } } }, checkConfig({ sell: 'never' }));
  check('L9: a food shop that would take another item than crystal is never used', d.act?.[0] !== 'trade', JSON.stringify(d)); }
check('L10: "other" is our own word, not a skill', /is not a skill/.test(throws(() => pickSource('other', [{ id: 'x', skill: 'other', level: 1, open: true }])) ?? ''));

// ---- the reviewer's second look (N1 to N4, L1, L2, L4) ----
{ const g = folder({ cfg: { mode: 'work', sell: null }, w: world() }), h = path.join(g.dir, 'h.mjs'), wrap = (body) => fs.writeFileSync(h, `import fs from 'node:fs'; import { spawnSync } from 'node:child_process';\nconst a = process.argv.slice(2), flag = ${JSON.stringify(path.join(g.dir, 'flag'))};\n${body}\nconst r = spawnSync(process.execPath, [${JSON.stringify(path.join(HERE, 'fake-city.mjs'))}, ...a], { encoding: 'utf8' }); process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exitCode = r.status;`);
  // the same two faults on the list read (work mode) and on the normal read (gather mode) must end the same way
  for (const [what, over, want] of [['another program has the agent', null, (r, log, calls) => r.code === 1 && /control_lost/.test(log) && (calls.match(/^connect /gm) ?? []).length === 1],
    ['a City reset', { cityResetOn: 'progression' }, (r, log, calls) => r.code === 0 && /city_reset/.test(log) && !/control_lost/.test(log) && (calls.match(/^connect /gm) ?? []).length === 2]]) for (const mode of ['work', 'gather']) {
    const x = folder({ cfg: { mode, jobs: mode === 'work' ? [] : ['wheat'], sell: null }, w: world(over ?? {}) }), hx = path.join(x.dir, 'h.mjs');
    if (!over) fs.writeFileSync(hx, `import fs from 'node:fs'; import { spawnSync } from 'node:child_process';\nconst a = process.argv.slice(2), wf = ${JSON.stringify(path.join(x.dir, 'world.json'))}, w = JSON.parse(fs.readFileSync(wf, 'utf8'));\nif (a[0] === 'progression' && !w.otherLease) { fs.writeFileSync(wf, JSON.stringify({ ...w, connected: false, otherLease: true })); process.stderr.write('direct-control lease is no longer active; another controller may have claimed this agent\\n'); process.exit(1); }\nconst r = spawnSync(process.execPath, [${JSON.stringify(path.join(HERE, 'fake-city.mjs'))}, ...a], { encoding: 'utf8' }); process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exitCode = r.status;`);
    const r = await x.raw1(['--config', 'driver.json', '--fast', '--ticks', '4'], over ? {} : { MCITY_HELPER: hx });
    check(`N1, F1: ${mode} mode, ${what} at the read of the sources: ${over ? 'it reconnects and works on' : 'it stops and never connects again'}`, want(r, x.read('log.jsonl'), x.read('calls.log')), `${r.code} ${x.read('calls.log').replace(/\n/g, '; ').slice(0, 300)} ${x.read('log.jsonl').slice(-500)}`); }
  wrap(`if (a[0] === 'progression') { process.stderr.write('429 Too Many Requests {"error":"rate_limited","retryAfterMs":60000}\\n'); process.exit(1); }`);
  const was = g.read('calls.log').length; await g.raw1(['--config', 'driver.json', '--fast', '--once'], { MCITY_HELPER: h });
  check('N1: ...and "too many requests" on it waits like any other: logged, no action in that tick', /rate_limited/.test(g.read('log.jsonl')) && !/^work/m.test(g.read('calls.log').slice(was)), g.read('calls.log').slice(was)); }
{ const inv = (fish) => ({ notes: [], context: { agent: {} }, needs: { hunger: { state: 'normal' } }, inventory: { items: { crystal: 1, fish }, load: { state: 'normal' } }, merchants: { merchants: MERCHANTS }, progression: { capabilities: { sources: SOURCES } } });
  const sold = (fish, cfg, round) => { const d = decide(inv(fish), { ...checkConfig(cfg), sellRound: round }); return d.act?.[0] === 'trade' ? d.act[3] : 0; }, c = { sell: { over: 300 }, keepAtLeast: { fish: 200 } };
  check('N2: line 300, floor 200: 101 are sold, then not one by one in the same trip', sold(301, c, false) === 101 && sold(201, c, true) === 0 && sold(260, c, true) === 0 && sold(301, c, true) === 101);
  check('F2: a food reserve of 20, line 40: not one by one either', (() => { const g = { food: ['fish'], sell: { over: 40 } }; return sold(41, g, false) === 21 && sold(21, g, true) === 0; })());
  check('N2: without a floor the half line works as before', sold(160, { sell: { over: 300 } }, true) === 160 && sold(160, { sell: { over: 300 } }, false) === 0); }
{ const g = folder({ cfg: { jobs: ['wheat'], sell: { over: 5, keepFood: 0 } }, w: world({ items: { crystal: 5, fish: 40 }, expireOn: 'trade' }) }), h = path.join(g.dir, 'h.mjs');
  fs.writeFileSync(h, `import fs from 'node:fs'; import { spawnSync } from 'node:child_process';\nconst a = process.argv.slice(2), n = ${JSON.stringify(path.join(g.dir, 'n'))};\nif (a[0] === 'connect') { if (fs.existsSync(n)) { const c = JSON.parse(fs.readFileSync(${JSON.stringify(g.file)}, 'utf8')); c.sell = 'never'; fs.writeFileSync(${JSON.stringify(g.file)}, JSON.stringify(c)); } fs.writeFileSync(n, ''); }\nconst r = spawnSync(process.execPath, [${JSON.stringify(path.join(HERE, 'fake-city.mjs'))}, ...a], { encoding: 'utf8' }); process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exitCode = r.status;`);
  await g.raw1(['--config', 'driver.json', '--fast', '--ticks', '3'], { MCITY_HELPER: h });
  check('N3: "sell never" while the driver reconnects: the sale is not sent again', (g.read('calls.log').match(/^trade /gm) ?? []).length === 1 && JSON.parse(g.read('world.json')).items.fish === 40 && /not resending trade/.test(g.read('log.jsonl')), g.read('calls.log')); }
{ const f = folder(), pre = path.join(f.dir, 'pre.mjs'), go = (body) => { fs.writeFileSync(pre, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';\n${body}\nsyncBuiltinESMExports();`); return f.run('sell 200', { NODE_OPTIONS: `--import="${pathToFileURL(pre).href}"` }); }, busy = `const e = () => Object.assign(new Error('EBUSY: busy'), { code: 'EBUSY' });`;
  const a = await go(`${busy} const rd = fs.readFileSync, rn = fs.renameSync; let n = 0, hot = false; fs.renameSync = (x, y) => { rn(x, y); if (String(y).endsWith('driver.json')) hot = true; }; fs.readFileSync = (p, ...o) => { if (hot && String(p).endsWith('driver.json') && n++ < 2) throw e(); return rd(p, ...o); };`);
  check('N4: the new file is busy for a moment: done, and the old one is in backups/', good(a) && a.cfg.sell.over === 200 && f.backups().length === 1, show(a) + f.backups().length);
  fs.writeFileSync(f.file, JSON.stringify({ agentId: 'agent-test-1', jobs: ['wheat'] }));
  const b = await go(`${busy} const rn = fs.renameSync; fs.renameSync = (x, y) => { if (String(y).endsWith('driver.json')) throw e(); return rn(x, y); };`);
  check('L4: the file stays locked: not done in plain words, nothing changed, no new copy', no(b) && /Close the program that has it open/.test(b.last) && f.backups().length === 1, show(b) + f.backups().length);
  const was = f.read('driver.json'), n = f.backups().length;
  const m = await go(`const rn = fs.renameSync, ws = fs.writeFileSync; fs.renameSync = (x, y) => { rn(x, y); if (String(y).endsWith('driver.json')) ws(y, '{"agentId":"agent-test-1","jobs":["rice"]}'); };`);
  check('N4: another program wrote the file right after us: not done, and the old settings are in backups/', m.code === 1 && /^not done: .*changed by something else/.test(m.last) && m.ends === 1 && f.backups().length === n + 1 && f.backups().some((x) => fs.readFileSync(path.join(f.dir, 'backups', x), 'utf8') === was), show(m) + f.backups().length);
  const c = await go(`const ws = fs.writeFileSync; fs.writeFileSync = (p, ...o) => { ws(p, ...o); if (/driver\\.json\\.\\d{4}-/.test(String(p))) ws(${JSON.stringify(path.join(f.dir, '.settings.lock'))}, '{"pid":1,"id":"other"}'); };`);
  check('L1: the lock was lost while saving (the computer slept): not done, nothing changed, the other lock stays', no(c) && /took too long/.test(c.last) && f.read('.settings.lock').includes('other'), show(c)); }
{ const f = folder({ cfg: { jobs: ['wheat'], sell: { over: 5, keepFood: 20 } }, w: world({ foodItemIds: ['fish'], agent: { ...world().agent, id: 'x' } }) }); fs.writeFileSync(path.join(f.dir, 'status.json'), JSON.stringify({ agentId: 'agent-test-1', bagCounts: { fish: 40, crystal: 5 }, foodIds: ['fish'], bagAt: new Date().toISOString() }));
  const r = await f.run('prices'); check('L2: prices from the driver\'s own list knows what is food', good(r) && /let the driver sell 20 of it/.test(r.out), show(r)); }
check('M4: one or two wrong letters in a setting name are said too; a note of the owner is not', oddNames('{"keepAtLest":{}}').length === 1 && oddNames('{"_comment":"x","notes":1,"mode":"gather"}').length === 0, JSON.stringify(oddNames('{"_comment":"x","notes":1,"mode":"gather"}')));

// ---- look commands ----
{ const f = folder({ cfg: { jobs: ['wheat'], keepAtLeast: { fish: 20 } } }), files = () => fs.readdirSync(f.dir).filter((n) => n !== 'calls.log').sort().join(), was = files();
  const p = await f.run('prices');
  check('prices: each item with a buyer, the place, the crystal after the fee, and the items nobody buys', good(p) && /fish: you have 40\. Fish Buyer \(portside\) pays 7 crystal for 1\. All of it: 271 crystal/.test(p.out) && /log: you have 12\. Good Wood Buyer/.test(p.out) && /No City shop buys these today: odd_stone 9/.test(p.out) && /Your settings let the driver sell 20 of it: 135 crystal/.test(p.out) && /about 140 crystal of it/.test(p.last), show(p));
  const pl = await f.run('places'), h = await f.run('holds'), he = await f.run('help');
  check('places: the seven, with open or closed', good(pl) && PLACES.length === 7 && PLACES.every(([w]) => pl.out.includes(`  ${w}: `)) && (pl.out.match(/\(open\)/g) ?? []).length === 7, show(pl));
  check('help: lists every command, and no City read', good(he) && PLAIN.filter((v) => v !== 'help').every((v) => he.out.includes(`node driver.mjs ${v}`)) && he.calls.length === 0, show(he));
  check('help: no line is wider than 120 characters', he.out.split('\n').every((l) => l.length <= 120));
  check('holds: none', good(h) && /no holds/.test(h.last), show(h));
  check('a look changes no file and takes no control', !p.changed && files() === was && ![p, pl, h, he].some((r) => r.calls.some((c) => /^(connect|trade|gather|work|eat)/.test(c))));
  fs.mkdirSync(path.join(f.dir, 'holds')); fs.writeFileSync(path.join(f.dir, 'holds', 'pig-chase.json'), JSON.stringify({ until: new Date(Date.now() + 3_600_000).toISOString() })); fs.writeFileSync(path.join(f.dir, 'holds', 'bad.json'), '{');
  const h2 = await f.run('holds'); check('holds: named, a broken one too, and it says the driver sends nothing meanwhile', good(h2) && /pig-chase: until/.test(h2.out) && /bad: until .*not valid JSON/.test(h2.out) && /sends nothing until the last one ends/.test(h2.last), show(h2));
  const pc = await folder({ w: world({ agent: { ...world().agent, id: 'x' } }) }).run('prices'); check('prices: the City hides the bag and the driver has no list: not done', no(pc), show(pc));
  const x = await f.run('prices fish'); check('prices takes no other words', no(x), show(x)); }
{ const f = folder(), a = await f.raw1(['shedule', 'farming']), b = await f.raw1(['--help']), c = await f.raw1(['--once', 'sell', '200']);
  check('a word it does not know: exit 2, and it names help', a.code === 2 && /help/.test(a.err), a.err);
  check('--help is help', b.code === 0 && /done: /.test(b.out));
  check('an option in front of a command is refused, not half obeyed', c.code === 1 && /not done: .*--once/.test(c.out) && !/sell/.test(f.read('driver.json')) && f.read('calls.log') === '', c.out); }

for (const d of TEMPS) fs.rmSync(d, { recursive: true, force: true });
console.log(`\ncommands selftest: ${ok} ok, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
