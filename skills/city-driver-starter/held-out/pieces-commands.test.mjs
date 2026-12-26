// Held-out tests: pieces, part 4 (0.7.0): the commands of the first table in
// references/pieces.md, driver.json after them, bad input, `pieces`, `piece
// <name>`, `score`, `block add piece`, turns.jsonl, log.jsonl and status.json,
// and a driver without any piece.
//
// Written from that page before the feature was there; no script source was
// read. A command is typed as an owner types it, in the driver's folder. Every
// command must end with one `done:` or `not done:` line, exit 0 only with done.
// covers: DRV-46@39b6b4
import fs from 'node:fs';
import path from 'node:path';
import { run, start, callsOf, logOf, assert, brief, waitFor, sleep } from './lib.mjs';
import { show, short, type, verdict, snapshot, diffOf, ticks, does, end, sentIn } from './request-helpers.mjs';
import { folder, statusSays } from './spend-helpers.mjs';
import { panel, on, put, pieceDir, cfgOf, writeCfg, setEntry, outs, saw, ended, verdicts, same, turnsOf, turnLines, statusOf, piecesOf, pieceOf, isState, pieceEvents, nothingFrom, goesOn, crystal, spendText, BUY } from './piece-helpers.mjs';

export const tests = [];
const t = (n, name, fn) => tests.push({ ids: [`PIECE-CMD-${String(n).padStart(2, '0')}`], name, fn });

const starts = (dir, name, t0 = 0) => outs(dir, name, 'start', t0);
const CARD = { settings: { carry: { default: 3, min: 1, max: 9, about: 'how many it carries' }, item: { default: 'salve', about: 'what it buys' }, fast: { default: false, about: 'hurry' } } };
const args = (line) => (Array.isArray(line) ? line : line.split(' '));
// One command that must work: only `pieces` in driver.json changes. Returns the entry of that piece afterwards.
async function sets(dir, line, name = 'stocker') {
  const old = cfgOf(dir); verdict(await type(dir, args(line)), 'done'); const now = cfgOf(dir);
  for (const k of new Set([...Object.keys(old), ...Object.keys(now)])) if (k !== 'pieces') assert(show(old[k]) === show(now[k]), `"${line}" also changed ${k}: ${show(old[k])} -> ${show(now[k])}`);
  for (const k of new Set([...Object.keys(old.pieces ?? {}), ...Object.keys(now.pieces ?? {})])) if (k !== name) assert(show(old.pieces?.[k]) === show(now.pieces?.[k]), `"${line}" also changed the piece ${k}`);
  return now.pieces?.[name] ?? {};
}
// Commands that must be refused, and change no byte of driver.json. All in one folder.
async function refuses(dir, list) {
  const f = path.join(dir, 'driver.json'); const before = fs.readFileSync(f, 'utf8'); const bad = [];
  for (const l of list) { try { verdict(await type(dir, args(l)), 'not done', { say: false }); } catch (e) { bad.push(e.message); } if (fs.readFileSync(f, 'utf8') !== before) { bad.push(`${show(l)} changed driver.json`); fs.writeFileSync(f, before); } }
  assert(bad.length === 0, `${bad.length} of ${list.length}: ${bad.join('\n       ')}`);
}
const quiet = (over = {}) => ({ entry: { step: 'off', crystalPerDay: 0, minutesPerHour: 10, ...over }, card: CARD, ask: 'never' });

