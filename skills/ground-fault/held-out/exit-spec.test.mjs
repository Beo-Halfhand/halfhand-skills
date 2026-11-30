// Held-out tests: exit codes, accepting findings, bad input, --format spec, clean designs.
// covers: GF-10@3e9ebd
// covers: GF-11@c5bcc8
// covers: GF-16@ac5bee
// (GF-16: GF-L10 has kinds, so its accept entries name one with "variant"; updated after the README added GF-16)
import { check, base, run, file, ok, finish, brief, L17 } from './_lib.mjs';

const leaky = () => base({ ids: 'per_contract', operations: ['add', 'remove'], circuits: 'separate', remove_rule: { who: 'organiser' } });
// leaky() opens GF-L06 (narrows) and GF-L10 kind "linked" (narrows)

// ---- GF-10: exit 0 only when every leak/narrows/limit/design finding is accepted with a reason
{
  const r = check(leaky());
  ok(r.code === 1 && r.has('GF-L06') && r.has('GF-L10'), 'GF-10 open GF-L06 and GF-L10 -> exit 1', brief(r));
  ok(r.json?.exit === r.code, 'GF-10 JSON "exit" matches the process exit code', { json: r.json?.exit, code: r.code });
}
{
  const r = check({ ...leaky(), accept: [...L17, { rule: 'GF-L06', severity: 'narrows', why: 'The co-op wants to see when rice goes in and out.' }] });
  ok(r.code === 1, 'GF-10 one of two findings accepted -> still exit 1', brief(r));
}
{
  const r = check({ ...leaky(), accept: [...L17, 
    { rule: 'GF-L06', severity: 'narrows', why: 'The co-op wants to see when rice goes in and out.' },
    { rule: 'GF-L10', variant: 'linked', severity: 'narrows', why: 'Members are happy for their sacks to be linked to one pseudonym.' },
  ] });
  ok(r.code === 0, 'GF-10 both findings accepted with reasons -> exit 0', brief(r));
  ok(r.find('GF-L06')[0]?.accepted && r.find('GF-L10')[0]?.accepted, 'GF-10 accepted findings still listed, marked accepted', r.findings);
}
{
  // a LIMIT accepted
  const d = base({ amounts: { max: 70000, stored_as: 'counter' } });
  const r0 = check(d);
  const r = check({ ...d, accept: [...L17, 
    { rule: 'GF-L07', severity: 'leak', why: 'Buy-ins are meant to be public in this game.' },
    { rule: 'GF-L08', severity: 'limit', why: 'The client splits big buy-ins; we accept the rough size showing.' },
  ] });
  ok(r0.code === 1 && r.code === 0, 'GF-10 a limit (GF-L08) plus a leak, both accepted -> exit 0 (1 before)', { before: brief(r0), after: brief(r) });
}
{
  // a DESIGN accepted
  const d = base({ sees_amounts: 'nobody' });
  const r = check({ ...d, accept: [...L17, { rule: 'GF-D01', severity: 'design', why: 'We will use a masking protocol for the total.' }] });
  ok(r.code === 0, 'GF-10 a design finding (GF-D01) accepted with a reason -> exit 0', brief(r));
}
{
  // accept with an empty reason is not "with a reason"
  const r = check({ ...leaky(), accept: [...L17, { rule: 'GF-L06', severity: 'narrows', why: '' }, { rule: 'GF-L10', variant: 'linked', severity: 'narrows', why: '   ' }] });
  ok(r.code !== 0, 'GF-10 accept entries with empty reasons -> not exit 0', brief(r));
}
{
  const r = check({ ...leaky(), accept: [...L17, { rule: 'GF-L06', severity: 'narrows' }, { rule: 'GF-L10', variant: 'linked', severity: 'narrows' }] });
  ok(r.code !== 0, 'GF-10 accept entries without "why" -> not exit 0', brief(r));
}
{
  // notes alone never fail: ciphertext + auditor gives notes only
  const r = check(base({ amounts: { max: 300, stored_as: 'ciphertext' }, sees_amounts: 'auditor' }));
  ok(r.code === 0, 'GF-10 a design with only notes -> exit 0', brief(r));
}

// exit 2: input that can't be read, naming the bad key or value
const bad = [
  ['unknown top-level key', { ...base(), colour: 'red' }, /colour/],
  ['unknown key inside amounts', base({ amounts: { max: 10, stored_as: 'commitment', currency: 'KES' } }), /currency/],
  ['unknown key inside a public fact', base({ public: [{ fact: 'total', when: 'round_end', delay: 3 }] }), /delay/],
  ['unknown key inside an accept entry', { ...base(), accept: [...L17, { rule: 'GF-L06', severity: 'narrows', why: 'x', by: 'me' }] }, /by/],
  ['bad stored_as value', base({ amounts: { max: 10, stored_as: 'paper' } }), /paper|stored_as/],
  ['bad ids value', base({ ids: 'nicknames' }), /nicknames|ids/],
  ['bad when value', base({ public: [{ fact: 'total', when: 'hourly' }] }), /hourly|when/],
  ['unknown fact', base({ public: [{ fact: 'median', when: 'once' }] }), /median|fact/],
  ['wrong settings version', base({ settings: 'disclosure-kit/9' }), /settings|disclosure-kit/],
  ['holders.max 0', base({ holders: { max: 0 } }), /holders/],
  ['missing holders', (() => { const d = base(); delete d.holders; return d; })(), /holders/],
  ['round_end without rounds', (() => { const d = base(); delete d.rounds; return d; })(), /round_end|rounds/],
  ['remove without circuits', base({ operations: ['add', 'remove'], remove_rule: { who: 'organiser' } }), /circuits/],
  ['bad sees_amounts', base({ sees_amounts: 'everyone' }), /everyone|sees_amounts/],
];
for (const [label, design, re] of bad) {
  const r = run(file(design), []);
  ok(r.code === 2, `GF-10 exit 2 for ${label}`, { code: r.code, stderr: r.stderr.slice(0, 300), stdout: r.stdout.slice(0, 200) });
  ok(re.test(r.stderr), `GF-10 ${label}: stderr names the bad key or value`, r.stderr.slice(0, 300));
}
{
  const r = run(file('{ "settings": "disclosure-kit/0", ', 'broken.json'), []);
  ok(r.code === 2, 'GF-10 invalid JSON -> exit 2', { code: r.code, stderr: r.stderr });
}
{
  const r = run('/nonexistent/held-out/nothing-here.json', []);
  ok(r.code === 2, 'GF-10 missing file -> exit 2', { code: r.code, stderr: r.stderr });
}
{
  const r = run(file({ ...base(), colour: 'red' }), ['--format', 'json']);
  ok(r.code === 2, 'GF-10 unknown key -> exit 2 with --format json too', { code: r.code, stderr: r.stderr });
}

