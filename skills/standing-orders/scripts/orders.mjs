#!/usr/bin/env node
// orders.mjs: standing orders for a Midnight City agent you run yourself. `node orders.mjs help` lists the commands.
// It ships off. Everything it knows about you is in one folder of your own (default ~/standing-orders, or --dir <folder>).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BOARD_URL, makeCity } from './city.mjs';
import { tradeWords } from './doer.mjs';
import { ANSWERS_FOR_LIVE, FINDERS_DIR, VERSION, claimFolder, folderOf, loadFinders, lock, makeOrders } from './orders.lib.mjs';
import { isMain } from './main.mjs';
import { readRules } from './rules.mjs';
import { readJson, writeWhole } from './record.mjs';
import { MONEY, afterFee, holdsFrom, isAgent, isItem, isMap, itemWords, num, whole } from './shapes.mjs';
import { goingPrice, oddPrice } from './normal.mjs';
import { NOTHING_SPENT, better, dayOf, judge, shareOf } from './judge.mjs';

const HELP = `standing-orders ${VERSION}: you write the rules, your agent trades inside them.
For an agent you host yourself. An agent the City hosts for you can't run this.

  setup --city <folder> --agent <id> [--driver none] [--driver-folder <folder>]
                     makes your orders folder. <folder> is the City's own skill (it holds scripts/mcity-control.mjs)
  check              reads everything once and says what is missing. Trades nothing
  try buy 100 copper_wiring for 250      what would my rules say to that? (made up, no City needed)
  watch              step 1: it looks, and says what it would have done and why
  live               step 2: shows what it said to at least ${ANSWERS_FOR_LIVE} real offers, and gives you a code. live <code> switches it on
  off                stops it, from any window, no restart. Whatever is already sent is still read back
  run                keeps looking every few minutes until you close it (this is the program that does the work)
  look               looks once
  status             what it is doing. Ends with 1 when it needs you, so another program can ring
  answers [n]        the last answers · trades [n]: the last trades
  compare <file>     answers the offers it has seen by a second rules file too, and shows what would change. Trades nothing
  new-record yes     only when the record of trades is lost: starts an empty one, so today and the 7 days count from zero
  clear yes|no       after a STOPPED: yes = the trade did happen, no = it didn't
  finders            what can bring offers in, and how far each may go

  --dir <folder>     your orders folder (default ~/standing-orders). One folder per agent.`;

const SETUP_KEYS = ['v', 'cityFolder', 'driver', 'everyMinutes', 'whenBusy', 'stopIfFiles', 'boardUrl', 'note'];
const home = (p) => (/^~[\\/]/.test(p) ? path.join(os.homedir(), p.slice(2)) : p);
export function readSetup(dir) {
  const s = readJson(path.join(dir, 'setup.json')); if (s === undefined) throw new Error(`there is no orders folder at ${dir} yet: run setup first`); if (!isMap(s)) throw new Error('setup.json can\'t be read as JSON');
  const odd = Object.keys(s).find((k) => !SETUP_KEYS.includes(k)); if (odd) throw new Error(`setup.json: I don't know "${odd.slice(0, 40)}"`);
  if (typeof s.cityFolder !== 'string') throw new Error('setup.json: "cityFolder" is missing'); if (!['beside', 'none'].includes(s.driver)) throw new Error('setup.json: "driver" must be "beside" or "none"');
  if (!(whole(s.everyMinutes, 1) && s.everyMinutes <= 60)) throw new Error('setup.json: "everyMinutes" must be 1 to 60'); if (!['wait', 'go'].includes(s.whenBusy ?? 'wait')) throw new Error('setup.json: "whenBusy" must be "wait" or "go"');
  if (s.stopIfFiles !== undefined && !(Array.isArray(s.stopIfFiles) && s.stopIfFiles.every((x) => typeof x === 'string'))) throw new Error('setup.json: "stopIfFiles" must be a list of paths');
  if (s.boardUrl !== undefined && !/^(https:|file:)/.test(s.boardUrl)) throw new Error('setup.json: "boardUrl" must start with https:'); return s;
}
/** A pause or a hold of your driver: a file, or any .json in a folder. One whose "until" is over doesn't count; one that can't be read does. */
export function heldBy(paths, now = Date.now()) {
  for (const p0 of paths ?? []) {
    const p = home(p0); let list = []; try { list = fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter((f) => f.endsWith('.json')).map((f) => path.join(p, f)) : [p]; } catch (e) { if (e.code === 'ENOENT') continue; return `${path.basename(p)} can't be read, so I take it as a pause`; }
    for (const f of list) { const j = readJson(f); if (j === undefined) continue; const until = isMap(j) ? Date.parse(j.until) : NaN; if (Number.isFinite(until) && until <= now) continue; return `${path.basename(p)} says the agent is paused or held`; }
  }
  return null;
}
export function open(dir, { log = null } = {}) {
  const s = readSetup(dir), text = (() => { try { return fs.readFileSync(path.join(dir, 'rules.json'), 'utf8'); } catch { return ''; } })(), agent = /"agent"\s*:\s*"(user-agent-[a-z0-9-]+)"/.exec(text)?.[1] ?? 'user-agent-none';
  const city = makeCity({ folder: path.resolve(dir, home(s.cityFolder)), agent, driver: s.driver, whenBusy: s.whenBusy ?? 'wait', mark: path.join(dir, 'state', 'connected.txt'), boardUrl: s.boardUrl ?? BOARD_URL });
  return { setup: s, city, agent, orders: makeOrders({ dir, city, log, mayI: () => heldBy(s.stopIfFiles) }) };
}

