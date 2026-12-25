// Held-out tests, fourteenth review: what --shield reads from midnight-shield's map since GF-65 and GF-66.
//  - GF-65 (8f6f2d, the text this file was first written against): "every circuit argument or witness that midnight-shield's file shows going public in the clear, as a
//    hash, as a yes/no, or in a commitment the file marks as weak (MS004) is reported (GF-S03). It is named by file, input,
//    width and the circuits that publish it ... An acceptance covers that input, at that width, in those circuits and that
//    many places, in a file of that name. On a line several circuits run (a helper's) the label is `(in a helper)` instead
//    of a width, a hash or a yes/no ... What an imported helper publishes from one call is reported as that helper's,
//    whatever its label says. Quiet: any other commitment, and a value an exported circuit only returns. What the
//    constructor discloses is a note (GF-N10)."
//  - GF-66 (35286c, the text this file was first written against): "the report says what wasn't checked. A note (GF-N11) names each value that went through `disclose()`,
//    or that went public another way without naming a field, for which the file gives no private input (a value a circuit
//    only returns isn't one); a field written as fixed or public data although the file does name a private input for it; a commitment made by an imported helper ...;
//    and a commitment to a single private input ... It also says when the file has nothing in it. When the file has any
//    entry, a note (GF-N12) lists the contract files it covers and says an imported file can publish more. The report's last
//    line names GF-N11 when there is one, else GF-N12, and the JSON has "shield_unchecked": true when there is a GF-N11."
//  - GF-67 (22193b): "A SPEC card's cells are read by place, so a table whose header doesn't fit is refused with exit 2".
//  - rules.md on GF-S01, S03, N10, N11 and N12, and its SPEC-card section; the README's "What --shield sees", "A pass is
//    exit 0", its Known limits on --shield and its Troubleshooting rows; settings.md on "about".
// Written from README.md, SKILL.md and references/ alone; the checker is run as a black box.
//
// The maps are midnight-shield 0.6.1's own output, not made by hand:
//  - scripts/shield/<name>.json: the skill's samples, each beside its .compact file;
//  - shield-contracts/<name>.json, here: contracts written for this file. Each was made, inside that folder, with
//      midnight-shield <name>.compact --print disclosures --format json --fail-on none > <name>.json
//    except two that give it two files: book-with-its-import.json (book.compact away/Book.compact) and before-and-after.json
//    (before/pay.compact after/pay.compact). All but bare.compact also compile (compactc 0.31.1, the pragma lowered to 0.20
//    in a copy).
// Where a check needs "the same contract with one place fewer", entries are taken out of such a map. Two kinds of
// check change an entry by hand and say so: the malformed ones (GF-26), and "fixed or public data although the file does name
// a private input" (GF-66), for which I found no contract that makes 0.6.1 write it.
// Fifteenth review: GF-65 (now b463ac) and GF-66 (now b4db9c) were reworded for 0.2.1. What changed for the checks here:
//  - --shield without --contract is never a pass (GF-S04, kind code), so every map now comes with its contract: see() writes
//    the .compact text beside the map and passes the folder. Where a check takes entries out of a map, the same lines are
//    taken out of the contract, since a disclose() that only the code has is a GF-S04 of its own;
//  - the note GF-N11 is gone: each place it named is now settled by the code (quiet, or a GF-S03), or a GF-S04;
//  - a commitment whose opening anyone can know is named by its opening when the code is there (GF-68). Without the code the
//    label is still `(weak commitment)`: both are checked;
//  - GF-N12 now says what stays on trust and lists the files that were read; the last line no longer names a note.
// The imports of book, bookline, calls, flags, lookalike and setupbook aren't in their maps, so those runs are never a pass.
// Sixteenth review: read again at a78941 (GF-66) and 38f8de (GF-68), nothing here changed; what they add is in sixteenth-review.test.mjs.
// What b463ac, b4db9c and 7af20c add (openings the constructor publishes, asserts, other inputs in the map) is tested in
// fifteenth-review.test.mjs; the asserts in the contracts here are about public fields only.
// covers: GF-10@3e9ebd
// covers: GF-12@8ae732
// covers: GF-13@823a7d
// covers: GF-24@6dbe32
// covers: GF-26@efbf44
// covers: GF-65@b463ac
// covers: GF-66@a78941
// covers: GF-67@22193b
// covers: GF-68@38f8de
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base, run, check, file, tmp, ok, finish, SKILL, L17 } from './_lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// A map with its contract: code is { the file as the map names it: its text }, and isn't part of the map see() writes.
const load = (dir, n, files) => ({ ...JSON.parse(readFileSync(join(dir, `${n}.json`), 'utf8')), code: Object.fromEntries((files ?? [[`${basename(n)}.compact`, `${n}.compact`]]).map(([as, from]) => [as, readFileSync(join(dir, from), 'utf8')])) });
const sample = (n, files) => load(join(SKILL, 'scripts', 'shield'), n, files);
const mine = (n, files) => load(join(here, 'shield-contracts'), n, files);
const PAIR = () => mine('before-and-after', ['before/pay.compact', 'after/pay.compact'].map(p => [p, p]));
/** The map with only the entries `keep` picks, and the contract without the lines (or statements) the others stand on. */
const only = (map, keep) => {
  const kept = map.disclosures.filter(keep), code = {};
  for (const [name, text] of Object.entries(map.code)) {
    const lines = text.split('\n'), here = d => basename(d.file) === basename(name);
    for (const d of map.disclosures.filter(d => here(d) && !kept.includes(d))) {
      if (kept.some(k => here(k) && k.loc.line === d.loc.line)) continue;
      for (let i = d.loc.line - 1; i < lines.length; i++) { const last = /[;}]\s*$/.test(lines[i]) || lines[i] === ''; lines[i] = ''; if (last) break; }
    }
    code[name] = lines.join('\n');
  }
  return { ...map, disclosures: kept, code };
};

/** One design against one map and its contract: the JSON report and the text report's last line. */
const see = (map, design = base(), { code = map.code } = {}) => {
  const { code: _, ...json } = map;
  const args = ['--shield', file(json, 'shield.json')];
  if (code) {
    const d = tmp();
    for (const [p, text] of Object.entries(code)) { mkdirSync(dirname(join(d, p)), { recursive: true }); writeFileSync(join(d, p), text); }
    args.push('--contract', d);
  }
  const r = check(design, args);
  const t = run(file(design), args);
  return { ...r, text: t.stdout, textCode: t.code, last: t.stdout.trimEnd().split('\n').pop() };
};
const accept = (about, over = {}) => ({ rule: 'GF-S03', about, severity: 'leak', why: 'We went through it: public on purpose.', ...over });
const accepting = (...a) => base({ accept: [...L17, ...a] });
const quoted = r => [...r.text.matchAll(/"([^"]+\.compact: [^"]+ in [^"]+?)"/g)].map(m => m[1]);
const abouts = r => r.find('GF-S03').map(f => f.about).sort();
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const s03 = (r, about) => r.find('GF-S03').find(f => f.about === about);
const open = r => r.findings.filter(f => f.severity !== 'note' && !f.accepted).map(f => `${f.code} ${f.about ?? ''}`);
const whole = f => `${f.what} ${f.why} ${f.fix ?? ''}`;
const NOTFULL = /NOT A FULL CHECK/;
/** The GF-S04 findings of one kind. */
const s04 = (r, kind) => r.find('GF-S04').filter(f => f.variant === kind);
/** The whole answer of a check that settled everything: no GF-S04, shield_unchecked false, no NOT A FULL CHECK. */
const full = r => !r.has('GF-S04') && r.json?.shield_unchecked === false && !NOTFULL.test(r.last);
/** ... and of one that didn't: an open LIMIT of that kind, exit 1, shield_unchecked true and the last line says so. */
const unsettled = (r, kind) => r.code === 1 && r.textCode === 1 && s04(r, kind).some(f => f.severity === 'limit' && f.about && !f.accepted) && r.json?.shield_unchecked === true && NOTFULL.test(r.last);
const accept04 = f => ({ rule: 'GF-S04', variant: f.variant, about: f.about, severity: 'limit', why: 'We read that line by hand.' });
/** Is this about an opening, in that circuit? GF-68: with the code a weak commitment is named by its opening. */
const opening = (r, f, circuit) => r.find('GF-S03').filter(x => x.about.startsWith(`${f}: opening `) && new RegExp(` in ${circuit}( \\(\\d+ \\w+\\))?$`).test(x.about));
const show = r => ({ code: r.code, unchecked: r.json?.shield_unchecked, s03: abouts(r), notes: r.findings.filter(f => /^GF-(N1[0-2]|S04)$/.test(f.code)).map(f => `${f.code}: ${f.what}`), open: open(r), last: r.last, err: r.stderr });
// rules.md's form: `game.compact: witness:amount (64-bit) in add (2 places), give`, where the number counts the places in that
// circuit alone; no brackets after the input when midnight-shield gives no width
const parts = about => { const m = /^(\S+): (.+?)(?: \(([^)]+)\))? in (.+)$/.exec(about ?? ''); return m && { file: m[1], inputs: m[2].split(' + ').sort(), form: m[3], circuits: m[4].split(', ').map(c => c.replace(/ \(\d+ places\)$/, '')).sort() }; };
const find = (r, file, input, form) => r.find('GF-S03').find(f => { const p = parts(f.about); return p && p.file === file && p.inputs.includes(input) && p.form === form; });
const inCircuits = (r, file, input, form) => parts(find(r, file, input, form)?.about)?.circuits ?? [];