// ---- GF-11: --format spec lists accepted findings and notes, never an open finding
{
  const d = { ...leaky(), accept: [...L17, { rule: 'GF-L06', severity: 'narrows', why: 'The co-op wants to see when rice goes in and out.' }] };
  const r = run(file(d), ['--format', 'spec']);
  ok(/### Accepted leaks/.test(r.stdout), 'GF-11 spec output has an "### Accepted leaks" heading', r.stdout);
  ok(/GF-L06/.test(r.stdout) && r.stdout.includes('The co-op wants to see when rice goes in and out.'), 'GF-11 spec lists the accepted finding with its reason', r.stdout);
  ok(/GF-N01/.test(r.stdout), 'GF-11 spec lists the notes', r.stdout);
  ok(!/GF-L10/.test(r.stdout), 'GF-11 spec never lists the open GF-L10', r.stdout);
  ok(r.code === 1, 'GF-11 spec with an open finding -> exit 1', { code: r.code });
}
{
  // open findings of every severity: none may appear in spec stdout
  const d = base({ rounds: { min_per_round: 1 }, sees_amounts: 'nobody', ids: 'named', amounts: { max: 99999, stored_as: 'counter' },
    operations: ['add', 'remove'], circuits: 'separate', remove_rule: { who: 'anyone' },
    public: [{ fact: 'total', when: 'every_change' }, { fact: 'at_most_cap', when: 'every_change', goal_set: 'after', asks: 4 }] });
  const j = check(d);
  const open = j.findings.filter(f => f.severity !== 'note' && !f.accepted).map(f => f.code);
  const r = run(file(d), ['--format', 'spec']);
  const shown = open.filter(c => r.stdout.includes(c));
  ok(open.length >= 5, 'GF-11 (setup) the kitchen-sink design opens many findings', open);
  ok(shown.length === 0, 'GF-11 spec stdout lists none of the open findings', { shown, stdout: r.stdout });
  ok(r.code === 1, 'GF-11 spec with open findings -> exit 1', { code: r.code });
}
{
  const d = { ...leaky(), accept: [...L17, 
    { rule: 'GF-L06', severity: 'narrows', why: 'Reason six.' }, { rule: 'GF-L10', variant: 'linked', severity: 'narrows', why: 'Reason ten.' },
  ] };
  const r = run(file(d), ['--format', 'spec']);
  ok(r.code === 0 && /GF-L06/.test(r.stdout) && /GF-L10/.test(r.stdout) && /Reason six\./.test(r.stdout) && /Reason ten\./.test(r.stdout),
    'GF-11 all accepted -> spec lists both with reasons, exit 0', { code: r.code, stdout: r.stdout });
}

// ---- clean designs that should pass under the documented settings
const clean = {
  'commitments, rounds of 3, total at round end, organiser': base(),
  // remove_rule.who was "holder_own" in the first draft; the checker in progress reports that a
  // holder taking back a whole deposit can bring the total down to one deposit (a real leak the
  // README doesn't list, so "clean" was my assumption, not a README promise). Organiser removes here.
  'ciphertext, rounds of 5, add+remove one circuit, auditor, per_action ids': base({
    holders: { max: 40 }, rounds: { min_per_round: 5 }, operations: ['add', 'remove'], circuits: 'one',
    remove_rule: { who: 'organiser' }, amounts: { max: 10000, stored_as: 'ciphertext' }, ids: 'per_action', sees_amounts: 'auditor' }),
  'goal fixed first, asked once, at the close; group everyone_paid at round end': base({
    holders: { max: 15 }, public: [
      { fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 },
      { fact: 'everyone_paid', when: 'round_end', per_slot: false }] }),
  'nothing public, nobody sees amounts': base({ public: [], sees_amounts: 'nobody', ids: 'per_action' }),
  // first draft had no rounds; GF-21 (be78ad) now reports that as GF-L14 (nothing sets the fewest
  // actors behind the total), so the design keeps rounds of at least 3, as rules.md's fix says.
  'cap fixed first, asked once, at the close, plus total once, rounds of 3': base({ holders: { max: 9 },
    public: [{ fact: 'total', when: 'once' }, { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1 }] }),
};
for (const [label, d] of Object.entries(clean)) {
  const r = check(d);
  const open = r.findings.filter(f => f.severity !== 'note' && !f.accepted).map(f => f.code);
  ok(r.code === 0 && open.length === 0, `clean design passes: ${label}`, brief(r));
}

finish('exit-spec');