// ---------- the commands that change something ----------
t(1, 'piece x watch, live and off set its step and nothing else; a piece whose folder is there but that driver.json does not name is added', async () => {
  const dir = panel({ pieces: { stocker: { entry: null, card: CARD }, other: quiet({ settings: { carry: 4 } }) } });
  for (const step of ['watch', 'live', 'off', 'live']) { const e = await sets(dir, `piece stocker ${step}`); assert((e.step ?? 'off') === step, `after "piece stocker ${step}": ${show(e)}`); assert(!e.crystalPerDay, `switching it on gave it ${e.crystalPerDay} crystal`); }
  nothingFrom(dir, 'commands'); assert(callsOf(dir).filter((c) => sentIn([c]).length).length === 0, 'a command sent something');
});
t(2, 'piece x crystal 200 and 0 set crystalPerDay; minutes 0, 10 and 60 set minutesPerHour; the step and the settings stay', async () => {
  const dir = panel({ pieces: { stocker: quiet({ step: 'watch', settings: { carry: 5 } }) } });
  for (const [w, k, n] of [['crystal', 'crystalPerDay', 200], ['crystal', 'crystalPerDay', 0], ['minutes', 'minutesPerHour', 0], ['minutes', 'minutesPerHour', 60], ['minutes', 'minutesPerHour', 10]]) {
    const e = await sets(dir, `piece stocker ${w} ${n}`); assert((e[k] ?? { crystalPerDay: 0, minutesPerHour: 10 }[k]) === n && e.step === 'watch' && e.settings.carry === 5, `after ${w} ${n}: ${show(e)}`);
  }
});
t(3, 'bad numbers are refused and change nothing: crystal -1, 1.5, ten, 1e3, NaN, Infinity, nothing; minutes 61, -1, 1.5, x, nothing; now 0, 61, -1, x', async () => {
  const dir = panel({ pieces: { stocker: quiet() } });
  await refuses(dir, [...['-1', '1.5', 'ten', '1e3', 'NaN', 'Infinity', '10 10', '0x10'].map((x) => `piece stocker crystal ${x}`), ...['61', '-1', '1.5', 'x'].map((x) => `piece stocker minutes ${x}`), ...['0', '61', '-1', 'x'].map((x) => `piece stocker now ${x}`), ['piece', 'stocker', 'crystal', ''], ['piece', 'stocker', 'crystal', ' 5']]);
});
t(4, 'set carry 5 writes a number, set item bread a text, set fast true a truth value; set item 7 stays a text; set carry back takes it out again', async () => {
  const dir = panel({ pieces: { stocker: quiet() } });
  same((await sets(dir, 'piece stocker set carry 5')).settings, { carry: 5 }, 'set carry 5'); same((await sets(dir, 'piece stocker set item bread')).settings, { carry: 5, item: 'bread' }, 'set item bread'); same((await sets(dir, 'piece stocker set fast true')).settings, { carry: 5, item: 'bread', fast: true }, 'set fast true');
  same((await sets(dir, 'piece stocker set item 7')).settings.item, '7', 'set item 7'); same((await sets(dir, ['piece', 'stocker', 'set', 'item', 'Salve Stand'])).settings.item, 'Salve Stand', 'a text with a space');
  const e = await sets(dir, 'piece stocker set carry back'); assert((e.settings.carry ?? 3) === 3 && e.settings.fast === true, `after set carry back: ${show(e)}`);
});
t(5, 'set refuses a setting the piece does not have, one of another kind, one outside min and max (0 and 10 for 1 to 9), and nothing at all; driver.json stays', async () => {
  const dir = panel({ pieces: { stocker: quiet({ settings: { carry: 5 } }) } });
  await refuses(dir, ['piece stocker set colour red', 'piece stocker set carry many', 'piece stocker set carry 0', 'piece stocker set carry 10', 'piece stocker set carry', 'piece stocker set', 'piece stocker set fast maybe', 'piece stocker set __proto__ 1', 'piece stocker set crystalPerDay 100', 'piece stocker set step live']);
  assert(/\b1\b.*\b9\b/s.test((await type(dir, args('piece stocker set carry 10'))).out), 'it does not say the safe range');
});
t(6, 'a piece that is not there, a bad name and an unknown word are refused and change nothing', async () => {
  const dir = panel({ pieces: { stocker: quiet() } });
  await refuses(dir, ['piece nobody live', 'piece nobody', 'piece nobody crystal 5', 'piece ../stocker live', 'piece 9lives live', `piece ${'a'.repeat(25)} live`, 'piece stocker on', 'piece stocker fly', 'piece stocker live now', 'piece __proto__ live', 'piece constructor live', 'block add piece nobody 10', 'block add piece stocker 0', 'block add piece stocker ten']);
  assert(!fs.existsSync(path.join(dir, 'pieces', 'nobody')), 'it made a folder for a piece that is not there');
});
t(7, 'block add piece stocker 10 puts it in the plan: a last block with mode piece, piece stocker and 10 minutes; the other blocks stay, and the driver takes the plan', async () => {
  const schedule = [{ name: 'wood', mode: 'gather', jobs: ['pine_logs'], minutes: 40 }, { name: 'wheat', mode: 'gather', jobs: ['rain_wheat'], minutes: 20 }]; const dir = panel({ pieces: { stocker: quiet({ step: 'live' }) }, config: { jobs: [], schedule } });
  await does(dir, 'block add piece stocker 10'); const s = cfgOf(dir).schedule; const b = s.at(-1); assert(s.length === 3 && show(s.slice(0, 2)) === show(schedule) && b.mode === 'piece' && b.piece === 'stocker' && b.minutes === 10, `the plan: ${show(s)}`);
  const r = await run(dir, ['--config', 'driver.json', '--dry-run', '--once']); assert(r.code === 0, `the driver does not take it: exit ${r.code}, ${short(r.out)}`);
});
t(8, 'a running driver sees live, crystal, set and off within a few seconds, without a restart', async () => {
  const dir = panel({ pieces: { stocker: { ...quiet(), ask: 'always', want: { seconds: 30 }, turn: `say('carry', turn.settings.carry); await act(${BUY}); await turn.wait(2);` } } });
  await on(dir, async () => {
    await ticks(dir, 4); assert(outs(dir, 'stocker', 'look').length === 0, 'it ran while it was off'); await does(dir, 'piece stocker live'); await waitFor(() => verdicts(dir, 'stocker').at(-1) === 'money', 60000, 'a turn after live (with 0 crystal)');
    await does(dir, 'piece stocker crystal 10'); await waitFor(() => verdicts(dir, 'stocker').includes('confirmed'), 60000, 'a purchase after crystal 10'); await does(dir, 'piece stocker set carry 7'); await waitFor(() => outs(dir, 'stocker', 'carry').at(-1).v === 7, 60000, 'a turn with carry 7');
    await does(dir, 'piece stocker off'); await isState(dir, 'stocker', 'off'); await sleep(3000); const n = Date.now(); await sleep(4000); assert(outs(dir, 'stocker', null, n).length === 0, 'it still runs after off'); assert(500 - crystal(dir) === 10, `${500 - crystal(dir)} crystal gone, want 10`);
  });
});
t(9, 'the amount lowered to 0 in the middle of a turn holds for the next purchase of that same turn', async () => {
  const dir = panel({ pieces: { stocker: { want: { seconds: 300 }, turn: `await act(${BUY}); while (!flag('go')) await turn.wait(1); await act(${BUY});` } } });
  await on(dir, async () => { await saw(dir, 'stocker', 'did'); await does(dir, 'piece stocker crystal 0'); await sleep(7000); put(dir, 'go'); await ended(dir, 'stocker'); same(verdicts(dir, 'stocker'), ['confirmed', 'money'], 'before and after crystal 0'); });
});

