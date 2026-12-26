// orders.lib.mjs: standing orders as a library. One pass = finders, judge, at most one trade, record.
//
//   import { makeOrders } from './orders.lib.mjs';
//   const orders = makeOrders({ dir: '/path/to/my-orders', city });   // city: makeCity(...) from city.mjs, or your own object with the same functions
//   const r = await orders.pass();                                    // { state, line, answers, trade } and never a throw
//
// references/driver.md: calling it from a driver, lending it a turn, a stricter limit of your own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DAY, better, dayOf, judge, room } from './judge.mjs';
import { finish, partsOf, take, tradeWords } from './doer.mjs';
import { byHand, makeRecord, readJson, seen, stillUp, writeWhole } from './record.mjs';
import { readRules } from './rules.mjs';
import { MONEY, STEPS, holdsFrom, isMap, isFinder, itemWords, lowest, mergeOffers, num, offerProblem, turnAskProblem } from './shapes.mjs';

export const VERSION = '0.1.0';
export const piece = Object.freeze({ name: 'standing-orders', version: VERSION, ships: 'off', needs: ['city.offers', 'city.bag', 'city.accept'], canUse: ['city.allowance', 'city.free', 'turn', 'tighten'], gives: ['answer@1', 'trade@1'], spends: ['crystal', 'items'] });
export const FINDERS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'finders');
export const ANSWERS_FOR_LIVE = 5;
const LINES_A_DAY = 150, FINDER_MS = 120_000, LOCK_OLD_MS = 60_000, LOCK_BEAT_MS = 5_000, OFFERS_A_PASS = 1000;

/** The finders in a folder: Map name -> { upTo, checkSettings, finder } or { broken }. Only the ones in `wanted` are loaded; the rest are only known to be there. */
export async function loadFinders(folder = FINDERS_DIR, wanted = null) {
  const out = new Map(); let names = []; try { names = fs.readdirSync(folder).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).filter(isFinder).sort(); } catch { /* no folder = no finders */ }
  for (const name of names) {
    if (wanted && !wanted.includes(name)) { out.set(name, {}); continue; }
    try {
      const { finder: f } = await import(pathToFileURL(path.join(folder, `${name}.mjs`)).href);
      if (!isMap(f) || f.v !== 1 || f.name !== name || !STEPS.includes(f.upTo) || typeof f.find !== 'function') throw new Error('it doesn\'t describe itself as references/add-a-finder.md asks');
      out.set(name, { upTo: f.upTo, checkSettings: f.checkSettings?.bind(f), finder: f });
    } catch (e) { out.set(name, { broken: String(e?.message ?? e).split('\n')[0].slice(0, 160) }); }
  }
  return out;
}

/** One orders folder per agent on this computer. A second folder would be a second record, and so a second daily limit. */
export const lockHome = () => process.env.STANDING_ORDERS_HOME || path.join(os.homedir(), '.standing-orders');
export function folderOf(agent) { const j = readJson(path.join(lockHome(), `${agent}.json`)); return isMap(j) && typeof j.folder === 'string' ? j.folder : j === undefined ? null : ''; }
export function claimFolder(agent, dir) { fs.mkdirSync(lockHome(), { recursive: true, mode: 0o700 }); writeWhole(path.join(lockHome(), `${agent}.json`), { v: 1, folder: fs.realpathSync(dir) }); }
/** One look at a time per agent on this computer. The holder touches the file every few seconds. It is stale when its program is gone, or when
 *  nobody touched it for a minute and still nobody does (a killed worker has the same process number as its driver; a laptop that slept wakes both). */