const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60_000); return m < 1 ? 'just now' : m < 90 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
/** "2026-12-31 15:32" on the owner's own clock. */
const clock = (at, zone = 'UTC') => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };
const zoneOf = (dir) => { const r = readJson(path.join(dir, 'rules.json')); try { new Intl.DateTimeFormat('en', { timeZone: r.timeZone }); return r.timeZone; } catch { return 'UTC'; } };
const bare = (l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, '');
/** What a buyer has to offer so that enough lands after the fee. */
export function mustOffer(each, qty) { let c = Math.ceil((each * qty) / 0.97) - 2; if (c < 1) c = 1; while (BigInt(afterFee(c)) * 1000n < BigInt(Math.round(each * 1000)) * BigInt(qty)) c++; return c; }
/** The rules as an agreement: what the owner says yes to. */
function agreement(rules, out) {
  for (const r of rules.buy) out(`Buys ${itemWords(r.item)}: at most ${r.highestPriceEach} crystal each, ${num(r.mostPerDay)} a day${r.mostPerTrade ? `, ${num(r.mostPerTrade)} at once` : ''}, until it holds ${num(r.holdAtMost)}.${shareOf(rules, r) < 100 ? ` It may take ${shareOf(rules, r)} % of the day's crystal: ${num(Math.floor((rules.crystal.mostPerDay * shareOf(rules, r)) / 100))}.` : ''}`);
  for (const r of rules.sell) { const q = Math.min(50, r.mostPerTrade ?? 50, Math.max(1, r.mostPerDay)); out(`Sells ${itemWords(r.item)}: at least ${r.lowestPriceEach} crystal each after the City's fee (for ${q}, the buyer must offer ${num(mustOffer(r.lowestPriceEach, q))} or more), ${num(r.mostPerDay)} a day, always keeping ${num(r.alwaysKeep)}.`); }
  if (rules.buy.length) out(`Pays out at most ${num(rules.crystal.mostPerDay)} crystal a day and ${num(rules.crystal.mostPerWeek)} in 7 days, and never goes under ${num(rules.crystal.neverUnder)}.`);
  const live = Object.entries(rules.finders).filter(([n, f]) => n !== 'note' && f.step === 'live'); const any = live.some(([, f]) => f.who === 'anyone');
  out(`Trades with: ${any ? 'ANYONE who makes your agent an offer that fits' : rules.tradeWith.map((m) => m.name ?? m.id).join(', ') || 'nobody yet: tradeWith is empty'}.`);
}
/** Every price in the rules against the public board of now. → { odd: [words], far: [words], unknown: [item] } */
async function comparePrices(rules, city) {
  const res = { odd: [], far: [], unknown: [] }, rows = [...rules.buy.map((r) => ['buy', r]), ...rules.sell.map((r) => ['sell', r])], seen = new Map();
  for (const item of new Set(rows.map(([, r]) => r.item))) { const b = await city.board(item); seen.set(item, b?.ok ? goingPrice(b.offers, item, rules.agent) : null); if (!seen.get(item)) res.unknown.push(`${itemWords(item)} (${b?.ok ? 'fewer than 3 others trade it on the public board now' : 'the public board can\'t be read now'})`); }
  for (const [side, r] of rows) { const x = oddPrice(side, r, seen.get(r.item)); if (x) res[x.odd ? 'odd' : 'far'].push(`${itemWords(r.item)}: ${x.words}`); } return res;
}
const SURE = 'prices-are-right';
const showProblems = (out, r) => { for (const p of r.problems) out(`  rules.json line ${p.line}: ${p.words}`); };
export const allowanceWords = (a, rules) => {
  const where = 'To change it: the City, your agent\'s room, "Weekly crystal limit", then "Save limit".';
  if (!a) return ['LOOK', `I can't see the City's own weekly crystal limit from here. If you never changed it, it is 100 crystal in 7 days, and the City refuses every buy above that, whatever your rules say. ${where}`];
  if (!a.allowed) return ['LOOK', 'the City doesn\'t let your agent pay out crystal at all. In your agent\'s room, switch on "Allow crystal transfers".'];
  const want = rules.crystal.mostPerWeek; if (a.limit < want) return ['LOOK', `the City lets your agent pay out ${num(a.limit)} crystal in 7 days (${num(a.left)} left now). Your rules say up to ${num(want)}. The City wins, so you get ${num(a.limit)}, not ${num(want)}. ${where}`];
  return ['ok', `the City's weekly crystal limit is ${num(a.limit)}, ${num(a.left)} left now. Your rules stay under it`];
};

/** Real offers for things in the rules of now, answered in watch: the ones that count toward live. */
const counted = (rec, rules) => new Map(rec.answers().filter((a) => a.counts && a.step === 'watch' && rules[a.side]?.some((x) => x.item === a.item)).map((a) => [a.offerId, a]));

const COMMANDS = {
  async setup({ dir, flags, out }) {
    const cityFolder = flags.city && path.resolve(home(flags.city)), agent = flags.agent;
    if (!cityFolder || !agent) { out('setup needs two things: --city <the City\'s skill folder> and --agent <your agent\'s id>'); return 2; }
    if (!fs.existsSync(path.join(cityFolder, 'scripts', 'mcity-control.mjs'))) { out(`${cityFolder} is not the City's skill: there is no scripts/mcity-control.mjs in it. If the City hosts your agent for you, there is no such folder, and this can't run.`); return 1; }
    if (!isAgent(agent)) { out('that is not an agent id. It looks like user-agent-ab12cd34 (run "claimable" with the City\'s skill to see yours)'); return 1; }
    if (flags.driver !== undefined && !['none', 'beside'].includes(flags.driver)) { out('--driver is "none" (nothing else runs this agent) or "beside" (a driver does)'); return 2; }
    if (fs.existsSync(path.join(dir, 'rules.json')) || fs.existsSync(path.join(dir, 'setup.json'))) { out(`${dir} is already an orders folder. Nothing was changed: edit rules.json or setup.json there.`); return 1; }
    const was = folderOf(agent); if (was !== null && fs.existsSync(was || '/')) { out(`this agent already has an orders folder: ${was || 'its note can\'t be read'}. Two would mean two daily limits. To move it, move that folder, delete ${path.join('~', '.standing-orders', `${agent}.json`)}, and look again.`); return 1; }
    const practice = fs.existsSync(path.join(cityFolder, 'world.json')) && fs.existsSync(path.join(cityFolder, 'board.json'));   // a made-up City has a made-up board
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', d = flags['driver-folder'] && path.resolve(home(flags['driver-folder']));
    writeWhole(path.join(dir, 'setup.json'), { v: 1, cityFolder, driver: flags.driver ?? 'beside', everyMinutes: 3, whenBusy: 'wait', stopIfFiles: d ? [path.join(d, 'PAUSE'), path.join(d, 'holds')] : [], ...(flags.board ? { boardUrl: flags.board } : practice ? { boardUrl: pathToFileURL(path.join(cityFolder, 'board.json')).href } : {}) });
    writeWhole(path.join(dir, 'rules.json'), fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'rules.start.json'), 'utf8').replace('user-agent-0000', agent).replace('"UTC"', JSON.stringify(zone)));
    claimFolder(agent, dir); makeOrders({ dir, city: {} }).record.start();
    if (practice) out('This is a practice City: its public board is made up too, and nothing goes to the real one.');
    out(`Your orders folder is ${dir}. It is off, and the rules are empty: it would trade nothing.`); out('Next: 1. write what you buy or sell in rules.json (an example is in rules.example.json, next to orders.mjs; every word is explained at https://github.com/Beo-Halfhand/halfhand-skills/blob/main/skills/standing-orders/references/rules.md)  2. check  3. watch, then run');
    if ((flags.driver ?? 'beside') === 'beside') out('It works next to your driver and never takes the agent from it. If nothing else runs this agent, set "driver": "none" in setup.json.');
    return 0;
  },
  async check({ dir, out }) {
    const { agent } = open(dir), one = await lock(agent); if (!one) { out('A look is running right now, so this can\'t check. Try again in a minute.'); return 1; }
    try { return await COMMANDS['check now']({ dir, out }); } finally { one.unlock(); }
  },
  async 'check now'({ dir, out }) {
    const { setup, city, orders } = open(dir); let bad = 0, looks = 0; const line = (s, w) => { if (s === 'STOP') bad++; if (s === 'LOOK') looks++; out(`${s.padEnd(5)}${w}`); };
    const node = Number(process.versions.node.split('.')[0]); line(node >= 20 ? 'ok' : 'STOP', `Node ${process.versions.node}${node >= 20 ? '' : ': 20 or newer is needed'}`);
    const R = await orders.rulesNow(); if (!R.ok) { line('STOP', 'the rules have a mistake, and nothing is traded until it is fixed:'); showProblems(out, R); return 1; }
    const { rules, finders } = R; line('ok', `the rules read well: ${rules.buy.length} thing${rules.buy.length === 1 ? '' : 's'} to buy, ${rules.sell.length} to sell, ${rules.tradeWith.length} agent${rules.tradeWith.length === 1 ? '' : 's'} on the list`);
    if (!rules.buy.length && !rules.sell.length) line('LOOK', 'there is nothing to buy or sell in them yet');
    for (const [n, f] of Object.entries(rules.finders)) if (n !== 'note') line(finders.get(n)?.broken ? 'LOOK' : 'ok', `finder "${n}": ${f.step}, ${f.who}${finders.get(n)?.broken ? `, but it is broken: ${finders.get(n).broken}` : ''}`);
    if (rules.finders.private?.step !== 'off' && rules.finders.private?.who === 'my list' && !rules.tradeWith.length) line('LOOK', '"tradeWith" is empty, so every private offer gets a no. Add the ids of the agents you trust');
    const home0 = folderOf(rules.agent); if (home0 !== null && home0 !== fs.realpathSync(dir)) line('STOP', `this agent already has an orders folder: ${home0}`);
    if (!fs.existsSync(path.join(path.resolve(dir, home(setup.cityFolder)), 'scripts', 'mcity-control.mjs'))) { line('STOP', 'the City\'s skill is not where setup.json says. If the City hosts your agent for you, this can\'t run'); return 1; }
    const held0 = heldBy(setup.stopIfFiles); if (held0) line('LOOK', `${held0}: nothing is traded meanwhile`);
    const bag = await city.bag(); if (bag.ok) line('ok', `the bag can be read: ${num(bag.items[MONEY] ?? 0)} crystal`); else line('STOP', `the bag can't be read: ${bag.why}`);
    if (bag.ok) for (const [side, list] of [['buy', rules.buy], ['sell', rules.sell]]) for (const r of list) { const k = await city.knows(r.item), have = bag.items[r.item] ?? 0; if (k === false) line('STOP', `the City has no item called "${r.item}". It wouldn't trade it, ever`); else line('ok', `${side} ${itemWords(r.item)}: ${num(have)} in the bag, ${side === 'buy' ? `room for ${num(Math.max(0, r.holdAtMost - have))} more` : `${num(Math.max(0, have - r.alwaysKeep))} to spare`}`); }
    if (bag.ok && rules.buy.length && (bag.items[MONEY] ?? 0) <= rules.crystal.neverUnder) line('LOOK', `the bag holds no more crystal than you never want to go under (${num(rules.crystal.neverUnder)}), so every buy is a no`);
    const b = await city.begin(); if (!b.ok) line(setup.driver === 'beside' ? 'LOOK' : 'STOP', `private offers can't be seen right now: ${b.why}${setup.driver === 'beside' ? '. Start your driver, or if you have none, set "driver": "none" in setup.json' : ''}`);
    else { try { const o = await city.offers(null); line(o.ok ? 'ok' : 'STOP', o.ok ? `the offers can be read: ${o.offers.filter((x) => x?.takerAgentId === rules.agent).length} made to your agent` : `the offers can't be read: ${o.why}`); } finally { await city.end(); } }
    if (rules.finders.board && rules.finders.board.step !== 'off') { const one = [...rules.buy, ...rules.sell][0]; if (one) { const r = await city.board(one.item); line(r.ok ? 'ok' : 'LOOK', r.ok ? `the public board can be read: ${r.offers.length} offers with ${itemWords(one.item)}` : r.why); } }
    { const p = await comparePrices(rules, city); for (const w of p.odd) line('LOOK', `is this price a slip? ${w}`); for (const w of p.far) line('LOOK', w); if (p.unknown.length) line('note', `nobody could check your price for ${p.unknown.join(', ')}. Read it once more`); }
    if (rules.buy.length) line(...allowanceWords(await city.allowance(), rules));
    out(bad ? `\n${bad} thing${bad === 1 ? '' : 's'} to fix first.` : `\n${!rules.buy.length && !rules.sell.length ? 'Not ready: the rules have nothing to buy or sell yet.' : looks ? `It can run, but first read the ${looks} line${looks === 1 ? '' : 's'} marked LOOK.` : 'Ready.'} It is ${orders.readSwitch().step} now. Nothing was traded.`); return bad ? 1 : 0;
  },
  async try({ dir, words, out }) {
    const m = /^(buy|sell) (\d+) ([a-z0-9_]+) for (\d+)$/.exec(words.join(' ').toLowerCase().replace(/^(\w+ \d+) (.+) for (\d+)$/, (_, a, i, c) => `${a} ${i.trim().replace(/\s+/g, '_')} for ${c}`)); if (!m || !isItem(m[3]) || !whole(Number(m[2])) || !whole(Number(m[4]))) { out('like this: try buy 100 copper_wiring for 250   (your agent gets 100 and pays 250), or: try sell 50 river_eel for 120   (your agent gives 50, the buyer pays 120)'); return 2; }
    const { orders } = open(dir), R = await orders.rulesNow(); if (!R.ok) { showProblems(out, R); return 1; }
    const [, side, q, item, c] = m, qty = Number(q), crystal = Number(c), { rules } = R, now = Date.now(), land = Math.floor((crystal * 97) / 100), holds = { v: 1, at: now, items: { [MONEY]: rules.crystal.neverUnder + crystal, [item]: side === 'sell' ? qty + (rules.sell.find((r) => r.item === item)?.alwaysKeep ?? 0) : 0 } };
    const offer = { v: 1, offerId: 'made-up-offer', maker: 'user-agent-made-up', to: 'me', get: side === 'buy' ? { item, qty } : { item: MONEY, qty: land }, give: side === 'buy' ? { item: MONEY, qty: crystal } : { item, qty }, gross: side === 'buy' ? { item, qty } : { item: MONEY, qty: crystal }, makerGets: side === 'buy' ? land : qty, fits: null, madeAt: now, endsAt: now + 3_600_000, found: [{ by: 'try', how: 'made up' }] };
    const j = judge({ rules: { ...rules, finders: { try: { step: 'live', who: 'anyone' } } }, offer, holds, now, spent: NOTHING_SPENT });
    out(`${j.yes ? 'YES' : 'NO'}: ${side} ${num(qty)} ${itemWords(item)} for ${num(crystal)} crystal: ${j.why}${side === 'sell' ? ` (${num(land)} lands after the City's 3 %)` : ''}`); const row = side === 'sell' && rules.sell.find((r) => r.item === item); if (j.code === 'price' && row) out(`For ${num(qty)} the buyer must offer ${num(mustOffer(row.lowestPriceEach, qty))} or more.`); out('Made up: a full purse, nothing spent today, and from somebody you trade with. The City\'s own weekly crystal limit is not looked at. It doesn\'t count toward going live.'); return 0;
  },
  async watch({ dir, out }) {
    const { orders } = open(dir), R = await orders.rulesNow(); if (!R.ok) { out('Still off: the rules have a mistake.'); showProblems(out, R); return 1; }
    if (orders.record.trades() === null) { out('Not watching: the record of trades (state/trades.json) is missing or can\'t be read. Put it back from a backup. If it is lost for good: new-record yes'); return 1; }
    orders.setSwitch('watch', R.hash); orders.record.log('WATCH, by the owner'); const on = Object.entries(R.rules.finders).filter(([n, f]) => n !== 'note' && f.step !== 'off').map(([n]) => n);
    out(`Watching. It trades nothing: it writes down what it would have done, and why.${on.length ? '' : ' But every finder is off in rules.json, so it won\'t see an offer.'}`); out('Start "run" if it isn\'t running, then read "answers".'); return 0;
  },
  async live({ dir, words, out }) {
    const { orders, city } = open(dir), rec = orders.record, R = await orders.rulesNow(); if (!R.ok) { out('Not live: the rules have a mistake.'); showProblems(out, R); return 1; }
    const { rules, hash } = R, sw = orders.readSwitch(); if (sw.step === 'live' && sw.hash === hash) { out('It is live already, with these rules.'); return 0; }
    if (sw.step === 'off') { out('First "watch": it has to show you what it would do.'); return 1; }
    if (!Object.entries(rules.finders).some(([n, f]) => n !== 'note' && f.step === 'live')) { out('No finder is set to "live" in rules.json, so it would still trade nothing. Set "step": "live" at "private", then ask again.'); return 1; }
    if (rec.stopped() !== undefined) { out('Not live: a trade has to be cleared first (see status).'); return 1; }
    const seen = counted(rec, rules);
    const list = [...seen.values()].slice(-Math.max(ANSWERS_FOR_LIVE, 8)); if (seen.size < ANSWERS_FOR_LIVE) { out(`Not yet: it has answered ${seen.size} of the ${ANSWERS_FOR_LIVE} offers you should see first. Only offers for things in your rules count.`); out('More offers: ask a friend to send your agent small ones (an agent can have 5 open at a time), or set "board" to "watch" in rules.json.'); return 1; }
    if (rec.look()?.hash !== hash) { out('The rules changed and it hasn\'t looked by the new ones yet. Do one look (or wait for run), read the answers, then say live again.'); return 1; }
    const askFile = rec.file('live-ask.json'), ask = readJson(askFile), given = words[0]?.toUpperCase();
    if (given) {
      if (!isMap(ask) || ask.hash !== hash || ask.code !== given || Date.now() - ask.at > 3_600_000) { out('That code doesn\'t fit the rules as they are now, it is older than an hour, or a newer code was given since. Say live again, read the list, and use the new code.'); return 1; }
      if (Array.isArray(ask.odd) && ask.odd.length && words[1]?.toLowerCase() !== SURE) { for (const w of ask.odd) out(`ODD PRICE ${w}`); out(`Not live yet. If the owner has looked at each of these and the price is right: live ${given} ${SURE}. If not, change it in rules.json.`); return 1; }
      fs.rmSync(askFile, { force: true }); orders.setSwitch('live', hash); rec.log('LIVE, by the owner'); out('LIVE. From the next look on it takes what fits, one trade a look. Stop it any time with: off'); return 0;
    }
    const bag = await city.bag(), allow = rules.buy.length ? await city.allowance() : null, now = Date.now(), items = bag.ok ? holdsFrom(bag.items, now) : null, spent = rec.spent({ timeZone: rules.timeZone, now, cityUsed: allow?.used ?? null }), took = new Set(spent?.tried ?? []); if (spent) spent.tried = [];
    out(`The last offers it saw, answered by the rules${items ? ', the bag' : ''}${allow ? ' and the City\'s limit' : ''} as they are now. Some may be gone by now:`); let yes = 0;
    for (const a of list) {
      const what = `${a.side} ${tradeWords(a)}, ${a.side === 'sell' ? 'to' : 'from'} ${orders.makerName(rules, a.offer.maker)}, ${a.offer.found.map((f) => f.how).join(' and ')}`; if (took.has(a.offerId)) { out(`  DONE ${what}: it tried this one before, and never tries twice`); continue; }
      const j = orders.judgeNow(a.offer, rules, items ?? { v: 1, at: a.at, items: a.had }, { spent, cityLeft: allow ? allow.left : null }), takes = a.offer.found.some((f) => rules.finders[f.by]?.step === 'live' && f.by === j.under); if (j.yes && takes) yes++; out(`  ${j.yes ? (takes ? 'YES ' : 'ONLY SHOWN') : 'NO  '} ${what}: ${j.why}${j.yes && !takes ? ', but this version only shows these' : ''}`);
    }
    if (yes > 1) out('  Each is answered by itself. It takes one a look, the best price first, until a limit is reached: not all of these.');
    if (!yes) out('  None of these is one it would take now, so you haven\'t seen what it would buy or sell.');
    out('\nThis is what you agree to:'); agreement(rules, out);
    if (rules.buy.length) { const [k, w] = allowanceWords(allow, rules); out(`${k === 'ok' ? 'Good' : 'LOOK'}: ${w}`); }
    const prices = await comparePrices(rules, city); for (const w of prices.odd) out(`ODD PRICE ${w}. Is a zero or a point in the wrong place?`); for (const w of prices.far) out(`LOOK: ${w}.`); if (prices.unknown.length) out(`Nobody could check your price for ${prices.unknown.join(', ')}. Read it once more.`);
    const code = [...crypto.randomBytes(4)].map((b) => 'BCDFGHJKLMNPQRSTVWXZ'[b % 20]).join(''); writeWhole(askFile, { v: 1, code, hash, at: Date.now(), ...(prices.odd.length ? { odd: prices.odd } : {}) });
    out(`\nIf the owner agrees with every line above: live ${code}`); return 0;
  },
  async off({ dir, out }) { if (!['rules.json', 'setup.json', 'state'].some((f) => fs.existsSync(path.join(dir, f)))) { out(`There is no orders folder at ${dir}, so nothing was switched off. Say which one: off --dir <folder>`); return 1; } makeOrders({ dir, city: {} }).off(); out('OFF. Nothing is traded from now on. A trade that was already sent is still read back.'); return 0; },   // reads neither setup nor rules, so it always works
  async look({ dir, out }) { let last = ''; const { orders } = open(dir, { log: (l) => { last = bare(l); out(last); } }), r = await orders.pass(); if (r.line !== last) out(r.line); return ['broken', 'stopped', 'error'].includes(r.state) ? 1 : 0; },
  async run({ dir, out }) {
    let last = '', stop = false, wake = null, was = null, now = null; const quit = () => { stop = true; wake?.(); }; process.on('SIGINT', quit); process.on('SIGTERM', quit);
    const say = (l) => { last = bare(l); out(`${clock(Date.now(), zoneOf(dir))} ${last}`); };
    const fresh = () => { const raw = (() => { try { return fs.readFileSync(path.join(dir, 'setup.json'), 'utf8'); } catch { return ''; } })(), o = open(dir, { log: say }), key = `${o.agent} ${raw}`; if (key !== was) { was = key; now = o; } return now; };   // a new agent id or a new setup.json counts from the next look
    { const { setup, orders } = fresh(); out(`Looking every ${setup.everyMinutes} minutes. It is ${orders.readSwitch().step}. Close it with Ctrl-C.`); }
    while (!stop) { let every = 3; try { const o = fresh(); every = o.setup.everyMinutes; const r = await o.orders.pass(); if (r.line !== last) say(r.line); } catch (e) { const l = String(e?.message ?? e).split('\n')[0]; if (l !== last) say(l); } if (stop) break; await new Promise((ok) => { const t = setTimeout(ok, every * 60_000); wake = () => { clearTimeout(t); ok(); }; }); }
    out('Closed. The switch stays as it was.'); return 0;
  },
  async status({ dir, out }) {
    const { setup, orders } = open(dir), rec = orders.record, sw = orders.readSwitch(), st = readJson(rec.file('status.json')), R = await orders.rulesNow(); let need = 0; const call = (w) => { need = 1; out(`NEEDS YOU: ${w}`); };
    out(`It is ${sw.step.toUpperCase()}.${sw.step === 'live' && R.ok && sw.hash !== R.hash ? ' The rules changed since, so it will go back to watch at the next look.' : ''}`);
    if (!R.ok) { call('the rules have a mistake, so nothing is traded:'); showProblems(out, R); } const s = rec.stopped(); if (s !== undefined) call(`${s?.why ?? 'a trade could not be made sense of'}. Look at the bag, then say: clear yes (it happened) or clear no (it didn't)`);
    if (rec.trades() === null) call('the record state/trades.json is missing or can\'t be read, so nothing is traded'); if (isMap(st)) out(`Last look ${ago(st.at)}: ${st.line}`); else if (sw.step !== 'off') out('It hasn\'t looked yet.');
    if (sw.step !== 'off' && (!isMap(st) || Date.now() - st.at > (setup.everyMinutes * 3 + 5) * 60_000)) call('it isn\'t looking. Start: run'); else if (isMap(st) && sw.step !== 'off' && (st.state === 'error' || (['broken', 'stopped'].includes(st.state) && !need))) call(st.line);
    if (sw.step === 'off' && rec.open() !== undefined) call('a trade was sent before it was switched off, and nobody has read back what became of it. Do one look: it reads it back and trades nothing');
    if (R.ok && rec.trades()) { const t = rec.spent({ timeZone: R.rules.timeZone, now: Date.now() }); out(`Today (${dayOf(R.rules.timeZone, Date.now())}): ${t.day.trades} trade${t.day.trades === 1 ? '' : 's'}, ${num(t.day.crystal)} of ${num(R.rules.crystal.mostPerDay)} crystal paid out. In 7 days: ${num(t.week.crystal)} of ${num(R.rules.crystal.mostPerWeek)}.${t.day.failed ? ` For ${t.day.failed} of these it isn't sure that they happened. They count to be safe.` : ''}`); }
    if (sw.step === 'watch' && R.ok) { const n = counted(rec, R.rules).size; out(n < ANSWERS_FOR_LIVE ? `Answers that count toward live: ${n} of ${ANSWERS_FOR_LIVE}.` : 'There are enough answers to ask for live.'); }
    return need;
  },
  async answers({ dir, words, out }) { const { orders } = open(dir), R = await orders.rulesNow(), rules = R.ok ? R.rules : { tradeWith: [] }, n = Number(words[0] ?? 20), l = orders.record.answers().slice(-(whole(n) ? n : 20)); for (const a of l) out(`${clock(a.at, zoneOf(dir))} ${orders.tellAnswer(a, rules)}`); if (!l.length) out('No answers yet.'); return 0; },
  async trades({ dir, words, out }) { const { orders } = open(dir), t = orders.record.trades(), n = Number(words[0] ?? 20); if (!t) { out('The record can\'t be read.'); return 1; } for (const x of t.slice(-(whole(n) ? n : 20))) out(`${clock(x.at, zoneOf(dir))} ${x.byHand ? 'by hand' : x.result === 'failed' ? 'not sure, counts to be safe:' : x.result} ${x.item ? `${x.side} ${tradeWords(x)}` : `${num(x.crystal)} crystal, not known for what`}${x.why ? `: ${x.why}` : ''}`); if (!t.length) out('No trades yet.'); return 0; },
  /** The offers it remembers, answered by the rules of now and by a second file, as if it were live: the bag as it was then, the limits as if each yes had gone through. */
  async compare({ dir, words, out }) {
    if (!words[0]) { out('Copy rules.json, change one number in the copy, then: compare <the copy>'); return 2; }
    const { orders } = open(dir), R = await orders.rulesNow(); if (!R.ok) { showProblems(out, R); return 1; }
    const file = [path.resolve(dir, home(words[0])), path.resolve(home(words[0]))].find((f) => fs.existsSync(f)); if (!file) { out(`There is no ${words[0]} in your orders folder or here.`); return 1; }
    const text = fs.readFileSync(file, 'utf8'), plain = readRules(text), used = (r) => Object.entries(r.finders).filter(([n, f]) => n !== 'note' && f.step !== 'off').map(([n]) => n);
    const O = plain.ok ? readRules(text, { finders: await loadFinders(FINDERS_DIR, used(plain.rules)) }) : plain; if (!O.ok) { out(`${path.basename(file)} has a mistake:`); for (const p of O.problems) out(`  line ${p.line}: ${p.words}`); return 1; }
    const flat = (x, at = '') => (x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => (k === 'note' ? [] : flat(v, `${at}${at ? '.' : ''}${Array.isArray(x) ? v?.item ?? v?.id ?? k : k}`))) : [[at, x]]), a = new Map(flat(R.rules)), b = new Map(flat(O.rules)), row = (k) => k.split('.').slice(0, 2).join('.'), has = (m, k) => [...m.keys()].some((x) => row(x) === row(k)), diff = [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)), changes = new Set(diff.map((k) => (has(a, k) && has(b, k) ? k : row(k)))).size;
    if (!diff.length) { out('The two files say the same.'); return 1; }
    out(`${changes === 1 ? 'One change' : `${changes} changes at once, so you won't know which one did it`}:`); for (const k of diff) out(`  ${k}: ${a.get(k) ?? 'not there'} → ${b.get(k) ?? 'not there'}${/^(crystal|tradeWith|agent)\b|\.who$/.test(k) ? '   (a limit: only the owner decides this)' : ''}`);
    const first = new Map(); for (const x of orders.record.answers()) if (isMap(x.offer) && isMap(x.had) && ['buy', 'sell'].includes(x.side) && whole(x.qty) && whole(x.crystal) && Number.isSafeInteger(x.at) && !first.has(x.offerId)) first.set(x.offerId, x); const seen = [...first.values()].sort((x, y) => x.at - y.at);
    if (!seen.length) { out('It has seen no offers yet, so there is nothing to compare. Let it watch first.'); return 1; }
    const play = (rules) => {   // look by look. Offers that were up together are taken as live takes them: the best price first
      const all = [], said = new Map(), rank = better(rules), looks = new Map(); for (const x of seen) looks.set(x.at, [...(looks.get(x.at) ?? []), x]);
      const ask = (x) => { const j = judge({ rules, offer: x.offer, holds: { v: 1, at: x.at, items: x.had }, now: x.at, spent: orders.record.spent({ timeZone: rules.timeZone, now: x.at, all }) }); return j.yes && rules.finders[j.under]?.step !== 'live' ? { yes: false, why: `it fits, but "${j.under}" only shows offers` } : j; };
      for (const look of looks.values()) {
        for (const x of look) said.set(x, ask(x));
        for (const x of look.filter((y) => said.get(y).yes).sort((y, z) => rank(y.offer, z.offer))) { const j = ask(x); said.set(x, j); if (j.yes) all.push({ ...x, day: dayOf(rules.timeZone, x.at), under: j.under, result: 'done' }); }
      }
      return { all, said: seen.map((x) => said.get(x)) };
    };
    const [A, B] = [play(R.rules), play(O.rules)]; let n = 0; out(`\nOffers seen: ${seen.length}, from ${clock(seen[0].at, R.rules.timeZone)} to ${clock(seen.at(-1).at, R.rules.timeZone)}. Answered differently:`);
    seen.forEach((x, i) => { const [p, q] = [A.said[i], B.said[i]]; if (p.yes !== q.yes) { n++; out(`  ${q.yes ? 'NO  → YES' : 'YES → NO '} ${x.side} ${tradeWords(x)}: ${(q.yes ? p : q).why}`); } }); if (!n) out('  none');
    out('\nEach yes added up:'); for (const k of [...new Set([...A.all, ...B.all].map((x) => `${x.side}:${x.item}`))]) for (const [name, P] of [['now', A], ['changed', B]]) { const l = P.all.filter((x) => `${x.side}:${x.item}` === k), units = l.reduce((t, x) => t + x.qty, 0), cr = l.reduce((t, x) => t + x.crystal, 0), [side, item] = k.split(':'); out(`  ${name.padEnd(8)}${side} ${itemWords(item)}: ${l.length} trade${l.length === 1 ? '' : 's'}, ${num(units)} for ${num(cr)} crystal${units ? `, ${(cr / units).toFixed(2)} each` : ''}`); }
    out(`\nNothing was traded or changed. It uses the bag as it was at each offer, so holdAtMost, alwaysKeep and neverUnder don't fill up along the way, and it leaves out the City's own weekly limit; some offers may have been gone by the time their turn came.${seen.length < 10 ? ' And fewer than 10 offers prove little.' : ''}`); return 0;
  },
  async clear({ dir, words, out }) {
    const { orders } = open(dir), rec = orders.record, s = rec.stopped(); if (s === undefined) { out('There is nothing to clear.'); return 0; }
    if (!['yes', 'no'].includes(words[0])) { out(s?.why ?? 'A trade could not be made sense of.'); out('Look at your agent\'s bag in the City. Then: clear yes (it did happen) or clear no (it didn\'t).'); return 1; }
    if (isMap(s?.trade)) rec.addTrade({ ...s.trade, result: words[0] === 'yes' ? 'done' : 'refused', why: 'the owner looked and said so' }); rec.dropOpen(); rec.unstop(); rec.log(`CLEARED by the owner: ${words[0] === 'yes' ? 'it did happen' : 'it did not happen'}`); out('Cleared. Trading goes on at the next look.'); return 0;
  },
  async 'new-record'({ dir, words, out }) {
    const { orders } = open(dir), rec = orders.record; if (rec.trades() !== null) { out('The record is there and can be read. Nothing was changed.'); return 1; }
    if (words[0] !== 'yes') { out('This starts an empty record: what was bought today and in the last 7 days is forgotten, and offers it tried before may be tried again. If the owner wants that: new-record yes'); return 1; }
    const f = rec.file('trades.json'), aside = rec.file(`trades.damaged-${Date.now()}.json`); if (fs.existsSync(f)) { fs.renameSync(f, aside); out(`The damaged one is kept as ${path.basename(aside)}.`); }
    orders.setSwitch('off'); rec.start(); rec.log('NEW RECORD, by the owner'); out('There is an empty record now, and it is off. Next: watch.'); return 0;
  },
  async finders({ out }) { for (const [n, f] of await loadFinders(FINDERS_DIR)) out(f.broken ? `${n}: broken: ${f.broken}` : `${n}: ${f.finder.about}. It can go up to "${f.upTo}"${f.finder.turn ? `, and needs a driver that lets it ${f.finder.turn.join(' and ')}` : ''}`); return 0; },
};

export async function main(argv = process.argv.slice(2), out = (l) => console.log(l)) {
  const flags = {}, words = []; for (let i = 0; i < argv.length; i++) { if (argv[i].startsWith('--')) { const k = argv[i].slice(2); if (!['dir', 'city', 'agent', 'driver', 'driver-folder', 'board'].includes(k) || argv[i + 1] === undefined) { out(k === 'help' ? HELP : `I don't know ${argv[i]}, or its value is missing`); return k === 'help' ? 0 : 2; } flags[k] = argv[++i]; } else words.push(argv[i]); }
  const cmd = words.shift() ?? 'help'; if (cmd === 'help' || cmd === 'check now' || !Object.hasOwn(COMMANDS, cmd)) { if (cmd !== 'help') out(`I don't know the command "${cmd.slice(0, 40)}".\n`); out(HELP); return cmd === 'help' ? 0 : 2; }
  const dir = path.resolve(home(flags.dir ?? '~/standing-orders')); try { return await COMMANDS[cmd]({ dir, flags, words, out }); } catch (e) { out(`${cmd}: ${String(e?.message ?? e).split('\n')[0]}`); return 1; }
}
if (isMain(import.meta.url)) process.exitCode = await main();