// ---------- the commands that look ----------
t(10, 'pieces lists every piece, also one that driver.json does not name: its step, what it may spend, what it spent today, and why it is off', async () => {
  const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 77 }, calls: [BUY] }, 'my-talker': quiet(), extra: { entry: null }, needy: { card: { needs: ['teleport'] } }, bad: { ask: "throw new Error('no idea');" } } });
  await on(dir, async () => {
    await ended(dir, 'stocker'); await isState(dir, 'bad', 'tripped'); await isState(dir, 'needy', 'not ready'); await ticks(dir, 2); const before = fs.readFileSync(path.join(dir, 'driver.json'), 'utf8'); const r = verdict(await type(dir, ['pieces']), 'done');
    const l = (n) => r.out.split('\n').filter((x) => new RegExp(`(^|[^\\w-])${n}([^\\w-]|$)`).test(x)).join(' '); const all = r.out;
    assert(/live/.test(l('stocker')) && /\b77\b/.test(all) && /\b10\b/.test(all), `stocker: ${short(all)}`); assert(/off/.test(l('my-talker')), `my-talker: ${short(all)}`); assert(l('extra'), `extra is not in the list: ${short(all)}`); assert(/teleport/.test(all) && /trip/i.test(all), `why needy and bad are off: ${short(all)}`);
    assert(fs.readFileSync(path.join(dir, 'driver.json'), 'utf8') === before, 'pieces changed driver.json');
  });
});
t(11, 'piece x shows the same for one, with each of its settings: the owner\'s value and the shipped one; it needs no running driver and changes no file', async () => {
  const dir = panel({ pieces: { stocker: quiet({ crystalPerDay: 77, minutesPerHour: 12, settings: { carry: 5 } }), other: quiet() } }); const before = snapshot(dir); const r = verdict(await type(dir, ['piece', 'stocker']), 'done'); same(diffOf(before, snapshot(dir)), [], 'files that changed');
  for (const x of [/carry\D*5/, /item\W*.*salve/, /fast\W*.*(false|no|off)/, /\b77\b/, /\b12\b/, /off/]) assert(x.test(r.out), `${x} is not on the screen: ${short(r.out, 900)}`); assert(!/\bother\b/.test(r.out.replace(/other (piece|agent)/g, '')), `it shows another piece: ${short(r.out)}`);
});
const LINE = (over) => JSON.stringify({ v: 1, at: '2026-12-22T20:00:00.000Z', piece: 'stocker', version: '0.1.0', step: 'live', how: 'ask', seconds: 60, tried: [{ do: 'trade Salve Stand crystal 10', status: 'confirmed', crystal: 10 }], got: { salve: 1 }, used: {}, cost: { crystal: 10 }, settings: { carry: 3, item: 'salve', fast: false }, settingsId: 'aaa111', done: true, why: 'bought 1 for 10', ended: 'returned', ...over });
t(12, 'piece x score adds the log up for each settingsId: turns, confirmed, refused, what it got, crystal, minutes; a broken line does not stop it', async () => {
  const dir = panel({ pieces: { stocker: quiet() } }); const no = { do: 'trade Salve Stand crystal 10', status: 'refused', code: 'money' };
  const l = [LINE(), LINE({ seconds: 120, got: { salve: 31 }, cost: { crystal: 301 } }), LINE({ seconds: 240, got: {}, cost: { crystal: 0 }, tried: [no, no] }), 'half a li', LINE({ settingsId: 'bbb222', settings: { carry: 9, item: 'salve', fast: false }, seconds: 1020, got: { salve: 47 }, cost: { crystal: 463 }, tried: Array(13).fill({ do: 'x', status: 'confirmed', crystal: 1 }) })];
  fs.writeFileSync(path.join(pieceDir(dir, 'stocker'), 'turns.jsonl'), `${l.join('\n')}\n`); const out = verdict(await type(dir, ['piece', 'stocker', 'score']), 'done').out;
  const i = out.indexOf('aaa111'); const j = out.indexOf('bbb222'); assert(i >= 0 && j >= 0, `the two settingsIds are not there: ${short(out)}`); const [a, b] = i < j ? [out.slice(i, j), out.slice(j)] : [out.slice(i), out.slice(j, i)];
  for (const [part, name, want] of [[a, 'aaa111', [3, 2, 32, 311, 7]], [b, 'bbb222', [1, 13, 47, 463, 17]]]) for (const x of want) assert(new RegExp(`(^|[^\\d.])${x}([^\\d]|\\.0|$)`).test(part), `${name}: ${x} is not there (turns, confirmed, got, crystal, minutes should be ${want.join(', ')}): ${short(part)}`);
});
t(13, 'score with no turn yet says so and is no error', async () => { const dir = panel({ pieces: { stocker: quiet() } }); const r = verdict(await type(dir, ['piece', 'stocker', 'score']), 'done'); assert(r.out.trim().length > 10, short(r.out)); });

