// covers: GF-39@2edf4d
// Fifteenth review: GF-39 (a948c5) added that rows without outer `|` are read; no check here said otherwise. 435e82 adds that a
// Counter whose "Written by" names no circuit is reported (GF-L19), so "does not name deposit" is now checked as: no GF-L07, which
// would need the circuit, but that GF-L19. 2f7449 adds that an Effect that writes a backticked name without a row is reported: STORE's
// effect no longer names tally, so tally is only mentioned when its own row was read. 2edf4d adds a field "Written by" the constructor alone that an Effect writes, and a public number in a sentence outside the
// tables: no card here has either, so nothing changed. The new parts are tested in fifteenth-review.test.mjs and sixteenth-review.test.mjs.
// Held-out tests: how a SPEC card's sections are read (0.1.1).
// Written from README.md (GF-39, Troubleshooting rows on SPEC cards), SKILL.md step 2 and
// references/rules.md "SPEC cards" only; the checker is run as a black box.
import { run, file, ok, finish } from './_lib.mjs';

// ---- card building blocks (midnight-examples format, as in shield-card.test.mjs)
const FIELD_HEAD = ['| Field | Type | Written by | Why public |', '|---|---|---|---|'];
const CIRC_HEAD = ['| Circuit | Caller | Args | Effect | Asserts |', '|---|---|---|---|---|'];
const fRow = (n, t, w) => `| \`${n}\` | \`${t}\` | ${w} | needed |`;
const cRow = (n, a, e) => `| \`${n}\` | anyone | ${a} | ${e} | — |`;

// Rows that give open findings when read: a Counter written from a number argument
// (rules.md: Counter written by a circuit whose arguments include a number) and separate
// add-like and remove-like circuits (GF-L06).
const TALLY = fRow('tally', 'Counter', '`store` (increment)');
const OWNER = fRow('owner', 'Bytes<32>', 'constructor');
const STORE = cRow('store', '`sacks: Uint<16>`', 'adds the sacks');
const ADD = cRow('addSacks', '`k: Bytes<32>`', 'stores');
const REMOVE = cRow('remove_sacks', '`k: Bytes<32>`', 'removes');
const LABEL = cRow('setLabel', '`label: Bytes<32>`', 'sets a label');

/** A card from raw section bodies (arrays of lines). `tail` goes after Accepted leaks. */
function card({ fields, circuits, accepted = ['- Nothing yet.'], tail = [], head = [] }) {
  return [
    '# SPEC — Held-out Rice Store', '', '## Purpose', '', 'Farmers store rice with a co-op.', '',
    ...head,
    '## Public ledger fields', '', ...fields, '',
    '## Circuits', '', ...circuits, '',
    '## Accepted leaks', '', ...accepted, '',
    ...tail,
  ].join('\n');
}
const flatFields = rows => [...FIELD_HEAD, ...rows];
const flatCircuits = rows => [...CIRC_HEAD, ...rows];

const runCard = (c, args = ['--format', 'json']) => {
  const r = run(file(c, 'SPEC.md'), args);
  const f = r.json?.findings ?? [];
  return { ...r, findings: f, open: f.filter(x => x.severity !== 'note' && !x.accepted) };
};
const codes = r => r.findings.map(f => f.code);
// What a finding says, without anything that could depend on where it sits in the file.
const shape = r => r.findings
  .map(f => JSON.stringify({ code: f.code, variant: f.variant ?? null, severity: f.severity, accepted: !!f.accepted, fields: [...(f.fields ?? [])].sort(), what: f.what }))
  .sort();
const same = (a, b) => JSON.stringify(shape(a)) === JSON.stringify(shape(b));
// tally's writer isn't a circuit of the card: nothing is said from deposit's arguments (GF-L07), and the writer itself is the finding
const noWriter = r => r.code === 1 && !codes(r).includes('GF-L07') && r.open.length === 1 && r.open[0].code === 'GF-L19' && r.open[0].severity === 'limit' && /tally/.test(r.open[0].what) && /Written by/.test(r.open[0].what);
const brief = r => ({ code: r.code, codes: codes(r), stderr: r.stderr.slice(0, 300) });
const mentionsTally = r => r.findings.some(f => f.severity !== 'note' && ((f.fields ?? []).includes('tally') || /\btally\b/.test(`${f.what} ${f.why}`)));

// ---- the flat reference card: open findings on `tally` and GF-L06
const FLAT = card({ fields: flatFields([TALLY, OWNER]), circuits: flatCircuits([STORE, ADD, REMOVE]) });
const flat = runCard(FLAT);
ok(flat.code === 1 && mentionsTally(flat) && codes(flat).includes('GF-L06'),
  'baseline: the flat card reports tally and GF-L06, exit 1', brief(flat));

// ---- 1. sub-headings under Circuits, each with its own table
{
  const c = card({
    fields: flatFields([TALLY, OWNER]),
    circuits: ['### Farmers', '', ...flatCircuits([STORE, ADD]), '', '#### Owner only', '', ...flatCircuits([REMOVE])],
  });
  const r = runCard(c);
  ok(r.code === 1, 'GF-39 Circuits with ### and #### sub-tables -> exit 1, like the flat card', brief(r));
  ok(same(r, flat), 'GF-39 Circuits with ### and #### sub-tables -> same findings as flat', { sub: shape(r), flat: shape(flat) });
}
{
  // the section's own table first, then a sub-heading table
  const c = card({
    fields: flatFields([TALLY, OWNER]),
    circuits: [...flatCircuits([STORE]), '', '### Owner only', '', ...flatCircuits([ADD, REMOVE])],
  });
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 Circuits table then a ### Owner only table -> same findings as flat, exit 1', { code: r.code, sub: shape(r), flat: shape(flat) });
}
{
  // two tables with no heading between them: "every table in it is read"
  const c = card({
    fields: flatFields([TALLY, OWNER]),
    circuits: [...flatCircuits([STORE]), '', 'The owner also has:', '', ...flatCircuits([ADD, REMOVE])],
  });
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 two tables in Circuits, no sub-heading -> same findings as flat', { code: r.code, sub: shape(r), flat: shape(flat) });
}
{
  // rules.md: "a deeper heading inside one of those three sections stays in it" (level 5 is deeper)
  const c = card({
    fields: flatFields([TALLY, OWNER]),
    circuits: ['### Farmers', '', ...flatCircuits([STORE]), '', '##### Rarely used', '', ...flatCircuits([ADD, REMOVE])],
  });
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 a ##### sub-heading under Circuits stays in it', { code: r.code, sub: shape(r), flat: shape(flat) });
}

