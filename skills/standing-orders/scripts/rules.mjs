// rules.mjs: reads the owner's rules.json, and says which line is wrong and why.
// One problem anywhere = no rules at all: a typo must never loosen a limit. references/rules.md explains every word.
import crypto from 'node:crypto';
import { MONEY, MOST, STEPS, isAgent, isFinder, isItem, isMap, whole } from './shapes.mjs';

export const RULES_VERSION = 1;
// Older files. When a word changes its meaning, RULES_VERSION goes up and the old meaning is written here: n -> (rules of version n) => rules of version n + 1.
export const UPGRADES = {};

/** JSON with line numbers. Plain JSON.parse keeps the last of two equal keys without a word; here that is an error. → { value, lines } or { error: { line, words } } */
export function parseWithLines(text) {
  const s = text.replace(/^\uFEFF/, ''), lines = new Map(); let i = 0;
  const lineAt = (at) => s.slice(0, at).split('\n').length;
  const fail = (words, at = i) => { throw Object.assign(new Error(words), { line: lineAt(Math.min(at, s.length)) }); };
  const space = () => { while (i < s.length && ' \t\r\n'.includes(s[i])) i++; };
  const string = () => {
    const at = i; i++;
    while (i < s.length && s[i] !== '"') { if (s[i] === '\n') fail('a " is missing at the end of this line', at); i += s[i] === '\\' ? 2 : 1; }
    if (i >= s.length) fail('a " is missing', at);
    i++; try { return JSON.parse(s.slice(at, i)); } catch { fail('this text has a character JSON doesn\'t allow', at); }
  };
  const value = (path, depth) => {
    space(); if (depth > 12) fail('too many brackets inside each other');
    lines.set(path.join('\u0000'), lineAt(i)); const c = s[i], at = i;
    if (c === '"') return string();
    if (c === '{') {
      const out = {}; i++; space(); if (s[i] === '}') { i++; return out; }
      for (;;) {
        space(); if (s[i] === '}') fail('there is a comma too many before this }'); if (s[i] !== '"') fail('a name in "quotes" is expected here');
        const kAt = i, k = string(); if (k === '__proto__') fail('this name is not allowed', kAt);
        if (Object.hasOwn(out, k)) fail(`"${k.slice(0, 40)}" is here twice (the first is on line ${lines.get([...path, k].join('\u0000'))})`, kAt);
        space(); if (s[i] !== ':') fail(`a : is missing after "${k.slice(0, 40)}"`); i++;
        out[k] = value([...path, k], depth + 1); lines.set([...path, k].join('\u0000'), lineAt(kAt));
        space(); if (s[i] === ',') { i++; continue; } if (s[i] === '}') { i++; return out; }
        fail(i >= s.length ? 'a } is missing at the end' : 'a comma or a } is missing before this');
      }
    }
    if (c === '[') {
      const out = []; i++; space(); if (s[i] === ']') { i++; return out; }
      for (;;) {
        space(); if (s[i] === ']') fail('there is a comma too many before this ]');
        out.push(value([...path, out.length], depth + 1)); space();
        if (s[i] === ',') { i++; continue; } if (s[i] === ']') { i++; return out; }
        fail(i >= s.length ? 'a ] is missing at the end' : 'a comma or a ] is missing before this');
      }
    }
    const m = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)(?![\w.])/.exec(s.slice(i, i + 40));
    if (!m) fail(i >= s.length ? 'the file ends too early' : s.startsWith('//', i) || s[i] === '#' ? 'comments don\'t work here: use a "note": "..." line' : 'this is not a number, a "text", true or false', at);
    if (/^-?0\d/.test(m[0])) fail('a number can\'t start with 0', at); i += m[0].length; return JSON.parse(m[0]);
  };
  try { const v = value([], 0); space(); if (i < s.length) fail('there is something after the end of the rules'); return { value: v, lines }; } catch (e) { if (!e.line) throw e; return { error: { line: e.line, words: e.message } }; }
}

const near = (a, words) => {   // a slip of the finger: the closest known word, at most 3 letters away
  const far = (x, y) => { let row = [...Array(y.length + 1).keys()]; for (let i = 1; i <= x.length; i++) { const next = [i]; for (let j = 1; j <= y.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (x[i - 1].toLowerCase() === y[j - 1].toLowerCase() ? 0 : 1)); row = next; } return row[y.length]; };
  const best = words.map((w) => [far(a, w), w]).sort((p, q) => p[0] - q[0])[0];
  return best && best[0] <= 3 && best[0] < best[1].length ? best[1] : null;
};
const price = (x) => typeof x === 'number' && x > 0 && x <= MOST && Math.abs(x * 1000 - Math.round(x * 1000)) < 1e-6;
const AMOUNT = 'must be a whole number', PRICE = 'must be a number above 0 with at most 3 decimals';

