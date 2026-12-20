#!/usr/bin/env node
// mutants.mjs: breaks the checker on purpose, one change at a time, in a temporary copy, and runs the self-test
// against each broken copy. A mutant "survives" when the self-test still passes: then a rule can break without
// anyone noticing, and a test is missing. Exit 0 when every mutant is caught, 1 otherwise.
// Writes only inside a fresh temporary folder, which it removes.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const G = 'ground-fault.mjs', S = 'span.mjs';
export const MUTANTS = [
  [S, 'reduce skips a needed step', 'if (!c) continue;', 'if (c) continue;'],
  [S, 'contains accepts any zero', 'every((v) => v === 0n)', 'some((v) => v === 0n)'],
  [S, 'pivot picks a zero', 'findIndex((v) => v !== 0n)', 'findIndex((v) => v === 0n)'],
  [G, 'every-change total misses the latest change', 'unknowns.indexOf(u) <= i', 'unknowns.indexOf(u) < i'],
  [G, 'round-end total misses its own round', 'row((u) => u.round <= r)', 'row((u) => u.round < r)'],
  [G, 'public storage not modelled', 'if (PUBLIC_STORAGE.has(s.amounts.stored_as)) families.storage', 'if (false) families.storage'],
  [G, 'one hidden holder treated as revealed', "unknowns.flatMap((u, i) => (u.holder < P ? [] :", "unknowns.flatMap((u, i) => (u.holder <= P ? [] :"],
  [G, 'smallest round taken as the largest', 'const k = Math.min(s.rounds.min_per_round, s.holders.max);', 'const k = s.holders.max;'],
  [G, 'smallest round holds no revealed actors', 'const r0 = Math.min(revealed, k - 1)', 'const r0 = 0'],
  [G, 'member view switched off', 't.holder !== m.insider && withOwn.contains(t.vec)', 'false && withOwn.contains(t.vec)'],
  [G, 'model keeps two hidden holders', 'const hm = Math.min(hiddenReal, 4);', 'const hm = Math.min(hiddenReal, 2);'],
  [G, 'revealed amounts ignored', 'const P = revealed > 0 ? 1 : 0;', 'const P = 0;'],
  [G, 'L01 and L02 swapped', "code = total.when === 'every_change' ? 'GF-L01' : 'GF-L02'", "code = total.when === 'every_change' ? 'GF-L02' : 'GF-L01'"],
  [G, 'L03 never named', "need === 'amounts+total' || need === 'total+amounts'", 'false'],
  [G, 'goal set after not caught', "if (f.goal_set === 'after') out.push", "if (f.goal_set === 'before') out.push"],
  [G, 'a second goal ask not caught', 'else if (f.asks > 1)', 'else if (f.asks > 2)'],
  [G, 'range asked again not caught', 'else if (range.asks > 1)', 'else if (range.asks > 3)'],
  [G, 'L06 without removes', "if (removes && s.circuits === 'separate')", "if (s.circuits === 'separate')"],
  [G, 'Counter step limit off by one', 's.amounts.max > COUNTER_STEP_MAX', 's.amounts.max >= COUNTER_STEP_MAX'],
  [G, 'named payers not caught', "if (paid.per_slot || s.ids === 'named')", 'if (paid.per_slot)'],
  [G, 'per-contract pseudonyms not caught', "else if (s.ids === 'per_contract')", "else if (s.ids === 'per_round')"],
  [G, 'D01 for the wrong party', "if (s.sees_amounts === 'nobody' && (total", "if (s.sees_amounts === 'organiser' && (total"],
  [G, 'narrows never fails', "new Set(['leak', 'narrows', 'limit', 'design'])", "new Set(['leak', 'limit', 'design'])"],
  [G, 'unknown keys allowed', 'if (!allowed.includes(k)) bad(', 'if (false) bad('],
  [G, 'internal errors look like findings', 'process.exitCode = 2;\n  }', 'process.exitCode = 1;\n  }'],
  [G, 'spec section lists open findings', "f.accepted || (f.severity === 'note' && !f.stale)", 'true'],
  [G, 'shield flags only raw fields', "      if (!hidden(d)) out.push(F('GF-S01'", "      if (d.protection === 'raw') out.push(F('GF-S01'"],
  [G, 'shield keeps "field.method()" names', "target: d.target.replace(/[.[(].*$/, '') || d.target", "target: d.target"],
  [G, 'shield reads inherited keys', "(Object.hasOwn(fields, k) ? fields[k] : undefined)", "fields[k]"],
  [G, 'S02 for every-change totals too', "f.when !== 'every_change' && fromInput(d) && !hidden(d)", 'fromInput(d) && !hidden(d)'],
  [G, 'S02 looks at the wrong sources', "x.startsWith('param:')", "x.startsWith('ledger:')"],
  [G, 'card numeric arguments misread', 'const NUMERIC = /:\\s*(?:Uint\\s*<|Field\\b|Vector', 'const NUMERIC = /:\\s*(?:Bytes\\b|Vector'],
  [G, 'card short names match prose', 'name.length >= 3 && new RegExp', 'name.length >= 2 && new RegExp'],
  [G, 'card names match any word start', '(?:s|es|ed|ing|al|als)?(?![-\\\\w])`', '`'],
  [G, 'card map values match any "Uint"', "/\\bUint\\s*<|\\bField\\b/.test(type.split(',')", "/Uint|Field/.test(type.split(',')"],
  [G, 'card L06 with adds only', 'if (adds.length && removes.length) out.push', 'if (adds.length) out.push'],
  [G, 'stale accepts not noted', 'if (!used.has(a)) findings.push', 'if (false) findings.push'],
  [G, 'unshielded treated as hidden', "'shielded_coin', 'unshielded']);", "'shielded_coin']);"],
  [G, 'accepting one rule accepts all', 'const a = s.accept.find((x) => x.rule === f.code && x.variant === f.variant && x.about === f.about);', 'const a = s.accept[0];'],
  [G, 'accepting one kind accepts every kind', 'x.rule === f.code && x.variant === f.variant', 'x.rule === f.code'],
  [G, 'unshielded payer not reported', "if (s.amounts.stored_as === 'unshielded') out.push(F('GF-L10'", "if (false) out.push(F('GF-L10'"],
  [G, 'whole removes ignored', "s.remove_rule.whole !== false)", "s.remove_rule.whole === true)"],
  [G, 'goal floor off by one actor', 'const floor = V - (kEff - 1) * M;', 'const floor = V - kEff * M;'],
  [G, 'goal floor ignores amounts.max', 'const kEff = Math.max(kh, Math.ceil(V / M));', 'const kEff = kh;'],
  [G, 'pools without rounds not caught', "if (!s.rounds && (total || goal || cap)", "if (false && (total || goal || cap)"],
  [G, 'goal ceiling never reported', 'if (!removes && (tighter || r0 > 0)) out.push', 'if (!removes && (false && r0 > 0)) out.push'],
  [G, 'range timing ignored', "if (range.when === 'every_change') out.push", "if (false) out.push"],
  [G, 'notes can be accepted', "if (a.rule.startsWith('GF-N')) bad(", "if (false) bad("],
  [G, 'control characters printed', "const plain = (x) => String(x).replace(", "const plain = (x) => String(x); void ("],
  [G, 'card acceptance needs only one name', 'f.fields.every(mentions)', 'f.fields.some(mentions)'],
  [G, 'no early close modelled', 'if (sm.rounds) {   // nothing stops', 'if (false) {   // nothing stops'],
  [G, 'no lifetime targets', "if (rounds.length === 2) for (const h of hiddenIds)", "if (false) for (const h of hiddenIds)"],
  [G, 'equal goal and cap not a total', "if (boundsGap(s) === null || fact(s, 'total')) return s;", "return s;"],
  [G, 'L15 never reported', "if (goal && cap && goal.value !== undefined && goal.value === cap.value) out.push(F('GF-L15'", "if (false) out.push(F('GF-L15'"],
  [G, 'about ignored when accepting', 'x.variant === f.variant && x.about === f.about', 'x.variant === f.variant'],
  [G, 'closed pipe exits 1', "process.stdout.on('error', () => { process.exitCode = 2; });", ''],
  [G, 'card names need backticks', "return (ticks.length ? ticks : String(cell).replace(/\\*/g, '').split(/[,;/]/))", 'return ticks'],
  [G, 'card plain numbers silent', "else if (/^(?:Uint\\s*<|Field\\b)/.test(type)) out.push(F('GF-N07'", "else if (false) out.push(F('GF-N07'"],
  [G, 'card names match before a hyphen', '(?![-\\\\w])`', '\\\\b`'],
  [G, 'whole: true ignored for others', '|| s.remove_rule.whole === true) && (total', ') && (total'],
  [G, 'L12 only for a total', "&& (total || goal || cap) && !PUBLIC_STORAGE.has(s.amounts.stored_as)) out.push(F('GF-L12'", "&& (total) && !PUBLIC_STORAGE.has(s.amounts.stored_as)) out.push(F('GF-L12'"],
  [G, 'L12 with public storage', "&& (total || goal || cap) && !PUBLIC_STORAGE.has(s.amounts.stored_as)) out.push(F('GF-L12'", "&& (total || goal || cap)) out.push(F('GF-L12'"],
  [G, 'L14 with public storage', "if (!s.rounds && (total || goal || cap) && !PUBLIC_STORAGE.has(s.amounts.stored_as)", "if (!s.rounds && (total || goal || cap)"],
  [G, 'D01 with public storage', "if (s.sees_amounts === 'nobody' && (total || goal || cap) && !PUBLIC_STORAGE.has(s.amounts.stored_as)) out.push(F('GF-D01'", "if (s.sees_amounts === 'nobody' && (total || goal || cap)) out.push(F('GF-D01'"],
  [G, 'S02 needs every source to be an argument', "const fromInput = (d) => (d.sources || []).some(", "const fromInput = (d) => (d.sources || []).length > 0 && (d.sources || []).every("],
  [G, 'S02 on committed writes', "&& fromInput(d) && !hidden(d)) out.push(F('GF-S02'", "&& fromInput(d)) out.push(F('GF-S02'"],
  [G, 'kMin ignores holders.max', 'Math.min(s.rounds.min_per_round, s.holders.max) : 1;   // fewest actors', 's.rounds.min_per_round : 1;   // fewest actors'],
  [G, 'floor for an impossible goal', 'if (floor > 0 && kEff <= s.holders.max) out.push', 'if (floor > 0) out.push'],
  [G, 'ceiling with removes', 'if (!removes && (tighter || r0 > 0)) out.push', 'if ((tighter || r0 > 0)) out.push'],
  [G, 'largest fact set named first', 'return out.sort((a, b) => a.length - b.length);', 'return out.sort((a, b) => b.length - a.length);'],
  [G, 'spec lists stale accepts', "f.accepted || (f.severity === 'note' && !f.stale)", "f.accepted || f.severity === 'note'"],
  [G, 'accept reasons printed raw', "...(f.accepted ? { accepted: plain(f.accepted) } : {})", '...{}'],
  [G, 'goal rules ignore revealed amounts', 'const r0 = s.rounds ? Math.min(revealed, kMin - 1) : revealed;', 'const r0 = 0;'],
  [G, 'ceiling ignores revealed amounts', 'if (!removes && (tighter || r0 > 0)) out.push', 'if (!removes && tighter) out.push'],
  [G, 'cap ceiling compares cap + 1', 'const tighter = f.value < M;', 'const tighter = V < M;'],
  [G, 'near goal and cap not a total', 'return w >= 0 && w < s.amounts.max ? w : null;', 'return w === 0 ? w : null;'],
  [G, 'L16 never reported', "if (gap !== null && gap > 0) out.push(F('GF-L16'", "if (false) out.push(F('GF-L16'"],
  [G, 'S02 ignores witness sources', "x.startsWith('param:') || x.startsWith('witness:'))", "x.startsWith('param:'))"],
  [G, 'extreme totals never reported', 'if (ttl && ttl.when !== \'every_change\' && !PUBLIC_STORAGE.has(s.amounts.stored_as)) {', 'if (false) {'],
  [G, 'extreme totals always NARROWS', "out.push(F('GF-L17', odds >= 0.01 ? 'leak' : 'narrows',", "out.push(F('GF-L17', 'narrows',"],
  [G, 'extremes ignore the bounds total', 'const ttl = fact(sm, \'total\');', 'const ttl = fact(s, \'total\');'],
  [G, 'member extreme for rounds of two', "if (k < 2 || (variant === 'member' && kh < 3)) continue;", 'if (k < 1) continue;'],
  [G, 'nets not used with removes', 'const M = s.amounts.max, range = removes ? 2 * M + 1 : M + 1;', 'const M = s.amounts.max, range = M + 1;'],
  [G, 'missing goal or cap value passes', "if (goal && cap && (goal.value === undefined || cap.value === undefined)) out.push(F('GF-D02'", "if (false) out.push(F('GF-D02'"],
  [G, 'hash of an input hides', "const hidden = (d) => HIDES.has(d.protection) || (d.protection === 'hash' && !fromInput(d));", "const hidden = (d) => HIDES.has(d.protection) || d.protection === 'hash';"],
  [G, 'hash of public data counted as clear', "const hidden = (d) => HIDES.has(d.protection) || (d.protection === 'hash' && !fromInput(d));", "const hidden = (d) => HIDES.has(d.protection);"],
  [G, 'cap floor uses the cap, not cap + 1', "const V = name === 'at_least_goal' ? f.value : f.value + 1;", 'const V = f.value;'],
  [G, 'a zero ceiling is only NARROWS', "out.push(F('GF-L13', V <= 1 ? 'leak' : 'narrows',", "out.push(F('GF-L13', 'narrows',"],
  [G, 'shield sources may be objects', " || !d.sources.every((x) => typeof x === 'string')", ''],
  [G, 'card Lists and Sets of numbers silent', "if (/^(?:List|Set)\\s*<\\s*(?:Uint\\s*<|Field\\b)/.test(type) && withArgs.length) {", 'if (false) {'],
  [G, 'card vectors of numbers not numbers', '|Vector\\s*<[^>]*\\b(?:Uint\\s*<|Field\\b))/;', ')/;'],
  [G, 'accepts ignore severity', 'if (RANK[f.severity] <= RANK[a.severity]) f.accepted = a.why;', 'f.accepted = a.why;'],
  [G, 'a leak accept covers a design finding', 'export const RANK = { narrows: 1, limit: 1, leak: 2, design: 3 };', 'export const RANK = { narrows: 1, limit: 1, leak: 3, design: 3 };'],
  [G, 'accept severity not required', "oneOf(a.severity, ['narrows', 'limit', 'leak', 'design'], `accept[${i}].severity", "void (a.severity, ['narrows', 'limit', 'leak', 'design'], `accept[${i}].severity"],
  [G, 'missing value at few hidden seats passes', 'if (f.value === undefined && s.rounds && kh <= 2 && !PUBLIC_STORAGE.has(s.amounts.stored_as))', 'if (false)'],
  [G, 'D03 for any number of hidden seats', 'if (f.value === undefined && s.rounds && kh <= 2 &&', 'if (f.value === undefined && s.rounds &&'],
  [G, 'a floor at the max is only NARROWS', "out.push(F('GF-L13', floor >= M && !r0 ? 'leak' : 'narrows',", "out.push(F('GF-L13', 'narrows',"],
  [G, 'in_range bound never reported', "out.push(F('GF-L05', M1 ? 'leak' : 'narrows',", "if (false) out.push(F('GF-L05', M1 ? 'leak' : 'narrows',"],
  [G, 'in_range bound never a LEAK', "const M1 = s.amounts.max === 1;", "const M1 = false;"],
  [G, 'card sub-headings start new sections', 'if (cur && sectionOf(cur.key) && level > cur.level) {', 'if (false) {'],
  [G, 'card sub-headings stay in any section', 'if (cur && sectionOf(cur.key) && level > cur.level) {', 'if (cur && level > cur.level) {'],
  [G, 'card same-level headings stay in the section', 'if (cur && sectionOf(cur.key) && level > cur.level) {', 'if (cur && sectionOf(cur.key) && level >= cur.level) {'],
  [G, 'card repeated headings allowed', 'if (known && [...out.keys()].some((k) => sectionOf(k) === known)) bad(', 'if (false) bad('],
  [G, 'card repeats only by whole title', '[...out.keys()].some((k) => sectionOf(k) === known)', '[...out.keys()].some((k) => k === title)'],
  [G, 'card HTML comments read', 'for (const line of uncomment(String(md)).split(', 'for (const line of String(md).split('],
  [G, 'card table headers kept', "if (cells.length > 1 && !rule(cells[0]) && rule(cells[1]) && (first || same(cells[0]))) skip = 1;", "if (false) skip = 1;"],
  [G, 'card a header before any rule row', "if (cells.length > 1 && !rule(cells[0]) && rule(cells[1]) && (first || same(cells[0]))) skip = 1;", "if (cells.findIndex(rule) > 0 && (first || same(cells[0]))) skip = cells.findIndex(rule);"],
  [G, 'card the first row of a split table taken as a header', "else if (first && !rule(cells[0])) bad(", "else if (!rule(cells[0])) skip = 1; else if (false) bad("],
  [G, 'card a later block data row taken as a header', "if (cells.length > 1 && !rule(cells[0]) && rule(cells[1]) && (first || same(cells[0]))) skip = 1;", "if (cells.length > 1 && !rule(cells[0]) && rule(cells[1])) skip = 1;"],
  [G, 'card a backtick-free later row taken as a header', "const same = (r) => header !== null && r.map((c) => c.toLowerCase()).join('|') === header;", "const same = (r) => (header !== null && r.map((c) => c.toLowerCase()).join('|') === header) || !r.some((c) => c.includes('`'));"],
  [G, 'card later headers matched with case', "const same = (r) => header !== null && r.map((c) => c.toLowerCase()).join('|') === header;", "const same = (r) => header !== null && r.join('|') === header;"],
  [G, 'card a sub-heading joins the tables around it', "out.get(cur.key).push('');   // it still ends", "// it still ends"],
  [G, 'card a repeated circuit keeps its last row', "circuits.set(name, was ? { args: `${was.args} ${row.args}`, effect: `${was.effect} ${row.effect}` } : row);", "circuits.set(name, row);"],
  [G, 'card a repeated circuit keeps its first row', "circuits.set(name, was ? { args: `${was.args} ${row.args}`, effect: `${was.effect} ${row.effect}` } : row);", "circuits.set(name, was || row);"],
  [G, 'card a circuit cell read whole', 'for (const r of table(circT, "Circuits")) for (const name of names(r[0])) {', 'for (const r of table(circT, "Circuits")) for (const name of [strip(r[0]).replace(/\\(.*$/, \'\')]) {'],
  [G, 'card names not split on slash', ".split(/[,;/]/)).map(", ".split(/[,;]/)).map("],
  [G, 'card bold kept in names', "String(cell).replace(/\\*/g, '').split(", "String(cell).split("],
  [G, 'card writers only by names()', "for (const w of String(cell).toLowerCase().match(", "for (const w of [] || String(cell).toLowerCase().match("],
  [G, 'card writer words matched with case', "if (c) byLower.set(c.toLowerCase(), [...(byLower.get(c.toLowerCase()) || []), c]);", "if (c) byLower.set(c, [c]);"],
  [G, 'card names alike but for case keep only the last', "if (c) byLower.set(c.toLowerCase(), [...(byLower.get(c.toLowerCase()) || []), c]);", "if (c) byLower.set(c.toLowerCase(), [c]);"],
  [G, 'card writer endings not dropped', "].filter((e) => w.endsWith(e))", "].filter((e) => false)"],
  [G, 'card name punctuation kept', ".split(/\\s+/)[0].replace(/[:.,;!?]+$/, '')).filter(Boolean);", ".split(/\\s+/)[0]).filter(Boolean);"],
  [G, 'card the first header never kept', "if (first && skip) header = cells[0]", "if (false) header = cells[0]"],
  [G, 'card first table without a rule row allowed', "else if (first && !rule(cells[0])) bad(", "else if (false) bad("],
  [G, 'card rule rows need two dashes', "r.every((c) => /^:?-+:?$/.test(c) || c === '');   // |---|", "r.every((c) => /^:?-{2,}:?$/.test(c) || c === '');   // |---|"],
  [G, 'card empty rows are rule rows', "const rule = (r) => !blank(r) && r.every(", "const rule = (r) => r.every("],
  [G, 'card empty rows read as items', "if (i >= skip && !rule(r) && !blank(r)) rows.push(r);", "if (i >= skip && !rule(r)) rows.push(r);"],
  [G, 'card rule rows read as items', "if (i >= skip && !rule(r) && !blank(r)) rows.push(r);", "if (i >= skip && !blank(r)) rows.push(r);"],
  [G, 'card section nested in another allowed', 'if (known && known !== sectionOf(cur.key)) bad(', 'if (false) bad('],
  [G, 'card unclosed comment hides the rest', 'if (b < 0) return out + md.slice(i);', 'if (b < 0) return out;'],
  [G, 'card comments stripped with a backtracking pattern', 'for (const line of uncomment(String(md)).split(', "for (const line of String(md).replace(/<!--[\\s\\S]*?-->/g, '').split("],
  [G, 'card headings need a plain space or tab', "const h = /^(#{2,4})\\s+/.exec(line)", "const h = /^(#{2,4})[ \\t]+/.exec(line)"],
  [G, 'card headings matched with a backtracking pattern', "const h = /^(#{2,4})\\s+/.exec(line), text = h ? line.slice(h[0].length).trim() : '';", "const h = /^(#{2,4})\\s+(.+?)\\s*$/.exec(line), text = h ? h[2] : '';"],
  [G, 'card reads only its first table', 'block.push(l); else if (block.length) flush();', 'block.push(l); else if (block.length) return (flush(), rows);'],
  [G, 'card empty Circuits passes', 'if (!table(circT, "Circuits").length) bad(', 'if (false) bad('],
  [G, 'card empty fields pass', 'if (!table(fieldsT, "Public ledger fields").length && !/^none', 'if (false && !/^none'],
  [G, 'card fields "None." refused', " && !/^none\\.?$/i.test(fieldsT.join('\\n').trim())) bad(", ') bad('],
];