// ---- 2. sub-headings under Public ledger fields and Accepted leaks
{
  const c = card({
    fields: ['### Totals', '', ...flatFields([TALLY]), '', '### Keys', '', ...flatFields([OWNER])],
    circuits: flatCircuits([STORE, ADD, REMOVE]),
  });
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 Public ledger fields with ### sub-tables -> same findings as flat, exit 1', { code: r.code, sub: shape(r), flat: shape(flat) });
}
{
  const c = card({
    fields: ['#### Counters', '', ...flatFields([TALLY])],
    circuits: ['### Farmers', '', ...flatCircuits([STORE])],
  });
  const r = runCard(c);
  ok(r.code === 1 && mentionsTally(r), 'GF-39 tally under a #### fields sub-heading, its writer under a ### circuits sub-heading -> reported, exit 1', brief(r));
}
const TALLY_ONLY = { fields: flatFields([TALLY]), circuits: flatCircuits([STORE]) };
{
  const r0 = runCard(card({ ...TALLY_ONLY, accepted: ['- Nothing yet.'] }));
  const r = runCard(card({ ...TALLY_ONLY, accepted: ['### Deposits', '', '- Every deposit on `tally` is public.'] }));
  ok(r0.code === 1, 'baseline: tally not named in Accepted leaks -> exit 1', brief(r0));
  ok(r.code === 0 && r.open.length === 0, 'GF-39 tally accepted under an Accepted leaks ### sub-heading -> accepted, exit 0', brief(r));
}
{
  const c = card({
    fields: flatFields([TALLY, OWNER]), circuits: flatCircuits([STORE, ADD, REMOVE]),
    accepted: ['Our co-op accepts:', '', '### Amounts', '', '- Every deposit on `tally` is public.', '', '#### Direction', '', '- Whether a farmer calls `addSacks` or `remove_sacks` is public.'],
  });
  const r = runCard(c);
  ok(r.code === 0 && r.open.length === 0, 'GF-39 acceptances spread over ### and #### sub-headings -> all accepted, exit 0', brief(r));
  const s = runCard(c, ['--format', 'spec']);
  ok(s.code === 0 && /### Accepted leaks/.test(s.stdout), '(GF-11) that card with --format spec -> exit 0 and an Accepted leaks section', { code: s.code, out: s.stdout.slice(0, 300) });
}

// ---- 3. a repeated heading: exit 2, nothing on stdout, the message names the section
const refused = (label, c, name) => {
  for (const args of [[], ['--format', 'json'], ['--format', 'spec']]) {
    const r = run(file(c, 'SPEC.md'), args);
    const how = args.join(' ') || 'text';
    ok(r.code === 2, `GF-39 ${label} (${how}) -> exit 2`, { code: r.code, stderr: r.stderr.slice(0, 300), stdout: r.stdout.slice(0, 300) });
    ok(r.stdout === '', `GF-39 ${label} (${how}) -> nothing on stdout (no "nothing found" report)`, r.stdout.slice(0, 300));
    for (const n of [name].flat()) ok(r.stderr.includes(n), `GF-39 ${label} (${how}) -> the message names "${n}"`, r.stderr.slice(0, 300));
  }
};
refused('a second "## Circuits"',
  card({ ...TALLY_ONLY, tail: ['## Circuits', '', ...flatCircuits([LABEL]), ''] }), 'Circuits');
refused('"### Circuits" under "## Appendix"',
  card({ ...TALLY_ONLY, tail: ['## Appendix', '', '### Circuits', '', ...flatCircuits([LABEL]), ''] }), 'Circuits');
refused('"## Circuits (owner)" as well as "## Circuits"',
  card({ ...TALLY_ONLY, tail: ['## Circuits (owner)', '', ...flatCircuits([LABEL]), ''] }), 'Circuits');
refused('a second "## Public ledger fields"',
  card({ ...TALLY_ONLY, tail: ['## Public ledger fields', '', ...flatFields([OWNER]), ''] }), 'Public ledger fields');
refused('a second "Public ledger fields" before the first',
  card({ ...TALLY_ONLY, head: ['### Public ledger fields (draft)', '', ...flatFields([OWNER]), ''] }), 'Public ledger fields');
refused('a second "## Accepted leaks"',
  card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['## Accepted leaks', '', '- Nothing else.', ''] }), 'Accepted leaks');
{
  // the first copy alone, with the second one's tally acceptance: refused, not read as accepted
  const c = card({ ...TALLY_ONLY, accepted: ['- Nothing yet.'], tail: ['## Accepted leaks', '', '- Every deposit on `tally` is public.', ''] });
  const r = runCard(c);
  ok(r.code === 2, 'GF-39 a second Accepted leaks that would accept tally -> exit 2, not 0', brief(r));
}

// ---- 4. empty tables
refused('Circuits table with a header only', card({ fields: flatFields([OWNER]), circuits: flatCircuits([]) }), 'Circuits');
refused('Circuits saying "None."', card({ fields: flatFields([OWNER]), circuits: ['None.'] }), 'Circuits');
refused('Circuits with two header-only tables under sub-headings',
  card({ fields: flatFields([OWNER]), circuits: ['### Farmers', '', ...flatCircuits([]), '', '### Owner only', '', ...flatCircuits([])] }), 'Circuits');
refused('Public ledger fields table with a header only', card({ fields: flatFields([]), circuits: flatCircuits([STORE, ADD, REMOVE]) }), 'Public ledger fields');
refused('Public ledger fields with no table and no "None."',
  card({ fields: ['The contract keeps a count of sacks.'], circuits: flatCircuits([STORE, ADD, REMOVE]) }), 'Public ledger fields');
{
  const r = runCard(card({ fields: ['None.'], circuits: flatCircuits([ADD, REMOVE]) }));
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 Public ledger fields "None." -> read normally: GF-L06 found, exit 1', brief(r));
}
{
  const r = runCard(card({ fields: ['None.'], circuits: flatCircuits([LABEL]) }));
  ok(r.code === 0 && r.open.length === 0, 'GF-39 Public ledger fields "None." and a harmless circuit -> exit 0', brief(r));
}
// A later block's first row with a rule row under it: under GF-39 text 5031f7 it is a header only
// when "it repeats the first table's header (case aside)"; "a second table whose header words
// differ from the first's has its header read as one more row". The header `| deposit | … |`
// read as a row names a circuit `deposit`, which pairs with `withdraw` for GF-L06.
// (fifth pass: the checks below that used a differing `| deposit |` header expected "not a row"
// under 632ca6/285de2; now each is checked both ways: differing words -> a row, GF-L06;
// the first table's header repeated in other case -> not a row, no GF-L06.)
// (GF-67, 17237f: a header's first cell must say circuit, so it says so in a note in brackets, which is dropped when the
// cell is read as a row's: the name is still `deposit`.)
const DEP_HEAD = '| deposit (circuit) | Caller | Args | Effect | Asserts |';
const DEP_REPEAT = '| DEPOSIT (Circuit) | caller | ARGS | effect | asserts |';
const WITHDRAW = cRow('withdraw', '`k: Bytes<32>`', 'pays out');
function laterHeader(label, sep, rule) {
  const differ = runCard(card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([WITHDRAW]), ...sep, DEP_HEAD, rule, LABEL] }));
  ok(differ.code === 1 && codes(differ).includes('GF-L06'),
    `GF-39 ${label}: a header whose words differ from the first table's is read as a row (GF-L06)`, brief(differ));
  const repeat = runCard(card({ fields: flatFields([OWNER]), circuits: [DEP_HEAD, '|---|---|---|---|---|', WITHDRAW, ...sep, DEP_REPEAT, rule, LABEL] }));
  ok(repeat.code === 0 && !codes(repeat).includes('GF-L06'),
    `GF-39 ${label}: a header repeating the first table's (case aside) is not a row (no GF-L06)`, brief(repeat));
}
// changed check 1 of 5 (was: "the header row of a second table is not read as a row")
laterHeader('second table under ### Owner only, |---| rule', ['', '### Owner only', ''], '|---|---|---|---|---|');
{
  // (fourth pass, GF-39 text 285de2: changed. This row names `tally` in backticks and doesn't repeat
  // the first table's header, so it is "a data row with |---| under it" and "still read".
  // Under 632ca6 it was a header and not read. Under 5031f7 it is still read, now because it
  // doesn't repeat the first table's header; there is no backtick test any more.)
  const c = card({
    fields: [...flatFields([OWNER]), '', '### More', '', '| `tally` | `Counter` | `store` | needed |', '|---|---|---|---|', fRow('label', 'Bytes<32>', '`setLabel`')],
    circuits: flatCircuits([STORE]),
  });
  const r = runCard(c);
  ok(r.code === 1 && mentionsTally(r), 'GF-39 a backticked row with a rule row under it, after a sub-heading, is read as a field (tally reported)', brief(r));
}