/** Checks a parsed file. `finders`: Map name -> { upTo, checkSettings } of the finders that are there, or null = don't look at that. → [{ line, words }] */
function problemsIn(r, lines, finders) {
  const out = [], L = (...p) => lines.get(p.join('\u0000')) ?? 1, bad = (words, ...p) => out.push({ line: L(...p), words });
  const fields = (o, p, must, may) => {
    if (!isMap(o)) { bad(`${p.length ? `"${p.at(-1)}"` : 'the file'} must be { ... }`, ...p); return false; }
    const all = [...must, ...may, 'note'];
    for (const k of Object.keys(o)) if (!all.includes(k)) { const n = near(k, all); bad(`I don't know the rule "${k.replace(/[^\w -]/g, '?').slice(0, 40)}"${n ? `. Did you mean "${n}"?` : ''}`, ...p, k); }
    if (o.note !== undefined && typeof o.note !== 'string') bad('"note" must be text', ...p, 'note');
    let ok = true; for (const k of must) if (o[k] === undefined) { ok = false; bad(`"${k}" is missing here`, ...p); }
    return ok;
  };
  const amount = (o, p, k, min = 0) => { if (o[k] !== undefined && !whole(o[k], min)) bad(`"${k}" ${AMOUNT}${min ? ` of ${min} or more` : ''}`, ...p, k); };
  const share = (o, p) => { if (o.shareOfDay !== undefined && !(whole(o.shareOfDay, 1) && o.shareOfDay <= 100)) bad('"shareOfDay" must be a whole number from 1 to 100 (percent)', ...p, 'shareOfDay'); };
  if (!fields(r, [], ['rulesVersion', 'agent', 'timeZone', 'buy', 'sell', 'crystal', 'tradeWith', 'finders'], ['lastDay'])) return out;
  if (!isAgent(r.agent)) bad('"agent" must be your agent\'s id, like "user-agent-ab12cd34"', 'agent');
  try { if (typeof r.timeZone !== 'string') throw 0; new Intl.DateTimeFormat('en', { timeZone: r.timeZone }); } catch { bad('"timeZone" must be a name like "America/New_York" or "UTC"', 'timeZone'); }
  if (r.lastDay !== undefined && !(typeof r.lastDay === 'string' && /^\d{4}-\d\d-\d\d$/.test(r.lastDay) && new Date(`${r.lastDay}T12:00:00Z`).toJSON()?.startsWith(r.lastDay))) bad('"lastDay" must be a day like "2027-03-31"', 'lastDay');
  for (const [side, p, more] of [['buy', 'highestPriceEach', 'holdAtMost'], ['sell', 'lowestPriceEach', 'alwaysKeep']]) {
    if (!Array.isArray(r[side])) { bad(`"${side}" must be a list: [ ... ]`, side); continue; }
    const seen = new Set();
    r[side].forEach((o, i) => {
      if (!fields(o, [side, i], ['item', p, 'mostPerDay', more], ['mostPerTrade', 'mostPerWeek', ...(side === 'buy' ? ['shareOfDay'] : [])])) return;
      if (!isItem(o.item) || o.item === MONEY) bad('"item" must be the City\'s own id for it, like "copper_wiring" (small letters and _)', side, i, 'item');
      else if (seen.has(o.item)) bad(`"${o.item}" is in "${side}" twice`, side, i, 'item'); else seen.add(o.item);
      if (!price(o[p])) bad(`"${p}" ${PRICE}`, side, i, p);
      amount(o, [side, i], 'mostPerDay'); amount(o, [side, i], more); amount(o, [side, i], 'mostPerTrade', 1); amount(o, [side, i], 'mostPerWeek'); share(o, [side, i]);
    });
  }
  if (Array.isArray(r.buy) && Array.isArray(r.sell)) r.sell.forEach((o, i) => { const b = r.buy.find((x) => isMap(x) && isMap(o) && x.item === o.item); if (b && price(b.highestPriceEach) && price(o.lowestPriceEach) && b.highestPriceEach >= o.lowestPriceEach) bad(`you'd buy "${o.item}" for as much as you sell it for: somebody could go round and round with that. Sell for more than you buy for`, 'sell', i, 'lowestPriceEach'); });
  if (fields(r.crystal, ['crystal'], ['mostPerDay', 'mostPerWeek', 'neverUnder'], ['shareOfDay'])) {
    share(r.crystal, ['crystal']);
    for (const k of ['mostPerDay', 'mostPerWeek', 'neverUnder']) amount(r.crystal, ['crystal'], k);
    if (whole(r.crystal.mostPerDay, 0) && whole(r.crystal.mostPerWeek, 0) && r.crystal.mostPerDay > r.crystal.mostPerWeek) bad('"mostPerDay" is more than "mostPerWeek"', 'crystal', 'mostPerDay');
  }
  if (!Array.isArray(r.tradeWith)) bad('"tradeWith" must be a list: [ ... ]', 'tradeWith');
  else { const seen = new Set(); r.tradeWith.forEach((m, i) => {
    if (!fields(m, ['tradeWith', i], ['id'], ['name'])) return;
    if (!isAgent(m.id)) bad('"id" must be an agent\'s id, like "user-agent-ab12cd34". A name is not enough: anybody can take a name', 'tradeWith', i, 'id');
    else if (m.id === r.agent) bad('this is your own agent', 'tradeWith', i, 'id'); else if (seen.has(m.id)) bad('this agent is on the list twice', 'tradeWith', i, 'id'); else seen.add(m.id);
    if (m.name !== undefined && !(typeof m.name === 'string' && m.name.length <= 60 && !/[\p{C}]/u.test(m.name))) bad('"name" must be a short text', 'tradeWith', i, 'name');
  }); }
  if (!isMap(r.finders)) bad('"finders" must be { ... }', 'finders');
  else for (const [name, f] of Object.entries(r.finders)) {
    if (name === 'note') continue;
    const p = ['finders', name], there = finders?.get(name);
    if (!isFinder(name) || (finders && !there)) { const n = finders ? near(name, [...finders.keys()]) : null; bad(`there is no finder "${name.replace(/[^\w -]/g, '?').slice(0, 40)}" here${n ? `. Did you mean "${n}"?` : ''}`, ...p); continue; }
    if (!fields(f, p, ['step', 'who'], ['mostCrystalPerTrade', 'mostCrystalPerDay', 'mostTradesPerDay', 'settings'])) continue;
    if (!STEPS.includes(f.step)) bad('"step" must be "off", "watch" or "live"', ...p, 'step');
    else if (there?.upTo && STEPS.indexOf(f.step) > STEPS.indexOf(there.upTo)) bad(`"${name}" can only go up to "${there.upTo}" in this version`, ...p, 'step');
    if (f.who !== 'my list' && f.who !== 'anyone') bad('"who" must be "my list" or "anyone"', ...p, 'who');
    for (const k of ['mostCrystalPerTrade', 'mostCrystalPerDay', 'mostTradesPerDay']) amount(f, p, k);
    if (f.settings !== undefined && !isMap(f.settings)) bad('"settings" must be { ... }', ...p, 'settings');
    else if (there && !there.broken) { let s; try { s = there.checkSettings ? there.checkSettings(f.settings ?? {}) : Object.keys(f.settings ?? {}).filter((k) => k !== 'note').map((k) => `"${name}" has no setting "${k.replace(/[^\w -]/g, '?').slice(0, 40)}"`); } catch { s = [`"${name}" could not check its settings`]; } for (const w of s ?? []) bad(String(w).slice(0, 200), ...p, f.settings === undefined ? 'step' : 'settings'); }
  }
  return out;
}