{
  // Everything below stands on this: without a map the baseline is clean.
  const r = run(file(base()));
  ok(r.code === 0, 'the baseline design alone -> exit 0', r.stdout);
}

// ---- GF-65: what must be reported, under which name
for (const [n, map, want] of [
  ['an argument and a witness in the clear', sample('direct'), ['direct.compact: witness:amount (64-bit) in add', 'direct.compact: param:n (64-bit) in give']],
  ['the same through a const', sample('viaconst'), ['viaconst.compact: witness:amount (64-bit) in add', 'viaconst.compact: param:n (64-bit) in give']],
  ['a Counter step', sample('counter'), ['counter.compact: witness:amount (16-bit) in add']],
  ['a map key and its value', sample('mapin'), ['mapin.compact: param:i (8-bit) in add', 'mapin.compact: witness:amount (64-bit) in add']],
  ['a hash', sample('hashed'), ['hashed.compact: witness:amount (hash) in add']],
  ['a hash of a key: harmless ones are listed too', sample('owner'), ['owner.compact: witness:sk (hash) in join']],
  ['a yes/no', sample('answer'), ['answer.compact: witness:amount (yes/no) in add']],
  ['a yes/no in an if, and a question to a Set', sample('asked'), ['asked.compact: witness:amount (64-bit) in add', 'asked.compact: witness:amount (yes/no) in add']],
  ['two places', sample('twice'), ['twice.compact: witness:amount (64-bit) in add (2 places)']],
]) {
  const r = see(map);
  ok(same(abouts(r), want), `GF-65 ${n} -> GF-S03 for ${want.join('; ')} and no more`, show(r));
  ok(r.find('GF-S03').every(f => f.severity === 'leak') && r.code === 1 && r.textCode === 1, `GF-65 ${n} -> LEAK, exit 1`, show(r));
  ok(full(r), `GF-66 ${n}: the map and its contract -> a full check`, show(r));
}
{
  // A weak commitment, no disclose() written: from the map alone by its input, from the code by its opening
  const m = sample('noword'), r = see(m), w = see(m, base(), { code: null });
  ok(r.code === 1 && r.find('GF-S03').length === 1 && r.find('GF-S03')[0].severity === 'leak' && opening(r, 'noword.compact', 'add').length === 1, 'GF-68 a weak commitment, no disclose() written -> one LEAK, about its opening', show(r));
  ok(same(abouts(w), ['noword.compact: witness:amount (weak commitment) in add']) && unsettled(w, 'code'), 'GF-65 the same without the code -> (weak commitment), and the GF-S04 for the missing code', show(w));
}
{
  // One input, two circuits: one finding that names both.
  const r = see(mine('kinds'));
  const K = 'kinds.compact';
  ok(r.find('GF-S03').length === 5, 'GF-65 kinds.compact: amount in the clear, as a hash and as a yes/no, and two Booleans -> 5 findings', show(r));
  ok(s03(r, `${K}: witness:amount (64-bit) in add, sub`), 'GF-65 amount in the clear, once in add and once in sub: one finding, naming both and no number', show(r));
  for (const [i, form] of [['witness:amount', 'hash'], ['witness:amount', 'yes/no'], ['witness:paid', 'yes/no'], ['param:yes', 'yes/no']]) ok(same(inCircuits(r, K, i, form), ['add']), `GF-65 ${i} (${form}) in add`, show(r));
  // "by name and circuit, with its line of code"
  for (const [i, form, lines] of [['witness:amount', '64-bit', [[10, 'a = disclose(amount());'], [16, 'a = disclose(amount());']]], ['witness:amount', 'yes/no', [[12, 'f = disclose(amount() > 5);']]], ['param:yes', 'yes/no', [[14, 'f = disclose(yes);']]]]) {
    const f = find(r, K, i, form);
    ok(f && lines.every(([line, code]) => f.why.includes(`${K}:${line}`) && f.why.includes(code)), `README "with its line of code": ${i} (${form}) shows ${lines.map(l => l[0]).join(' and ')}`, f?.why);
    ok(f && f.what.includes(`"${f.about}"`) && r.text.includes(`"${f.about}"`), `settings.md: the about of ${i} (${form}) is the words in quotes in the finding, in the text report too`, f?.what);
  }
}
{
  // The same argument name at two widths is two findings.
  const r = see(sample('clock')), F = 'clock.compact';
  ok(r.find('GF-S03').length === 2 && same(inCircuits(r, F, 'param:now', '64-bit'), ['start', 'stop']) && same(inCircuits(r, F, 'param:now', '8-bit'), ['tag']), 'GF-65 clock.compact: now (64-bit) in start and stop, now (8-bit) in tag', show(r));
}
{
  const r = see(mine('places'));
  ok(s03(r, 'places.compact: witness:amount (64-bit) in add (3 places)'), 'GF-65 two disclosures on one line and one on the next -> 3 places', show(r));
  const both = r.find('GF-S03').filter(f => /param:n/.test(f.about));
  ok(both.length === 1 && /witness:amount/.test(both[0].about), 'GF-65 amount() + n disclosed as one value -> one finding naming both inputs', show(r));
}
{
  const r = see(mine('coin'));
  ok(same(abouts(r), ['coin.compact: param:coin in take']), 'rules.md: a whole coin, which midnight-shield gives no width -> reported without brackets', show(r));
}
{
  // However disclose() is laid out, the value is disclosed plainly: by width, not as a helper's
  const r = see(mine('spaced'));
  ok(r.find('GF-S03').length === 1 && same(inCircuits(r, 'spaced.compact', 'witness:amount', '64-bit'), ['gap', 'down']) && full(r), 'GF-65 "disclose (x)" and a disclose() over two lines -> 64-bit in gap and down', show(r));
}

// ---- GF-65: commitments. One the file marks as weak (MS004) is reported; any other commitment is quiet
for (const [c, n] of [['weak', 1], ['strong', 0], ['again', 2]]) {
  const m = only(mine('seals'), d => d.circuit === c), r = see(m), w = see(m, base(), { code: null });
  // again has two fixed openings, so with the code two findings
  ok(r.find('GF-S03').length === n && opening(r, 'seals.compact', c).length === n, `GF-68 seals.compact, circuit ${c} -> ${n || 'no'} GF-S03 about an opening`, show(r));
  ok(r.code === (n ? 1 : 0) && full(r), `GF-65 seals.compact, circuit ${c} -> exit ${n ? 1 : 0}, a full check`, show(r));
  ok(same(abouts(w), n ? [`seals.compact: witness:amount (weak commitment) in ${c}${n > 1 ? ` (${n} places)` : ''}`] : []) && unsettled(w, 'code'), `GF-65 seals.compact, circuit ${c}, without the code -> ${n ? '(weak commitment)' : 'no GF-S03'}, and never a pass`, show(w));
}
{
  // apart isn't marked by the file: its opening, made elsewhere, is found in the code (GF-N11 only said it wasn't checked)
  const r = see(mine('quietseal'));
  ok(r.find('GF-S03').length === 2 && ['weak', 'apart'].every(c => opening(r, 'quietseal.compact', c).length === 1), 'GF-68 without disclose(): the weak commitment and the one whose opening is made elsewhere are reported, the strong one is quiet', show(r));
  ok(full(r) && r.code === 1, 'GF-66 quietseal.compact: nothing is left unchecked', show(r));
}
{
  // rules.md: accept "a hash that also covers a random secret", so it is listed first, naming both
  const r = see(only(mine('seals'), d => d.circuit === 'salted'));
  const p = parts(abouts(r)[0]);
  ok(r.find('GF-S03').length === 1 && same(p?.inputs ?? [], ['witness:amount', 'witness:opening']) && p.form === 'hash', 'GF-S03 a salted hash is listed as a hash of both inputs', show(r));
  const a = see(only(mine('seals'), d => d.circuit === 'salted'), accepting(accept(abouts(r)[0] ?? 'none')));
  ok(a.code === 0, 'GF-S03 a salted hash can be accepted', show(a));
}
{
  // apart, which the file doesn't mark, is found in the code
  const r = see(sample('weakseal'));
  ok(r.find('GF-S03').length === 3 && ['fixed', 'known', 'apart'].every(c => opening(r, 'weakseal.compact', c).length === 1), 'GF-68 weakseal.compact: the fixed opening, the one read from the ledger, and the one made elsewhere', show(r));
  const w = see(sample('weakseal'), base(), { code: null });
  ok(w.find('GF-S03').length === 1 && same(inCircuits(w, 'weakseal.compact', 'witness:amount', 'weak commitment'), ['fixed', 'known']), 'GF-65 without the code: the two the file marks', show(w));
}