// ---- 5. HTML comments are skipped
{
  const c = card({ fields: flatFields([OWNER]), circuits: flatCircuits([ADD, `<!-- ${REMOVE} -->`]) });
  const r = runCard(c);
  ok(r.code === 0 && !codes(r).includes('GF-L06'), 'GF-39 a circuit row inside a one-line <!-- --> is not read', brief(r));
}
{
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([ADD]), '<!--', REMOVE, '-->'] });
  const r = runCard(c);
  ok(r.code === 0 && !codes(r).includes('GF-L06'), 'GF-39 a circuit row inside a multi-line comment is not read', brief(r));
}
{
  const c = card({ fields: [...FIELD_HEAD, OWNER, '<!--', TALLY, '-->'], circuits: flatCircuits([STORE]) });
  const r = runCard(c);
  ok(r.code === 0 && !mentionsTally(r), 'GF-39 a field row inside a comment is not read', brief(r));
}
refused('Circuits whose only row is inside a comment',
  card({ fields: flatFields([OWNER]), circuits: [...CIRC_HEAD, `<!-- ${ADD} -->`] }), 'Circuits');
{
  // a heading inside a comment is not a second heading
  const c = card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['<!--', '## Circuits', '', ...flatCircuits([LABEL]), '-->', ''] });
  const r = runCard(c);
  ok(r.code === 0, 'GF-39 "## Circuits" inside a comment is not a second heading -> exit 0', brief(r));
}
{
  const c = card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['<!-- ## Accepted leaks -->', ''] });
  const r = runCard(c);
  ok(r.code === 0, 'GF-39 "<!-- ## Accepted leaks -->" is not a second heading -> exit 0', brief(r));
}
{
  // a comment holding a level-2 heading inside Circuits does not end the section
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([LABEL]), '', '<!--', '## Notes', '-->', '', ...flatCircuits([ADD, REMOVE])] });
  const r = runCard(c);
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 a commented "## Notes" does not end Circuits: GF-L06 still found', brief(r));
}
{
  // an acceptance inside a comment does not count
  const c = card({ ...TALLY_ONLY, accepted: ['<!-- - Every deposit on `tally` is public. -->', '- Nothing yet.'] });
  const r = runCard(c);
  ok(r.code === 1 && r.open.length > 0, 'GF-39 tally named only inside a comment in Accepted leaks -> not accepted, exit 1', brief(r));
}

// ---- 6. a card that really is clean, with sub-headings; and an unfilled template
{
  const c = card({
    fields: ['### Votes', '', ...flatFields([fRow('ballots', 'Counter', '`vote` (increment by 1)')]), '', '### Keys', '', ...flatFields([OWNER])],
    circuits: ['### Voters', '', ...flatCircuits([cRow('vote', '`choice: Bytes<32>`', 'adds 1 to `ballots`')]), '', '#### Owner only', '', ...flatCircuits([cRow('closePoll', '—', 'ends the poll')])],
    accepted: ['### Timing', '', '- When votes land is public.'],
  });
  const r = runCard(c);
  ok(r.code === 0, 'GF-39 a clean card with sub-headings -> exit 0', brief(r));
  ok(r.findings.every(f => f.severity === 'note'), 'GF-39 that clean card has notes only', r.findings);
}
const TEMPLATE = [
  '# SPEC — <Contract name>', '',
  '<!-- Fill in every section. Delete these comments when done. -->', '',
  '## Purpose', '', '<!-- One paragraph: what the contract is for. -->', '',
  '## Public ledger fields', '', '<!-- One row per exported ledger field. -->', '', ...FIELD_HEAD, '',
  '## Circuits', '', '<!-- One row per exported circuit. -->', '',
  '### Anyone', '', ...CIRC_HEAD, '', '### Owner only', '', ...CIRC_HEAD, '',
  '## Accepted leaks', '', '<!-- What a chain reader can learn, and why that is fine. -->', '',
].join('\n');
refused('the unfilled card template', TEMPLATE, 'Circuits');
{
  const r = runCard(TEMPLATE);
  ok(r.code !== 0, 'GF-39 the unfilled template never exits 0', brief(r));
}

// ---- 7. other things a careless reader gets wrong
{
  // a later level-2 heading ends the section: a table under "## Notes" is not Circuits
  const c = card({ fields: flatFields([OWNER]), circuits: flatCircuits([LABEL]), tail: ['## Notes', '', ...flatCircuits([ADD, REMOVE]), ''] });
  const r = runCard(c);
  ok(r.code === 0 && !codes(r).includes('GF-L06'), 'GF-39 a table under a later "## Notes" is not read as circuits', brief(r));
}
{
  // ... and text under a later "## Notes" is not part of Accepted leaks
  const c = card({ ...TALLY_ONLY, accepted: ['- Nothing yet.'], tail: ['## Notes', '', '- Every deposit on `tally` is public.', ''] });
  const r = runCard(c);
  ok(r.code === 1, 'GF-39 tally named only under a later "## Notes" -> not accepted, exit 1', brief(r));
}
{
  // a "### Notes" sub-heading under Accepted leaks stays in it (it is deeper)
  const c = card({ ...TALLY_ONLY, accepted: ['- Nothing yet.', '', '### Notes', '', '- Every deposit on `tally` is public.'] });
  const r = runCard(c);
  ok(r.code === 0, 'GF-39 tally accepted under "### Notes" inside Accepted leaks -> exit 0', brief(r));
}
{
  // CRLF line ends. (third pass: rules.md now says "Line ends may be LF or CRLF", so these are
  // strengthened from "never exit 0" to "reads the same as LF".)
  const crlf = s => s.split('\n').join('\r\n');
  const sub = card({ fields: flatFields([TALLY, OWNER]), circuits: ['### Farmers', '', ...flatCircuits([STORE, ADD]), '', '#### Owner only', '', ...flatCircuits([REMOVE])] });
  const r = runCard(crlf(sub));
  ok(r.code === 1 && same(r, flat), 'GF-39 a CRLF card with sub-headings -> same findings and exit as the LF flat card', { code: r.code, got: shape(r), flat: shape(flat) });
  const okCard = card({ ...TALLY_ONLY, accepted: ['### Deposits', '', '- Every deposit on `tally` is public.'] });
  const rc = runCard(crlf(okCard));
  ok(rc.code === 0, 'GF-39 a CRLF card with everything accepted under a sub-heading -> exit 0, like LF', brief(rc));
}
refused('a CRLF card with a second Circuits heading',
  card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['## Circuits', '', ...flatCircuits([LABEL]), ''] }).split('\n').join('\r\n'), 'Circuits');