/** The text of rules.json → { ok: true, rules, hash } or { ok: false, problems: [{ line, words }] } */
export function readRules(text, { finders = null } = {}) {
  const no = (line, words) => ({ ok: false, problems: [{ line, words }] });
  if (typeof text !== 'string' || text.length > 200_000) return no(1, 'the file is too big to be rules');
  const p = parseWithLines(text); if (p.error) return no(p.error.line, p.error.words);
  let r = p.value; if (!isMap(r)) return no(1, 'the file must start with { and end with }');
  const vLine = p.lines.get('rulesVersion') ?? 1;
  if (!whole(r.rulesVersion)) return no(vLine, '"rulesVersion" is missing: write "rulesVersion": 1');
  if (r.rulesVersion > RULES_VERSION) return no(vLine, `these rules were written for a newer version of this program (${r.rulesVersion}, I know up to ${RULES_VERSION}): update the program`);
  for (let v = r.rulesVersion; v < RULES_VERSION; v++) { if (typeof UPGRADES[v] !== 'function') return no(vLine, `I can't read rules of version ${v} any more`); r = { ...UPGRADES[v](r), rulesVersion: v + 1 }; }
  const problems = problemsIn(r, p.lines, finders);
  return problems.length ? { ok: false, problems: problems.sort((a, b) => a.line - b.line) } : { ok: true, rules: r, hash: crypto.createHash('sha256').update(text).digest('hex').slice(0, 16) };
}
