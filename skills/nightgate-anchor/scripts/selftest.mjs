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
r = run(['http', 'ids.json'], { STUB: 'echo' }); t('http asks the public route for these ids, and an answer without a verdict exits 1', r.code === 1 && r.o.includes(`https://api.preprod.odatano.dev/odata/v4/midnight-verify/verifyAttestation(contractAddress='${V}',attesterId='${A}',payloadHash='${H}')`), r);
r = run(['http', 'ids.json'], { STUB: '{"verified":true}', STATUS: '404' }); t('http: a 404 is a failure', r.code === 1 && /HTTP 404/.test(r.o), r);
for (const [v, code] of [['true', 0], ['false', 1], ['"true"', 1]]) { r = run(['http', 'ids.json'], { STUB: `{"verified":${v}}` }); t(`http: verified ${v} exits ${code}`, r.code === code, r); }
put('bad.json', { contractAddress: V, attesterId: A, payloadHash: "x',y='" }); r = run(['http', 'bad.json'], { STUB: '{"verified":true}' }); t('http refuses a value with quotes', r.code === 1, r);

for (const [name, old] of [['no file', null], ['a key without a newline', 'ODATANO_ACCESS_KEY=placeholder'], ['a key with a newline', 'ODATANO_ACCESS_KEY=placeholder\n'], ['Windows line ends', 'ODATANO_ACCESS_KEY=placeholder\r\n']]) {
  rm('.env'); if (old) put('.env', old); r = run(['seed']); const e = parseEnv(read('.env')), first = read('.env');
  t(`seed, ${name}: a 128-hex seed, the key untouched, mode 600, not printed`, r.code === 0 && /^[0-9a-f]{128}$/.test(e.NIGHTGATE_SEED_HEX) && (!old || e.ODATANO_ACCESS_KEY === 'placeholder') && (fs.statSync(path.join(D, '.env')).mode & 0o777) === 0o600 && !r.o.includes(e.NIGHTGATE_SEED_HEX), r.o);
  r = run(['seed']); t(`seed, ${name}: a second run refuses`, r.code === 1 && read('.env') === first, r.code);
}
for (const [name, old] of [['glued to the key', 'ODATANO_ACCESS_KEY=placeholderNIGHTGATE_SEED_HEX=ab'], ['commented out', '# NIGHTGATE_SEED_HEX=ab\n']]) { put('.env', old); r = run(['seed']); t(`seed refuses: ${name}`, r.code === 1 && read('.env') === old, r); }

put('.env', 'X="abc\n'); r = run(['seed']); { const e = parseEnv(read('.env')); t('seed after a line with an open quote still reads back, and that line is unchanged', r.code === 0 && /^[0-9a-f]{128}$/.test(e.NIGHTGATE_SEED_HEX) && e.X === parseEnv('X="abc\n').X, r); }

rm('.env'); put('.env.new', 'X=1'); put('.env', 'K=1'); r = run(['seed']); t('seed: a file left halfway is named, nothing changed', r.code === 1 && /left from a run/.test(r.o) && read('.env') === 'K=1', r); rm('.env', '.env.new');
put('real.env', 'K=1'); fs.symlinkSync('real.env', path.join(D, '.env')); r = run(['seed']); t('seed: a linked .env stays a link, its target gets the seed', r.code === 0 && fs.lstatSync(path.join(D, '.env')).isSymbolicLink() && parseEnv(read('real.env')).NIGHTGATE_SEED_HEX?.length === 128, r); rm('.env', 'real.env');

const LAND0 = { status: 'succeeded', chainStatus: 'success' };
put('record.json', 'abc');
r = run(['args', 'record.json', V]); const a1 = read('anchor-args.json'), j1 = JSON.parse(a1);
t('args: the sha256 of the bytes', /^ba7816bf8f01cfea[0-9a-f]{32}b410ff61f20015ad$/.test(j1.payloadHash) && j1.contractAddress === V, j1);
t('args: the idempotency key is made from the hash alone, no date', j1.idempotencyKey === `anchor-${j1.payloadHash.slice(0, 32)}`, j1);
put('anchor.json', LAND0); run(['args', 'record.json', V]); t('args: a good run clears an older answer', !has('anchor.json')); t('args: the same record gives the same idempotency key', read('anchor-args.json') === a1);
put('record.json', 'abd'); run(['args', 'record.json', V]); t('args: another record gives another key', JSON.parse(read('anchor-args.json')).idempotencyKey !== j1.idempotencyKey);
put('record.json', ''); r = run(['args', 'record.json', V]); t('args: an empty record is refused', r.code === 1, r);
for (const [name, args] of [['a missing record', ['args', 'none.json', V]], ['a bad vault', ['args', 'ids.json', 'PASTE_THE_VAULT_ADDRESS']]]) { for (const f of ['anchor-args.json', 'anchor.json', 'mine.json', 'mine-fake.json']) put(f, '{}'); r = run(args); t(`args: ${name} leaves no older files to anchor or verify`, r.code > 0 && !['anchor-args.json', 'anchor.json', 'mine.json', 'mine-fake.json'].some(has), r); }