refused('the unfilled template with CRLF', TEMPLATE.split('\n').join('\r\n'), 'Circuits');

// ==== second pass: from the revised GF-39 (f5cb8a) and rules.md "SPEC cards" text ====

// ---- 8. a table split by a blank line or a comment is read whole
// rules.md: "a row is a header only when a rule row (`|---|`, one dash or more) comes right after it"
{
  const c = card({ fields: flatFields([TALLY, OWNER]), circuits: [...flatCircuits([STORE]), '', ADD, REMOVE] });
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 a Circuits table split by a blank line is read whole -> same findings as flat', { code: r.code, got: shape(r), flat: shape(flat) });
}
{
  // after the blank line there is a single row: it is a row, not the header of a new table
  const c = card({ fields: flatFields([TALLY, OWNER]), circuits: [...flatCircuits([STORE, ADD]), '', REMOVE] });
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 one row left after a blank line is still a row (GF-L06 found)', { code: r.code, got: shape(r), flat: shape(flat) });
}
{
  const c = card({ fields: flatFields([TALLY, OWNER]), circuits: [...flatCircuits([STORE]), '<!-- owner only below -->', ADD, REMOVE] });
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 a Circuits table split by a one-line comment is read whole', { code: r.code, got: shape(r), flat: shape(flat) });
}
{
  const c = card({ fields: flatFields([TALLY, OWNER]), circuits: [...flatCircuits([STORE, ADD]), '<!--', 'Owner only:', '-->', REMOVE] });
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 a Circuits table split by a multi-line comment is read whole', { code: r.code, got: shape(r), flat: shape(flat) });
}
{
  const c = card({ fields: [...flatFields([OWNER]), '', TALLY], circuits: flatCircuits([STORE]) });
  const r = runCard(c);
  ok(r.code === 1 && mentionsTally(r), 'GF-39 a fields table split by a blank line is read whole (tally reported)', brief(r));
}
{
  // one-dash rule rows mark the header
  const c = card({
    fields: ['| Field | Type | Written by | Why public |', '|-|-|-|-|', TALLY, OWNER],
    circuits: ['| Circuit | Caller | Args | Effect | Asserts |', '|-|-|-|-|-|', STORE, ADD, REMOVE],
  });
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 tables with one-dash rule rows -> same findings as flat', { code: r.code, got: shape(r), flat: shape(flat) });
}
// changed check 2 of 5 (was: "a header above a one-dash rule row is not a row")
laterHeader('second table after a blank line, |-| rule', [''], '|-|-|-|-|-|');
// (third pass, GF-39 text 632ca6: changed. Under f5cb8a a Circuits table with no header and no
// rule row was read row by row; now "the section's first table must have one [a header], or
// start with its rule row, else the card is refused".)
refused('Circuits whose first table has no header and no rule row',
  card({ fields: flatFields([OWNER]), circuits: [ADD, REMOVE] }), ['Circuits', 'rule row']);

// ---- 9. sub-groups must be deeper than the section's own heading
const level3 = (circuitsBody) => [
  '# SPEC — Held-out Rice Store', '', '## Purpose', '', 'Farmers store rice.', '',
  '## Design', '',
  '### Public ledger fields', '', ...flatFields([OWNER]), '',
  '### Circuits', '', ...circuitsBody, '',
  '### Accepted leaks', '', '- Nothing yet.', '',
].join('\n');
{
  const r = runCard(level3([...flatCircuits([LABEL]), '', '#### Owner only', '', ...flatCircuits([ADD, REMOVE])]));
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 #### Owner only under ### Circuits stays in Circuits (GF-L06 found)', brief(r));
}
{
  // the sibling "### Owner only" starts a new section, so its rows aren't circuits
  const c = level3([...flatCircuits([LABEL])]).replace('### Accepted leaks', ['### Owner only', '', ...flatCircuits([ADD, REMOVE]), '', '### Accepted leaks'].join('\n'));
  const r = runCard(c);
  ok(r.code === 0 && !codes(r).includes('GF-L06'), 'GF-39 ### Owner only next to ### Circuits starts a new section (no GF-L06)', brief(r));
}

// ---- 10. a deeper heading stays in its section whatever it says
{
  const c = card({ fields: flatFields([TALLY, OWNER]), circuits: [...flatCircuits([STORE]), '', '### Circuits (owner only)', '', ...flatCircuits([ADD, REMOVE])] });
  const r = runCard(c);
  ok(r.code === 1 && same(r, flat), 'GF-39 ### Circuits (owner only) under ## Circuits is part of it, not a second one', { code: r.code, stderr: r.stderr.slice(0, 200), got: shape(r), flat: shape(flat) });
}

// ---- 11. one of the three nested inside another is refused
refused('"### Public ledger fields" under "## Circuits"',
  card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([LABEL]), '', '### Public ledger fields', '', ...flatFields([TALLY])] }), ['Public ledger fields', 'Circuits']);
refused('"### Circuits that write it" under "## Public ledger fields"',
  card({ fields: [...flatFields([OWNER]), '', '### Circuits that write it', '', '- `setLabel`'], circuits: flatCircuits([LABEL]) }), ['Circuits', 'Public ledger fields']);
refused('"### Accepted leaks" under "## Circuits"',
  card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([LABEL]), '', '### Accepted leaks', '', '- Nothing.'], accepted: ['- Nothing yet.'] }), ['Accepted leaks', 'Circuits']);
refused('"#### Circuits" under "## Accepted leaks"',
  card({ fields: flatFields([OWNER]), circuits: flatCircuits([LABEL]), accepted: ['- Nothing yet.', '', '#### Circuits', '', ...flatCircuits([ADD])] }), ['Circuits', 'Accepted leaks']);

// ---- 12. everything under a sub-heading of Accepted leaks counts as accepted
{
  const c = card({ ...TALLY_ONLY, accepted: ['- Nothing yet.', '', '### Not accepted yet', '', '- `tally` shows every deposit.'] });
  const r = runCard(c);
  ok(r.code === 0 && r.open.length === 0, 'GF-39 tally named under "### Not accepted yet" in Accepted leaks still counts as accepted', brief(r));
}