export async function lock(agent) {
  fs.mkdirSync(lockHome(), { recursive: true, mode: 0o700 }); const file = path.join(lockHome(), `${agent}.lock`), me = crypto.randomBytes(8).toString('hex');
  const make = () => { try { fs.writeFileSync(file, JSON.stringify({ pid: process.pid, me, at: Date.now() }), { flag: 'wx', mode: 0o600 }); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } };
  const touched = () => { try { return fs.statSync(file).mtimeMs; } catch { return null; } }, alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  if (!make()) {
    const j = readJson(file), at = touched(), gone = isMap(j) && Number.isInteger(j.pid) && !alive(j.pid);
    if (!gone) { if (at === null || Date.now() - at < LOCK_OLD_MS) return null; await new Promise((r) => setTimeout(r, 2 * LOCK_BEAT_MS + 1000)); if (touched() !== at) return null; }
    const guard = `${file}.take`; try { fs.writeFileSync(guard, '', { flag: 'wx' }); } catch { try { if (Date.now() - fs.statSync(guard).mtimeMs > LOCK_OLD_MS) fs.unlinkSync(guard); } catch { /* gone */ } return null; }   // one at a time clears a dead lock
    try {
    if (readJson(file)?.me !== j?.me) return null;   // cleared and taken since
    const aside = `${file}.${me}`; try { fs.renameSync(file, aside); } catch { return null; }   // whoever renames it is the only one who may remove it
    if (readJson(aside)?.me !== j?.me) { try { fs.linkSync(aside, file); } catch { /* somebody made a new one */ } fs.unlinkSync(aside); return null; }
    fs.unlinkSync(aside); if (!make()) return null;
    } finally { try { fs.unlinkSync(guard); } catch { /* gone */ } }
  }
  const held = () => readJson(file)?.me === me, beat = setInterval(() => { try { if (held()) fs.utimesSync(file, new Date(), new Date()); } catch { /* gone */ } }, LOCK_BEAT_MS); beat.unref?.();
  return { held, unlock: () => { clearInterval(beat); try { if (held()) fs.unlinkSync(file); } catch { /* gone */ } } };
}