function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-mutants-'));
  const src = { [G]: fs.readFileSync(path.join(here, G), 'utf8'), [S]: fs.readFileSync(path.join(here, S), 'utf8') };
  let caught = 0, survived = 0, broken = 0;
  try {
    const clean = spawnSync(process.execPath, [path.join(here, 'selftest.mjs')], { encoding: 'utf8' });
    if (clean.status !== 0) { console.log('the self-test fails on the unchanged checker; fix that first'); return 1; }
    MUTANTS.forEach(([file, name, from, to], i) => {
      const count = src[file].split(from).length - 1;
      if (count !== 1) { broken++; console.log(`BROKEN  #${i + 1} ${name}: the text to change appears ${count} times in ${file}`); return; }
      const d = path.join(tmp, String(i + 1));
      fs.mkdirSync(d);
      for (const f of [G, S]) fs.writeFileSync(path.join(d, f), f === file ? src[f].replace(from, to) : src[f]);
      const r = spawnSync(process.execPath, [path.join(here, 'selftest.mjs')], { encoding: 'utf8', env: { ...process.env, GF_DIR: d }, timeout: 120000 });
      if (r.status === 0) { survived++; console.log(`SURVIVED #${i + 1} ${name}`); } else caught++;
    });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(`${caught} of ${MUTANTS.length} mutants caught, ${survived} survived, ${broken} could not be applied`);
  return survived || broken ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main();