// ---- 13. headings matched without regard to case
{
  const c = FLAT.replace('## Public ledger fields', '## PUBLIC LEDGER FIELDS').replace('## Circuits', '## circuits').replace('## Accepted leaks', '## accepted LEAKS');
  const r = runCard(c);
  ok(same(r, flat) && r.code === 1, 'GF-39 headings in other case are read as the three sections', { code: r.code, stderr: r.stderr.slice(0, 200), got: shape(r), flat: shape(flat) });
}
{
  const c = card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'] }).replace('## Accepted leaks', '## ACCEPTED LEAKS');
  const r = runCard(c);
  ok(r.code === 0, 'GF-39 an "ACCEPTED LEAKS" heading accepts as usual -> exit 0', brief(r));
}
refused('"## circuits" after "## Circuits"',
  card({ ...TALLY_ONLY, tail: ['## circuits', '', ...flatCircuits([LABEL]), ''] }), 'Circuits');
refused('"### PUBLIC LEDGER FIELDS" under "## Appendix"',
  card({ ...TALLY_ONLY, tail: ['## Appendix', '', '### PUBLIC LEDGER FIELDS', '', ...flatFields([OWNER]), ''] }), 'Public ledger fields');

// ---- 14. "None." may also be written "None" in any case
for (const none of ['None', 'none.', 'NONE', 'none']) {
  const r = runCard(card({ fields: [none], circuits: flatCircuits([ADD, REMOVE]) }));
  ok(r.code === 1 && codes(r).includes('GF-L06'), `GF-39 Public ledger fields "${none}" -> read normally (GF-L06, exit 1)`, brief(r));
}
refused('Circuits saying "none"', card({ fields: flatFields([OWNER]), circuits: ['none'] }), 'Circuits');

// ---- 15. code fences are not treated specially
{
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([LABEL]), '', '```', ADD, REMOVE, '```'] });
  const r = runCard(c);
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 circuit rows inside a code fence are read (GF-L06 found)', brief(r));
}
refused('"## Circuits" inside a code fence after the real one',
  card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['```markdown', '## Circuits', '', ...flatCircuits([LABEL]), '```', ''] }), 'Circuits');

// ==== third pass: GF-39 text 632ca6 and rules.md "SPEC cards" (header and rule rows) ====

// ---- 16. the section's first table needs its header and rule row
refused('Circuits header, a blank line, then the rule row',
  card({ fields: flatFields([OWNER]), circuits: [CIRC_HEAD[0], '', CIRC_HEAD[1], STORE, ADD, REMOVE] }), ['Circuits', 'rule row']);
refused('Public ledger fields whose first table has no header and no rule row',
  card({ fields: [TALLY, OWNER], circuits: flatCircuits([STORE]) }), ['Public ledger fields', 'rule row']);
refused('Public ledger fields header, a blank line, then the rule row',
  card({ fields: [FIELD_HEAD[0], '', FIELD_HEAD[1], TALLY], circuits: flatCircuits([STORE]) }), ['Public ledger fields', 'rule row']);
refused('Circuits under a ### sub-heading whose first table has no rule row',
  card({ fields: flatFields([OWNER]), circuits: ['### Farmers', '', ADD, REMOVE] }), ['Circuits', 'rule row']);
{
  // "... or start with its rule row": no header, rule row first, then the rows
  const c = card({ fields: [FIELD_HEAD[1], TALLY, OWNER], circuits: [CIRC_HEAD[1], STORE, ADD, REMOVE] });
  const r = runCard(c);
  ok(r.code === 1 && same(r, flat), 'GF-39 first tables that start with their rule row -> read, same findings as flat', { code: r.code, stderr: r.stderr.slice(0, 200), got: shape(r), flat: shape(flat) });
}
{
  // only the first table needs a header: a later headerless table after a blank line is more rows
  const c = card({ fields: flatFields([TALLY, OWNER]), circuits: [...flatCircuits([STORE]), '', 'The owner also has:', '', ADD, REMOVE] });
  const r = runCard(c);
  ok(r.code === 1 && same(r, flat), 'GF-39 rows after text, with no header of their own, are still read', { code: r.code, got: shape(r), flat: shape(flat) });
}

// ---- 17. rule rows: dashes, one or more a cell, with or without colons; rows of "-"
{
  const c = card({
    fields: ['| Field | Type | Written by | Why public |', '|:-|:---:|-:|---|', TALLY, OWNER],
    circuits: ['| Circuit | Caller | Args | Effect | Asserts |', '|:---|:-:|---:|-|:-|', STORE, ADD, REMOVE],
  });
  const r = runCard(c);
  ok(r.code === 1 && same(r, flat), 'GF-39 rule rows with alignment colons mark the header -> same findings as flat', { code: r.code, stderr: r.stderr.slice(0, 200), got: shape(r), flat: shape(flat) });
}
{
  const c = card({
    fields: ['| Field | Type | Written by | Why public |', '| - | - | - | - |', TALLY, OWNER],
    circuits: ['| Circuit | Caller | Args | Effect | Asserts |', '| - | - | - | - | - |', STORE, ADD, REMOVE],
  });
  const r = runCard(c);
  ok(r.code === 1 && same(r, flat), 'GF-39 rows of "-" are rule rows -> header recognised, same findings as flat', { code: r.code, stderr: r.stderr.slice(0, 200), got: shape(r), flat: shape(flat) });
}
// changed check 3 of 5 (was: "a header above a colon rule row is not a row")
laterHeader('second table after a blank line, colon rule', [''], '|:-|:-:|-:|:-|-|');
// changed check 4 of 5 (was: "header + rule after a comment line start a new table (header not a row)")
laterHeader('second table after a comment line, |---| rule', ['<!-- owner only -->'], '|---|---|---|---|---|');

// ---- 18. rule rows and all-empty rows are never items
refused('Circuits with only an all-empty row under its header',
  card({ fields: flatFields([OWNER]), circuits: [...CIRC_HEAD, '|  |  |  |  |  |'] }), 'Circuits');
refused('Circuits with only a second rule row under its header',
  card({ fields: flatFields([OWNER]), circuits: [...CIRC_HEAD, '|---|---|---|---|---|'] }), 'Circuits');
refused('Circuits with only a row of "-" under its header',
  card({ fields: flatFields([OWNER]), circuits: [...CIRC_HEAD, '| - | - | - | - | - |'] }), 'Circuits');
refused('Public ledger fields with only an all-empty row (no "None.")',
  card({ fields: [...FIELD_HEAD, '|  |  |  |  |'], circuits: flatCircuits([STORE]) }), 'Public ledger fields');
{
  // empty and rule rows between real rows change nothing
  const c = card({ fields: [...FIELD_HEAD, TALLY, '|  |  |  |  |', OWNER], circuits: [...CIRC_HEAD, STORE, '|---|---|---|---|---|', ADD, '|  |  |  |  |  |', REMOVE] });
  const r = runCard(c);
  ok(r.code === 1 && same(r, flat), 'GF-39 empty and rule rows among the rows are skipped -> same findings as flat', { code: r.code, got: shape(r), flat: shape(flat) });
}

// ---- 19. an unclosed <!-- hides nothing
{
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([ADD]), '<!-- draft, never closed', REMOVE] });
  const r = runCard(c);
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 a row after an unclosed <!-- is read (GF-L06 found)', brief(r));
}
refused('a second "## Circuits" after an unclosed <!--',
  card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['<!-- old draft below', '', '## Circuits', '', ...flatCircuits([LABEL]), ''] }), 'Circuits');