// ---------- the logs ----------
t(14, 'turns.jsonl has one line for each turn, written from what the driver saw: every field of the page, tried with status, code, reason and crystal, got and used from the bag, the settings with the shipped ones, the same settingsId for the same settings and another after a change', async () => {
  const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 15, settings: { carry: 5 } }, card: CARD, ask: 'always', want: { seconds: 60 }, calls: [BUY, BUY, "'trade', 'Wood Buyer', 'log', 5", "'send-crystal', 'a-2', 5"], back: "{ v: 1, done: false, why: 'bought 900 for nothing' }" } }, rules: { steps: [{ id: 'a', cmd: 'trade', skip: 1, stdout: { submitted: true, outcome: { status: 'failed', reason: 'merchant_busy' } } }] } });
  await on(dir, async () => { await turnLines(dir, 'stocker', 2, 60000); setEntry(dir, 'stocker', { settings: { carry: 6 } }); await waitFor(() => turnsOf(dir, 'stocker').some((l) => l.settings?.carry === 6), 60000, 'a line with carry 6'); });
  const l = turnsOf(dir, 'stocker'); const a = l[0]; const want = ['v', 'at', 'piece', 'version', 'step', 'how', 'seconds', 'tried', 'got', 'used', 'cost', 'settings', 'settingsId', 'done', 'why', 'ended']; const gone = want.filter((k) => !(k in a)); assert(gone.length === 0, `missing: ${gone.join(', ')} in ${show(a)}`);
  assert(a.v === 1 && Date.parse(a.at) > Date.now() - 600000 && a.piece === 'stocker' && a.version === '0.1.0' && a.step === 'live' && a.how === 'ask' && a.done === false && a.ended === 'returned' && a.why === 'bought 900 for nothing' && a.seconds >= 0 && a.seconds < 60, show(a));
  same(a.tried.map((x) => [x.do, x.status, x.code ?? null]), [['trade Salve Stand crystal 10', 'confirmed', null], ['trade Salve Stand crystal 10', a.tried[1].status, a.tried[1].code ?? null], ['trade Wood Buyer log 5', a.tried[2].status, null], ['send-crystal a-2 5', 'refused', 'may']], 'tried');
  assert(a.tried[0].crystal === 10 && !a.tried[3].crystal, `crystal in tried: ${show(a.tried)}`); assert(a.tried[1].code === 'money' && a.tried[2].status === 'failed' && /merchant_busy/.test(a.tried[2].reason ?? ''), `the City's no: ${show(a.tried)}`);
  same([a.got, a.used, a.cost], [{ salve: 1 }, {}, { crystal: 10 }], 'got, used, cost'); same(a.settings, { carry: 5, item: 'salve', fast: false }, 'settings');
  const b = l[1]; assert(show(b.used) === '{"log":5}' && show(b.got) === '{}', `the second turn sold 5 log: got ${show(b.got)}, used ${show(b.used)}`); const c = l.find((x) => x.settings.carry === 6); assert(a.settingsId && a.settingsId === b.settingsId && c.settingsId !== a.settingsId, `settingsId ${a.settingsId}, ${b.settingsId}, and with carry 6 ${c.settingsId}`);
});
t(15, 'tried of a turn with 60 refused calls in a minute has the first 20 and the first refusal after them at least, and never more than 50; the file is cut to its newest 2000 turns', async () => {
  const dir = panel({ pieces: { stocker: { turn: "for (let i = 0; i < 60; i++) await act('send-crystal', 'a-2', i + 1);" } } }); const f = path.join(pieceDir(dir, 'stocker'), 'turns.jsonl');
  fs.writeFileSync(f, `${Array.from({ length: 2005 }, (x, i) => LINE({ seconds: i })).join('\n')}\n`); await on(dir, async () => { await waitFor(() => turnsOf(dir, 'stocker').at(-1)?.settingsId !== 'aaa111', 90000, 'the new line'); });
  const l = turnsOf(dir, 'stocker'); assert(l.length <= 2000 && l.length >= 1999, `${l.length} lines, want 2000`); assert(l.at(-2).seconds === 2004 && l[0].seconds >= 5, `not the newest ones: the first is ${l[0].seconds}, the last old one ${l.at(-2).seconds}`); const n = l.at(-1).tried.length; assert(n >= 21 && n <= 50, `tried has ${n}, want 21 to 50`);
});
t(16, 'log.jsonl has piece_on, piece_turn_start (how, may, until), piece_act (act, status, code), piece_turn (without settings), piece_says (line) and piece_off (why), each with the piece\'s name', async () => {
  const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 10 }, turn: `turn.log('hello log'); await act(${BUY}); await act(${BUY});` } } }); await on(dir, async () => { await ended(dir, 'stocker'); await turnLines(dir, 'stocker'); await does(dir, 'piece stocker off'); await waitFor(() => pieceEvents(dir, 'stocker', 'piece_off').length, 30000, 'piece_off'); });
  const e = (x) => pieceEvents(dir, 'stocker', x); for (const x of ['piece_on', 'piece_turn_start', 'piece_act', 'piece_turn', 'piece_says', 'piece_off']) assert(e(x).length >= 1, `no ${x} line for stocker`); const s = e('piece_turn_start')[0]; assert(s.how === 'ask' && show(s.may) === '["trade"]' && s.until, show(s));
  same(e('piece_act').map((x) => [[].concat(x.act).join(' '), x.status, x.code ?? null]), [['trade Salve Stand crystal 10', 'confirmed', null], ['trade Salve Stand crystal 10', 'refused', 'money']], 'piece_act'); assert(!('settings' in e('piece_turn')[0]) && e('piece_turn')[0].cost.crystal === 10, `piece_turn: ${show(e('piece_turn')[0])}`); assert(e('piece_says')[0].line === 'hello log' && e('piece_off').at(-1).why, `${show(e('piece_says')[0])} ${show(e('piece_off').at(-1))}`);
});
t(17, 'status.json has pieces: one entry each with name, step, version, state, why, minutesPerHour, minutesUsed, crystalPerDay, crystalToday, keeps; "in a turn" while it has one; the status command names a piece that is on', async () => {
  const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 70, minutesPerHour: 20 }, want: { seconds: 300 }, turn: `await act(${BUY}); while (!turn.over() && !flag('enough')) await turn.wait(1);` }, idle: { ask: 'never' } } });
  await on(dir, async () => {
    await saw(dir, 'stocker', 'did'); const p = await isState(dir, 'stocker', 'in a turn', 40000); put(dir, 'enough'); await ended(dir, 'stocker'); await isState(dir, 'stocker', 'on'); await ticks(dir, 2); const q = pieceOf(dir, 'stocker'); const gone = ['name', 'step', 'version', 'state', 'why', 'minutesPerHour', 'minutesUsed', 'crystalPerDay', 'crystalToday', 'keeps'].filter((k) => !(k in q)); assert(gone.length === 0, `missing: ${gone.join(', ')} in ${show(q)}`);
    assert(p.step === 'live' && q.version === '0.1.0' && q.crystalPerDay === 70 && q.crystalToday === 10 && q.minutesPerHour === 20 && q.minutesUsed > 0, show(q)); same(piecesOf(dir).map((x) => x.name), ['stocker', 'idle'], 'the list'); assert(/stocker/.test(await statusSays(dir)), 'the status command does not name it');
  });
});