const check = { tool: 'verify_attestation', args: { contractAddress: V, attesterId: A, payloadHash: H } }, LAND = { status: 'succeeded', chainStatus: 'success', txId: 'x', payloadHash: H, check };
for (const [name, body, code, say, mine] of [
  ['landed', LAND, 0, /LANDED/, true],
  ['chain success but not succeeded', { ...LAND, status: 'failed', errorCode: 'NEW' }, 1, /NOT CONFIRMED/, true],
  ['succeeded, chain failure', { ...LAND, chainStatus: 'failure', next: 'READ-NEXT' }, 1, /READ-NEXT[\s\S]*NOT CONFIRMED/, true],
  ['succeeded, no chain status', { status: 'succeeded', check }, 1, /NOT CONFIRMED/, true],
  ['pending', { status: 'pending', next: 'READ-NEXT', check }, 1, /READ-NEXT[\s\S]*NOT CONFIRMED/, true],
  ['failed, unknown code, with a txId', { status: 'failed', txId: 'x', errorCode: 'NEW', check }, 1, /NOT CONFIRMED.*Verify mine\.json first/, true],
  ['the same without check: the ids come from the call', { status: 'failed', txId: 'x', errorCode: 'NEW', attesterId: A }, 1, /NOT CONFIRMED.*mine\.json/, true],
  ['the same without check or attester', { status: 'failed', txId: 'x', errorCode: 'NEW' }, 1, /NOT CONFIRMED/, false],
  ['failed, unknown code, no txId', { status: 'failed', errorCode: 'NEW', errorMessage: 'WHY' }, 1, /WHY[\s\S]*NOT ANCHORED/, false],
  ['refused by the chain, with a txId', { status: 'failed', txId: 'x', errorCode: 'REJECTED' }, 1, /NOT ANCHORED\. Nothing/, false],
  ['refused by the node', { status: 'failed', txId: 'x', errorCode: '1010/104' }, 1, /NOT ANCHORED\. Nothing/, false],
  ...['CHAIN_EXECUTION_FAILED', 'CHAIN_EXECUTION_FAILED_UNCONFIRMED', 'TX_FAILED'].map((c) => [`on chain without effect: ${c}`, { status: 'failed', txId: 'x', errorCode: c, next: 'READ-NEXT' }, 1, /READ-NEXT[\s\S]*NOT ANCHORED\. On chain/, false]),
  ...['BROADCAST_NOT_INCLUDED', 'POOL_INVALID', 'SPONSOR_ATTEMPT_REJECTED'].map((c) => [`not on chain: ${c}`, { status: 'failed', txId: 'x', errorCode: c, next: 'READ-NEXT' }, 1, /READ-NEXT[\s\S]*NOT ANCHORED\. Nothing/, false]),
  ['no sponsor, nothing sent', { status: 'failed', errorCode: 'SPONSOR_DUST_UNAVAILABLE' }, 1, /NOT ANCHORED\. Nothing/, false],
  ['no sponsor, but a txId', { status: 'failed', txId: 'x', errorCode: 'SPONSOR_DUST_UNAVAILABLE', check }, 1, /NOT CONFIRMED/, true],
  ['succeeded, chain pending', { ...LAND, chainStatus: 'pending' }, 1, /NOT CONFIRMED/, true],
  ['succeeded, chain dropped', { ...LAND, chainStatus: 'dropped' }, 1, /NOT CONFIRMED/, true],
  ['a wrong version', 'EraMismatchError: WHY', 1, /WHY[\s\S]*NO CLEAR ANSWER.*Troubleshooting/, false],
  ['another record, named without check', { status: 'succeeded', chainStatus: 'success', attesterId: A, contractAddress: V, payloadHash: '4'.repeat(64) }, 1, /WRONG RECORD/, false],
  ['a refusal', { httpStatus: 402, code: null, message: 'WHY' }, 1, /WHY[\s\S]*REFUSED/, false],
  ['HTTP 401 as text', 'NIGHTGATE request failed with HTTP 401', 1, /HTTP 401[\s\S]*REFUSED/, false],
  ['a silent sponsor', 'the sponsor did not answer; it may have taken the transaction', 1, /NO CLEAR ANSWER/, false],
  ['HTTP 503', { httpStatus: 503, message: 'busy' }, 1, /NO CLEAR ANSWER/, false],
  ['an empty file', '', 1, /NO CLEAR ANSWER/, false],
  ['another record', { ...LAND, check: { args: { ...check.args, payloadHash: '4'.repeat(64) } } }, 1, /WRONG RECORD/, false],
  ['another vault', { ...LAND, check: { args: { ...check.args, contractAddress: '5'.repeat(64) } } }, 1, /WRONG RECORD/, false]]) {
  put('anchor-args.json', { payloadHash: H, contractAddress: V }); put('mine.json', 'OLD'); put('mine-fake.json', 'OLD'); put('anchor.json', body); r = run(['result', 'anchor.json']);
  const right = !mine || (JSON.stringify(JSON.parse(read('mine.json'))) === JSON.stringify(check.args) && JSON.stringify(JSON.parse(read('mine-fake.json'))) === JSON.stringify({ ...check.args, payloadHash: '0' + H.slice(1) }));
  t(`result: ${name}`, r.code === code && say.test(r.o) && /^LANDED\./m.test(r.o) === (code === 0) && (code === 0 || !/LANDED\./.test(r.o)) && has('mine.json') === mine && has('mine-fake.json') === mine && right, r);
}
rm('anchor.json'); r = run(['result', 'anchor.json']); t('result: no answer file', r.code === 1 && /did not run/.test(r.o), r);
console.log(bad ? `${bad} of ${n} FAILED` : `selftest: all ${n} passed`); process.exit(bad ? 1 : 0);