// ---- 20. "Test-only contracts" advice (Troubleshooting)
refused('"### Circuits" under "## Test-only contracts"',
  card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['## Test-only contracts', '', '### Circuits', '', ...flatCircuits([ADD, REMOVE]), ''] }), 'Circuits');
{
  const c = card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['## Test-only contracts', '', '### demo-token', '', ...flatCircuits([ADD, REMOVE]), ''] });
  const r = runCard(c);
  ok(r.code === 0 && !codes(r).includes('GF-L06'), 'GF-39 "### demo-token" under "## Test-only contracts" is fine, and its table is not Circuits', brief(r));
}

// ==== fourth pass: GF-39 text 285de2 (which later rows are headers; fences; heading whitespace) ====

// ---- 21. rows after a sub-heading are more rows
{
  const c = card({ fields: flatFields([TALLY, OWNER]), circuits: [...flatCircuits([STORE]), '', '### Owner only', '', ADD, REMOVE] });
  const r = runCard(c);
  ok(r.code === 1 && same(r, flat), 'GF-39 rows under a sub-heading with no header of their own are read', { code: r.code, got: shape(r), flat: shape(flat) });
}
{
  const c = card({ fields: [...flatFields([OWNER]), '#### Counters', TALLY], circuits: flatCircuits([STORE]) });
  const r = runCard(c);
  ok(r.code === 1 && mentionsTally(r), 'GF-39 a field row right under a #### sub-heading is read', brief(r));
}

// ---- 22. a later first row is a header only with a rule row under it AND (it repeats the
// first table's header, case aside, OR names nothing in backticks)
{
  // the first table's header names `tally` (a header by position); a later table repeats it. GF-67 (17237f) refuses a
  // header whose first three columns don't say field, type and written by, so those words stand beside the names here
  const H = '| Field `tally` | Type `Counter` | Written by `store` | Why public |';
  const lab = fRow('label', 'Bytes<32>', '`setLabel`');
  for (const [label, rep] of [['exactly', H], ['in other case', '| FIELD `TALLY` | TYPE `counter` | written BY `STORE` | WHY PUBLIC |']]) {
    const c = card({ fields: [H, '|---|---|---|---|', OWNER, '', '### More', '', rep, '|---|---|---|---|', lab], circuits: flatCircuits([STORE]) });
    const r = runCard(c);
    ok(r.code === 0 && !mentionsTally(r), `GF-39 a later header that repeats the first table's header ${label} is not a row`, brief(r));
  }
}
{
  // the same backticked row WITHOUT a rule row under it is a data row
  const c = card({ fields: [...flatFields([OWNER]), '', '### More', '', TALLY, fRow('label', 'Bytes<32>', '`setLabel`')], circuits: flatCircuits([STORE]) });
  const r = runCard(c);
  ok(r.code === 1 && mentionsTally(r), 'GF-39 a backticked row after a sub-heading with no rule row under it is read', brief(r));
}
for (const rule of ['|---|---|---|---|---|', '| - | - | - | - | - |', '|:-|:-:|-:|-|-|']) {
  // a data row with a rule row under it is still read when it names its circuit in backticks
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([ADD]), '', REMOVE, rule, LABEL] });
  const r = runCard(c);
  ok(r.code === 1 && codes(r).includes('GF-L06'), `GF-39 a backticked circuit row with "${rule}" under it, after a blank line, is read (GF-L06)`, brief(r));
}
{
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([ADD]), '<!-- owner only -->', REMOVE, '|---|---|---|---|---|', LABEL] });
  const r = runCard(c);
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 the same after a comment line is read (GF-L06)', brief(r));
}
{
  // changed check 5 of 5 (was: "a backtick-free row with a rule row under it after a sub-heading is
  // a header (no GF-L06)"). Under 285de2 "names nothing in backticks" made it a header; under
  // 5031f7 there is no backtick test, and it doesn't repeat the first table's header, so it is a row.
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([ADD]), '', '### Owner only', '', '| remove_sacks | anyone | k | removes | — |', '|---|---|---|---|---|', LABEL] });
  const r = runCard(c);
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 a backtick-free row with a rule row under it, not repeating the first header, is read (GF-L06)', brief(r));
}

// ==== fifth pass: GF-39 text 5031f7 (a later header must repeat the first; what ends a block) ====

// ---- 25. a block of rows ends at any line not starting with "|"; the next block's first row
// is a header only with a rule row under it AND repeating the first table's header
laterHeader('second table after a line of text', ['', 'The owner also has:', ''], '|---|---|---|---|---|');
laterHeader('second table after a #### sub-heading, no blank lines', ['#### Owner only'], '|---|---|---|---|---|');
{
  // the same with the first header repeated exactly, sub-heading tight between the two tables
  const c = card({ fields: flatFields([OWNER]), circuits: [DEP_HEAD, '|---|---|---|---|---|', WITHDRAW, '### Owner only', DEP_HEAD, '|---|---|---|---|---|', LABEL] });
  const r = runCard(c);
  ok(r.code === 0 && !codes(r).includes('GF-L06'), 'GF-39 the first header repeated exactly right under a ### sub-heading (no blank lines) is not a row', brief(r));
}
laterHeader('second table after a fence line', ['```'], '|---|---|---|---|---|');
laterHeader('second table after a "| - |" rule row style', [''], '| - | - | - | - | - |');
{
  // the same header with no rule row under it is always a row
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([WITHDRAW]), '', DEP_HEAD, LABEL] });
  const r = runCard(c);
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 a differing header with no rule row under it is a row (GF-L06)', brief(r));
}
{
  // a repeated header with no rule row under it is a row too (only "rule row right under it" makes a header)
  const c = card({ fields: flatFields([OWNER]), circuits: [DEP_HEAD, '|---|---|---|---|---|', WITHDRAW, '', DEP_REPEAT, LABEL] });
  const r = runCard(c);
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 the first header repeated with no rule row under it is read as a row (GF-L06)', brief(r));
}
{
  // "can add a finding but never hide one": differing sub-table headers never lose a real finding
  const c = card({
    fields: [...flatFields([TALLY]), '', '### Keys', '', '| Name | Kind | Set by | Reason |', '|---|---|---|---|', OWNER],
    circuits: [...flatCircuits([STORE]), '', '### Owner only', '', '| Name | Who | Arguments | Does | Checks |', '|---|---|---|---|---|', ADD, REMOVE],
  });
  const r = runCard(c);
  const want = shape(flat);
  ok(r.code === 1 && want.every(x => shape(r).includes(x)), 'GF-39 sub-tables with different header words keep every finding of the flat card', { code: r.code, got: shape(r), flat: want });
}
{
  // data rows with a rule row under them are read whether or not they use backticks
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([ADD]), '', '| remove_sacks | anyone | k | removes | — |', '| - | - | - | - | - |', LABEL] });
  const r = runCard(c);
  ok(r.code === 1 && codes(r).includes('GF-L06'), 'GF-39 a plain-name row with "| - |" under it after a blank line is read (GF-L06)', brief(r));
}