// ---- GF-65: "On a line several circuits run (a helper's) the label is `(in a helper)` instead of a width, a hash or a yes/no"
{
  const r = see(mine('reach')), F = 'reach.compact';
  const f = find(r, F, 'param:x', 'in a helper');
  ok(f && same(parts(f.about).circuits, ['put']), 'Known limits: the helper is reported by its own argument, (in a helper)', show(r));
  ok(f && /\badd\b/.test(f.why) && /\bsub\b/.test(f.why) && !/\bwipe\b/.test(whole(f)), 'Known limits: it names the circuits that reach it (add, sub), not wipe', f?.why);
  ok(same(inCircuits(r, F, 'witness:amount', 'in a helper'), ['add', 'sub']) && r.find('GF-S03').length === 2, 'GF-65 what each caller passes in is reported as well, (in a helper)', show(r));
  const p = find(see(sample('helper')), 'helper.compact', 'param:x', 'in a helper');
  ok(p && /\badd\b/.test(p.why), 'Known limits: helper.compact names add', p?.why);
}
{
  const r = see(mine('helpers')), F = 'helpers.compact';
  ok(same(inCircuits(r, F, 'param:x', 'in a helper'), ['hashIt', 'askIt']), 'GF-65 a hash and a yes/no on lines add also runs: x (in a helper) in hashIt and askIt', show(r));
  ok(s03(r, `${F}: witness:amount (in a helper) in add (2 places)`), 'GF-65 what add passes to both: amount (in a helper) in add, 2 places', show(r));
  ok(s03(r, `${F}: witness:amount (64-bit) in add`), 'GF-65 amount on a line of add\'s own keeps its width', show(r));
  ok(!r.find('GF-S03').some(f => ['hash', 'yes/no'].includes(parts(f.about)?.form)), 'GF-65 no hash or yes/no label on a line several circuits run', show(r));
  ok(opening(r, F, 'sealIt').length === 1, 'GF-68 the weak commitment in a helper is named once, by its opening and the helper', show(r));
  const w = see(mine('helpers'), base(), { code: null });
  ok(find(w, F, 'witness:amount', 'weak commitment') && find(w, F, 'param:x', 'weak commitment'), 'GF-65 without the code, a weak commitment in a helper is still called one ("instead of a width, a hash or a yes/no")', show(w));
  const a = see(mine('helpers'), accepting(accept(`${F}: witness:amount (64-bit) in add`)));
  ok(!open(a).some(x => /64-bit/.test(x)) && open(a).length === r.find('GF-S03').length - 1, 'GF-65 accepting the plain disclosure doesn\'t cover the ones in the helpers', show(a));
}

// ---- GF-65: what an imported helper publishes is reported as that helper's, whatever its label says
{
  const r = see(sample('hashfirst'));
  const p = parts(abouts(r)[0]);
  ok(r.find('GF-S03').length === 1 && p?.form === 'imported helper' && p.inputs.includes('witness:amount') && p.inputs.includes('witness:sk'), 'GF-65 hashfirst.compact: labelled a hash, reported as (imported helper), naming amount and sk', show(r));
  ok(see(sample('hashfirst'), accepting(accept('hashfirst.compact: witness:amount + witness:sk (hash) in add'))).code === 1, 'GF-65 accepting it as a hash doesn\'t cover what the helper publishes');
  const c = see(only(mine('calls'), d => d.circuit === 'inside'));
  ok(parts(abouts(c)[0])?.form === 'imported helper' && /witness:amount/.test(abouts(c)[0]), 'GF-65 c = disclose(B_seal(amount(), ..)): what B_seal publishes is reported as the helper\'s', show(c));
}

{
  // The other labels, from flags.compact: a yes/no, and a commitment on a line the file marks as weak (MS004)
  const F = 'flags.compact', of = c => only(mine('flags'), d => d.circuit === c);
  const flag = of('flag').disclosures[0], weak = of('weak').disclosures.find(d => d.via === 'disclose' && d.sources.includes('witness:amount'));
  ok(flag.secretBits === 1 && flag.protection === 'raw' && weak.protection === 'commit' && weak.findings.includes('MS004'), 'flags.compact: the file labels the first call a yes/no and the second a weak commitment', { flag, weak });
  const r = see(of('flag'));
  ok(same(abouts(r), [`${F}: witness:amount (imported helper) in flag`]), 'GF-65 an imported helper labelled as a yes/no -> (imported helper), not (yes/no)', show(r));
  const w = see(of('weak'));
  ok(find(w, F, 'witness:amount', 'imported helper') && !find(w, F, 'witness:amount', 'weak commitment'), 'GF-65 an imported helper labelled as a weak commitment -> (imported helper), not (weak commitment)', show(w));
  ok(opening(w, F, 'weak').length === 1, 'GF-68 the contract\'s own weak commitment on that line is reported beside it', show(w));
  ok(s03(see(of('weak'), base(), { code: null }), `${F}: witness:price (weak commitment) in weak`), 'GF-65 without the code it keeps its name');
  const q = see(of('asked'));
  ok(find(q, F, 'witness:amount', 'imported helper') && find(q, F, 'witness:amount', 'yes/no'), 'GF-65 met = disclose(F_ask(amount())): the yes/no is one finding, what F_ask publishes another', show(q));
}
{
  // Accepting what an imported helper publishes: that call, and nothing else. The import isn't given, so a GF-S04 stays.
  const about = 'hashfirst.compact: witness:amount + witness:sk (imported helper) in add', m = sample('hashfirst');
  const r = see(m, accepting(accept(about)));
  ok(s03(r, about)?.accepted && open(r).length > 0 && open(r).every(x => x.startsWith('GF-S04')) && unsettled(r, 'code'), 'GF-65 an (imported helper) finding accepted by its about -> only the missing import is open', show(r));
  const b = see(m, accepting(accept(about), ...s04(r, 'code').map(accept04)));
  ok(b.code === 0 && b.json?.shield_unchecked === true && NOTFULL.test(b.last), 'GF-66 the missing import accepted too -> exit 0, still not a full check', show(b));
  const all = mine('flags'), one = 'flags.compact: witness:amount (imported helper) in flag';
  // the same call once more, on the next line (made from flags.compact by hand, map and code alike)
  const flag = only(all, d => d.circuit === 'flag'), [e] = flag.disclosures, i = e.loc.line - 1;
  const lines = flag.code['flags.compact'].split('\n'); lines[i] = 'export circuit flag(): [] {'; lines.splice(i + 1, 0, '  F_flag(amount());', '  F_flag(amount());', '}');
  const twice = { ...flag, code: { 'flags.compact': lines.join('\n') }, disclosures: [2, 3].map(k => ({ ...e, loc: { line: e.loc.line + k - 1, col: 3 }, snippet: '  F_flag(amount());' })) };
  const s = s04(see(flag), 'code').map(accept04);
  ok(see(flag, accepting(accept(one), ...s)).code === 0, 'GF-65 flag alone: the helper\'s finding and the missing imports accepted -> exit 0');
  const t = see(twice, accepting(accept(one), ...s));
  ok(t.code === 1 && open(t).length === 1 && /imported helper.*2 places/.test(open(t)[0]), 'GF-65 "that many places": the same call on one more line -> open again', show(t));
  const x = see(only(all, d => ['flag', 'asked'].includes(d.circuit)), accepting(accept(one)));
  ok(x.code === 1 && open(x).some(o => /imported helper/.test(o)), 'GF-65 accepted in flag only, asked calls one too -> open again', show(x));
}

