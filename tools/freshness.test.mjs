#!/usr/bin/env node
// tools/freshness.test.mjs: the freshness checker with made-up sources and temporary folders. One network call:
// git ls-remote of a GitHub repo that doesn't exist (to show it fails without a prompt).
//   node tools/freshness.test.mjs     expect "freshness test: N ok, 0 failed"
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { recordProblems, readRecords, compare, render, exitCode, zipStamp, latestTag, splitTag, cmpV, RECORD } from './freshness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let ok = 0, failed = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'freshness-test-'));
const TODAY = new Date('2026-11-29T12:00:00Z');
const good = (skill, more = {}) => ({ skill, version: '1.0.0', measured: '2026-11-29', platform: 'test', runtime: { node: '26.12.1' }, npm: {}, mcp: {}, github: {}, city: null, other: {}, tests: [{ run: 'node selftest.mjs', passed: 5, total: 5 }], notMeasured: [], ...more });
const NOW = { npm: { 'pkg-a': '1.2.0', 'mcp-x': '0.24.2', 'pkg-same': '2.0.0' }, tags: { 'o/compact': ['compactc-v0.31.1', 'compactc-v0.36.1', 'compact-v0.9.0', 'compactc-v0.37.0-rc.1'], 'o/actions': ['v4.4.0', 'v7.0.1', 'v7'] } };
const sources = (over = {}) => ({
  npm: async (n) => { if (n === 'pkg-down') throw new Error('HTTP 503'); if (!(n in NOW.npm)) throw new Error('HTTP 404'); return NOW.npm[n]; },
  tags: async (r) => { if (!(r in NOW.tags)) throw new Error('could not list tags'); return NOW.tags[r]; },
  city: async () => '2026-11-27T20:32:10Z',
  node: async () => ({ latest: '27.1.0', latestOf: { 26: '26.13.1', 27: '27.1.0' } }),
  ...over,
});
const one = async (rec, src = sources(), opts = {}) => (await compare([{ name: rec.skill, rec, missing: false, problems: recordProblems(rec, { name: rec.skill, today: TODAY }) }], src, { today: TODAY, ...opts })).skills[0];
// a zip with one SKILL.md, stored (method 0) or deflated (method 8)
function zipOf(name, text, deflate) {
  const raw = Buffer.from(text), data = deflate ? zlib.deflateRawSync(raw) : raw, n = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(deflate ? 8 : 0, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(deflate ? 8 : 0, 10); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(raw.length, 24); cen.writeUInt16LE(n.length, 28); cen.writeUInt32LE(0, 42);
  const dirAt = 30 + n.length + data.length, dir = Buffer.concat([cen, n]);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(dirAt, 16);
  return Buffer.concat([local, n, data, dir, end]);
}

try {
  // versions and tags
  t('versions compare as numbers (0.10.0 > 0.9.9)', cmpV('0.10.0', '0.9.9') > 0 && cmpV('1.2.3', '1.2.3') === 0);
  t('a tag splits into prefix and version', JSON.stringify(splitTag('compactc-v0.31.1')) === '{"prefix":"compactc-v","v":"0.31.1"}' && splitTag('v7') === null);
  t('latest tag keeps to the same prefix and skips rc and bare majors', latestTag(NOW.tags['o/compact'], 'compactc-v') === '0.36.1' && latestTag(NOW.tags['o/actions'], 'v') === '7.0.1');

  // the record's shape
  t('a good record has no problems', recordProblems(good('a'), { name: 'a', today: TODAY }).length === 0);
  const bad = recordProblems({ skill: 'b', measured: '29-11-2026', runtime: {}, npm: { x: '^1.0.0' }, github: { 'o/r': 'main' }, city: { skill: 'soon' }, tests: [{ run: 'x', passed: 6, total: 5 }] }, { name: 'a', today: TODAY });
  t('a bad record lists each problem', bad.length === 7, JSON.stringify(bad));
  t('a measured date in the future is refused', recordProblems(good('a', { measured: '2027-01-01' }), { name: 'a', today: TODAY }).some((p) => /future/.test(p)));
  t('runtime.node may be null (not written down)', recordProblems(good('a', { runtime: { node: null } }), { name: 'a', today: TODAY }).length === 0);

  // package.json pins must match the record
  const root = path.join(tmp, 'repo'), sk = (n) => path.join(root, 'skills', n);
  for (const n of ['pinned', 'nopin', 'none', 'broken']) fs.mkdirSync(path.join(sk(n), 'scripts', 'node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(path.join(sk('pinned'), 'scripts', 'package.json'), JSON.stringify({ dependencies: { 'pkg-a': '1.1.0' } }));
  fs.writeFileSync(path.join(sk('pinned'), 'scripts', 'node_modules', 'dep', 'package.json'), JSON.stringify({ dependencies: { ignored: '9.9.9' } }));
  fs.writeFileSync(path.join(sk('pinned'), RECORD), JSON.stringify(good('pinned', { npm: { 'pkg-a': '1.1.0' } })));
  fs.writeFileSync(path.join(sk('nopin'), 'scripts', 'package.json'), JSON.stringify({ dependencies: { 'pkg-a': '1.2.0' } }));
  fs.writeFileSync(path.join(sk('nopin'), RECORD), JSON.stringify(good('nopin', { npm: { 'pkg-a': '1.1.0' } })));
  fs.writeFileSync(path.join(sk('broken'), RECORD), '{ not json');
  for (const n of ['ranges']) fs.mkdirSync(path.join(sk(n), 'scripts', 'test', 'fixtures'), { recursive: true });
  fs.writeFileSync(path.join(sk('ranges'), 'scripts', 'package.json'), JSON.stringify({ dependencies: { 'pkg-a': '1.1.0', loose: '^2.0.0' }, overrides: { 'pkg-o': '3.0.0' } }));
  fs.writeFileSync(path.join(sk('ranges'), 'scripts', 'test', 'fixtures', 'package.json'), JSON.stringify({ dependencies: { b: '^2.0.0' } }));
  fs.writeFileSync(path.join(sk('ranges'), RECORD), JSON.stringify(good('ranges', { npm: { 'pkg-a': '1.1.0' } })));
  const recs = readRecords(root), by = Object.fromEntries(recs.map((r) => [r.name, r]));
  t('a version range in a skill\'s package.json is refused (a test fixture\'s is not); an exact pin in "overrides" must be in the record', by.ranges.problems.length === 2 && by.ranges.problems.some((p) => /loose is "\^2\.0\.0", not an exact version/.test(p)) && by.ranges.problems.some((p) => /pins pkg-o 3\.0\.0, the record says nothing/.test(p)), JSON.stringify(by.ranges.problems));
  const dd = path.join(tmp, 'deps'); fs.mkdirSync(dd);
  fs.writeFileSync(path.join(dd, 'package.json'), JSON.stringify({ devDependencies: { dv: '1.0.0' }, optionalDependencies: { op: '=2.0.0' }, dependencies: { dup: '1.0.0' }, overrides: { dup: '1.1.0' } }));
  const dp = recordProblems(good('a', { npm: { dv: '1.0.0', op: '2.0.0', dup: '1.1.0' } }), { name: 'a', dir: dd, today: TODAY });
  t('devDependencies and optionalDependencies count; "=2.0.0" is the pin 2.0.0; one name pinned twice is refused', dp.length === 1 && /dup at both 1\.0\.0 and 1\.1\.0/.test(dp[0]), JSON.stringify(dp));
  const dp2 = recordProblems(good('a', { npm: { dup: '1.1.0' } }), { name: 'a', dir: dd, today: TODAY });
  t('... and a devDependency or optionalDependency missing from the record is caught', dp2.some((p) => /pins dv 1\.0\.0/.test(p)) && dp2.some((p) => /pins op 2\.0\.0/.test(p)), JSON.stringify(dp2));
  const md = path.join(tmp, 'mdpins'); fs.mkdirSync(path.join(md, 'references'), { recursive: true });
  fs.writeFileSync(path.join(md, 'SKILL.md'), 'npx -y @scope/mcp@=0.24.1\n');
  fs.writeFileSync(path.join(md, 'references', 'ci.md'), `      - uses: actions/upload-artifact@${'e'.repeat(40)}   # v4.6.2\n`);
  const mp = recordProblems(good('a', { mcp: { '@scope/mcp': '0.24.1' } }), { name: 'a', dir: md, today: TODAY });
  t('pins written in the docs must be in the record too (name@=x.y.z, and an action by commit with its tag)', mp.length === 1 && /references\/ci\.md pins actions\/upload-artifact v4\.6\.2, the record says nothing/.test(mp[0]), JSON.stringify(mp));
  const cp = path.join(tmp, 'cpins'); fs.mkdirSync(path.join(cp, 'scripts'), { recursive: true });
  const SHA = 'ab'.repeat(20);
  fs.writeFileSync(path.join(cp, 'scripts', 'run.mjs'), `const cmd = ['npx', 'github:o/tool#${SHA.toUpperCase()}'];\n`);
  fs.writeFileSync(path.join(cp, 'ci.yml'), `      - uses: o/act@${'c'.repeat(40)}\n`);
  fs.writeFileSync(path.join(cp, 'SKILL.md'), 'npx -y ws@=8.99.0-rc.1\n');
  const cpp = recordProblems(good('a', { npm: { ws: '8.99.0' } }), { name: 'a', dir: cp, today: TODAY });
  t('a commit pin in code (github:owner/repo#sha, any case) must be under "commits"; an action pinned by commit with no tag comment is refused; a pre-release pin is read whole', cpp.length === 3 && cpp.some((p) => /scripts\/run\.mjs pins o\/tool at commit abababa.*add it under "commits"/.test(p)) && cpp.some((p) => /ci\.yml pins o\/act by commit with no/.test(p)) && cpp.some((p) => /pins ws 8\.99\.0-rc\.1/.test(p)), JSON.stringify(cpp));
  t('... and with the commit in the record it passes', recordProblems(good('a', { npm: { ws: '8.99.0-rc.1' }, commits: { 'o/tool': SHA } }), { name: 'a', dir: cp, today: TODAY }).filter((p) => !/o\/act|ws|"npm"/.test(p)).length === 0);
  const ap = path.join(tmp, 'apins'); fs.mkdirSync(path.join(ap, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(ap, 'SKILL.md'), `npx --yes https://github.com/o/tool/archive/${SHA.toUpperCase()}.tar.gz --out report\n`);
  fs.writeFileSync(path.join(ap, 'scripts', 'run.mjs'), `const cmd = ['npx', '--yes', 'https://github.com/o/other/archive/${'cd'.repeat(20)}.zip'];\n`);
  const OTHER = 'cd'.repeat(20);
  fs.writeFileSync(path.join(ap, 'scripts', 'fetch.sh'), `curl -L https://github.com/o/third/archive/${'12'.repeat(20)}.tgz | tar -xz\n`);
  const app = recordProblems(good('a'), { name: 'a', dir: ap, today: TODAY });
  t('a commit pinned as a GitHub archive URL (.tar.gz in the docs, .zip in code, .tgz in a shell script, any case) must be under "commits" too', app.length === 3 && app.some((p) => /scripts\/fetch\.sh pins o\/third at commit 1212121/.test(p)) && app.some((p) => /SKILL\.md pins o\/tool at commit abababa.*add it under "commits"/.test(p)) && app.some((p) => /scripts\/run\.mjs pins o\/other at commit cdcdcdc/.test(p)), JSON.stringify(app));
  t('... and with both commits in the record it passes', recordProblems(good('a', { commits: { 'o/tool': SHA, 'o/other': OTHER, 'o/third': '12'.repeat(20) } }), { name: 'a', dir: ap, today: TODAY }).length === 0);
  const wrong = recordProblems(good('a', { commits: { 'o/tool': 'ef'.repeat(20), 'o/other': OTHER, 'o/third': '12'.repeat(20) } }), { name: 'a', dir: ap, today: TODAY });
  t('... another commit for the same repo in the record does not', wrong.length === 1 && /SKILL\.md pins o\/tool at commit abababa, the record says efefefe/.test(wrong[0]), JSON.stringify(wrong));
  const short = recordProblems(good('a', { commits: { 'o/tool': SHA.slice(0, 7), 'o/other': OTHER, 'o/third': '12'.repeat(20) } }), { name: 'a', dir: ap, today: TODAY });
  t('... and a short commit id in the record is refused', short.some((p) => /"commits" must be owner\/repo → a full 40-hex commit/.test(p)), JSON.stringify(short));
  const np = path.join(tmp, 'notpins'); fs.mkdirSync(np, { recursive: true });
  fs.writeFileSync(path.join(np, 'SKILL.md'), `curl -L https://github.com/o/tool/archive/refs/tags/v1.2.3.tar.gz\ncurl -L https://github.com/o/tool/archive/${SHA.slice(0, 12)}.tar.gz\nsee https://github.com/o/tool/commit/${SHA}\n`);
  t('an archive of a tag, an archive of a short id and a link to a commit page are not read as commit pins', recordProblems(good('a'), { name: 'a', dir: np, today: TODAY }).length === 0, JSON.stringify(recordProblems(good('a'), { name: 'a', dir: np, today: TODAY })));
  t('a record whose runtime is not an object is a problem, not a crash', recordProblems(good('a', { runtime: 'x' }), { name: 'a', today: TODAY }).some((p) => /runtime\.node/.test(p)));
  t('package.json pins that match the record pass; node_modules is not read', by.pinned.problems.length === 0, JSON.stringify(by.pinned.problems));
  t('a package.json bump without the record is caught', by.nopin.problems.some((p) => /pins pkg-a 1\.2\.0, the record says 1\.1\.0/.test(p)), JSON.stringify(by.nopin.problems));
  t('a skill with no record is "missing"; broken JSON is a problem', by.none.missing === true && by.broken.problems[0] === `${RECORD} is not valid JSON`);

  // the comparison
  {   // a retired skill isn't kept up to date, so it is never called stale; one that is only talked about as retired still is
    const root = fs.mkdtempSync(path.join(tmp, 'retired-')), put = (n, status) => { const d = path.join(root, 'skills', n); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${n}\ndescription: x\nmetadata:\n  status: ${status}\n  status-note: "retired"\n---\n\nmetadata:\n  status: retired\n`); fs.writeFileSync(path.join(d, RECORD), JSON.stringify(good(n, { measured: '2026-01-01', npm: { 'pkg-a': '1.1.0' } }))); };
    put('old', 'retired'); put('quoted', '"retired"'); put('live', 'in development');
    const res = await compare(readRecords(root), sources(), { today: TODAY }), st = Object.fromEntries(res.skills.map((s) => [s.name, s.state]));
    t('a retired skill is not compared, one in development still is', st.old === 'retired' && st.quoted === 'retired' && st.live === 'stale', JSON.stringify(st));
    t('retired skills alone exit 0, and the report counts them by that name', exitCode({ ...res, skills: res.skills.filter((s) => s.name !== 'live') }) === 0 && /2 retired/.test(render(res)) && /^RETIRED +old/m.test(render(res)), render(res));
    fs.rmSync(path.join(root, 'skills', 'quoted', RECORD)); t('a retired skill without a record is only listed', (await compare(readRecords(root), sources(), { today: TODAY })).skills.find((s) => s.name === 'quoted').state === 'retired');
    fs.writeFileSync(path.join(root, 'skills', 'old', RECORD), '{'); t('a retired skill with a broken record is still reported', (await compare(readRecords(root), sources(), { today: TODAY })).skills.find((s) => s.name === 'old').state === 'stale');
  }
  t('npm newer → stale, named in plain words', (await one(good('a', { npm: { 'pkg-a': '1.1.0' } }))).why.join() === 'pkg-a 1.1.0 → 1.2.0 on npm');
  t('npm the same → fresh', (await one(good('a', { npm: { 'pkg-same': '2.0.0' } }))).state === 'fresh');
  t('an MCP server is named as one', /^MCP server mcp-x 0\.24\.1 → 0\.24\.2 on npm$/.test((await one(good('a', { mcp: { 'mcp-x': '0.24.1' } }))).why[0]));
  const down = await one(good('a', { npm: { 'pkg-down': '1.0.0' } }));
  t('npm unreachable → unknown, never fresh', down.state === 'unknown' && /pkg-down: npm not read \(HTTP 503\)/.test(down.why[0]), JSON.stringify(down));
  t('the compiler by tag prefix: compactc-v0.31.1 → 0.36.1', (await one(good('a', { github: { 'o/compact': 'compactc-v0.31.1' } }))).why.join() === 'o/compact compactc-v0.31.1 → compactc-v0.36.1');
  const nt = await compare([{ name: 'a', rec: good('a', { github: { 'o/actions': 'compactc-v1.0.0' } }), problems: [] }], sources(), { today: TODAY });
  t('a tag series with no x.y.z tag at all → unknown, never fresh', nt.skills[0].state === 'unknown' && /no compactc-vx\.y\.z tag/.test(nt.skills[0].why.join()), JSON.stringify(nt.skills[0]));
  const gone = await compare([{ name: 'a', rec: good('a', { github: { 'o/gone': 'v1.0.0' } }), problems: [] }], sources(), { today: TODAY });
  t('a GitHub repo not read is named in unread', gone.unread.includes('github o/gone'));
  t('--max-age 30 lets a 30-day-old record pass and a 31-day-old one go stale', (await one(good('a', { measured: '2026-10-30' }))).state === 'fresh' && (await one(good('a', { measured: '2026-10-29' }))).state === 'stale');
  t('a repo that is gone → unknown', (await one(good('a', { github: { 'o/gone': 'v1.0.0' } }))).state === 'unknown');
  t('City skill moved → stale', (await one(good('a', { city: { skill: '2026-11-06T12:11:00Z' } }))).why.join() === 'Midnight City skill 2026-11-06T12:11:00Z → 2026-11-27T20:32:10Z');
  t('City skill the same → fresh', (await one(good('a', { city: { skill: '2026-11-27T20:32:10Z' } }))).state === 'fresh');
  t('uses the City with no stamp → unknown', (await one(good('a', { city: { skill: null } }))).state === 'unknown');
  t('a City stamp that is not an ISO time ("2.3.0") is unknown, never fresh', (await one(good('a', { city: { skill: '2026-11-27T20:32:10Z' } }), sources({ city: async () => '2.3.0' }))).state === 'unknown');
  const back = await one(good('a', { city: { skill: '2026-11-27T20:32:10Z' } }), sources({ city: async () => '2026-11-20T00:00:00Z' }));
  t('a City stamp that went back is unknown, never fresh', back.state === 'unknown' && /went back/.test(back.why.join()), JSON.stringify(back));
  t('a record whose City stamp is not an ISO time is a problem', recordProblems(good('a', { city: { skill: 'Nov 30' } }), { name: 'a', today: TODAY }).length === 1);
  const nodeDown = await compare([{ name: 'a', rec: good('a'), problems: [] }], sources({ node: async () => { throw new Error('HTTP 500'); } }), { today: TODAY });
  t('Node releases not read: listed as unread (it is information only, so the skill stays fresh)', nodeDown.unread.includes('Node releases') && nodeDown.skills[0].state === 'fresh');
  t('a tag series that drops its "v" (v1.0.0 → 2.0.0) is still compared', latestTag(['v1.0.0', '2.0.0'], 'v') === '2.0.0');
  let slow = 0, open = 0, most = 0;
  await compare([1, 2, 3, 4].map((i) => ({ name: `p${i}`, rec: good(`p${i}`, { npm: { [`pkg-${i}`]: '1.0.0' } }), problems: [] })), sources({ npm: () => new Promise((r) => { most = Math.max(most, ++open); setTimeout(() => { open--; slow++; r('1.0.0'); }, 300); }) }), { today: TODAY });
  t('sources are asked at the same time, not one after another', slow === 4 && most === 4, `at most ${most} at once`);
  t('a newer City value that is a date but not an ISO time (2099-01-01) is unknown, not stale', (await one(good('a', { city: { skill: '2026-11-27T20:32:10Z' } }), sources({ city: async () => '2099-01-01' }))).state === 'unknown');
  t('the same instant written two ways is the same stamp', (await one(good('a', { city: { skill: '2026-11-27T20:32:10Z' } }), sources({ city: async () => '2026-11-27T20:32:10.000Z' }))).state === 'fresh');
  t('Node releases not read → exit 3 (not proven), not 0', exitCode({ skills: [{ state: 'fresh' }], unread: ['Node releases'] }) === 3);
  t('City unreachable → unknown', (await one(good('a', { city: { skill: '2026-11-27T20:32:10Z' } }), sources({ city: async () => { throw new Error('no answer in 30 s'); } }))).state === 'unknown');
  t('older than --max-age → stale', /days ago \(more than 30\)/.test((await one(good('a', { measured: '2026-10-01' }))).why.join()));
  t('--max-age is honoured', (await one(good('a', { measured: '2026-10-01' }), sources(), { maxAge: 90 })).state === 'fresh');
  t('red when measured → stale', /passed 4 of 5/.test((await one(good('a', { tests: [{ run: 'x', passed: 4, total: 5 }] }))).why.join()));
  const nd = await one(good('a'));
  t('Node: newer patch and a newer major are info, not stale', nd.state === 'fresh' && nd.info.includes('measured on Node 26.12.1; 26.13.1 is out') && nd.info.includes('not measured on Node 27 (latest 27.1.0)'), JSON.stringify(nd.info));
  const all = await compare(recs, sources(), { today: TODAY });
  t('a repo with a missing record exits 1; its line says NO RECORD', exitCode(all) === 1 && /NO RECORD\s+none/.test(render(all)), render(all));
  t('only unknown left → exit 3; all fresh → exit 0', exitCode({ skills: [{ state: 'unknown' }, { state: 'fresh' }] }) === 3 && exitCode({ skills: [{ state: 'fresh' }] }) === 0);
  let asked = 0; await compare([1, 2, 3].map((i) => ({ name: `s${i}`, rec: good(`s${i}`, { npm: { 'pkg-a': '1.2.0' } }), problems: [] })), sources({ npm: async () => { asked++; return '1.2.0'; } }), { today: TODAY });
  t('each package is asked for once per run', asked === 1);

  // the City zip
  const skill = '---\nname: x\nversion: "2026-11-27T20:32:10Z"\n---\n# x\n';
  t('zip: the stamp from a stored SKILL.md', zipStamp(zipOf('midnight-city-direct-control/SKILL.md', skill, false)) === '2026-11-27T20:32:10Z');
  t('zip: the stamp from a deflated SKILL.md', zipStamp(zipOf('SKILL.md', skill, true)) === '2026-11-27T20:32:10Z');
  const throws = (f) => { try { f(); return false; } catch { return true; } };
  t('zip: not a zip, no SKILL.md, no stamp → an error, never a stamp', throws(() => zipStamp(Buffer.from('<html>'))) && throws(() => zipStamp(zipOf('README.md', skill, false))) && throws(() => zipStamp(zipOf('SKILL.md', '# no stamp', true))));
  t('zip: a SKILL.md deep inside a folder is not the skill\'s', throws(() => zipStamp(zipOf('a/b/SKILL.md', skill, false))));
  const multi = (() => {   // a zip with two SKILL.md files
    const a = zipOf('a/SKILL.md', skill, false), b = zipOf('b/SKILL.md', skill, false);
    const locA = a.subarray(0, a.length - 22 - 46 - 'a/SKILL.md'.length), cenA = a.subarray(locA.length, a.length - 22);
    const locB = b.subarray(0, b.length - 22 - 46 - 'b/SKILL.md'.length), cenB = Buffer.from(b.subarray(locB.length, b.length - 22)); cenB.writeUInt32LE(locA.length, 42);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(2, 8); end.writeUInt16LE(2, 10); end.writeUInt32LE(cenA.length + cenB.length, 12); end.writeUInt32LE(locA.length + locB.length, 16);
    return Buffer.concat([locA, locB, cenA, cenB, end]);
  })();
  t('zip: two SKILL.md files are refused (which skill is it?)', (() => { try { zipStamp(multi); return false; } catch (e) { return /more than one SKILL\.md/.test(e.message); } })());
  t('zip: a CRLF SKILL.md is read', zipStamp(zipOf('SKILL.md', skill.replace(/\n/g, '\r\n'), true)) === '2026-11-27T20:32:10Z');
  t('zip: a deflated SKILL.md over 2 MB is refused (no zip bomb)', throws(() => zipStamp(zipOf('SKILL.md', skill + 'x'.repeat(3 * 1024 * 1024), true))));
  t('zip: a version line outside the frontmatter is not the stamp', throws(() => zipStamp(zipOf('SKILL.md', '# x\n```\nversion: "2026-11-27T20:32:10Z"\n```\n', true))));
  t('zip: a stamp that is not an ISO time is refused', throws(() => zipStamp(zipOf('SKILL.md', '---\nversion: "2.3.0"\n---\n', true))));

  // the command line, offline. It reads the real date, so the made-up records say today: with a fixed day they'd be "too old" 31 days later
  for (const n of ['pinned', 'nopin', 'ranges', 'broken', 'none']) { const f = path.join(sk(n), RECORD); let rec; try { rec = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; } fs.writeFileSync(f, JSON.stringify({ ...rec, measured: new Date().toISOString().slice(0, 10) })); }
  const cli = (a) => { try { return { code: 0, out: execFileSync(process.execPath, [path.join(HERE, 'freshness.mjs'), ...a], { encoding: 'utf8' }) }; } catch (e) { return { code: e.status, out: e.stdout }; } };
  // a download with no length is cut off at the cap
  const http = await import('node:http');
  const srv = http.createServer((q, r) => { r.writeHead(200); const chunk = Buffer.alloc(1 << 20, 97); let n = 0; const go = () => { while (n < 8 && r.write(chunk)) n++; if (n >= 8) r.end(); else r.once('drain', () => { n++; go(); }); }; go(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { getCapped } = await import('./freshness.mjs');
  const capped = await getCapped(`http://127.0.0.1:${srv.address().port}/`, { max: 2 * 1024 * 1024 }).then(() => 'read', (e) => e.message);
  srv.close();
  t('a reply with no length stops at the size cap', /over 2097152 bytes/.test(capped), capped);
  const off = cli(['--offline', '--root', root]);
  t('cli --offline: no network, the record problems and missing records, exit 1', off.code === 1 && /\(offline\)/.test(off.out) && /NO RECORD none/.test(off.out) && /pins pkg-a 1\.2\.0/.test(off.out) && /· 1 ok$/.test(off.out.split('\n')[0]) && !/\d+ fresh|^fresh\s/m.test(off.out), off.out);
  const js = (() => { try { return JSON.parse(cli(['--offline', '--json', '--root', root]).out); } catch { return null; } })();
  t('cli --json is JSON; offline, nothing is called fresh', js?.skills.length === 5 && !js.skills.some((x) => x.state === 'fresh') && js.skills.some((x) => x.state === 'ok'), JSON.stringify(js?.skills?.map((x) => x.state)));
  fs.mkdirSync(path.join(sk('cityless')), { recursive: true }); fs.writeFileSync(path.join(sk('cityless'), RECORD), JSON.stringify(good('cityless', { measured: new Date().toISOString().slice(0, 10), city: { skill: null } })));
  t('cli --offline keeps a record\'s own gap UNKNOWN (no City stamp), never ok', /UNKNOWN\s+cityless/.test(cli(['--offline', '--root', root]).out));
  { const aged = (days) => { fs.writeFileSync(path.join(sk('cityless'), RECORD), JSON.stringify(good('cityless', { measured: new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10) }))); return (...a) => cli(['--offline', '--root', root, '--only', 'cityless', ...a]); };
    const old = aged(32), a = old(), b = old('--max-age', '90'), c = aged(28)();
    t('cli: with no --max-age, a record of 32 days is stale and one of 28 is not', a.code === 1 && /^STALE\s+cityless/m.test(a.out) && /3[23] days ago \(more than 30\)/.test(a.out) && b.code === 0 && c.code === 0, `${a.out}\n${b.out}\n${c.out}`); }
  fs.rmSync(sk('cityless'), { recursive: true });
  t('cli: an unknown option → exit 2', cli(['--fast']).code === 2);
  t('cli: a bad --max-age → exit 2 (also 1.5)', cli(['--offline', '--max-age', 'x']).code === 2 && cli(['--offline', '--max-age', '1.5']).code === 2);
  t('cli: --only with a name that is not a skill → exit 2', cli(['--offline', '--only', 'no-such-skill']).code === 2);
  const { gitTags, GIT_ENV, GIT_ARGS } = await import('./freshness.mjs');
  const ge = GIT_ENV(), ga = GIT_ARGS('o/r').join(' ');
  const src = fs.readFileSync(new URL('./freshness.mjs', import.meta.url), 'utf8');
  t('git runs from the temp folder, with askpass set to "true" both ways', /cwd: os\.tmpdir\(\)/.test(src) && ge.GIT_ASKPASS === 'true' && ge.SSH_ASKPASS === 'true' && /core\.askPass=true/.test(ga));
  t('git runs as a stranger: no gitconfig, no credential helper, no ssh, no prompt', ge.GIT_CONFIG_NOSYSTEM === '1' && ge.GIT_CONFIG_GLOBAL === '/dev/null' && ge.GIT_TERMINAL_PROMPT === '0' && ge.GIT_CEILING_DIRECTORIES === '/' && /credential\.helper= /.test(ga) && /core\.sshCommand=false/.test(ga) && !('GH_TOKEN' in ge) && !('GITHUB_TOKEN' in ge), JSON.stringify(ge) + ga);
  t('git tags of a repo that does not exist: an error, no prompt, within the timeout', await gitTags('halfhand-test-none/does-not-exist-29', 15_000).then(() => false, (e) => /could not list|no answer/.test(e.message)));
  // Valid, not young: a record's age is what freshness.mjs itself reports. Here it would turn every run red on the 31st day, with nothing changed
  const repo = cli(['--offline', '--max-age', '36500']);
  const noRec = [...repo.out.matchAll(/^NO RECORD (\S+)/gm)].map((m) => m[1]).join();
  t('this repo: every skill has a valid record (the two Compact kits too, since 0.13.0)', !/^STALE|record:/m.test(repo.out) && noRec === '' && / · [1-9]\d* ok\b/.test(repo.out), `${noRec}\n${repo.out}`);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`freshness test: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