// ---- 23. a code fence with | lines before a section's first table counts as that table
refused('Circuits with a fenced | example before its table',
  card({ fields: flatFields([OWNER]), circuits: ['Example row:', '', '```', '| `myCircuit` | anyone | — | — | — |', '```', '', ...flatCircuits([LABEL])] }), ['Circuits', 'rule row']);
refused('Public ledger fields with a fenced | example before its table',
  card({ fields: ['```', '| `x` | `Uint<8>` |', '```', '', ...flatFields([OWNER])], circuits: flatCircuits([LABEL]) }), ['Public ledger fields', 'rule row']);
{
  // the same example after the table is fine ("put examples after the table")
  const c = card({ fields: flatFields([OWNER]), circuits: [...flatCircuits([LABEL]), '', 'Example row:', '', '```', '| `myCircuit` | anyone | — | — | — |', '```'] });
  const r = runCard(c);
  ok(r.code === 0, 'GF-39 a fenced | example after the Circuits table -> read normally, exit 0', brief(r));
}

// ---- 24. a heading is ##/###/#### then any whitespace; "##Circuits" is not a heading
for (const [label, ws] of [['a tab', '\t'], ['a non-breaking space', '\u00a0'], ['two spaces', '  ']]) {
  const c = FLAT.replace('## Circuits', `##${ws}Circuits`).replace('## Public ledger fields', `##${ws}Public ledger fields`);
  const r = runCard(c);
  ok(r.code === 1 && same(r, flat), `GF-39 headings written with ${label} after ## are read`, { code: r.code, stderr: r.stderr.slice(0, 200), got: shape(r), flat: shape(flat) });
  refused(`a second Circuits heading written with ${label}`,
    card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: [`##${ws}Circuits`, '', ...flatCircuits([LABEL]), ''] }), 'Circuits');
}
refused('"###\\tCircuits" under "## Appendix"',
  card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['## Appendix', '', '###\tCircuits', '', ...flatCircuits([LABEL]), ''] }), 'Circuits');
{
  // "##Circuits" after Accepted leaks is not a heading, so not a second Circuits
  const c = card({ ...TALLY_ONLY, accepted: ['- Every deposit on `tally` is public.'], tail: ['##Circuits', '', ...flatCircuits([LABEL]), ''] });
  const r = runCard(c);
  ok(r.code === 0, 'GF-39 "##Circuits" (nothing between) is not a heading -> no refusal, exit 0', brief(r));
}
{
  // a card whose only Circuits heading is "##Circuits" has no Circuits section
  const r = run(file(FLAT.replace('## Circuits', '##Circuits'), 'SPEC.md'), []);
  ok(r.code === 2 && /Circuits/.test(r.stderr), 'GF-39 a card whose only Circuits heading is "##Circuits" -> exit 2 (no Circuits section)', { code: r.code, stderr: r.stderr.slice(0, 300) });
}

// ==== sixth pass: GF-39 text 5031f7, rules.md "A circuit named in more than one row ... keeps what
// every row says: its args and effects are joined, so a later row never hides an earlier row's
// number argument." ====

// ---- 26. a circuit named in more than one row
const STORE_PLAIN = cRow('store', '`who: Bytes<32>`', 'logs the farmer');
for (const [label, rows] of [
  ['the number row first, a plain row repeated later', [STORE, ADD, STORE_PLAIN]],
  ['a plain row first, the number row later', [STORE_PLAIN, ADD, STORE]],
  ['the same row repeated', [STORE, STORE]],
]) {
  const r = runCard(card({ fields: flatFields([TALLY]), circuits: flatCircuits(rows) }));
  ok(r.code === 1 && mentionsTally(r), `GF-39 store named twice (${label}) -> tally still reported, exit 1`, brief(r));
}
{
  // the two rows split by a sub-heading, same header
  const r = runCard(card({ fields: flatFields([TALLY]), circuits: [...flatCircuits([STORE]), '', '### Owner only', '', ...flatCircuits([STORE_PLAIN])] }));
  ok(r.code === 1 && mentionsTally(r), 'GF-39 store again in a ### sub-table without its number arg -> tally still reported', brief(r));
}
for (const [label, notes] of [
  ['under ### Notes', ['', '### Notes', '', '| Circuit | Note |', '|---|---|', '| `store` | Called once a day. |']],
  ['after a blank line', ['', '| Circuit | Note |', '|---|---|', '| `store` | Called once a day. |']],
  ['under #### Notes, no blank lines', ['#### Notes', '| Circuit | Note |', '|---|---|', '| `store` | Called once a day. |']],
]) {
  // a notes sub-table naming store again, with fewer cells and no args
  const r = runCard(card({ fields: flatFields([TALLY, OWNER]), circuits: [...flatCircuits([STORE, ADD, REMOVE]), ...notes] }));
  const want = shape(flat);
  ok(r.code === 1 && mentionsTally(r) && want.every(x => shape(r).includes(x)),
    `GF-39 a | Circuit | Note | sub-table naming store (${label}) hides nothing of the flat card`, { code: r.code, got: shape(r), flat: want });
}
{
  // the notes row first, the full row later: still joined
  const c = card({ fields: flatFields([TALLY]), circuits: [...flatCircuits([STORE_PLAIN]), '', '### Notes', '', '| Circuit | Note |', '|---|---|', '| `store` | Called once a day. |', '', '### Farmers', '', ...flatCircuits([STORE])] });
  const r = runCard(c);
  ok(r.code === 1 && mentionsTally(r), 'GF-39 store as a plain row, a note row, then its number row -> tally reported', brief(r));
}
{
  // joining adds no number where none was written: a Counter moved by a circuit listed twice
  // without a number argument is still notes only
  const BALLOTS = fRow('ballots', 'Counter', '`vote` (increment by 1)');
  const c = card({ fields: flatFields([BALLOTS]), circuits: [...flatCircuits([cRow('vote', '`choice: Bytes<32>`', 'adds 1 to `ballots`')]), '', '### Notes', '', '| Circuit | Note |', '|---|---|', '| `vote` | Once per voter. |'] });
  const r = runCard(c);
  ok(r.code === 0 && r.open.length === 0, 'GF-39 vote named twice, never with a number argument -> notes only, exit 0', brief(r));
}

// ==== seventh pass: GF-39 text 5031f7, rules.md "The names in a circuit cell are read as a
// 'Written by' cell's are: the backticked names, or else the first word of each comma-separated
// part, with a note in brackets dropped" ====