// ---- GF-65: what must stay quiet
for (const [n, map] of [['a commitment with a witness opening', sample('committed')], ['a pure circuit that returns its argument', sample('pure')],
  ['two exported circuits that only return their arguments', mine('returned')],
  ['return t with a public t, no disclose()', only(mine('plain'), d => d.circuit === 'show')],
  // public data through disclose(), and a map with nothing in it: the code settles both
  ['a public field put through disclose()', mine('publicdata')], ['a contract that publishes nothing', mine('nothing')],
  ['a public value written to a named field', sample('moved')], ['fixed and public values written to named fields', mine('written')]]) {
  ok(!/^(a public value|fixed)/.test(n) || map.disclosures.every(d => d.via === 'ledger write' && d.target && d.sources.length === 0 && ['constant', 'public'].includes(d.protection)), `the map for "${n}" is what it says`, map.disclosures);
  const r = see(map);
  ok(r.code === 0 && open(r).length === 0, `GF-65 ${n} -> nothing reported, exit 0`, show(r));
  ok(!r.has('GF-N10') && full(r), `GF-66 ${n} -> a full check`, show(r));
  // GF-66: "the code wasn't given with --contract" is never a pass, however quiet the map is
  ok(unsettled(see(map, base(), { code: null }), 'code'), `GF-66 ${n}, without the code -> GF-S04, exit 1`);
}
{
  const r = see(sample('fieldseal'));
  ok(same(abouts(r), ['fieldseal.compact: param:id (256-bit) in add']), 'GF-65 a map of transientCommit seals: the key is reported, the sealed amount is not', show(r));
}

// ---- GF-65: the constructor is a note (GF-N10)
for (const [n, map, names] of [['setup', sample('setup'), ['param:g']], ['setup (mine)', mine('setup'), ['param:g', 'witness:first', 'witness:key']]]) {
  const r = see(map);
  const note = r.find('GF-N10');
  ok(note.length > 0 && note.every(f => f.severity === 'note') && names.every(x => note.some(f => f.what.includes(x))), `GF-N10 ${n}: a note that names ${names.join(', ')}`, show(r));
  ok(!r.has('GF-S03') && r.code === 0 && full(r), `GF-65 ${n}: what the constructor discloses is not a GF-S03, exit 0`, show(r));
}
ok(!see(sample('direct')).has('GF-N10'), 'GF-N10 is only about the constructor');

// ---- GF-65: an acceptance covers that input, at that width, in those circuits and that many places, in a file of that name
{
  const map = mine('kinds');
  const all = abouts(see(map));
  const done = see(map, accepting(...all.map(a => accept(a))));
  ok(all.length === 5 && done.code === 0 && done.find('GF-S03').length === 5 && done.find('GF-S03').every(f => f.accepted), 'GF-65 kinds.compact, all five accepted by about -> exit 0, still listed', show(done));
  for (const a of all) {
    const r = see(map, accepting(accept(a)));
    ok(same(open(r), all.filter(x => x !== a).map(x => `GF-S03 ${x}`)) && r.code === 1, `GF-65 accepting "${a}" leaves the other four open`, show(r));
  }
  // one circuit more, one circuit fewer
  const raw = d => d.sources.includes('witness:amount') && d.protection === 'raw' && d.secretBits === 64;
  const inBoth = only(map, raw), inAdd = only(map, d => raw(d) && d.circuit === 'add');
  const both = abouts(see(inBoth))[0], one = abouts(see(inAdd))[0];
  ok(see(inBoth, accepting(accept(both))).code === 0 && see(inAdd, accepting(accept(one))).code === 0, 'GF-65 amount in add and sub, and in add alone: each covered by its own words');
  ok(see(inBoth, accepting(accept(one))).code === 1, 'GF-65 accepted in add, now in sub too -> open again');
  ok(see(inAdd, accepting(accept(both))).code === 1, 'Known limits "notices a change of ... circuit": accepted in add and sub, now only in add -> open again');
}
// n disclosures of amount(), a line each (a contract with 1, 2 or 3 of the places in places.compact)
const amountIn = n => {
  const m = mine('places'), e = m.disclosures.find(d => d.sources.length === 1), line = '  a = disclose(amount());';
  const head = ['pragma language_version >= 0.28;', 'import CompactStandardLibrary;', 'export ledger a: Uint<64>;', 'witness amount(): Uint<64>;', 'export circuit add(): [] {'];
  return { ...m, code: { 'places.compact': [...head, ...Array(n).fill(line), '}', ''].join('\n') }, disclosures: Array.from({ length: n }, (_, k) => ({ ...e, loc: { line: head.length + k + 1, col: 7 }, snippet: line })) };
};
{
  const places = n => `places.compact: witness:amount (64-bit) in add${n > 1 ? ` (${n} places)` : ''}`;
  for (const had of [1, 2, 3]) for (const now of [1, 2, 3]) {
    const r = see(amountIn(now), accepting(accept(places(had))));
    ok(r.code === (had === now ? 0 : 1), `GF-65 "that many places": accepted for ${had}, the contract has ${now} -> ${had === now ? 'exit 0' : 'open again'}`, show(r));
  }
}
{
  // Two versions of one contract, both named pay.compact. after/ takes a wider argument in give and discloses amount once
  // more in sub: 3 places in all, then 4.
  const before = mine('before/pay'), after = mine('after/pay');
  const was = abouts(see(before)), acc = accepting(...was.map(a => accept(a)));
  ok(same(was, ['pay.compact: param:n (16-bit) in give', 'pay.compact: witness:amount (64-bit) in add (2 places), sub']), 'rules.md: "the number counts the places in that circuit alone": 2 in add, 1 in sub', was);
  ok(see(before, acc).code === 0, 'pay.compact, as it was: both accepted -> exit 0', was);
  const r = see(after, acc);
  ok(open(r).some(x => /param:n \(64-bit\)/.test(x)), 'GF-65 "at that width": n accepted at 16 bits, now 64 -> open again', { was, now: show(r) });
  ok(open(r).some(x => /witness:amount/.test(x)), 'GF-65 "that many places": amount accepted in 2 places in add and 1 in sub, now 2 and 2 -> open again', { was, now: show(r) });
  // "Two files with one name are shown by their paths"
  const both = PAIR(), two = see(both);
  ok(two.find('GF-S03').length === 4 && ['before/pay.compact', 'after/pay.compact'].every(p => abouts(two).filter(a => a.startsWith(`${p}: `)).length === 2), 'rules.md: two files with one name are shown by their paths, two findings each', show(two));
  const t = see(both, acc);
  ok(open(t).length === 4, 'GF-65 what was accepted for "pay.compact" covers neither when there are two of that name', show(t));
}
{
  // "in a file of that name": the folder doesn't matter, the name does; nor does the line
  const m = sample('counter'), a = accept('counter.compact: witness:amount (16-bit) in add');
  const text = m.code['counter.compact'];
  const at = (over, code) => ({ ...m, code, disclosures: m.disclosures.map(d => ({ ...d, ...over(d) })) });
  ok(see(at(() => ({ file: 'contracts/v2/counter.compact' }), { 'contracts/v2/counter.compact': text }), accepting(a)).code === 0, 'GF-65 the same file name in another folder -> still accepted');
  ok(see(at(() => ({ file: 'shield/other.compact' }), { 'shield/other.compact': text }), accepting(a)).code === 1, 'GF-65 another file name -> open again');
  ok(see(at(d => ({ loc: { ...d.loc, line: d.loc.line + 40 } }), { 'counter.compact': '\n'.repeat(40) + text }), accepting(a)).code === 0, 'GF-65 the same disclosure 40 lines further down -> still accepted');
}
{
  const N = 'counter.compact', m = sample('counter');
  for (const [n, a, code] of [
    ['it as it is', accept(`${N}: witness:amount (16-bit) in add`), 0],
    ['another circuit', accept(`${N}: witness:amount (16-bit) in sub`), 1], ['another input', accept(`${N}: witness:price (16-bit) in add`), 1],
    ['an argument of the same name', accept(`${N}: param:amount (16-bit) in add`), 1], ['another width', accept(`${N}: witness:amount (64-bit) in add`), 1],
    ['its hash', accept(`${N}: witness:amount (hash) in add`), 1], ['its yes/no', accept(`${N}: witness:amount (yes/no) in add`), 1],
    ['it in a helper', accept(`${N}: witness:amount (in a helper) in add`), 1],
    ['another file', accept('other.compact: witness:amount (16-bit) in add'), 1], ['the input alone', accept('witness:amount'), 1],
    ['the circuit and input alone', accept('add: witness:amount'), 1], ['GF-S01 with the same about', accept(`${N}: witness:amount (16-bit) in add`, { rule: 'GF-S01' }), 1],
    ['the right about at a lower level', accept(`${N}: witness:amount (16-bit) in add`, { severity: 'narrows' }), 1],
    ['the right about at a higher level', accept(`${N}: witness:amount (16-bit) in add`, { severity: 'design' }), 0],
  ]) {
    const r = see(m, accepting(a));
    ok(r.code === code, `GF-65/GF-24 accepting ${n} -> exit ${code}`, show(r));
  }
  const none = see(m, accepting({ rule: 'GF-S03', severity: 'leak', why: 'All of them are fine.' }));
  ok(none.code === 2 && /about/.test(none.stderr), 'settings.md: GF-S03 accepted without an "about" -> exit 2 naming it', none.stderr);
}