export function makeOrders({ dir, city, findersDir = FINDERS_DIR, tighten = null, mayI = null, stop = null, tag = null, lendsTurns = false, log = null, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const rec = makeRecord(dir), rulesFile = path.join(dir, 'rules.json'), switchFile = rec.file('switch.json');
  const say = (line) => { const l = rec.log(line, now()); if (log) { try { log(l); } catch { /* the driver's own log */ } } };
  // What was already said, and how often in a row something held it up. On the disk, because a scheduler starts a new program for every look.
  const kept = () => { const j = rec.note('said'); return isMap(j) && isMap(j.said) ? { said: j.said, busy: Number(j.busy) || 0, fails: Number(j.fails) || 0 } : { said: {}, busy: 0, fails: 0 }; };
  const keep = (x) => { const k = { ...kept(), ...x }; try { rec.note('said', k); } catch { /* no folder yet: it is said again */ } return k; };
  const LATER = 'a trade was sent and its answer isn\'t in yet: the next look reads it back first';
  const once = (key, line) => { const { said } = kept(); if ((said[key] ?? null) === (line ?? null)) return; keep({ said: { ...said, [key]: line } }); if (line) say(line); };

  /** The switch: { step, hash }. Anything missing or odd = off. */
  const readSwitch = () => { const j = readJson(switchFile); return isMap(j) && j.v === 1 && STEPS.includes(j.step) ? j : { step: 'off', hash: null }; };
  const setSwitch = (step, hash = null) => { fs.mkdirSync(rec.dir, { recursive: true, mode: 0o700 }); writeWhole(switchFile, { v: 1, step, hash, at: now() }); };
  async function rulesNow() {   // → { ok, rules, hash, finders } or { ok: false, problems }
    let text; try { text = fs.readFileSync(rulesFile, 'utf8'); } catch { return { ok: false, problems: [{ line: 1, words: 'there is no rules.json in the orders folder' }] }; }
    const first = readRules(text), wanted = first.ok ? Object.entries(first.rules.finders).filter(([n, f]) => n !== 'note' && f.step !== 'off').map(([n]) => n) : [];
    const finders = await loadFinders(findersDir, wanted), r = first.ok ? readRules(text, { finders }) : first;
    return { ...r, finders };
  }
  const stepOf = (rules, finders, name, main) => { const f = rules.finders[name], F = finders.get(name); return !f || !F?.finder || (F.finder.turn && !lendsTurns) ? 'off' : lowest(main, f.step, F.upTo); };
  const readFor = () => ({ offers: (i) => city.offers(i), ...(city.board ? { board: (i, c) => city.board(i, c) } : {}) });   // all a finder gets of the City: it can't accept
  const inTime = (p, ms, what) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(`${what} took too long`)), ms); })]).finally(() => clearTimeout(t)); };
  const makerName = (rules, id) => rules.tradeWith.find((m) => m.id === id)?.name ?? `${id}${rules.tradeWith.some((m) => m.id === id) ? '' : ' (not on my list)'}`;

  /** One look. upTo: a driver's own switch for this piece (the lower of the two counts). take: false = judge and write down, trade nothing; `wants` says how many fit. */
  async function pass({ upTo = 'live', take: mayTake = true } = {}) {
    let locked = null, began = false; const done = (state, line, more = {}) => ({ v: 1, state, line, answers: [], trade: null, wants: 0, ...more });
    const end = (r) => { if (r.state === 'watch' || r.state === 'live') once('error', null); try { writeWhole(rec.file('status.json'), { v: 1, at: now(), state: r.state, line: r.line }); } catch { /* shown as old by status */ } return r; };
    try {
      let sw = readSwitch(); const off = () => sw.step === 'off' && rec.open() === undefined;   // a trade that was sent before "off" is still read back
      if (off()) return done('off', 'off: nothing is read and nothing is traded');
      const R = await rulesNow();
      if (!R.ok) { const l = `STOPPED: rules.json line ${R.problems[0].line}: ${R.problems[0].words}${R.problems.length > 1 ? ` (and ${R.problems.length - 1} more)` : ''}. Nothing is traded until that is fixed`; once('rules', l); return end(done('broken', l)); }
      const { rules, hash, finders } = R; once('rules', null);
      const home = folderOf(rules.agent); if (home === null) claimFolder(rules.agent, dir); else if (home !== fs.realpathSync(dir)) { const l = `STOPPED: this agent already has an orders folder${home ? `: ${home}` : ', and its note can\'t be read'}. Two folders would mean two daily limits`; once('home', l); return end(done('broken', l)); } once('home', null);
      locked = await lock(rules.agent); if (!locked) return done('busy', 'another program is looking for this agent right now');
      sw = readSwitch(); if (off()) return done('off', 'off');
      if (sw.step === 'live' && sw.hash !== hash) { setSwitch('watch', hash); sw = readSwitch(); say('The rules changed since you said live, so I only watch now. Look at the answers and say live again'); }
      if (rec.trades() === null) { const l = 'STOPPED: the record of trades (state/trades.json) is missing or can\'t be read, so I don\'t know what was spent'; once('record', l); return end(done('stopped', l)); }
      once('record', null);
      if (rec.stopped() !== undefined) { const s = rec.stopped(), l = `STOPPED: ${s?.why ?? 'a trade could not be made sense of'}. Look at the bag, then say: clear`; once('stop', l); return end(done('stopped', l)); }
      once('stop', null);
      const wait = mayI ? await mayI() : null; if (wait) return end(done('busy', `not now: ${wait}`));
      if (city.begin) { const b = await city.begin(); if (!b.ok) { once('begin', `not looking: ${b.why}`); return end(done('busy', `not looking: ${b.why}`)); } began = true; }
      once('begin', null);

      const open = rec.open();
      if (open !== undefined) {   // a program that stopped halfway through a trade
        if (!isMap(open) || offerProblem(open.offer)) { rec.stop({ at: now(), why: 'a trade was cut off halfway and its note can\'t be read' }); rec.dropOpen(); return end(done('stopped', 'STOPPED: a trade was cut off halfway and its note can\'t be read')); }
        say(`A trade was cut off halfway (${tradeWords(partsOf(open.offer))}): reading back what became of it`);
        const t = await finish({ open, answer: null, city, rec, now, sleep, stop }); if (!t) return end(done('busy', LATER)); return end(done(t.result === 'unclear' ? 'stopped' : sw.step, tellTrade(t, rules), { trade: t }));
      }

      if (sw.step === 'off') return done('off', 'off');

      // what the agent holds, and what the owner traded by hand since the last look
      const bag = await city.bag(), holds = bag.ok ? holdsFrom(bag.items, now()) : null, mine = await city.offers(null);
      if (!holds || !mine.ok) { const { fails } = keep({ fails: kept().fails + 1 }); const l = `the City can't be read: ${bag.why ?? mine.why ?? 'the bag looks odd'}`; if (fails === 5) say(`${l} (5 looks in a row; nothing is traded while that lasts)`); return end(done('busy', l)); }
      if (kept().fails) { if (kept().fails >= 5) say('The City can be read again'); keep({ fails: 0 }); }
      const allow = rules.buy.length && city.allowance ? await city.allowance() : null, used = allow?.used ?? null;
      const forMe = mine.offers.filter((o) => o?.takerAgentId === rules.agent);
      const seeByHand = (h, list, u) => {
        for (const t of byHand({ last: rec.look(), holds: h, offersNow: list, trades: rec.trades(), rules, now: now(), used: u })) {
        rec.addTrade(t); say(t.item && t.side === 'buy' && !t.crystal ? `${num(t.qty)} ${itemWords(t.item)} came in while crystal left: counted as bought by hand today` : t.item ? `By hand: ${t.side === 'buy' ? 'bought' : 'sold'} ${num(t.qty)} ${itemWords(t.item)}${t.side === 'buy' ? ` for ${num(t.crystal)} crystal` : ''}. It counts toward today` : `${num(t.crystal)} crystal left the bag and I can't say for what. It counts toward today${t.unnamed ? '' : ' and the week'}`);
      } };
      for (const t of stillUp({ offersNow: mine.offers, trades: rec.trades(), now: now() })) { rec.addTrade(t); tellTrade(t, rules); }
      seeByHand(holds, forMe, used);
      const saveLook = (h, list, u) => rec.saveLook({ at: now(), hash, known: (rec.trades() ?? []).filter((t) => t.offerId && !t.byHand && seen(t)).map((t) => t.offerId), items: Object.fromEntries([MONEY, ...rules.buy.map((r) => r.item), ...rules.sell.map((r) => r.item)].map((i) => [i, h.items[i] ?? 0])), used: u,
        offers: list.slice(0, 200).map((o) => (o.wantItemId === MONEY ? { side: 'buy', item: o.giveItemId, qty: o.giveQuantity, crystal: o.wantQuantity } : { side: 'sell', item: o.wantItemId, qty: o.wantQuantity, crystal: 0 })).map((x, i) => ({ offerId: list[i].offerId, maker: list[i].makerAgentId, endsAt: list[i].expiresAtMs, ...x })).filter((x) => Number.isSafeInteger(x.qty) && Number.isSafeInteger(x.crystal)) });
      saveLook(holds, forMe, used);

      // finders
      const day = dayOf(rules.timeZone, now()), steps = {}, lists = [], notes = []; let answers = rec.answers();
      const would = new Map(answers.filter((a) => a.day === day && a.step === 'watch').map((a) => [a.offerId, a])), takes = (name) => stepOf(rules, finders, name, 'live') === 'live';   // today's answers in watch, each offer once, by its last one
      const plus = (o, all) => [...would.values()].filter((a) => a.yes && a.offerId !== o.offerId && !book.some((t) => t.offerId === a.offerId) && (all || takes(a.under))).map((a) => ({ ...a, result: 'done' }));   // all = also the ones that are only shown. One it tried since is in the record already
      const spentLive = () => rec.spent({ timeZone: rules.timeZone, now: now(), cityUsed: used }), items = room({ rules, holds, spent: spentLive() });
      for (const name of Object.keys(rules.finders)) {
        if (name === 'note') continue; const F = finders.get(name); steps[name] = stepOf(rules, finders, name, lowest(sw.step, upTo));
        if (rules.finders[name].step !== 'off' && F?.broken) notes.push(`"${name}" is broken and stays off: ${F.broken}`);
        else if (rules.finders[name].step !== 'off' && F?.finder?.turn && !lendsTurns) notes.push(`"${name}" is off here: it has to ${F.finder.turn.join(' and ')}, and nothing can lend it a turn`);
        if (steps[name] === 'off') continue;
        try {
          const r = await inTime(F.finder.find({ v: 1, agent: rules.agent, items, city: readFor(), settings: structuredClone(rules.finders[name].settings ?? {}), notes: notesFor(name), now: now() }), FINDER_MS, `"${name}"`);
          if (!r?.ok) { notes.push(`"${name}" found nothing: ${String(r?.why ?? 'no reason').slice(0, 160)}`); continue; }
          const good = r.offers.slice(0, OFFERS_A_PASS).filter((o) => !offerProblem(o) && o.found.length === 1 && o.found[0].by === name); if (good.length < r.offers.length) notes.push(`"${name}" handed over ${r.offers.length - good.length} offers I can't use`);
          lists.push(good); for (const n of r.notes ?? []) notes.push(`"${name}": ${String(n).slice(0, 160)}`);
        } catch (e) { notes.push(`"${name}" broke and is skipped this time: ${String(e?.message ?? e).split('\n')[0].slice(0, 160)}`); }
      }
      once('notes', notes.length ? notes.join(' · ') : null);

      // judge
      const { offers, odd } = mergeOffers(lists); once('odd', odd ? `${odd} offers came in twice with different figures: left alone` : null);
      const known = new Set(rules.tradeWith.map((m) => m.id)), order = (s) => -STEPS.indexOf(s), fits = []; let changed = false, lines = 0, book = rec.trades(); const fresh = [];
      const ask = (o, h, more = []) => judge({ rules, offer: o, holds: h, now: now(), cityLeft: allow ? allow.left : null, tighten, spent: rec.spent({ timeZone: rules.timeZone, now: now(), cityUsed: used, all: book, plus: more }) });
      const said = new Map(), lookAt = now();   // one time for the whole look: compare knows by it which offers were up together
      for (const o of offers.sort((a, b) => known.has(b.maker) - known.has(a.maker) || a.madeAt - b.madeAt)) {
        o.found.sort((a, b) => order(steps[a.by]) - order(steps[b.by]));
        const j = ask(o, holds), step = j.under ? steps[j.under] : steps[o.found[0].by]; said.set(o, { j, step }); if (step === 'watch' && !j.yes && j.code !== 'tried') would.set(o.offerId, { yes: false });
      }
      // In watch the day is used up in the order live would use it: the best price first. What is only shown comes after that and takes no room from it.
      const inWatch = offers.filter((o) => said.get(o).j.yes && said.get(o).step === 'watch'), canTake = (o) => takes(said.get(o).j.under), queue = [...inWatch.filter(canTake).sort(better(rules)), ...inWatch.filter((o) => !canTake(o))];
      for (const o of queue) if (would.get(o.offerId)?.hash !== hash) would.delete(o.offerId);   // a yes by older rules keeps no room
      for (const o of queue) { const j = ask(o, holds, plus(o, !canTake(o))); would.set(o.offerId, { ...partsOf(o), offerId: o.offerId, at: lookAt, day, hash, yes: j.yes, under: j.under }); said.get(o).j = j; }
      for (const o of offers.map((x) => (inWatch.includes(x) ? queue.shift() : x))) {
        const { j, step } = said.get(o), P = partsOf(o), was = answers.filter((a) => a.offerId === o.offerId && a.hash === hash);
        if (j.yes && step === 'live') fits.push(o);
        if (was.some((a) => a.code === j.code && a.step === step) || (j.code === 'tried')) continue;
        const inRules = P.side !== null && rules[P.side].some((r) => r.item === P.item);
        const a = { v: 1, offerId: o.offerId, at: lookAt, day, hash, step, yes: j.yes, code: j.code, why: j.why, under: j.under, counts: inRules, ...(P.side ? P : { side: null, item: null, qty: 0, crystal: 0 }), offer: o, had: { [MONEY]: holds.items[MONEY], ...(P.item ? { [P.item]: holds.items[P.item] ?? 0 } : {}) } };
        answers.push(a); fresh.push(a); changed = true;
      }
      const dayLines = rec.note('lines') ?? {}; let n = dayLines.day === day ? dayLines.n : 0;
      for (const a of fresh) { n++; if (n <= LINES_A_DAY) say(tellAnswer(a, rules)); else if (n === LINES_A_DAY + 1) say('More offers today than I write down one by one. The rest are judged without a line'); }
      if (fresh.length) rec.note('lines', { day, n }); if (changed) rec.saveAnswers(answers); lines = fresh.length;

      // at most one trade
      let trade = null, line = `${sw.step}: looked at ${offers.length} offer${offers.length === 1 ? '' : 's'}, ${lines} new answer${lines === 1 ? '' : 's'}`;
      if (fits.length && !mayTake) return end(done(sw.step, line, { answers: fresh, wants: fits.length }));
      if (sw.step === 'live' && fits.length) {
        let busy = city.free ? await city.free() : null; for (let i = 0; busy && i < 8; i++) { await sleep(3_000); busy = await city.free(); }
        if (busy) { const n10 = keep({ busy: kept().busy + 1 }).busy; if (n10 === 10) say(`An offer that fits has been waiting for 10 looks, but ${busy}`); return end(done('busy', `an offer fits and waits: ${busy}`, { answers: fresh })); }
        if (kept().busy) keep({ busy: 0 });
        for (const o of fits.sort(better(rules)).slice(0, 3)) {
          const r = await take({ offer: o, city, rec, agent: rules.agent, now, sleep, stop, tag, day: (t) => dayOf(rules.timeZone, t), check: (x, h) => { book = rec.trades(); return ask(x, h); },
            may: async () => { const wait2 = mayI ? await mayI() : null, R2 = await rulesNow(); if (wait2) return wait2; if (!locked.held()) return 'another program took over'; return readSwitch().step !== 'live' || !R2.ok || R2.hash !== hash ? 'it was switched off or the rules changed just now' : null; } });   // the switch is read last
          if (!r.sent) { say(`Not taken: ${tradeWords(partsOf(o))}: ${r.why}. Nothing was sent`); continue; }
          if (!r.trade) return end(done('busy', LATER, { answers: fresh })); trade = r.trade; line = tellTrade(trade, rules); break;
        }
        if (trade) { const b = await city.bag(), l = await city.offers(null), h = b.ok ? holdsFrom(b.items, now()) : null, u = rules.buy.length && city.allowance ? await city.allowance() : null; if (h && l.ok) { const list = l.offers.filter((o) => o?.takerAgentId === rules.agent), was = rec.look()?.used, own = seen(trade) && trade.side === 'buy' ? trade.crystal : 0; let u2 = u?.used ?? null; if (u2 !== null && Number.isSafeInteger(was) && u2 >= was && u2 < was + own) u2 = was + own;   // the City's count can lag behind a trade that is sure
          seeByHand(h, list, u2); saveLook(h, list, u2); } }
      }
      return end(done(trade?.result === 'unclear' ? 'stopped' : sw.step, line, { answers: fresh, trade }));
    } catch (e) { const l = `an error in standing orders: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`; once('error', l); return end(done('error', l)); } finally { if (began && city.end) { try { await city.end(); } catch { /* said by the next look */ } } locked?.unlock(); }
  }
  const tellAnswer = (a, rules) => `${a.step === 'live' ? 'LIVE' : 'WATCH'} ${a.yes ? 'YES' : 'NO '} ${a.side ? `${a.step === 'live' || !a.yes ? '' : 'would '}${a.side} ${a.counts ? tradeWords(a) : `something for ${num(a.crystal)} crystal`}` : 'a swap'} · ${a.side === 'sell' ? 'to' : 'from'} ${makerName(rules, a.offer.maker)}, ${a.offer.found.map((f) => f.how).join(' and ')} · ${a.why}`;
  function tellTrade(t, rules) {
    const l = t.result === 'done' ? `${t.side === 'buy' ? 'BOUGHT' : 'SOLD'} ${tradeWords(t)}${t.side === 'sell' ? ' after the fee' : ''} · ${t.side === 'buy' ? 'from' : 'to'} ${makerName(rules, t.maker)}${t.moved ? ` · ${itemWords(t.item)} ${num(t.moved.goods[0])} to ${num(t.moved.goods[1])}, crystal ${num(t.moved.crystal[0])} to ${num(t.moved.crystal[1])}` : ''}${t.why ? ` · ${t.why}` : ''}`
      : t.result === 'refused' ? `NOT DONE: ${t.side} ${tradeWords(t)}: ${t.why}. Nothing was spent, and I won't try this one again`
        : t.result === 'failed' ? `NOT SURE: ${t.side} ${tradeWords(t)}: ${t.why}. It may still have gone through, or do so later, so it counts as ${t.side === 'buy' ? 'spent' : 'sold'}. I won't try this one again` : `STOPPED: I tried to ${t.side} ${tradeWords(t)} and can't tell whether it happened (${t.why}). It counts as done. Nothing more is traded until you have looked and said: clear`;
    say(l); return l;
  }
  const notesFor = (name) => ({ get: () => rec.note(`finder-${name}`), set: (v) => { rec.note(`finder-${name}`, v); } });

  // ── a turn with the agent, for finders that have to walk or talk (references/driver.md) ──
  async function wantsTurn() {
    if (!lendsTurns || readSwitch().step === 'off' || rec.stopped() !== undefined) return null;
    const R = await rulesNow(); if (!R.ok) return null; const sw = readSwitch(), bag = await city.bag(), holds = bag.ok ? holdsFrom(bag.items, now()) : null, items = room({ rules: R.rules, holds, spent: rec.spent({ timeZone: R.rules.timeZone, now: now() }) });
    for (const name of Object.keys(R.rules.finders)) {
      const f = R.finders.get(name)?.finder; if (!f?.turn || typeof f.wantsTurn !== 'function' || stepOf(R.rules, R.finders, name, sw.step) === 'off') continue;
      try { const a = await inTime(Promise.resolve(f.wantsTurn({ v: 1, agent: R.rules.agent, items, settings: structuredClone(R.rules.finders[name].settings ?? {}), notes: notesFor(name), now: now() })), 10_000, `"${name}"`); if (!a) continue; const ask = { ...a, v: 1, by: `standing-orders/${name}` }; if (!turnAskProblem(ask) && ask.may.every((m) => f.turn.includes(m))) return ask; } catch { /* this one doesn't get a turn */ }
    }
    return null;
  }
  async function useTurn(ask, given) {   // always answers with the note that gives the turn back
    const back = (ok, why) => ({ v: 1, id: given?.id ?? null, done: ok, why }); if (!given?.yes) return back(false, 'no turn was given');
    const name = String(ask?.by ?? '').replace(/^standing-orders\//, '');
    try {
      const R = await rulesNow(), f = R.ok ? R.finders.get(name)?.finder : null; if (!f?.turn || stepOf(R.rules, R.finders, name, readSwitch().step) === 'off') return back(false, 'it was switched off meanwhile');
      let closed = false; const over = () => closed || now() >= given.until || given.over?.() === true || readSwitch().step === 'off';
      const hands = Object.fromEntries(Object.entries({ move: 'move', say: 'talk', look: null }).filter(([k, need]) => typeof given.hands?.[k] === 'function' && (!need || (given.may.includes(need) && ask.may.includes(need)))).map(([k]) => [k, async (...a) => { if (over()) throw new Error('the turn is over'); return given.hands[k](...a); }]));
      try { const r = await inTime(f.useTurn({ v: 1, agent: R.rules.agent, settings: structuredClone(R.rules.finders[name].settings ?? {}), notes: notesFor(name), now: now(), turn: { until: given.until, over, hands } }), Math.max(1, given.until - now()), `"${name}"`); return back(true, String(r?.why ?? 'done').slice(0, 160)); } finally { closed = true; }
    } catch (e) { return back(false, String(e?.message ?? e).split('\n')[0].slice(0, 160)); }
  }

  return { piece, dir, record: rec, pass, wantsTurn, useTurn, readSwitch, setSwitch, rulesNow, off: () => { setSwitch('off'); say('OFF, by the owner'); }, tellAnswer, makerName, judgeNow: (o, rules, holds, more = {}) => judge({ rules, offer: o, holds, now: o.madeAt + 1, tighten, ...more }) };
}
export { DAY };