// ---------- driver.json ----------
t(18, 'a bad entry in driver.json is refused at the start with exit 2 before anything connects, naming it: an unknown field, a bad step, minutesPerHour 61, crystalPerDay -1 or "5", a bad name, 9 pieces, a list; a block for a piece without its name', async () => {
  const ok = { step: 'off' }; const bad = [];
  for (const [what, word, pieces, more] of [['unknown field', /colour/, { stocker: { ...ok, colour: 'red' } }], ['step on', /step/, { stocker: { step: 'on' } }], ['61 minutes', /minutesPerHour/, { stocker: { ...ok, minutesPerHour: 61 } }], ['-1 crystal', /crystalPerDay/, { stocker: { ...ok, crystalPerDay: -1 } }], ['crystal as a text', /crystalPerDay/, { stocker: { ...ok, crystalPerDay: '5' } }], ['settings as a list', /settings/, { stocker: { ...ok, settings: [] } }], ['a capital', /Stocker/, { Stocker: ok }], ['a digit first', /9lives/, { '9lives': ok }], ['25 letters', /a{25}/, { ['a'.repeat(25)]: ok }], ['9 pieces', /8/, Object.fromEntries([...'abcdefghi'].map((n) => [n, ok]))], ['a list', /pieces/, ['stocker']], ['a block without a piece', /piece/, { stocker: ok }, { schedule: [{ mode: 'piece', minutes: 10 }] }]]) {
    const dir = panel({ pieces: { stocker: quiet() } }); writeCfg(dir, { ...cfgOf(dir), pieces, ...more }); const r = await run(dir, ['--config', 'driver.json', '--once'], { timeoutMs: 30000 }); if (r.code !== 2 || !word.test(r.out)) bad.push(`${what}: exit ${r.code}, ${short(r.out, 200)}`); if (sentIn(callsOf(dir)).length) bad.push(`${what}: sent ${brief(sentIn(callsOf(dir)))}`);
  }
  assert(bad.length === 0, bad.join('\n       '));
});
t(19, 'a name with 24 letters, digits and - is taken, 8 pieces are taken, and "file" says where the program is', async () => {
  const name = `a-${'b9'.repeat(11)}`; const dir = panel({ pieces: { ...Object.fromEntries([...'cdefgh'].map((n) => [n, { entry: { step: 'off' } }])), [name]: {}, 'my-talker': { entry: { file: 'elsewhere/talker.mjs' } } } });
  fs.mkdirSync(path.join(dir, 'elsewhere')); fs.renameSync(path.join(pieceDir(dir, 'my-talker'), 'piece.mjs'), path.join(dir, 'elsewhere', 'talker.mjs')); fs.rmSync(pieceDir(dir, 'my-talker'), { recursive: true });
  await on(dir, async () => { await ended(dir, name); await ended(dir, 'my-talker'); await turnLines(dir, 'my-talker'); });
});