// ---- GF-66: each place GF-N11 used to name. The code settles it, or it is a GF-S04 that fails the run
const split = c => only(mine('calls'), d => d.circuit === c);
for (const [n, map, kind, words] of [
  // [what, map, kind of GF-S04, what the finding must name]
  ['the caller\'s own key', sample('ownkey'), 'value', [/\bme\b/, /ownkey\.compact:4\b/]],
  ['a value from an import it couldn\'t read', sample('unread'), 'code', [/unread\.compact/]],
  ['a commitment made by an imported helper', sample('imported'), 'code', [/imported\.compact/, /away\/Lib/]],
  ['the same through a helper of the contract\'s own', split('through'), 'code', [/calls\.compact/, /away\/Book/]],
  ['the same, the call spread over lines', split('split'), 'code', [/calls\.compact/, /away\/Book/]],
  ['the same, under a name that starts with "disclose"', mine('lookalike'), 'code', [/lookalike\.compact/, /away\/Book/]],
  ['the same, called by the constructor', mine('setupbook'), 'code', [/setupbook\.compact/, /away\/Book/]],
]) {
  const r = see(map), f = s04(r, kind);
  ok(unsettled(r, kind), `GF-66 ${n} -> GF-S04 kind ${kind}, a LIMIT, exit 1, not a full check`, show(r));
  ok(f.length > 0 && words.every(w => f.some(x => w.test(`${x.about} ${whole(x)}`))), `GF-66 ${n}: it names ${words.join(' and ')}`, f.map(x => [x.about, x.what, x.why]));
  ok(!r.has('GF-S03') && !r.has('GF-N11') && r.has('GF-N12'), `GF-66 ${n}: nothing else is reported, and GF-N12 is there`, show(r));
  if (kind === 'code') ok(/The contract uses a file that wasn't given/.test(r.text), `README: the finding for ${n} starts as the Troubleshooting table quotes it`, f.map(x => x.what));
  // "for the kind `code` also when it is accepted"
  const a = see(map, accepting(...f.map(accept04)));
  ok(a.code === 0 && a.json?.shield_unchecked === (kind === 'code') && NOTFULL.test(a.last) === (kind === 'code'), `GF-66 ${n}, accepted -> exit 0, ${kind === 'code' ? 'still not' : 'and'} a full check`, show(a));
}
{
  // With ids "named" the caller's key says nothing new
  const r = see(sample('ownkey'), base({ ids: 'named' }));
  ok(full(r), 'GF-66 the caller\'s own key with ids "named" -> no GF-S04', show(r));
}
{
  // A commitment to one private input, its opening made elsewhere: the code shows that anyone can open it
  const r = see(only(sample('weakseal'), d => d.circuit === 'apart'));
  ok(r.code === 1 && r.find('GF-S03').length === 1 && opening(r, 'weakseal.compact', 'apart').length === 1 && full(r), 'GF-68 a commitment to one private input -> a LEAK about its opening', show(r));
}
{
  // The helper's import given and listed too: nothing is left to say about the import
  const r = see(mine('book-with-its-import', [['book.compact', 'book.compact'], ['away/Book.compact', 'away/Book.compact']]));
  ok(r.find('GF-S03').some(f => /^Book\.compact: param:v /.test(f.about)) && full(r), 'README: book.compact with its import: v is reported, and it is a full check', show(r));
  // and with the import given but not in the map: "it leaves out a disclose() that the code has"
  const b = mine('book', [['book.compact', 'book.compact'], ['away/Book.compact', 'away/Book.compact']]);
  ok(unsettled(see(b), 'code') && s04(see(b), 'code').some(f => /Book\.compact/.test(f.about)), 'GF-66 the import given, but not in the map -> GF-S04 naming it', show(see(b)));
}
{
  // An empty map beside a contract that does publish: the map leaves out what the code has
  const r = see({ ...mine('kinds'), disclosures: [] });
  ok(unsettled(r, 'code'), 'GF-66 a map with nothing in it for a contract that discloses -> GF-S04', show(r));
}
{
  // Several places in one whole file: inside is reported beside the missing import
  const r = see(mine('calls'));
  ok(find(r, 'calls.compact', 'witness:amount', 'imported helper') && unsettled(r, 'code'), 'GF-66 calls.compact: what inside publishes is reported, and the last line and shield_unchecked speak of the import', show(r));
}
{
  // The old text had "a field written as fixed or public data although the file does name a private input for it". The new one
  // doesn't, since the code settles it: an amount the file calls fixed or public is reported all the same (entries changed by hand)
  for (const p of ['constant', 'public']) {
    const m = only(sample('direct'), d => d.circuit === 'add');
    const r = see({ ...m, disclosures: m.disclosures.map(({ secretBits, ...d }) => ({ ...d, protection: p, sources: [] })) });
    ok(r.code === 1 && r.find('GF-S03').some(f => /witness:amount/.test(f.about)), `GF-65 amount() disclosed, and the file calls it ${p} data -> still a GF-S03 naming it`, show(r));
  }
}
{
  // Both reasons at once. README: "A pass is exit 0 with no NOT A FULL CHECK in the last line."
  // The design is the README's limit for GF-L18: five holders, 2 revealed, rounds of 2, amounts to 200, a goal of 150.
  const d = base({ holders: { max: 5 }, rounds: { min_per_round: 2 }, amounts: { max: 200, stored_as: 'commitment' }, public: [{ fact: 'at_least_goal', when: 'round_end', goal_set: 'before', asks: 1, value: 150 }, { fact: 'amount', holders: 2 }] });
  delete d.accept;
  const all = check(d).findings.filter(f => f.severity !== 'note').map(f => ({ rule: f.code, ...(f.variant ? { variant: f.variant } : {}), ...(f.about ? { about: f.about } : {}), severity: f.severity, why: 'Our reviewer worked this out by hand.' }));
  const key = see(sample('ownkey')), none = see(sample('ownkey'), base(), { code: null });
  for (const [n, design, opts, code, unchecked] of [
    ['open, and the caller\'s own key', d, {}, 1, true],
    ['accepted, the caller\'s own key open', { ...d, accept: all }, {}, 1, true],
    ['accepted, the caller\'s own key too', { ...d, accept: [...all, ...s04(key, 'value').map(accept04)] }, {}, 0, false],
    ['accepted, the missing code too', { ...d, accept: [...all, ...none.find('GF-S04').map(accept04)] }, { code: null }, 0, true],
  ]) {
    const r = see(sample('ownkey'), design, opts);
    ok(r.code === code && r.json?.not_counted === true && r.json?.shield_unchecked === unchecked && NOTFULL.test(r.last), `README "A pass is": GF-L18 ${n} -> exit ${code}, not_counted true, shield_unchecked ${unchecked}`, { ...show(r), not_counted: r.json?.not_counted });
  }
  const alone = check({ ...d, accept: all });
  ok(alone.code === 0 && alone.json?.not_counted === true && alone.json?.shield_unchecked === false, 'README: "shield_unchecked" is always false without --shield, also when not_counted is true', alone.json?.shield_unchecked);
  ok(check(base()).json?.shield_unchecked === false, 'README: "shield_unchecked" is false on a clean design without --shield');
}
for (const [n, map] of [['direct', sample('direct')], ['weakseal', sample('weakseal')], ['helpers', mine('helpers')], ['hashfirst', sample('hashfirst')], ['places', mine('places')], ['coin', mine('coin')], ['before and after', PAIR()]]) {
  // README: "the text report prints it for S03, in quotes"
  const r = see(map);
  ok(abouts(r).length > 0 && abouts(r).every(a => quoted(r).includes(a)), `README "about": the text report prints every GF-S03's about in quotes (${n})`, { want: abouts(r), got: quoted(r) });
}
for (const [n, map, about] of [['book', mine('book'), 'book.compact: param:id (256-bit) in add'], ['joined', sample('joined'), 'joined.compact: param:s (16-bit) in add'], ['bookline', mine('bookline'), 'bookline.compact: param:id (256-bit) in add']]) {
  // A plain disclose() and an imported helper in one circuit; in joined and bookline on one line. The helper publishes the
  // amount in the clear, and midnight-shield's file only shows a commitment.
  const r = see(map);
  ok(same(abouts(r), [about]) && unsettled(r, 'code'), `GF-66 ${n}.compact: the plain one is reported, the missing import is a GF-S04`, show(r));
  const a = see(map, accepting(accept(about)));
  ok(unsettled(a, 'code') && open(a).every(x => x.startsWith('GF-S04')), `GF-66 ${n}.compact, the plain one accepted: still exit 1 for the import`, show(a));
  const b = see(map, accepting(accept(about), ...s04(r, 'code').map(accept04)));
  ok(b.code === 0 && b.json?.shield_unchecked === true && NOTFULL.test(b.last), `GF-66 ${n}.compact, both accepted: exit 0, but the last line and shield_unchecked still say a part wasn't checked`, show(b));
}
for (const [n, map] of [['kinds', mine('kinds')], ['places', mine('places')], ['plain', mine('plain')], ['coin', mine('coin')], ['spaced', mine('spaced')], ['reach', mine('reach')], ['helpers', mine('helpers')]]) {
  ok(full(see(map)), `GF-66 ${n}: every disclosed input is named and the code is there -> a full check`, show(see(map)));
}
for (const rule of ['GF-N10', 'GF-N12', 'GF-N13']) {
  const r = see(sample('setup'), base({ accept: [...L17, { rule, severity: 'leak', why: 'We looked at it.' }] }));
  ok(r.code === 2, `settings.md: ${rule} can't be accepted away: an entry for a note is refused`, { code: r.code, out: r.stdout.slice(-200), err: r.stderr });
}

// ---- GF-66: "A note (GF-N12) says what stays on trust and lists the files that were read."
const LIB = [['shield/renamed.compact', 'renamed.compact'], ['shield/away/Lib.compact', 'away/Lib.compact']];
for (const [n, map, files] of [['direct', sample('direct'), ['direct.compact']], ['committed', sample('committed'), ['committed.compact']], ['setup', sample('setup'), ['setup.compact']], ['returned', mine('returned'), ['returned.compact']],
  ['written', mine('written'), ['written.compact']], ['nothing', mine('nothing'), ['nothing.compact']], ['renamed, its import given too', sample('renamed-with-its-import', LIB), ['renamed.compact', 'Lib.compact']]]) {
  const r = see(map);
  const note = r.find('GF-N12');
  ok(note.length === 1 && note[0].severity === 'note' && files.every(f => whole(note[0]).includes(f)) && (whole(note[0]).match(/\.compact/g) ?? []).length === files.length, `GF-N12 ${n}: one note, listing ${files.join(' and ')} and no other file`, note.map(whole));
  ok(note.length === 1 && /witness/.test(whole(note[0])) && /32 fresh random bytes/.test(whole(note[0])) && /deploy/.test(whole(note[0])), `GF-66 ${n}: it says what stays on trust: the witnesses, and that this is the deployed code`, note.map(whole));
  ok(full(r), `GF-66 ${n}: a full check`, show(r));
}
{
  // renamed.compact imports a circuit that publishes the amount; midnight-shield's file for it alone shows nothing of that.
  const r = see(sample('renamed')), w = see(sample('renamed-with-its-import', LIB));
  ok(unsettled(r, 'code') && s04(r, 'code').some(f => /away\/Lib/.test(f.about)), 'GF-66 an import that wasn\'t given -> GF-S04 naming it, not a pass', show(r));
  ok(!/Lib\.compact/.test(r.find('GF-N12').map(whole).join()), 'GF-N12 an import that wasn\'t given isn\'t among the files read', r.find('GF-N12').map(whole));
  ok(w.code === 1 && w.find('GF-S03').some(f => /^Lib\.compact: param:v /.test(f.about)), 'README: give both tools the import too, and its v is reported', show(w));
}
// ---- GF-12 (8ae732): fields midnight-shield does name, in its own words
{
  const named = [...['direct', 'twice', 'hashed', 'mapin', 'counter', 'committed'].map(n => sample(n)), mine('kinds'), mine('places')].flatMap(m => m.disclosures).filter(d => d.via === 'disclose');
  ok(named.length > 10 && named.every(d => d.target === undefined), 'GF-12 "midnight-shield names a field only for a value that didn\'t pass through disclose()": no disclose entry names one');
  const r = see(mine('bare'));
  ok(same(r.find('GF-S01').map(f => f.about), ['last', 'riceTotal', 'target']) && !r.has('GF-S03'), 'GF-12 an argument written straight to three unlisted fields -> GF-S01 for each, no GF-S03', show(r));
}
{
  const GOAL = { fact: 'at_least_goal', when: 'round_end', goal_set: 'before', asks: 1, value: 900 };
  const d = base({ public: [{ fact: 'total', when: 'round_end' }, GOAL], ledger_fields: { riceTotal: 'total', target: 'at_least_goal', last: 'other: a scratch field' } });
  const r = see(mine('bare'), d);
  ok(same(r.find('GF-S02').map(f => f.about), ['riceTotal']), 'GF-12 the round-end total written from an argument -> GF-S02', show(r));
  ok(!r.findings.some(f => /^GF-S/.test(f.code) && f.about === 'target'), 'Known limits: a goal field written on every call isn\'t flagged', show(r));
  ok(!r.findings.some(f => /^GF-S/.test(f.code) && f.about === 'last'), 'Known limits: a field listed as "other:" is skipped', show(r));
}
{
  // rules.md GF-S01: "and any value, a fixed or public one too, written to a field you mapped to a fact that isn't public"
  const quiet = see(mine('written'), base({ ledger_fields: { riceTotal: 'total', pending: 'other: working field', target: 'other: the season target' } }));
  ok(quiet.code === 0, 'rules.md GF-S01: fixed and public values written to a field mapped to a public fact and to an "other:" field -> nothing', show(quiet));
  const r = see(mine('written'), base({ public: [], ledger_fields: { riceTotal: 'total' } }));
  ok(r.find('GF-S01').some(f => f.about === 'riceTotal') && r.code === 1, 'rules.md GF-S01: values written to a field mapped to the total, when the total isn\'t public -> GF-S01', show(r));
  for (const p of ['constant', 'public']) {
    const x = see(only(mine('written'), d => d.protection === p && d.target === 'riceTotal'), base({ public: [], ledger_fields: { riceTotal: 'total' } }));
    ok(x.find('GF-S01').some(f => f.about === 'riceTotal') && x.code === 1, `rules.md GF-S01: "a fixed or public one too": only a ${p} value written there -> GF-S01`, show(x));
  }
}

// ---- GF-26 (efbf44): "A malformed --shield entry is refused (exit 2) or read as a published value: it never gives exit 1
// without a finding that says so", for disclose entries. So one in the clear may never pass; a commitment may exit 0.
{
  // (fifteenth review: with the contract, so that the GF-S04 for missing code can't stand in for a finding about the entry)
  const counter = sample('counter'), strong = only(mine('seals'), d => d.circuit === 'strong');
  const clear = counter.disclosures[0], sealed = strong.disclosures[0];
  const send = (entry, map) => { const r = see({ ...map, disclosures: [entry] }); return { code: r.code, says: r.findings.filter(f => /^GF-S0[34]$/.test(f.code) && !f.accepted).map(f => `${f.code} ${f.about}`), s03: r.has('GF-S03'), err: r.stderr.slice(0, 200) }; };
  for (const [n, over] of [['sources a text', { sources: 'witness:amount' }], ['sources null', { sources: null }], ['a source that is a number', { sources: [7] }], ['no circuit', { circuit: undefined }], ['circuit a number', { circuit: 7 }],
    ['loc null', { loc: null }], ['file a number', { file: 7 }], ['snippet a number', { snippet: 7 }], ['findings a text', { findings: 'none' }], ['protection null', { protection: null }], ['a protection nobody knows', { protection: 'sealed' }], ['secretBits a text', { secretBits: 'many' }]]) {
    const r = send({ ...clear, ...over }, counter);
    ok(r.code === 2 || (r.code === 1 && r.s03), `GF-26 an entry in the clear with ${n} -> exit 2, or exit 1 with a GF-S03`, r);
  }
  for (const [n, over] of [['no circuit', { circuit: undefined }], ['circuit a number', { circuit: 7 }], ['loc null', { loc: null }], ['snippet a number', { snippet: 7 }], ['findings a text', { findings: 'none' }], ['findings null', { findings: null }]]) {
    const r = send({ ...sealed, ...over }, strong);
    ok(r.code === 0 || r.code === 2 || r.says.length > 0, `GF-26 a commitment with ${n} -> never exit 1 without a finding`, r);
  }
}

// ---- rules.md, SPEC cards: fields that hold only `Field`s (GF-13)
const card = (type, accepted = '- Nothing yet.') => `# SPEC: Held-out Rice Store

## Public ledger fields

| Field | Type | Written by | Why public |
|---|---|---|---|
| \`held\` | \`${type}\` | \`store\` | needed |

## Circuits

| Circuit | Caller | Args | Effect | Asserts |
|---|---|---|---|---|
| \`store\` | anyone | \`id: Bytes<32>\`, \`n: Uint<64>\` | keeps n | none |

## Accepted leaks

${accepted}
`;
const onCard = (...a) => { const r = run(file(card(...a), 'SPEC.md'), ['--format', 'json']); return { code: r.code, f: (r.json?.findings ?? []).filter(f => f.severity !== 'note'), err: r.stderr }; };
const maybe = f => /commitment/.test(f.what) && /transientCommit/.test(`${f.what} ${f.why} ${f.fix}`);
for (const t of ['Map<Bytes<32>, Field>', 'List<Field>', 'Set<Field>', 'Vector<4, Field>']) {
  const r = onCard(t);
  ok(r.code === 1 && r.f.length === 1 && r.f[0].severity === 'leak', `GF-13 ${t} -> one LEAK`, r);
  ok(r.f.length === 1 && maybe(r.f[0]), `rules.md: for ${t} the finding says it can be a commitment (transientCommit gives a Field)`, r.f);
  ok(onCard(t, '- `held` is a sealed amount, made with transientCommit.').code === 0, `rules.md: ${t} sealed and named under Accepted leaks -> exit 0`);
  ok(onCard(t, '- One of the fields is sealed with transientCommit.').code === 1, `rules.md: ${t}, Accepted leaks without the field's name -> still open`);
}
for (const t of ['Map<Bytes<32>, Uint<64>>', 'List<Uint<64>>', 'Set<Uint<64>>', 'Vector<4, Uint<64>>']) {
  const r = onCard(t);
  ok(r.code === 1 && r.f.length === 1 && !maybe(r.f[0]), `GF-13 ${t} -> reported, with no word that it can be a commitment: a Uint can't`, r.f);
}
for (const t of ['Map<Bytes<32>, Bytes<32>>', 'List<Bytes<32>>', 'Set<Bytes<32>>', 'Vector<4, Bytes<32>>']) {
  const r = onCard(t);
  ok(r.code === 0 && r.f.length === 0, `rules.md: ${t} (persistentCommit) isn't reported`, r);
}

// ---- GF-67 (22193b): "A SPEC card's cells are read by place, so a table whose header doesn't fit is refused with exit 2: under
// "Circuits" the first column must be the circuit (circuit, function, method, entry or name) and the third the arguments
// (args, parameters, inputs); under "Public ledger fields" the first must be the field (field, ledger, state, variable or
// name), the second the type and the third who writes it. If the first column doesn't say circuit (or field) itself, no later
// one may use any of its words: `| Name | Circuit | Args |` is refused too. This holds for the first table of the
// section, and for a later one with a column that says one of the circuit or field words above and either three columns or
// more, or an arguments, type or writer column. A later notes table with two columns (`| Circuit | Note |`), or about something else, is read as before."
const CELL = { circuit: '`store`', caller: 'anyone', args: '`id: Bytes<32>`, `n: Uint<64>`', effect: 'keeps n', asserts: 'none', field: '`held`', type: '`Map<Bytes<32>, Uint<64>>`', by: '`store`', why: 'needed' };
const table = cols => [`| ${cols.map(c => c[0]).join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, `| ${cols.map(c => CELL[c[1]]).join(' | ')} |`].join('\n');
const FIELDS = [['Field', 'field'], ['Type', 'type'], ['Written by', 'by'], ['Why public', 'why']];
const CIRCUITS = [['Circuit', 'circuit'], ['Caller', 'caller'], ['Args', 'args'], ['Effect', 'effect'], ['Asserts', 'asserts']];
const cardOf = ({ fields = table(FIELDS), circuits = table(CIRCUITS), accepted = '- Nothing yet.' } = {}) =>
  ['# SPEC: Held-out Rice Store', '## Public ledger fields', fields, '## Circuits', circuits, '## Accepted leaks', accepted, ''].join('\n\n');
const read = c => { const r = run(file(cardOf(c), 'SPEC.md'), ['--format', 'json']); return { code: r.code, open: (r.json?.findings ?? []).filter(f => f.severity !== 'note' && !f.accepted).map(f => f.what), err: r.stderr }; };
const pick = (from, ...names) => names.map(n => from.find(c => c[1] === n));
const word = (from, k, h) => from.map(c => (c[1] === k ? [h, k] : c));
const HELD = r => r.code === 1 && r.open.some(w => /"held"/.test(w));
const OWNED = '| Field | Type | Written by |\n|---|---|---|\n| `owner` | `Bytes<32>` | constructor |';
const CLOSE = '| Circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|\n| `close` | owner | none | ends it | none |';

// ordinary cards are read as before: the amount written to held is found
for (const [n, c] of [
  ['the template\'s columns', {}],
  ['Circuit, Caller, Args and nothing after', { circuits: table(pick(CIRCUITS, 'circuit', 'caller', 'args')) }],
  ['Asserts before Effect', { circuits: table(pick(CIRCUITS, 'circuit', 'caller', 'args', 'asserts', 'effect')) }],
  ['no "Why public" column', { fields: table(pick(FIELDS, 'field', 'type', 'by')) }],
  ['headers in capitals', { fields: table(FIELDS.map(([h, k]) => [h.toUpperCase(), k])), circuits: table(CIRCUITS.map(([h, k]) => [h.toUpperCase(), k])) }],
  ...['Arguments', 'Parameters', 'Inputs', 'Arguments (public)', '**Args**', '`args`'].map(h => [`"${h}" for Args`, { circuits: table(word(CIRCUITS, 'args', h)) }]),
  ...['Set by', 'Writer', 'Who writes it', '**Written by**'].map(h => [`"${h}" for "Written by"`, { fields: table(word(FIELDS, 'by', h)) }]),
  ...['Kind', '*Type*', 'Compact type'].map(h => [`"${h}" for Type`, { fields: table(word(FIELDS, 'type', h)) }]),
  ...['Function', 'Method', 'Entry point', 'Name', '**Circuit**', '`circuit`', 'Circuit (exported)'].map(h => [`"${h}" for Circuit`, { circuits: table(word(CIRCUITS, 'circuit', h)) }]),
  ...['Ledger', 'Ledger field', 'State', 'Variable', 'Name', '**Field**', 'Field (on chain)'].map(h => [`"${h}" for Field`, { fields: table(word(FIELDS, 'field', h)) }]),
  ['"Who can call" for Caller, "Function" for Circuit', { circuits: table(word(word(CIRCUITS, 'caller', 'Who can call'), 'circuit', 'Function')) }],
  ['a later notes table under Circuits', { circuits: `${table(CIRCUITS)}\n\nNotes:\n\n| Circuit | Note |\n|---|---|\n| \`store\` | one call a day |` }],
  ['a later notes table under Public ledger fields', { fields: `${table(FIELDS)}\n\n| Field | Note |\n|---|---|\n| \`held\` | grows |` }],
  ['a later table about something else', { circuits: `${table(CIRCUITS)}\n\n| Step | What | When |\n|---|---|---|\n| one | open | morning |` }],
  // a first column with one of the words but not circuit or field itself, and no later one with a word of that list
  ['| Contract name | Caller | Args |, no Circuit column', { circuits: table([['Contract name', 'circuit'], ['Caller', 'caller'], ['Args', 'args']]) }],
  ['| Function name | Caller | Args |', { circuits: table([['Function name', 'circuit'], ['Caller', 'caller'], ['Args', 'args']]) }],
  ['| Field name | Type | Written by |', { fields: table(pick(word(FIELDS, 'field', 'Field name'), 'field', 'type', 'by')) }],
  ['Function first, "Fields written" for Effect (a word of the other list)', { circuits: table(word(word(CIRCUITS, 'circuit', 'Function'), 'effect', 'Fields written')) }],
  // the first column does say circuit or field, and a later one says such a word too
  ...['Function', 'Method', 'Entry point', 'Name', 'Circuit it calls'].map(h => [`| Circuit | Caller | Args | ${h} |`, { circuits: table(word(pick(CIRCUITS, 'circuit', 'caller', 'args', 'effect'), 'effect', h)) }]),
  ...['Ledger', 'State', 'Variable', 'Name', 'Field it mirrors'].map(h => [`| Field | Type | Written by | ${h} |`, { fields: table(word(FIELDS, 'why', h)) }]),
  ['| Circuit name | Function caller | Args |', { circuits: table([['Circuit name', 'circuit'], ['Function caller', 'caller'], ['Args', 'args']]) }],
  ['| Field name | Type | Written by | State |', { fields: table(word(word(FIELDS, 'field', 'Field name'), 'why', 'State')) }],
  ['a later table | Circuit | Caller | Args | Name |', { circuits: `${CLOSE}\n\n${table(word(pick(CIRCUITS, 'circuit', 'caller', 'args', 'effect'), 'effect', 'Name'))}` }],
  ['Circuit first, "Fields written" for Effect', { circuits: table(word(CIRCUITS, 'effect', 'Fields written')) }],
  ['Circuit first, "State changes" for Effect', { circuits: table(word(CIRCUITS, 'effect', 'State changes')) }],
  ['Field first, "Written by circuit" for "Written by"', { fields: table(word(FIELDS, 'by', 'Written by circuit')) }],
  // later notes tables of two columns
  ...['Function', 'Method', 'Entry point', 'Name'].map(h => [`a later notes table | ${h} | Note | under Circuits`, { circuits: `${table(CIRCUITS)}\n\n| ${h} | Note |\n|---|---|\n| \`store\` | one call a day |` }]),
  ...['Ledger', 'State', 'Variable', 'Name'].map(h => [`a later notes table | ${h} | Note | under Public ledger fields`, { fields: `${table(FIELDS)}\n\n| ${h} | Note |\n|---|---|\n| \`held\` | grows |` }]),
  ['a later table with other words for the circuits, in place', { circuits: `${CLOSE}\n\n${table(word(word(CIRCUITS, 'circuit', 'Method'), 'args', 'Inputs'))}` }],
  ['a later table with other words for the fields, in place', { fields: `${OWNED}\n\n${table(word(word(FIELDS, 'field', 'State variable'), 'type', 'Kind'))}` }],
  ['the circuits split over two tables', { circuits: `${CLOSE}\n\n#### For anyone\n\n${table(CIRCUITS)}` }],
]) {
  const r = read(c);
  ok(HELD(r), `GF-67 ${n}: still read, and held is reported`, r);
}
ok(read({ accepted: '- Every amount in `held` is public.' }).code === 0, 'GF-67 an ordinary card with held accepted -> exit 0');

