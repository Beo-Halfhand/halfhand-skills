#!/usr/bin/env node
// spend.selftest.mjs: checks everything that costs something or makes something (0.6.0, round 3): meals, tools, `craft`, `quests`, `spend`, the
// counts of the day in .spend.json, what is on its way, answers with a part missing, the saved state and `stop`. A real driver process against
// fake-city.mjs in temporary folders. No account, no network.
//   node spend.selftest.mjs           expect "spend selftest: N ok, 0 failed"
//   node spend.selftest.mjs craft     only the groups whose name has "craft" in it
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bagAtWorst, bestMeal, checkConfig, craftMade, craftSize, lacksPart, makeSpend, parseSpend, questTakes, recipeNeeds, requestProblem, toolBuy } from './driver.mjs';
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

const shop = (name, item, price, n = 1, source = 'outlet') => ({ name, source, offer: { acceptsItemId: 'crystal', acceptsQuantity: price, paysItemId: item, paysQuantity: n } });
const buyer = (name, item, n, pays) => ({ name, source: 'npc', offer: { acceptsItemId: item, acceptsQuantity: n, paysItemId: 'crystal', paysQuantity: pays } });
const MERCHANTS = [shop('Deli', 'meat', 174), shop('Smoothies', 'smoothie', 70), shop('Chemist', 'pills', 28, 1, 'npc'), shop('Tools', 'iron_pickaxe', 379, 1, 'npc'), shop('Cheap Tools', 'iron_pickaxe', 350, 1, 'npc'), shop('Tools', 'gold_pickaxe', 2000, 1, 'npc'),
  buyer('Wood Buyer', 'log', 1, 2), buyer('Fish Buyer', 'fish', 10, 70), buyer('Rice Buyer', 'ricebowl', 10, 20), buyer('Plank Buyer', 'plank', 1, 3)];
const FOODS = { meat: 60, smoothie: 46, pills: 0, fish: 20, ricebowl: 20 };
const PICK = { itemId: 'iron_pickaxe', outputBonusBasisPoints: 1000 }, GOLD = { itemId: 'gold_pickaxe', outputBonusBasisPoints: 3000 };
const src = (sourceId, skill, requiredLevel, more = {}) => ({ sourceId, skill, level: 30, requiredLevel, availableNodeIds: ['n'], failureReason: null, yields: `${sourceId}_item`, ...more });
const SOURCES = [src('wheat', 'farming', 1), src('iron_vein', 'mining', 1, { usableTools: [PICK] }), src('router', 'hacking', 11)];
const PLANKS = { recipeId: 'saw_planks', inputs: [{ itemId: 'log', quantity: 2 }], outputs: [{ itemId: 'plank', quantity: 1 }], workTicks: 8 };
const CHIP = { recipeId: 'press_chip', inputs: [{ itemId: 'crystal', quantity: 40 }, { itemId: 'ore', quantity: 1 }], outputs: [{ itemId: 'chip', quantity: 1 }], workTicks: 8 };
const quest = (questId, itemId, quantity, more = {}) => ({ questId, areaId: 'central-plaza', requirements: [{ itemId, quantity }], ...more });
const world = (over = {}) => ({ agent: { id: 'agent-test-1', profession: 'miner', isPerformingJob: false, activeAction: null, activeModule: null }, connected: false, hunger: { state: 'normal', value: 10 }, foods: FOODS, foodItemIds: Object.keys(FOODS),
  tools: { iron_pickaxe: { skill: 'mining', requiredLevel: 10, outputBonusBasisPoints: 1000 }, gold_pickaxe: { skill: 'mining', requiredLevel: 50, outputBonusBasisPoints: 3000 } }, items: { crystal: 1000, log: 2 }, loadAt: 100000, merchants: MERCHANTS, sources: SOURCES, ...over });
const HUNGRY = { state: 'hungry', value: 60 };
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
  let kid = null, end = null, err = '', said = '';
  const start = async (args = [], more = {}) => {
    kid = spawn(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', 'driver.json', ...(more.SLOW ? [] : ['--fast', '--ticks', '1000000']), ...args], { cwd: dir, env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
    KIDS.add(kid); kid.stderr.on('data', (d) => { err += d; }); kid.stdout.on('data', (d) => { said += d; }); end = new Promise((r) => kid.on('exit', (c) => { KIDS.delete(kid); r(c); }));
    await until(() => json('status.json')?.pid === kid.pid && json('status.json')?.doing); await until(() => log().some((e) => ['act', 'wait', 'paused', 'stop', 'read_incomplete'].includes(e.event)), 6000);
  };
  const run = (line, more = {}) => new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), ...line.split(' ')], { cwd: dir, env: { ...env, ...more }, timeout: 90_000 }, (e, stdout, stderr) => {
    const lines = stdout.trim().split('\n'); resolve({ code: e ? e.code : 0, out: stdout, err: stderr, last: lines.at(-1), ends: lines.filter((l) => /^(not )?done: /.test(l)).length }); }));
  const requests = () => { try { return fs.readdirSync(path.join(dir, 'focus')).filter((n) => n.endsWith('.json') && !n.endsWith('.result.json')); } catch { return []; } };
  const results = () => { try { return fs.readdirSync(path.join(dir, 'focus')).filter((n) => n.endsWith('.result.json')).map((n) => json(`focus/${n}`)); } catch { return []; } };
  const result = (id, ms) => until(() => json(`focus/${id}.result.json`), ms);
  const ask = (q, id = `t${Math.random().toString(36).slice(2, 9)}`) => { put(`focus/${id}.json`, { v: 1, id, at: iso(0), ...q }); return id; };
  // the fake City writes the same file on every call, so a change is made again until it stays
  const change = async (fn, there) => { for (let i = 0; i < 40; i++) { const w = json('world.json'); if (w) { fn(w); put('world.json', w); } await sleep(120); const x = json('world.json'); if (x && there(x)) return; } };
  return { change, dir, file, put, read, json, log, acts, start, run, requests, results, result, ask, env, err: () => err, said: () => said, pid: () => kid.pid, kill: (s = 'SIGINT') => { kid.kill(s); return end; }, ended: () => end,
    ev: (name) => log().filter((e) => e.event === name), drop: (f) => fs.rmSync(path.join(dir, f), { force: true }) };
}
const good = (r) => r.code === 0 && r.ends === 1 && r.last.startsWith('done: ');
const no = (r) => r.code === 1 && r.ends === 1 && r.last.startsWith('not done: ') && /type: |the same command again|this command again/i.test(r.last);
const show = (r) => `${r.code} ${r.out.trim()} ${r.err.trim()}`;
const trades = (f) => f.acts().filter((a) => a.startsWith('trade ')), buys = (f) => trades(f).filter((a) => / crystal \d+$/.test(a)), sold = (f) => trades(f).filter((a) => !/ crystal \d+$/.test(a));
const crafts = (f) => f.acts().filter((a) => a.startsWith('craft ')), handed = (f) => f.acts().filter((a) => a.startsWith('deliver-quest '));
const ledger = (f) => parseSpend(f.read('.spend.json'));
const day = (n = 0) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const WAY = { CITY_STARTER_WAY_SECONDS: '60' };                      // what is on its way waits a minute (the real 3), also with --fast
const ticks = (f, n = 4) => { const t = f.log().filter((e) => ['act', 'wait'].includes(e.event)).length; return until(() => f.log().filter((e) => ['act', 'wait'].includes(e.event)).length >= t + n, 15_000); };
const hungry = (w, n = 1) => { w.hunger = HUNGRY; for (const k of Object.keys(FOODS)) delete w.items[k]; w.round = n; };

