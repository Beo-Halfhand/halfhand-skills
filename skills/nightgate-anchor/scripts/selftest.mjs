// node selftest.mjs: tests steps.mjs in a temp folder. No network (fetch is a stub), no key, no real seed kept.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
const STEPS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'steps.mjs');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'nga-')); process.on('exit', () => fs.rmSync(D, { recursive: true, force: true }));
const [V, A, H] = ['1', '2', '3'].map((c) => c.repeat(64));
fs.writeFileSync(path.join(D, 'stub.mjs'), 'globalThis.fetch = async (u) => { const { STUB, STATUS } = process.env; if (STUB === "down") throw new Error("down"); return { status: Number(STATUS ?? 200), text: async () => STUB === "echo" ? JSON.stringify({ url: u }) : STUB }; };\n');
const run = (args, env = {}) => { const r = spawnSync(process.execPath, ['--import', path.join(D, 'stub.mjs'), STEPS, ...args], { cwd: D, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } }); return { code: r.status, o: r.stdout + r.stderr }; };
const put = (f, t) => fs.writeFileSync(path.join(D, f), typeof t === 'string' ? t : JSON.stringify(t)), read = (f) => fs.readFileSync(path.join(D, f), 'utf8'), has = (f) => fs.existsSync(path.join(D, f)), rm = (...f) => f.forEach((x) => fs.rmSync(path.join(D, x), { force: true }));
let bad = 0, n = 0; const t = (name, ok, got) => { n++; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(got)}`}`); };

for (const a of [[], ['--help'], ['sed'], ['http'], ['args', 'x'], ['args', 'x', 'nothex'], ['result'], ['example', 'x']]) { const r = run(a); t(`usage for ${JSON.stringify(a)}`, r.code === 2 && /usage/.test(r.o), r); }

const rec = { event: 'receipt_anchored', network: 'preprod', vault: V, attesterId: A, receipt: H };
let r = run(['example'], { STUB: JSON.stringify({ x: [{ ...rec, network: 'mainnet', receipt: '9'.repeat(64) }, { y: rec }] }) });
t('example takes the preprod receipt', r.code === 0 && JSON.parse(read('real.json')).payloadHash === H, r);
const f = JSON.parse(read('fake.json')); t('the control differs in one character of the hash only', f.payloadHash === '0' + H.slice(1) && f.attesterId === A && f.contractAddress === V, f);
rm('real.json', 'fake.json');
for (const [name, env] of [['an empty feed', { STUB: '{}' }], ['a web page', { STUB: '<html>', STATUS: '404' }], ['no network', { STUB: 'down' }], ['a record with a bad id', { STUB: JSON.stringify([{ ...rec, vault: "x'" }]) }]]) { r = run(['example'], env); t(`example: ${name} fails and writes nothing`, r.code === 1 && !has('real.json'), r); }

put('ids.json', { contractAddress: V, attesterId: A, payloadHash: H });
r = run(['http', 'ids.json'], { STUB: 'echo' }); t('http asks the public route for these ids', r.code === 0 && r.o.includes(`midnight-verify/verifyAttestation(contractAddress='${V}',attesterId='${A}',payloadHash='${H}')`), r);
r = run(['http', 'ids.json'], { STUB: 'nope', STATUS: '404' }); t('http: a 404 is a failure', r.code === 1 && /HTTP 404/.test(r.o), r);
put('bad.json', { payloadHash: "x',y='" }); r = run(['http', 'bad.json'], { STUB: 'echo' }); t('http refuses a value with quotes', r.code === 1, r);

for (const [name, old] of [['no file', null], ['a key without a newline', 'ODATANO_ACCESS_KEY=placeholder'], ['a key with a newline', 'ODATANO_ACCESS_KEY=placeholder\n'], ['Windows line ends', 'ODATANO_ACCESS_KEY=placeholder\r\n']]) {
  rm('.env'); if (old) put('.env', old); r = run(['seed']); const e = parseEnv(read('.env')), first = read('.env');
  t(`seed, ${name}: a 128-hex seed, the key untouched, mode 600, not printed`, r.code === 0 && /^[0-9a-f]{128}$/.test(e.NIGHTGATE_SEED_HEX) && (!old || e.ODATANO_ACCESS_KEY === 'placeholder') && (fs.statSync(path.join(D, '.env')).mode & 0o777) === 0o600 && !r.o.includes(e.NIGHTGATE_SEED_HEX), r.o);
  r = run(['seed']); t(`seed, ${name}: a second run refuses`, r.code === 1 && read('.env') === first, r.code);
}
for (const [name, old] of [['glued to the key', 'ODATANO_ACCESS_KEY=placeholderNIGHTGATE_SEED_HEX=ab'], ['commented out', '# NIGHTGATE_SEED_HEX=ab\n']]) { put('.env', old); r = run(['seed']); t(`seed refuses: ${name}`, r.code === 1 && read('.env') === old, r); }

put('.env', 'X="abc\n'); r = run(['seed']); { const e = parseEnv(read('.env')); t('seed after a line with an open quote still reads back, and that line is unchanged', r.code === 0 && /^[0-9a-f]{128}$/.test(e.NIGHTGATE_SEED_HEX) && e.X === parseEnv('X="abc\n').X, r); }

put('record.json', 'abc');
r = run(['args', 'record.json', V]); const a1 = read('anchor-args.json'), j1 = JSON.parse(a1);
t('args: the sha256 of the bytes', /^ba7816bf8f01cfea[0-9a-f]{32}b410ff61f20015ad$/.test(j1.payloadHash) && j1.contractAddress === V, j1);
run(['args', 'record.json', V]); t('args: the same record gives the same idempotency key', read('anchor-args.json') === a1);
put('record.json', 'abd'); run(['args', 'record.json', V]); t('args: another record gives another key', JSON.parse(read('anchor-args.json')).idempotencyKey !== j1.idempotencyKey);
put('record.json', ''); r = run(['args', 'record.json', V]); t('args: an empty record is refused', r.code === 1, r);

const check = { tool: 'verify_attestation', args: { contractAddress: V, attesterId: A, payloadHash: H } };
for (const [name, body, code, say, mine] of [
  ['landed', { status: 'succeeded', chainStatus: 'success', txId: 'x', check }, 0, /LANDED/, true],
  ['succeeded, chain failure', { status: 'succeeded', chainStatus: 'failure', next: 'n', check }, 1, /NOT CONFIRMED/, true],
  ['succeeded, no chain status', { status: 'succeeded', check }, 1, /NOT CONFIRMED/, true],
  ['pending', { status: 'pending', next: 'run it again', check }, 1, /NOT CONFIRMED/, true],
  ['failed, may be on chain', { status: 'failed', txId: 'x', errorCode: 'NEW', next: 'run check', check }, 1, /Verify mine.json first/, true],
  ['failed, not on chain', { status: 'failed', errorCode: 'REJECTED', next: 'Nothing is on chain.' }, 1, /NOT ANCHORED/, false],
  ['an error text', 'NIGHTGATE request failed with HTTP 401', 1, /HTTP 401/, false],
  ['an empty file', '', 1, /NOT ANCHORED/, false]]) {
  rm('mine.json', 'mine-fake.json'); put('anchor.json', body); r = run(['result', 'anchor.json']);
  t(`result: ${name}`, r.code === code && say.test(r.o) && (code === 0 || !/LANDED\./.test(r.o)) && has('mine.json') === mine, r);
}
console.log(bad ? `${bad} of ${n} FAILED` : `selftest: all ${n} passed`); process.exit(bad ? 1 : 0);