const C = 'Circuits', F = 'Public ledger fields';
for (const [n, c, section] of [
  ['Args second', { circuits: table(pick(CIRCUITS, 'circuit', 'args', 'caller', 'effect', 'asserts')) }, C],
  ['Args last', { circuits: table(pick(CIRCUITS, 'circuit', 'caller', 'effect', 'asserts', 'args')) }, C],
  ['Args first', { circuits: table(pick(CIRCUITS, 'args', 'circuit', 'caller')) }, C],
  ['Parameters second', { circuits: table(pick(word(CIRCUITS, 'args', 'Parameters'), 'circuit', 'args', 'caller')) }, C],
  ['Inputs fourth', { circuits: table(pick(word(CIRCUITS, 'args', 'Inputs'), 'circuit', 'caller', 'effect', 'args')) }, C],
  ['Caller first, Circuit second, Args third', { circuits: table(pick(CIRCUITS, 'caller', 'circuit', 'args', 'effect')) }, C],
  ['Effect first, Circuit last, Args third', { circuits: table(pick(CIRCUITS, 'effect', 'caller', 'args', 'circuit')) }, C],
  ['no column for the circuit', { circuits: table(word(CIRCUITS, 'circuit', 'Purpose')) }, C],
  ['a later table with Caller first', { circuits: `${CLOSE}\n\n${table(pick(CIRCUITS, 'caller', 'circuit', 'args'))}` }, C],
  ['no column for the arguments', { circuits: table(pick(CIRCUITS, 'circuit', 'caller', 'effect')) }, C],
  ['Circuit and Args only', { circuits: table(pick(CIRCUITS, 'circuit', 'args')) }, C],
  ['one column under Circuits', { circuits: table(pick(CIRCUITS, 'circuit')) }, C],
  ['a later table of three columns without the arguments', { circuits: `${table(CIRCUITS)}\n\n| Circuit | Caller | Note |\n|---|---|---|\n| \`store\` | anyone | one call a day |` }, C],
  ...['Circuit', 'Function', 'Method', 'Entry point', 'Name'].flatMap(h => [
    [`a later table | ${h} | Args | Caller |`, { circuits: `${CLOSE}\n\n${table(pick(word(CIRCUITS, 'circuit', h), 'circuit', 'args', 'caller'))}` }, C],
    [`a later table | ${h} | Args |`, { circuits: `${CLOSE}\n\n${table(pick(word(CIRCUITS, 'circuit', h), 'circuit', 'args'))}` }, C],
  ]),
  // "If the first column doesn't say circuit (or field) itself, no later one may use any of its words"
  ...['Name', 'Method', 'Function', 'Entry point'].map(h => [`| ${h} | Circuit | Args |`, { circuits: table([[h, 'caller'], ['Circuit', 'circuit'], ['Args', 'args']]) }, C]),
  ...['Name', 'Ledger', 'State', 'Variable'].map(h => [`| ${h} | Type | Written by | Field |`, { fields: table([[h, 'why'], ['Type', 'type'], ['Written by', 'by'], ['Field', 'field']]) }, F]),
  ['| Contract name | Circuit name | Args |', { circuits: table([['Contract name', 'caller'], ['Circuit name', 'circuit'], ['Args', 'args']]) }, C],
  ['| Function | Caller name | Args |', { circuits: table([['Function', 'circuit'], ['Caller name', 'caller'], ['Args', 'args']]) }, C],
  ['| Variable | Type | Written by | State before |', { fields: table(word(word(FIELDS, 'field', 'Variable'), 'why', 'State before')) }, F],
  ['a later table | Name | Circuit | Args |', { circuits: `${CLOSE}\n\n${table([['Name', 'caller'], ['Circuit', 'circuit'], ['Args', 'args']])}` }, C],
  ['a later table | Name | Type | Written by | Field |', { fields: `${OWNED}\n\n${table([['Name', 'why'], ['Type', 'type'], ['Written by', 'by'], ['Field', 'field']])}` }, F],
  ...['Circuit', 'Function', 'Method', 'Entry point', 'Name'].map(h => [`| Contract name | ${h} | Args |`, { circuits: table([['Contract name', 'caller'], [h, 'circuit'], ['Args', 'args']]) }, C]),
  ...['Field', 'Ledger', 'State', 'Variable', 'State variable', 'Name'].map(h => [`| Contract name | Type | Written by | ${h} |`, { fields: table([['Contract name', 'why'], ['Type', 'type'], ['Written by', 'by'], [h, 'field']]) }, F]),
  ['| Contract name | **Circuit** | Args |', { circuits: table([['Contract name', 'caller'], ['**Circuit**', 'circuit'], ['Args', 'args']]) }, C],
  ['| Contract name | Caller | Args | Circuit |', { circuits: table([['Contract name', 'why'], ['Caller', 'caller'], ['Args', 'args'], ['Circuit', 'circuit']]) }, C],
  ['a later table | Contract name | Circuit | Args |', { circuits: `${CLOSE}\n\n${table([['Contract name', 'caller'], ['Circuit', 'circuit'], ['Args', 'args']])}` }, C],
  ...['Field', 'Ledger', 'State', 'Variable', 'State variable', 'Name'].flatMap(h => [
    [`a later table | ${h} | Written by | Type |`, { fields: `${OWNED}\n\n${table(pick(word(FIELDS, 'field', h), 'field', 'by', 'type'))}` }, F],
    [`a later table | ${h} | Type |`, { fields: `${OWNED}\n\n${table(pick(word(FIELDS, 'field', h), 'field', 'type'))}` }, F],
  ]),
  ['a later table | Function | Parameters |', { circuits: `${CLOSE}\n\n${table(pick(word(word(CIRCUITS, 'circuit', 'Function'), 'args', 'Parameters'), 'circuit', 'args'))}` }, C],
  ['a later table | Variable | Written by |', { fields: `${OWNED}\n\n${table(pick(word(FIELDS, 'field', 'Variable'), 'field', 'by'))}` }, F],
  ['Type and "Written by" the other way round', { fields: table(pick(FIELDS, 'field', 'by', 'type', 'why')) }, F],
  ['Type fourth', { fields: table(pick(FIELDS, 'field', 'why', 'by', 'type')) }, F],
  ['"Written by" fourth', { fields: table(pick(FIELDS, 'field', 'type', 'why', 'by')) }, F],
  ['Why public first, Field last', { fields: table(pick(FIELDS, 'why', 'type', 'by', 'field')) }, F],
  ['no column for the field', { fields: table(word(FIELDS, 'field', 'Purpose')) }, F],
  ['a later table with Field last', { fields: `| Field | Type | Written by |\n|---|---|---|\n| \`owner\` | \`Bytes<32>\` | constructor |\n\n${table(pick(FIELDS, 'why', 'type', 'by', 'field'))}` }, F],
  ['Field second', { fields: table(pick(FIELDS, 'type', 'field', 'by')) }, F],
  ['no column for the writer', { fields: table(pick(FIELDS, 'field', 'type', 'why')) }, F],
  ['Field and Type only', { fields: table(pick(FIELDS, 'field', 'type')) }, F],
]) {
  const r = read(c);
  ok(r.code === 2 && r.err.includes(section), `GF-67 ${n}: refused with exit 2, naming "${section}"`, r);
}
{
  const r = read({ circuits: table(pick(CIRCUITS, 'circuit', 'args', 'caller')) });
  ok(/SPEC card: the header/.test(r.err) && /under "Circuits" doesn't fit/.test(r.err), 'README Troubleshooting: the refusal reads as the table quotes it', r.err);
  ok(/Circuit.*Caller.*Args/.test(r.err), 'README Troubleshooting: "Use the columns it prints, in that order": it prints Circuit, Caller, Args', r.err);
}
finish('fourteenth-review');