// ---- 27. names in a circuit cell
const rawRow = (cell, args, effect = 'does it') => `| ${cell} | anyone | ${args} | ${effect} | — |`;
const NUM = '`sacks: Uint<16>`', KEY = '`k: Bytes<32>`';
const counterBy = w => flatFields([fRow('tally', 'Counter', w)]);
const WD = rawRow('`withdraw`', KEY, 'pays out');
for (const [label, cell, writer] of [
  ['`deposit` (anyone)', '`deposit` (anyone)', '`deposit`'],
  ['`deposit`, `depositFor` (the first name)', '`deposit`, `depositFor`', '`deposit`'],
  ['`deposit`, `depositFor` (the second name)', '`deposit`, `depositFor`', '`depositFor`'],
  ['deposit (anyone), depositFor without backticks (the first name)', 'deposit (anyone), depositFor', '`deposit`'],
  ['deposit (anyone), depositFor without backticks (the second name)', 'deposit (anyone), depositFor', '`depositFor`'],
  ['"deposit funds" without backticks (first word)', 'deposit funds', '`deposit`'],
]) {
  const r = runCard(card({ fields: counterBy(writer), circuits: flatCircuits([rawRow(cell, NUM)]) }));
  ok(r.code === 1 && mentionsTally(r), `GF-39 circuit cell ${label} names ${writer}: the Counter it writes from a number is reported`, brief(r));
}
for (const [label, cell] of [
  ['`deposit` (anyone)', '`deposit` (anyone)'],
  ['`deposit`, `depositFor`', '`deposit`, `depositFor`'],
  ['deposit (anyone) without backticks', 'deposit (anyone)'],
]) {
  const r = runCard(card({ fields: flatFields([OWNER]), circuits: flatCircuits([rawRow(cell, KEY), WD]) }));
  ok(r.code === 1 && codes(r).includes('GF-L06'), `GF-39 circuit cell ${label} next to withdraw -> GF-L06`, brief(r));
}
for (const [label, cell] of [
  ['`addSacks` (withdraw allowed)', '`addSacks` (withdraw allowed)'],
  ['addSacks (withdraw allowed) without backticks', 'addSacks (withdraw allowed)'],
  ['addSacks for withdraw days without backticks (only the first word)', 'addSacks for withdraw days'],
]) {
  // the bracketed note, or words after the first, are not circuit names: no remove circuit, no GF-L06
  const r = runCard(card({ fields: flatFields([OWNER]), circuits: flatCircuits([rawRow(cell, KEY)]) }));
  ok(r.code === 0 && !codes(r).includes('GF-L06'), `GF-39 circuit cell ${label} names only addSacks -> no GF-L06`, brief(r));
}
{
  // backticked names win over plain words in the same cell
  const r = runCard(card({ fields: flatFields([OWNER]), circuits: flatCircuits([rawRow('withdraw is not this one: `addSacks`', KEY)]) }));
  ok(r.code === 0 && !codes(r).includes('GF-L06'), 'GF-39 a circuit cell with a backticked name reads only that name (no GF-L06)', brief(r));
}

// ==== eighth pass: GF-39 text 5031f7, rules.md: names split on commas, semicolons or "/", with
// "*" dropped; a backticked word in a note counts as a name; a "Written by" cell also names every
// circuit of the card that appears in it as a whole word ====

// ---- 28. circuit cells: separators, "*", backticked notes
for (const [label, cell, writer] of [
  ['deposit; depositFor (second name)', 'deposit; depositFor', '`depositFor`'],
  ['deposit / depositFor (second name)', 'deposit / depositFor', '`depositFor`'],
  ['deposit/depositFor (second name)', 'deposit/depositFor', '`depositFor`'],
  ['*deposit*', '*deposit*', '`deposit`'],
  ['**deposit** (anyone)', '**deposit** (anyone)', '`deposit`'],
  ['deposit (`payable`) reads as payable', 'deposit (`payable`)', '`payable`'],
]) {
  const r = runCard(card({ fields: counterBy(writer), circuits: flatCircuits([rawRow(cell, NUM)]) }));
  ok(r.code === 1 && mentionsTally(r), `GF-39 circuit cell ${label}: the Counter written by ${writer} from a number is reported`, brief(r));
}
for (const [label, cell] of [['deposit; addFor', 'addSacks; remove_sacks'], ['addSacks / remove_sacks', 'addSacks / remove_sacks']]) {
  const r = runCard(card({ fields: flatFields([OWNER]), circuits: flatCircuits([rawRow(cell, KEY)]) }));
  ok(r.code === 1 && codes(r).includes('GF-L06'), `GF-39 one circuit cell "${cell}" names both circuits -> GF-L06`, brief(r));
}

// ---- 29. a "Written by" cell names every circuit of the card that appears in it as a whole word
for (const [label, w] of [
  ['"constructor and deposit"', 'constructor and deposit'],
  ['"deposit (via `increment`)"', 'deposit (via `increment`)'],
  ['"the owner calls deposit daily"', 'the owner calls deposit daily'],
  ['"constructor; deposit"', 'constructor; deposit'],
  ['"setup / *deposit*"', 'setup / *deposit*'],
]) {
  const r = runCard(card({ fields: counterBy(w), circuits: flatCircuits([rawRow('`deposit`', NUM)]) }));
  ok(r.code === 1 && mentionsTally(r), `GF-39 Written by ${label} names deposit -> tally reported`, brief(r));
}
{
  // "as a whole word": redeposit does not name deposit
  const r = runCard(card({ fields: counterBy('redeposit by the owner'), circuits: flatCircuits([rawRow('`deposit`', NUM)]) }));
  ok(noWriter(r), 'GF-39 Written by "redeposit by the owner" does not name deposit (not a whole word) -> GF-L19: no circuit of the card', brief(r));
}

// ==== ninth pass: GF-39 text 5031f7, rules.md: a name ends at a space, with : . , ; ! ? at its
// end dropped; a "Written by" cell names every circuit appearing as a word, in any case, with an
// ending s, es, ed, ing, al or als; a cell without backticks splits on commas, semicolons, "/" ====

// ---- 30. trailing punctuation in a circuit cell
for (const cell of ['deposit: anyone', 'deposit. Owner only', 'deposit! (anyone)', 'deposit?', 'deposit;', 'deposit, depositFor:']) {
  const r = runCard(card({ fields: counterBy('`deposit`'), circuits: flatCircuits([rawRow(cell, NUM)]) }));
  ok(r.code === 1 && mentionsTally(r), `GF-39 circuit cell "${cell}" names deposit -> tally reported`, brief(r));
}

// ---- 31. "Written by" words: any case, listed endings
for (const w of ['Deposit (anyone)', 'DEPOSIT', 'deposits', 'Deposits.', 'deposited by members', 'depositing farmers', 'setup/deposit', 'setup; Deposits']) {
  const r = runCard(card({ fields: counterBy(w), circuits: flatCircuits([rawRow('`deposit`', NUM)]) }));
  ok(r.code === 1 && mentionsTally(r), `GF-39 Written by "${w}" names deposit -> tally reported`, brief(r));
}
for (const w of ['withdrawals', 'Withdrawal', 'withdraws']) {
  const r = runCard(card({ fields: counterBy(w), circuits: flatCircuits([rawRow('`withdraw`', NUM)]) }));
  ok(r.code === 1 && mentionsTally(r), `GF-39 Written by "${w}" names withdraw -> tally reported`, brief(r));
}
for (const w of ['redeposit by the owner', 'depositor fees', 'predeposited']) {
  // not a whole word, or an ending that isn't listed
  const r = runCard(card({ fields: counterBy(w), circuits: flatCircuits([rawRow('`deposit`', NUM)]) }));
  ok(noWriter(r), `GF-39 Written by "${w}" does not name deposit -> GF-L19: no circuit of the card`, brief(r));
}

finish('card-sections');