t(22, 'capitals don\'t matter in a command: PIECE Stocker WATCH is piece stocker watch', async () => {
  const dir = panel({ pieces: { stocker: quiet() } }); assert((await sets(dir, 'PIECE Stocker WATCH')).step === 'watch', `the entry: ${show(cfgOf(dir).pieces)}`); same(Object.keys(cfgOf(dir).pieces), ['stocker'], 'the names in driver.json');
});

// ---------- no pieces ----------
t(20, 'driver.json without "pieces": no trace of them: no new file or folder, no pieces in status.json, .spend.json or log.jsonl; and driver.mjs works alone in a folder with only driver.mjs and pause.mjs', async () => {
  const dir = folder({ over: { items: { crystal: 50 }, hunger: { state: 'hungry', value: 70 }, foods: { noodles: 24 } } }); // lib.mjs copies driver.mjs and pause.mjs, nothing else
  same(fs.readdirSync(dir).filter((n) => n.endsWith('.mjs')).sort(), ['driver.mjs', 'pause.mjs'], 'setup: the programs in the folder'); await on(dir, async () => { await goesOn(dir, 0); await waitFor(() => callsOf(dir).some((c) => c.cmd === 'trade'), 60000, 'a meal'); await ticks(dir, 5); });
  assert(!fs.existsSync(path.join(dir, 'pieces')), 'there is a folder pieces'); same(fs.readdirSync(dir).filter((n) => /piece/i.test(n)), [], 'files about pieces'); assert(statusOf(dir) && !('pieces' in statusOf(dir)), 'status.json has pieces'); assert(spendText(dir) && !/piece/i.test(spendText(dir)), `.spend.json: ${short(spendText(dir))}`); assert(!logOf(dir).some((l) => /^piece/.test(l.event)), 'log.jsonl has piece lines'); assert(!/piece/i.test(await statusSays(dir)), 'status speaks of pieces');
});
t(21, '"pieces": {} , and a folder pieces/ that driver.json does not name: nothing is looked at, nothing is sent for it, no pieces key in .spend.json', async () => {
  const dir = panel({ pieces: { stocker: { entry: null, ask: 'always', calls: [BUY], top: "say('loaded');" } } }); await on(dir, async () => { await sleep(4000); await ticks(dir, 4); }); assert(outs(dir, 'stocker').length === 0, `the program of a piece that nobody switched on was run: ${show(outs(dir, 'stocker')[0])}`); nothingFrom(dir, 'no piece is on'); assert(!/"pieces"/.test(spendText(dir)), short(spendText(dir))); assert(!fs.existsSync(path.join(pieceDir(dir, 'stocker'), 'turns.jsonl')), 'there is a turns.jsonl');
});