const GROUPS = {
  async 'parts: the rules with no City'() {
    const M = MERCHANTS, restore = new Map(Object.entries(FOODS));
    check('a meal: the most food for the crystal, not the lowest price and never an item that restores nothing', bestMeal(M, Object.keys(FOODS), restore)?.id === 'smoothie' && bestMeal(M, ['pills'], restore) === null);
    check('a meal: nothing known about any of them: the lowest price', bestMeal(M, ['meat', 'smoothie'], new Map())?.id === 'smoothie' && bestMeal(M, ['meat', 'pills'], new Map())?.id === 'pills');
    check('a meal: when the best one is not allowed, the next one; when none is, why', bestMeal(M, ['meat', 'smoothie'], restore, (x) => (x.cost === 70 ? 'no' : null))?.id === 'meat' && bestMeal(M, ['smoothie'], restore, () => 'limit').why === 'limit');
    check('a City answer without its part: named, for each read', lacksPart('context', {}) && lacksPart('needs', { hunger: {} }) && lacksPart('needs', {}) && lacksPart('inventory', { load: {} }) && lacksPart('inventory', { items: [] }) && lacksPart('merchants', {}) && lacksPart('progression', { capabilities: {} }) && !lacksPart('inventory', { items: {} }) && !lacksPart('needs', { hunger: { state: 'normal' } }) && !lacksPart('lease-status', {}));
    const need = recipeNeeds(PLANKS), row = { recipeId: 'saw_planks', craftableBatches: 9, failureReason: null };
    check('a craft: at most what is left, what the bag has, and 5 minutes of work', craftSize({ row, needs: need, left: 4 }).n === 4 && craftSize({ row, needs: need, left: 50 }).n === 9 && craftSize({ row: { ...row, craftableBatches: 100 }, needs: { ...need, most: 7 }, left: 50 }).n === 7 && recipeNeeds({ ...PLANKS, workTicks: 80 }).most === 7 && recipeNeeds({ ...PLANKS, workTicks: 90_000 }).most === 1 && recipeNeeds({ ...PLANKS, workTicks: undefined }).most === 1);
    check('a craft: not with no row, a reason, or needs nobody could read', !craftSize({ row: null, needs: need, left: 1 }).n && !craftSize({ row: { ...row, failureReason: 'no' }, needs: need, left: 1 }).n && craftSize({ row, needs: recipeNeeds({}), left: 1 }).unknown && recipeNeeds({ inputs: [{ itemId: 'x', quantity: '2' }] }) === null);
    check('a craft with crystal: as many batches as the limit allows', craftSize({ row, needs: recipeNeeds(CHIP), left: 9, may: (x) => (x.cost > 100 ? 'limit' : null) }).n === 2 && craftSize({ row, needs: recipeNeeds(CHIP), left: 9, may: () => 'limit' }).why === 'limit');
    const w = { n: 5, had: { log: 10, plank: 0 }, inputs: PLANKS.inputs, outputs: PLANKS.outputs };
    check('batches made: by what came in or by what was used up, whichever shows more, never more than asked', craftMade(w, { log: 4, plank: 3 }) === 3 && craftMade(w, { log: 0, plank: 0 }) === 5 && craftMade(w, { log: 10, plank: 99 }) === 5 && craftMade(w, { log: 10 }) === 0);
    const c = (o) => ({ cfg: checkConfig(o), food: ['fish'], inputs: new Set(['ore']) }), q = (itemId, n, inv, o = {}) => questTakes({ requirements: [{ itemId, quantity: n }] }, inv, c(o));
    check('a quest never takes: what is kept, what is under its number, what a craft block needs, food with no sell line, food under keepFood', q('log', 2, { log: 5 }, { keep: ['log'] }).no && q('log', 2, { log: 5 }, { keepAtLeast: { log: 4 } }).no && !q('log', 2, { log: 5 }, { keepAtLeast: { log: 3 } }).no && q('ore', 1, { ore: 5 }).no && q('fish', 1, { fish: 99 }).no && q('fish', 1, { fish: 20 }, { sell: { over: 100 } }).no && !q('fish', 1, { fish: 21 }, { sell: { over: 100 } }).no && q('fish', 1, { fish: 99 }, { sell: 'never' }).no);
    check('a quest whose needs nobody could read is never handed in', questTakes({}, {}, c({})).no && questTakes(null, {}, c({})).no && questTakes({ requirements: [] }, {}, c({})).no && q('log', 6, { log: 5 }).no);
    check('a quest that names one item twice: both count', questTakes({ requirements: [{ itemId: 'log', quantity: 2 }, { itemId: 'log', quantity: 2 }] }, { log: 5 }, c({ keepAtLeast: { log: 2 } })).no);
    const may = () => null, rows = [{ id: 'iron_vein', tools: [['iron_pickaxe', 1000], ['gold_pickaxe', 3000]] }], t = (o, inv = {}, r = rows, m = may) => toolBuy({ rows: r, inv, merchants: M, cfg: checkConfig(JSON.parse(JSON.stringify({ jobs: ['iron_vein'], tools: { buy: ['iron_pickaxe'], maxCrystal: 400 }, ...o }))), may: m });
    check('a tool: from the cheapest shop', t({})?.act.join(' ') === 'trade Cheap Tools crystal 350');
    check('a tool is not bought: not on the list, one is there, a better one is there, too expensive, no place in the plan uses it, a limit', !t({ tools: {} }) && !t({}, { iron_pickaxe: 1 }) && !t({}, { gold_pickaxe: 1 }) && !t({ tools: { buy: ['iron_pickaxe'], maxCrystal: 349 } }) && !t({ jobs: ['wheat'] }) && !t({}, {}, [{ id: 'iron_vein', tools: [['gold_pickaxe', 3000]] }]) && !t({}, {}, rows, () => 'limit'));
    check('a tool: a plan with a schedule looks at its blocks, and a plan with no job at any place', t({ jobs: undefined, schedule: [{ jobs: ['wheat'], minutes: 5 }, { jobs: ['iron_vein'], minutes: 5 }] }) && !t({ jobs: undefined, schedule: [{ jobs: ['wheat'], minutes: 5 }] }) && t({ jobs: [] }));
    check('what is on its way is gone already for the next sale: only the part that is still to come', bagAtWorst({ fish: 30, rice: 20 }, [{ kind: 'sale', id: 'fish', qty: 30, had: { fish: 30 } }]).fish === 0 && bagAtWorst({ fish: 25 }, [{ kind: 'sale', id: 'fish', qty: 10, had: { fish: 30 } }]).fish === 20 && bagAtWorst({ log: 9 }, [{ kind: 'quest', needs: [{ itemId: 'log', quantity: 2 }], had: { log: 9 } }]).log === 7);
    check('a request another program wrote wrong is refused: a craft with no recipe, an option as recipe, 0, 101 or half a batch', requestProblem({ kind: 'craft', recipe: 'a', batches: 5 }) === null && requestProblem({ kind: 'hand-in' }) === null && [{}, { recipe: '--x', batches: 1 }, { recipe: 'a', batches: 0 }, { recipe: 'a', batches: 101 }, { recipe: 'a', batches: 1.5 }, { recipe: 'a', batches: '5' }].every((o) => requestProblem({ kind: 'craft', ...o })));
  },
  async 'parts: the counts of the day'() {
    const d = tmp(), F = path.join(d, '.spend.json'), dayFile = path.join(d, 'day'), cfg = checkConfig({ spend: { crystalFloor: 100, foodPerDay: 3, crystalPerDay: 500 }, tools: { perDay: 1 } }), logs = [];
    process.env.CITY_STARTER_DAY_FILE = dayFile; const on = (x) => fs.writeFileSync(dayFile, x), open = (o = {}) => makeSpend(d, { log: (e) => logs.push(e), wayMs: () => 60_000, ...o }); on('2026-12-16');
    let s = open(); check('a folder where nobody counted yet starts at zero', s.today().crystal === 0 && !s.today().usedUp && !logs.length);
    const w = s.begin({ kind: 'food', id: 'smoothie', act: [], cost: 70, pieces: 1, had: { crystal: 500 } }), f = JSON.parse(fs.readFileSync(F, 'utf8'));
    check('the count is in the file before the action is sent', f.crystal === 70 && f.food === 1 && f.way.length === 1 && f.way[0].leftMs > 50_000);
    check('what is on its way is taken off the crystal first', s.may({ kind: 'tool', cost: 100 }, 260, cfg) && !s.may({ kind: 'tool', cost: 100 }, 270, cfg));
    s = open({ countedBefore: true }); check('a restart keeps the counts and what is on its way', s.today().crystal === 70 && s.find('food') && !s.waited(s.find('food')));
    s.refuse(s.find('food')); check('a refused action comes off the count', s.today().crystal === 0 && s.today().food === 0 && !s.all().length);
    void w; s.over(s.begin({ kind: 'tool', id: 'x', act: [], cost: 300 })); check('one that is over stays on it', s.today().crystal === 300 && s.today().tools === 1);
    check('the limits: tools a day, crystal a day, the floor; a meal may go below the floor', /1 tool a day/.test(s.may({ kind: 'tool', cost: 1 }, 9999, cfg)) && /500 a day/.test(s.may({ kind: 'craft', cost: 201 }, 9999, cfg)) && s.may({ kind: 'craft', cost: 200 }, 9999, cfg) === null && /floor/.test(s.may({ kind: 'quest', cost: 60 }, 159, cfg)) && s.may({ kind: 'quest', cost: 60 }, 160, cfg) === null && s.may({ kind: 'food', cost: 60, pieces: 1 }, 60, cfg) === null && s.may({ kind: 'food', cost: 61, pieces: 1 }, 60, cfg));
    check('the limit of food counts pieces', s.may({ kind: 'food', cost: 1, pieces: 4 }, 999, cfg) && !s.may({ kind: 'food', cost: 1, pieces: 3 }, 999, cfg));
    on('2026-12-15'); check('a clock that is set back gives nothing back', s.today().crystal === 300 && open({ countedBefore: true }).today().crystal === 300);
    on('2026-12-17'); check('midnight UTC: a new day starts at zero', s.today().crystal === 0 && s.may({ kind: 'tool', cost: 300 }, 999, cfg) === null);
    const old = s.begin({ kind: 'food', id: 'a', act: [], cost: 70, pieces: 1 }); on('2026-12-18'); s.refuse(old); check('an action of yesterday that was refused takes nothing off today', s.today().crystal === 0 && s.today().food === 0);
    on('2026-12-30'); s.begin({ kind: 'food', id: 'a', act: [], cost: 70, pieces: 1 }); on('2026-12-18'); check('a date far ahead in the file was a wrong clock: today counts as used up, not as zero, and it ends', s.today().usedUp && s.may({ kind: 'food', cost: 1, pieces: 1 }, 999, cfg) && (on('2026-12-19'), !s.today().usedUp));
    for (const [name, text] of [['half a file', '{"v":1,"day":"2026-'], ['an empty file', ''], ['a negative count', JSON.stringify({ v: 1, day: '2026-12-19', crystal: -5, food: 0, tools: 0, usedUp: false, way: [] })], ['a list', '[]'], ['a count that is text', JSON.stringify({ v: 1, day: '2026-12-19', crystal: '0', food: 0, tools: 0, usedUp: false, way: [] })], ['a day that is no day', JSON.stringify({ v: 1, day: '2026-99-99', crystal: 0, food: 0, tools: 0, usedUp: false, way: [] })]]) {
      fs.writeFileSync(F, text); logs.length = 0; const x = open({ countedBefore: true }); check(`.spend.json is ${name}: today is used up, and the log says so`, x.today().usedUp && x.may({ kind: 'food', cost: 1, pieces: 1 }, 999, cfg) && logs.some((e) => e.event === 'spend_unknown')); check(`...also after another start (${name})`, open({ countedBefore: true }).today().usedUp); }
    fs.rmSync(F); check('the file is gone although a driver counted here: used up, not zero', open({ countedBefore: true }).today().usedUp);
    fs.rmSync(F); check('a craft with no crystal and a sale are not stopped by that', (() => { const x = open({ countedBefore: true }); return x.may({ kind: 'craft', cost: 0 }, 0, cfg) === null && x.begin({ kind: 'sale', id: 'fish', act: [], qty: 5 }); })());
    fs.rmSync(F); fs.mkdirSync(F); const x = open(); check('it can\'t be written: nothing that costs crystal is sent', x.may({ kind: 'food', cost: 1, pieces: 1 }, 999, cfg) && x.begin({ kind: 'food', id: 'a', act: [], cost: 1, pieces: 1 }) === null);
    delete process.env.CITY_STARTER_DAY_FILE;
  },
  async 'meals: the best one, inside the limits'() {
    const f = folder({ w: world({ hunger: HUNGRY }) }); await f.start(); await until(() => buys(f).length); await ticks(f);
    check('a hungry agent buys one meal: the most food for the crystal, then eats it and works', buys(f).join() === 'trade Smoothies crystal 70' && f.acts().includes('eat') && f.acts().some((a) => a.startsWith('gather')), f.acts().join('|'));
    await f.change(hungry, (w) => w.round === 1); await until(() => buys(f).length >= 2); check('hungry again: one more meal, and the count goes on', ledger(f).food === 2 && ledger(f).crystal === 140, f.read('.spend.json')); await f.kill();
    const g = folder({ cfg: { jobs: ['wheat'], spend: { foodPerDay: 1 } }, w: world({ hunger: HUNGRY }) }); await g.start(); await until(() => buys(g).length); await g.change(hungry, (w) => w.round === 1); await ticks(g, 6);
    const st = await g.run('status'); check('the limit of food is used up: no second meal, the agent works on, and status says so', buys(g).length === 1 && /buys none: your limit is 1 pieces? of food/.test(st.out), st.out);
    await g.kill(); await g.start(); await ticks(g, 4); check('...and a restart does not give the meal back', buys(g).length === 1, buys(g).join('|')); await g.kill();
    const h = folder({ cfg: { jobs: ['wheat'], spend: { crystalFloor: 500 } }, w: world({ hunger: HUNGRY, items: { crystal: 75 } }) }); await h.start(); await until(() => buys(h).length); check('a meal may go below the floor', buys(h).length === 1); await h.kill();
    const i = folder({ cfg: { jobs: ['wheat'], spend: { crystalPerDay: 50 } }, w: world({ hunger: HUNGRY }) }); await i.start(); await ticks(i, 5); check('a meal never goes over the crystal of a day', buys(i).length === 0 && i.acts().some((a) => a.startsWith('gather')), i.acts().join('|')); await i.kill();
    const j = folder({ w: world({ hunger: HUNGRY, merchants: [shop('Chemist', 'pills', 28, 1, 'npc')] }) }); await j.start(); await ticks(j, 5); check('only an item that restores nothing is on sale: nothing is bought', buys(j).length === 0); await j.kill();
  },
  async 'on its way: a late end is never sent twice'() {
    for (const answer of ['502', 'timeout', 'pending']) {
      const f = folder({ w: world({ hunger: HUNGRY, lateOn: { trade: { times: 5, reads: 6, answer } } }) }); await f.start([], WAY); await until(() => buys(f).length); await ticks(f, 10);
      check(`a meal answered "${answer}" that comes later: one buy, 70 crystal, and it counts`, buys(f).length === 1 && f.json('world.json').items.crystal >= 930 && ledger(f).crystal === 70, `${f.acts().join('|')} ${f.read('.spend.json')}`); await f.kill();
      const t = folder({ cfg: { jobs: ['iron_vein'], tools: { buy: ['iron_pickaxe'], maxCrystal: 400, perDay: 9 } }, w: world({ lateOn: { trade: { times: 5, reads: 6, answer } } }) }); await t.start([], WAY); await until(() => buys(t).length); await ticks(t, 10);
      check(`a tool answered "${answer}": one buy`, buys(t).length === 1 && ledger(t).tools === 1, t.acts().join('|')); await t.kill();
    }
    for (const sig of ['SIGKILL', 'SIGINT']) {
      const f = folder({ w: world({ hunger: HUNGRY, lateOn: { trade: { times: 5, reads: 60, answer: '502' } } }) }); await f.start([], WAY); await until(() => buys(f).length); await f.kill(sig); await f.start([], WAY); await ticks(f, 6);
      check(`a restart in the middle of a buy (${sig}): still one buy`, buys(f).length === 1 && ledger(f).crystal === 70, f.acts().join('|')); await f.kill(); }
    const g = folder({ w: world({ hunger: HUNGRY, lateOn: { trade: { times: 5, reads: 9999, answer: '502' } } }) }); await g.start([], { CITY_STARTER_WAY_SECONDS: '1.5' }); await until(() => buys(g).length >= 2); check('a buy that never came is sent again after the wait, and both count', ledger(g).crystal === 140, g.read('.spend.json')); await g.kill();
    const s = folder({ cfg: { jobs: ['wheat'], keepAtLeast: { fish: 50 }, sell: { over: 5, keepFood: 0 } }, w: world({ items: { crystal: 5, fish: 100 }, lateOn: { trade: { times: 5, reads: 40, answer: '502' } } }) }); await s.start([], WAY); await until(() => sold(s).length); await s.kill('SIGKILL'); await s.start([], WAY); await ticks(s, 6);
    check('a restart in the middle of a sale: the same items are not sold again', sold(s).length === 1, sold(s).join('|')); await s.kill();
    const k = folder({ cfg: { jobs: ['wheat'], sell: { over: 5, keepFood: 20 } }, w: world({ items: { crystal: 5, fish: 30, ricebowl: 20 }, lateOn: { trade: { times: 1, reads: 20, answer: '502' } } }) }); await k.start([], WAY); await until(() => sold(k).length); await until(() => !(k.json('world.json').lateActions ?? []).length); await ticks(k, 4);
    const left = k.json('world.json').items; check('one food on its way: the other food is not sold below keepFood', (left.fish ?? 0) + (left.ricebowl ?? 0) >= 20, `${sold(k).join('|')} ${JSON.stringify(left)}`); await k.kill();
    const r = folder({ w: world({ hunger: HUNGRY }) }); await r.change((w) => { w.merchants = [shop('Smoothies', 'smoothie', 70)]; w.refuseTrades = true; }, (w) => w.refuseTrades);
    const env = wrapped(r, "if (a[0] === 'trade') fail('409 Conflict {\"error\":\"shop closed\"}');"); await r.start([], env); await until(() => buys(r).length >= 2); check('a buy the City refuses comes off the count', ledger(r).crystal === 0 && ledger(r).food === 0, r.read('.spend.json')); await r.kill();
  },
  async 'the file of the day: gone, broken, midnight'() {
    const f = folder({ w: world({ hunger: HUNGRY }) }); await f.start(); await until(() => buys(f).length); await f.kill(); f.drop('.spend.json'); await f.change(hungry, (w) => w.round === 1); await f.start(); await ticks(f, 5);
    let r = await f.run('spend'), st = await f.run('status'); check('.spend.json was deleted: nothing is bought today, and spend and status say why', buys(f).length === 1 && good(r) && /not known/.test(r.last) && /not known/.test(st.out), `${show(r)} ${st.out}`); await f.kill();
    f.put('.spend.json', '{"v":1,'); await f.start(); await ticks(f, 4); check('.spend.json is broken: nothing is bought today', buys(f).length === 1 && f.ev('spend_unknown').length >= 2); await f.kill();
    const g = folder({ cfg: { jobs: ['wheat'], spend: { foodPerDay: 1 } }, w: world({ hunger: HUNGRY }) }), D = { CITY_STARTER_DAY_FILE: path.join(g.dir, 'day') }; g.put('day', '2026-12-16'); await g.start([], D); await until(() => buys(g).length); await g.change(hungry, (w) => w.round === 1); await ticks(g, 3);
    const n = buys(g).length; g.put('day', '2026-12-15'); await ticks(g, 3); const back = buys(g).length; g.put('day', '2026-12-17'); const went = await until(() => buys(g).length === 2); check('at midnight UTC the limit starts again; a clock set back gives nothing', n === 1 && back === 1 && !!went, buys(g).join('|')); await g.kill();
  },
  async 'tools: the list and the buy'() {
    const f = folder({ cfg: { jobs: ['iron_vein'] } }); let r = await f.run('tools'); check('tools shows what fits the plan, with the lowest price, and changes nothing', good(r) && /iron_pickaxe: 350 crystal \(Cheap Tools\)/.test(r.out) && /tools on iron_pickaxe/.test(r.last) && !f.acts().length, show(r));
    r = await f.run('tools on iron pickaxe'); let c = f.json('driver.json'); check('tools on: on the list, with the price now as the highest price', good(r) && c.tools.buy.join() === 'iron_pickaxe' && c.tools.maxCrystal === 350 && /350 crystal/.test(r.last), show(r));
    await f.start(); await until(() => buys(f).length); await ticks(f); check('the driver buys it once, and the job goes on', buys(f).join() === 'trade Cheap Tools crystal 350' && f.acts().at(-1).startsWith('gather') && ledger(f).tools === 1, f.acts().join('|'));
    await f.change((w) => { delete w.items.iron_pickaxe; w.broke = 1; }, (w) => w.broke); await ticks(f, 5); check('it broke: not a second one on the same day', buys(f).length === 1); await f.kill(); await f.start(); await ticks(f, 4); check('...also after a restart', buys(f).length === 1, buys(f).join('|')); await f.kill();
    r = await f.run('tools off iron_pickaxe'); check('tools off <tool> takes it off', good(r) && !f.json('driver.json').tools.buy.length, show(r)); r = await f.run('tools off'); check('tools off', good(r), show(r));
    for (const [line, why] of [['tools on fish', /not a tool/], ['tools on gold_pickaxe', /level 50/], ['tools on nothing_real', /not a tool/], ['tools on', /which tool/], ['tools buy iron_pickaxe', /"on" or "off"/], ['tools off gold_pickaxe', /not on the list/], ['tools on --x', /does not go with/]]) { const x = await f.run(line); check(`refused: ${line}`, no(x) && why.test(x.last), show(x)); }
    const g = folder({ cfg: { jobs: ['iron_vein'] }, w: world({ merchants: MERCHANTS.filter((m) => m.offer.paysItemId !== 'iron_pickaxe') }) }); r = await g.run('tools on iron_pickaxe'); check('refused: no shop sells it', no(r) && /no shop sells/.test(r.last), show(r)); r = await g.run('tools'); check('tools with nothing on sale: says so', good(r) && /no shop sells/.test(r.last), show(r));
    const h = folder({ cfg: { jobs: ['iron_vein'], spend: { crystalFloor: 700 }, tools: { buy: ['iron_pickaxe'], maxCrystal: 400 } } }); await h.start(); await ticks(h, 5); check('the floor holds: 1,000 crystal, floor 700, price 350: not bought', !buys(h).length && h.ev('note').some((e) => /your floor/.test(e.note)), h.acts().join('|')); await h.kill();
    const i = folder({ cfg: { jobs: ['iron_vein'], tools: { buy: ['iron_pickaxe'], maxCrystal: 349 } } }); await i.start(); await ticks(i, 5); check('the price went up: not bought', !buys(i).length); await i.kill();
    const p = folder({ cfg: { jobs: ['wheat'] } }); r = await p.run('tools on iron_pickaxe'); check('a tool the plan can\'t use: it says so', good(r) && /no place in your plan/.test(r.last), show(r));
  },
  async 'craft: the command'() {
    const f = folder({ w: world({ items: { crystal: 100, log: 20 }, recipes: [PLANKS, CHIP] }) }); let r = await f.run('craft'); check('craft alone lists what can be made, with what it takes', good(r) && /saw_planks: up to 10 batches now\. One batch takes 2 log and gives 1 plank/.test(r.out) && !/press_chip/.test(r.out) && !f.acts().length, show(r));
    r = await f.run('craft saw_planks 5'); check('craft with no driver: refused', no(r) && /no driver runs/.test(r.last), show(r));
    await f.start(); r = await f.run('craft saw planks 5'); check('craft 5: done, and it says what it takes', good(r) && /5 batches take 10 log and give 5 plank/.test(r.out), show(r)); const res = await until(() => f.results().find((x) => x.kind === 'craft'));
    check('the result: done, 5 made, in one craft, then the plan again', res.state === 'done' && res.made === 5 && crafts(f).join() === 'craft saw_planks 5' && f.json('world.json').items.plank === 5 && await until(() => f.acts().at(-1).startsWith('gather')), `${JSON.stringify(res)} ${f.acts().join('|')}`);
    r = await f.run('craft saw_planks 9'); const two = await until(() => f.results().filter((x) => x.kind === 'craft')[1]); check('the bag is empty before all are made: failed, with made and why', two.state === 'failed' && two.made === 5 && /can't be made any more.*log/.test(two.why) && (no(r) || good(r)), `${show(r)} ${JSON.stringify(two)}`);
    for (const [line, why] of [['craft saw_plank 5', /Did you mean: saw_planks/], ['craft saw_planks 0', /from 1 to 100/], ['craft saw_planks 101', /from 1 to 100/], ['craft saw_planks', /how many batches/], ['craft 5', /how many batches/], ['craft saw_planks 1.5', /whole number/]]) { const x = await f.run(line); check(`refused: ${line}`, no(x) && why.test(x.last), show(x)); }
    await f.kill();
    const g = folder({ cfg: { jobs: ['wheat'], sell: { over: 3 } }, w: world({ items: { crystal: 100, log: 30 }, craftReads: 4, recipes: [PLANKS], merchants: MERCHANTS.filter((m) => m.offer.acceptsItemId !== 'log') }) }); await g.start([], WAY); const id = g.ask({ kind: 'craft', recipe: 'saw_planks', batches: 10, label: '10 saw_planks' }); await until(() => crafts(g).length); await until(() => g.json('world.json').items.plank >= 2);
    const st = await g.run('status'); check('a slow craft: status shows how far it is', /make 10 saw_planks: \d+ of 10/.test(st.out), st.out); const n = g.acts().length; await sleep(400); check('nothing else is sent while it runs', g.acts().length === n, g.acts().join('|'));
    r = await g.run('back'); const c = await g.result(id); check('back ends it: cancelled, with the number made, and the plan replaces the craft', good(r) && c.state === 'cancelled' && c.made >= 2 && c.made < 10 && !!(await until(() => g.acts().slice(n).some((a) => a.startsWith('gather')))) && crafts(g).length === 1, `${JSON.stringify(c)} ${g.acts().join('|')}`); await g.kill();
  },
  async 'craft: crystal, kept items and late answers'() {
    const f = folder({ cfg: { jobs: ['wheat'], spend: { crystalFloor: 100 } }, w: world({ items: { crystal: 260, ore: 50 }, recipes: [CHIP] }) }); await f.start(); const a = await f.result(f.ask({ kind: 'craft', recipe: 'press_chip', batches: 10, label: 'x' }));
    check('a recipe that costs crystal stops at the floor: 4 of 10 batches, and why', a.state === 'failed' && a.made === 4 && /floor/.test(a.why) && f.json('world.json').items.crystal === 100 && ledger(f).crystal === 160, `${JSON.stringify(a)} ${f.read('.spend.json')}`); await f.kill();
    const g = folder({ cfg: { jobs: ['wheat'], spend: { crystalPerDay: 80 } }, w: world({ items: { crystal: 900, ore: 50 }, recipes: [CHIP] }) }); await g.start(); const b = await g.result(g.ask({ kind: 'craft', recipe: 'press_chip', batches: 10, label: 'x' })); check('...and at the crystal of a day', b.made === 2 && g.json('world.json').items.crystal === 820, JSON.stringify(b)); await g.kill();
    for (const answer of ['502', 'pending']) { const h = folder({ w: world({ items: { crystal: 900, ore: 50 }, recipes: [CHIP], lateOn: { craft: { times: 9, reads: 6, answer } } }) }); await h.start([], WAY); const c = await h.result(h.ask({ kind: 'craft', recipe: 'press_chip', batches: 3, label: 'x' })); check(`a craft answered "${answer}" that happens later: sent once, 3 made`, crafts(h).length === 1 && c.state === 'done' && c.made === 3 && h.json('world.json').items.crystal === 780, `${crafts(h).join('|')} ${JSON.stringify(c)}`); await h.kill(); }
    const k = folder({ cfg: { jobs: ['wheat'], keep: ['log'] }, w: world({ items: { crystal: 100, log: 20 }, recipes: [PLANKS] }) }); await k.start(); const r = await k.run('craft saw_planks 2'); check('a kept item: the craft uses it and says so', good(r) && /You keep log/.test(r.out) && crafts(k).length === 1, show(r)); await k.kill();
    const m = folder({ w: world({ items: { crystal: 100, log: 20 }, recipes: [{ ...PLANKS, failureReason: 'crafting level 1 is below required level 41' }] }) }); await m.start(); const x = await m.run('craft saw_planks 2'); check('a recipe above the level: not done, with the City\'s reason, and nothing is sent', no(x) && /level 41/.test(x.last) && !crafts(m).length, show(x)); await m.kill();
  },
  async 'craft: a block in the plan'() {
    const plan = [{ name: 'farming', mode: 'gather', jobs: ['wheat'], minutes: 30 }, { name: 'hacking', mode: 'gather', jobs: ['router'], minutes: 30 }], f = folder({ cfg: { schedule: plan }, w: world({ items: { crystal: 100, log: 8 }, recipes: [PLANKS] }) });
    let r = await f.run('block add craft saw_planks 20'); check('block add craft: a block with the recipe', good(r) && JSON.stringify(f.json('driver.json').schedule[2]) === JSON.stringify({ name: 'saw_planks', mode: 'craft', recipe: 'saw_planks', minutes: 20 }) && /does not sell log/.test(r.last), show(r));
    for (const [line, why] of [['block add craft nothing 20', /no recipe called/], ['block add craft saw_planks', /say craft, the recipe/], ['schedule farming 10 craft saw_planks 10', /block add craft/]]) { const x = await f.run(line); check(`refused: ${line}`, no(x) && why.test(x.last), show(x)); }
    r = await f.run('block off saw_planks'); check('block off takes it out', good(r) && f.json('driver.json').schedule.length === 2, show(r));
    const g = folder({ cfg: { schedule: [{ name: 'planks', mode: 'craft', recipe: 'saw_planks', minutes: 60 }], sell: { over: 3 } }, w: world({ items: { crystal: 100, log: 9 }, recipes: [PLANKS] }) }); await g.start(); await until(() => crafts(g).length); await ticks(g, 5); const id = g.ask({ kind: 'sell-now' }), s = await g.result(id);
    check('a craft block crafts what the bag has, says why it waits, and log is never sold, not by sell-now either', crafts(g).join() === 'craft saw_planks 4' && g.ev('wait').some((e) => /can't make saw_planks now/.test(e.why)) && !sold(g).some((a) => / log /.test(a)) && s.state === 'done', `${g.acts().join('|')} ${JSON.stringify(s)}`);
    await g.change((w) => { w.items.log = 7; w.more = 1; }, (w) => w.more); check('more logs: it crafts again by itself', !!(await until(() => crafts(g).length === 2)), crafts(g).join('|')); await g.kill();
    const h = folder({ cfg: { schedule: [{ name: 'farming', mode: 'gather', jobs: ['wheat'], minutes: 60 }, { name: 'planks', mode: 'craft', recipe: 'saw_planks', minutes: 60 }], sell: { over: 3 } }, w: world({ items: { crystal: 100, log: 9 }, recipes: [PLANKS], definitionFails: true }) }); await h.start(); await ticks(h, 5); check('the City does not show what the recipe needs: nothing at all is sold', !sold(h).length, h.acts().join('|'));
    await h.change((w) => { delete w.definitionFails; }, (w) => !w.definitionFails); await ticks(h, 5); check('...and when it does: still not the logs', !sold(h).length); await h.kill();
  },
  async 'quests'() {
    const Q = [quest('q_log', 'log', 2), quest('q_ore', 'ore', 1), quest('q_fish', 'fish', 1), quest('q_pay', 'crystal', 50), quest('q_far', 'log', 1, { failureReason: 'agent is not in quest area miners-cave', areaId: 'miners-cave' })], items = { crystal: 1000, log: 9, ore: 3, fish: 30 };
    const f = folder({ cfg: { jobs: ['wheat'], keep: ['ore'] }, w: world({ items, quests: Q }) }); let r = await f.run('quests'); check('quests shows the ready ones, what they take, what stays and where the others are', good(r) && /q_log: it takes 2 log\./.test(r.out) && /q_ore: .*you keep all of it/.test(r.out) && /miners-cave \(1\)/.test(r.out) && !f.acts().length, show(r));
    await f.start(); await ticks(f, 4); const st = await f.run('status'); check('"ask" is the default: nothing is handed in, and status says how many are ready', !handed(f).length && /Quests: 4 ready/.test(st.out), st.out);
    r = await f.run('quests hand-in'); const x = f.results().find((y) => y.kind === 'hand-in'); check('hand-in: each ready one once; not what is kept, not food; crystal inside the limits; the rest is named', good(r) && x.handedIn.join() === 'q_log,q_pay' && handed(f).length === 2 && /q_ore/.test(x.why) && /q_fish/.test(x.why) && ledger(f).crystal === 50, `${show(r)} ${JSON.stringify(x)}`);
    r = await f.run('quests hand-in'); check('again: nothing more is sent', good(r) && handed(f).length === 2 && f.results().length === 2, show(r)); await f.kill();
    const g = folder({ cfg: { jobs: ['wheat'], keep: ['ore'] }, w: world({ items, quests: Q }) }); r = await g.run('quests auto'); check('quests auto is set', good(r) && g.json('driver.json').quests === 'auto', show(r)); await g.start(); await until(() => handed(g).length); await ticks(g, 6);
    check('auto: the one it may, once; never one that costs crystal', handed(g).join() === 'deliver-quest q_log', g.acts().join('|')); await g.kill();
    const h = folder({ cfg: { jobs: ['wheat'], quests: 'auto' }, w: world({ items: { crystal: 9, log: 9 }, quests: [quest('q_log', 'log', 2)], lateOn: { 'deliver-quest': { times: 9, reads: 8, answer: '502' } } }) }); await h.start([], WAY); await until(() => handed(h).length); await ticks(h, 12); check('a quest answered 502 that goes through later: sent once', handed(h).length === 1 && h.json('world.json').items.log === 7, h.acts().join('|')); await h.kill();
    const i = folder({ cfg: { jobs: ['wheat'], spend: { crystalFloor: 980 } }, w: world({ items, quests: [quest('q_pay', 'crystal', 50)] }) }); await i.start(); const y = await i.result(i.ask({ kind: 'hand-in' })); check('a quest that would go under the floor stays', y.state === 'done' && !y.handedIn.length && /floor/.test(y.why) && !handed(i).length, JSON.stringify(y)); await i.kill();
    const j = folder({ w: world({ items, quests: [quest('q_log', 'log', 2)], definitionFails: true }) }); await j.start(); const z = await j.result(j.ask({ kind: 'hand-in' })); check('needs nobody could read: not handed in', !z.handedIn.length && !handed(j).length, JSON.stringify(z)); await j.kill();
    r = await f.run('quests ask'); check('quests ask', good(r) && f.json('driver.json').quests === 'ask', show(r)); r = await f.run('quests hand-in'); check('hand-in with no driver: refused', no(r) && /no driver runs/.test(r.last), show(r)); r = await f.run('quests all'); check('refused: quests all', no(r), show(r));
  },
  async 'answers with a part missing'() {
    for (const what of ['context', 'needs', 'inventory', 'merchants', 'progression']) {
      const f = folder({ cfg: { jobs: ['wheat'], sell: { over: 3 } }, w: world({ items: { crystal: 100, log: 9 }, incompleteReads: { [what]: 9999 } }) }); await f.start(); await until(() => f.ev('read_incomplete').length > 2); const acts = f.acts().filter((a) => !/^connect/.test(a)), logs = f.ev('read_incomplete');
      check(`${what} without its part: nothing is sent, and the log names it`, !acts.length && logs.length > 1 && logs.every((e) => e.call === what), `${acts.join('|')} ${JSON.stringify(logs[0])}`);
      await f.change((w) => { delete w.incompleteReads; }, (w) => !w.incompleteReads); check(`...and when it is whole again, the driver works (${what})`, !!(await until(() => f.acts().some((a) => a.startsWith('gather'))))); await f.kill(); }
  },
  async 'the saved state'() {
    const plan = [{ name: 'farming', mode: 'gather', jobs: ['wheat'], minutes: 40 }, { name: 'hacking', mode: 'gather', jobs: ['router'], minutes: 20 }], f = folder({ cfg: { schedule: plan } }); await f.start(); await until(() => f.json('status.json').plan); await f.kill();
    const st = f.json('status.json'), at = (min, leftMin, index = 1) => f.put('status.json', { ...st, plan: { ...st.plan, index, leftMs: leftMin * 60_000, at: new Date(Date.now() - min * 60_000).toISOString() } });
    const now1 = () => until(() => f.json('status.json')?.pid === f.pid() && f.json('status.json').block);
    at(30, 7); await f.start(); let b = await now1(); const left = (Date.parse(b.endsAt) - Date.now()) / 60_000; check('a restart after 30 minutes goes on in block 2, with the 7 minutes it had left', b.index === 2 && left > 6.5 && left <= 7, JSON.stringify(b)); await f.kill();
    at(61, 7); await f.start(); b = await now1(); check('after more than an hour: block 1', b.index === 1); await f.kill();
    at(5, 7); f.put('driver.json', { ...f.json('driver.json'), schedule: [plan[0], { ...plan[1], minutes: 25 }] }); await f.start(); check('another plan: block 1', (await now1()).index === 1); await f.kill();
    f.put('holds/race.json', { by: 'race', at: 'H', until: iso(600_000) }); f.put('driver.json', { ...f.json('driver.json'), schedule: plan }); at(5, 7); await f.start(); await sleep(300); await f.kill(); fs.rmSync(path.join(f.dir, 'holds/race.json')); await f.start(); check('a driver that only waited for a hold does not lose the place in the plan', (await now1())?.index === 2, JSON.stringify(f.json('status.json').plan)); await f.kill();
    const copies = (name) => fs.readdirSync(path.join(f.dir, 'backups')).filter((n) => n.startsWith(`${name}.`)); check('the places it saw have dated copies, the newest 3', copies('places').length === 3, copies('places').join());
    f.drop('status.json'); await f.change((w) => { w.sources = [SOURCES[0]]; }, (w) => w.sources.length === 1); const r = await f.run('block hacking 20'), p = await f.run('schedule farming 10 hacking 10'); check('status.json is gone: the places come from the copy', good(p) && /router/.test(p.out), `${show(r)} ${show(p)}`);
    for (const [name, bad] of [['broken', () => f.put('.takebacks.json', '{"a')], ['gone', () => f.drop('.takebacks.json')]]) {   // six takebacks in the last hour: the seventh loss stops it (DRV-12). The copy knows them
      for (const n of copies('takebacks')) f.drop(`backups/${n}`); const now = Date.now(); bad(); f.put('backups/takebacks.2026-12-16T10-00-00-000Z.json', JSON.stringify([9, 8, 7, 6, 5, 4].map((x) => now - x * 60_000))); f.put('backups/takebacks.2026-12-16T11-00-00-000Z.json', 'no json');
      const env = wrapped(f, `if (a[0] === 'gather' && n('g${name}') === 2) fail('direct-control lease is no longer active; another controller may have claimed this agent. Pause the supervisor for that agent or connect to an unsupervised agent.');`); await f.start([], env); const code = await Promise.race([f.ended(), sleep(15_000).then(() => 'runs')]); check(`.takebacks.json is ${name}: the copy counts, so a seventh takeback in an hour does not happen`, code === 1 && f.ev('control_lost').length > 0, `${code} ${f.err().slice(-300)}`); if (code === 'runs') await f.kill(); f.put('log.jsonl', ''); }
  },
  async 'stop'() {
    const f = folder({ w: world({ items: { crystal: 100, log: 40 }, craftReads: 3, recipes: [PLANKS] }) }); let r = await f.run('stop'); check('stop with no driver: done, nothing to stop', good(r) && /nothing to stop/.test(r.last) && !f.read('.stop'), show(r));
    for (const [name, prep] of [['at work', null], ['during a focus', () => f.ask({ kind: 'focus', jobs: ['router'], minutes: 30, label: 'hacking' })], ['during a craft', () => f.ask({ kind: 'craft', recipe: 'saw_planks', batches: 20, label: 'x' })], ['during a hold', () => f.put('holds/race.json', { by: 'race', at: 'H', until: iso(600_000) })]]) {
      await f.start([], { SLOW: '1' }); if (prep) { const id = prep(); if (typeof id === 'string') await until(() => f.json('status.json').want?.id === id); else await until(() => f.json('RELEASED')?.released); }
      const t0 = Date.now(); r = await f.run('stop'); const code = await Promise.race([f.ended(), sleep(5000).then(() => 'still there')]); check(`stop ${name}: done only when the driver ended and the agent is back`, good(r) && code === 0 && f.json('world.json').connected === false && f.json('status.json').held === false && !f.read('.stop') && Date.now() - t0 < 25_000, `${show(r)} ${code} ${f.read('.stop')}`);
      check(`...the driver's window has one line at the start and one at the end (${name})`, /^started: .*\n/.test(f.said()) && /\nstopped: you typed stop\..*\n$/.test(f.said().slice(f.said().lastIndexOf('started: '))), f.said()); }
    fs.rmSync(path.join(f.dir, 'holds/race.json')); f.put('.stop', { id: 'abcdef', at: iso(0) }); await f.start(); await ticks(f, 3); check('a stop for an earlier driver never stops this one', f.json('status.json').state === 'running'); await f.kill(); check('Ctrl+C: the last line says so', /stopped: Ctrl\+C/.test(f.said()), f.said().slice(-300));
    const g = folder({ w: world({ failDisconnect: true }) }); await g.start(); r = await g.run('stop'); check('the City does not take the agent back: not done', no(r) && /did not take the agent back/.test(r.last), show(r)); r = await g.run('stop'); check('...and typed again: still not done', no(r), show(r));
    const h = folder(); await h.start(); h.put('status.json', { ...h.json('status.json'), settings: 3 }); r = await h.run('stop', { PAUSE_WAIT_SECONDS: '1' }); check('an older driver: told to press Ctrl+C, or stopped when it wrote its status again', r.code === 0 || (no(r) || /Ctrl\+C/.test(r.last)), show(r)); await h.kill();
  },
  async 'the spend command'() {
    const f = folder(); let r = await f.run('spend'); check('spend: today and the limits, nothing written', good(r) && /today the driver spent 0 crystal/.test(r.last) && /at most 10 pieces of food/.test(r.out) && !f.read('.spend.json') && !fs.existsSync(path.join(f.dir, 'backups')), show(r));
    r = await f.run('spend day 50'); check('spend day 50: set, and it says that the cheapest food costs more', good(r) && f.json('driver.json').spend.crystalPerDay === 50 && /cheapest food costs 28 crystal|can't buy food/.test(r.last) === false || /cheapest food/.test(r.last), show(r));
    r = await f.run('spend day 20'); check('a limit below every meal: a warning', good(r) && /cheapest food costs 28/.test(r.last), show(r));
    r = await f.run('spend floor 500'); check('spend floor', good(r) && f.json('driver.json').spend.crystalFloor === 500); r = await f.run('spend food 3'); check('spend food', good(r) && f.json('driver.json').spend.foodPerDay === 3); r = await f.run('spend day off'); check('spend day off', good(r) && f.json('driver.json').spend.crystalPerDay === undefined, show(r));
    for (const line of ['spend 50', 'spend day', 'spend day -5', 'spend day x', 'spend food 1001', 'spend floor 1.5', 'spend much 5']) { const x = await f.run(line); check(`refused: ${line}`, no(x), show(x)); }
    const many = await Promise.all([f.run('spend day 60'), f.run('spend food 7'), f.run('spend floor 60'), f.run('quests auto')]), c = f.json('driver.json'); check('four windows at once: all four changes are in the file', many.every(good) && c.spend.crystalPerDay === 60 && c.spend.foodPerDay === 7 && c.spend.crystalFloor === 60 && c.quests === 'auto', JSON.stringify(c));
    check('none of it sent anything', !f.acts().length);
    const g = folder({ cfg: { jobs: ['iron_vein'], tools: { buy: ['iron_pickaxe'], maxCrystal: 400 } } }), env = wrapped(g, `if (a[0] === 'merchants' && n('m') === 1) { const c = JSON.parse(fs.readFileSync(DIR + '/driver.json', 'utf8')); c.spend = { crystalFloor: 900 }; fs.writeFileSync(DIR + '/driver.json', JSON.stringify(c)); }`); await g.start([], env); await ticks(g, 4); check('a limit that is set while the driver reads holds for that very step', !buys(g).length, g.acts().join('|')); await g.kill();
  },
  async 'two windows: two drivers never buy twice'() {
    const f = folder({ w: world({ hunger: HUNGRY }) }); await f.start([], WAY); const x = await f.run('--config driver.json --fast --ticks 3'); check('a second driver does not start, and does not touch the counts', x.code === 1 && /already running/.test(x.err) && (await until(() => buys(f).length)) && ledger(f).food === 1, show(x)); await f.kill();
    const g = folder({ w: world({ items: { crystal: 100, log: 40 }, recipes: [PLANKS] }) }); await g.start(); const two = await Promise.all([g.run('craft saw_planks 3'), g.run('craft saw_planks 4')]); await until(() => g.results().filter((r) => r.kind === 'craft').length === 2); check('two windows ask for a craft: both are done, one after the other', two.every(good) && g.json('world.json').items.plank === 7, `${two.map(show).join(' / ')} ${crafts(g).join('|')}`); await g.kill();
  },
  async 'the hand-back (review of the fixes of round 2)'() {
    const held = { by: 'race', at: 'H', until: iso(600_000) };
    { const f = folder(), env = wrapped(f, `if (a[0] === 'disconnect' && n('d') === 1) { edit((w) => { w.connected = false; }); fail('502 Bad Gateway'); }`); await f.start([], env); f.put('holds/race.json', held); const r = await until(() => f.json('RELEASED')?.released === true, 9000); check('the first disconnect worked but answered 502: RELEASED becomes true, not false for ever', !!r, f.read('RELEASED')); const code = await f.kill(); check('...and the driver stops cleanly', code === 0 && f.json('status.json').held === false, f.err()); }
    { const f = folder(), env = wrapped(f, `if (a[0] === 'disconnect' && n('d') === 1) { edit((w) => { w.connected = false; }); fail('502 Bad Gateway'); }`); await f.start([], env); const code = await f.kill(); check('the same at the stop: exit 0, nothing held', code === 0 && f.json('status.json').held === false, f.err()); }
    { const f = folder({ w: world({ failDisconnect: true }) }); await f.start(); await f.kill('SIGKILL'); f.put('holds/race.json', held); await f.start(); const code = await f.kill(); check('the session of a killed driver can\'t be handed back: exit 1, and it says so', code === 1 && /Could NOT hand control back/.test(f.err()) && f.json('status.json').held === true, `${code} ${f.err()}`); }
    { const f = folder({ w: world({ failDisconnectTimes: 1 }) }); await f.start([], { SLOW: '1' }); f.put('holds/race.json', held); await until(() => f.json('RELEASED')?.released === false); let i = 0; const t = setInterval(() => f.put('holds/race.json', { by: 'race', at: `H${i++}`, until: iso(600_000) }), 1500); const r = await until(() => f.json('RELEASED')?.released === true, 15_000); clearInterval(t); check('a hold that is renewed all the time: the hand-back is still tried again', !!r, f.read('RELEASED')); await f.kill(); }
    { const f = folder({ w: world({ connectJunkAfter: 0, failDisconnect: true }) }); await f.run('--config driver.json --fast --ticks 2'); const a = f.json('status.json'); f.put('holds/race.json', held); await f.start(); await sleep(500); check('a connect nobody could read, then a restart with a hold: RELEASED does not say true', a.held === true && f.json('RELEASED')?.released === false, `${JSON.stringify({ held: a.held, session: a.session })} ${f.read('RELEASED')}`); await f.kill(); }
    { const f = folder(), env = wrapped(f, `if (a[0] === 'connect' && n('c') === 2) fail('429 Too Many Requests'); if (a[0] === 'gather' && n('g') === 2) fail('Error: lease expired; run connect');`); await f.start([], env); await until(() => f.acts().filter((x) => x.startsWith('gather')).length >= 4, 9000); check('"too many requests" to a reconnect: tried again, not "something else has the agent"', f.json('status.json').state === 'running' && !f.ev('control_lost').length, `${f.err()} ${f.acts().join('|')}`); await f.kill(); }
  },
};
/** The fake City with a line of its own in front: `a` the command, `n(name)` counts calls, `edit(fn)` changes the world, `fail(text)` answers an error. */
function wrapped(f, body) {
  const file = path.join(f.dir, 'wrapped.mjs');
  fs.writeFileSync(file, `import fs from 'node:fs';\nconst DIR = ${JSON.stringify(f.dir)}, a = process.argv.slice(2), W = DIR + '/world.json';
const n = (k) => { let x = 0; try { x = Number(fs.readFileSync(DIR + '/n.' + k, 'utf8')); } catch {} fs.writeFileSync(DIR + '/n.' + k, String(++x)); return x; };
const edit = (fn) => { const w = JSON.parse(fs.readFileSync(W, 'utf8')); fn(w); fs.writeFileSync(W, JSON.stringify(w)); };
const fail = (t) => { fs.appendFileSync(DIR + '/calls.log', a.join(' ') + '\\n'); process.stderr.write(t + '\\n'); process.exit(1); };
${body}
await import(${JSON.stringify(`file://${path.join(HERE, 'fake-city.mjs').replace(/ /g, '%20')}`)});\n`);
  return { MCITY_HELPER: file };
}
const names = Object.keys(GROUPS).filter((n) => n.includes(ONLY)), queue = [...names];
await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) { const n = queue.shift(); try { await GROUPS[n](); } catch (e) { check(`${n}: the group ran to its end`, false, e.stack); } } }));
console.log(`\nspend selftest: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
