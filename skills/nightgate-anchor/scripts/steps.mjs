// The small jobs around an anchor, so no step needs shell tricks, curl or jq. Needs nothing but Node.
//   node steps.mjs example                 take one real record from halfhand.dev's public feed → real.json, and fake.json (one hash character changed)
//   node steps.mjs http <ids.json>         the same check as verify_attestation, over ODATANO's public route, no key
//   node steps.mjs seed [.env]             add a new seed to the file, mode 600; refuses if one is there; never prints it
//   node steps.mjs args <record> <vault>   hash the file → anchor-args.json, with an idempotency key that stays the same on every retry
//   node steps.mjs result <anchor.json>    did it land? writes mine.json and mine-fake.json to verify; exit 0 only for a landed anchor
// Exit: 0 yes, 1 no or failed, 2 wrong usage.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { parseEnv } from 'node:util';

const FEED = 'https://halfhand.dev/payconfirm.json';
const VERIFY = 'https://api.preprod.odatano.dev/odata/v4/midnight-verify';
const HEX64 = /^[0-9a-f]{64}$/;
const [cmd, a, b, ...rest] = process.argv.slice(2);
const usage = (why) => { console.error(`${why ? `${why}\n` : ''}usage: node steps.mjs example | http <ids.json> | seed [.env] | args <record> <vault> | result <anchor.json>`); process.exit(2); };
const no = (why) => { console.error(why); process.exit(1); };
const write = (f, o) => { fs.writeFileSync(f, `${JSON.stringify(o)}\n`); return f; };
const flip = (h) => (h[0] === '0' ? '1' : '0') + h.slice(1);
const pair = (ids, real, fake) => { write(real, ids); write(fake, { ...ids, payloadHash: flip(ids.payloadHash) }); };
const get = async (url) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(30000) }); return { status: r.status, text: await r.text() }; } catch (e) { return no(`no answer from ${new URL(url).host}: ${e.cause?.code ?? e.message}`); } };
const json = (t) => { try { return JSON.parse(t); } catch { return undefined; } };

if (cmd === 'example' && !a) {
  const { status, text } = await get(FEED);
  let found;
  const look = (v) => {
    if (found || !v || typeof v !== 'object') return;
    if (v.event === 'receipt_anchored' && v.network === 'preprod' && [v.vault, v.attesterId, v.receipt].every((x) => HEX64.test(x))) { found = v; return; }
    Object.values(v).forEach(look);
  };
  look(json(text));
  if (!found) no(`no anchored receipt in ${FEED} (HTTP ${status}). Ask any record's owner for the vault, attesterId and payloadHash.`);
  pair({ contractAddress: found.vault, attesterId: found.attesterId, payloadHash: found.receipt }, 'real.json', 'fake.json');
  console.log('wrote real.json and fake.json');
} else if (cmd === 'http' && a && !b) {
  const ids = json(fs.readFileSync(a, 'utf8')) ?? no(`${a} is not JSON`);
  const bad = Object.entries(ids).find(([k, v]) => !/^\w+$/.test(k) || !/^[\w-]+$/.test(v));
  if (bad) no(`${a}: "${bad[0]}" has a value that can't go in the address`);
  const { status, text } = await get(`${VERIFY}/verifyAttestation(${Object.entries(ids).map(([k, v]) => `${k}='${v}'`).join(',')})`);
  console.log(text);
  if (status !== 200) no(`HTTP ${status}`);
} else if (cmd === 'seed' && !b) {
  const file = a ?? '.env';
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (old.includes('NIGHTGATE_SEED_HEX')) no(`${file} already names a seed; not touching it`);
  const seed = randomBytes(64).toString('hex');
  const next = `${old}${old && !old.endsWith('\n') ? '\n' : ''}NIGHTGATE_SEED_HEX=${seed}\n`;
  const [was, now] = [parseEnv(old), parseEnv(next)];
  if (now.NIGHTGATE_SEED_HEX !== seed || Object.keys(was).some((k) => was[k] !== now[k])) no(`${file} has a line that would swallow the seed (an open quote?). Nothing written.`);
  const tmp = `${file}.new`;
  fs.writeFileSync(tmp, next, { mode: 0o600, flag: 'wx' }); fs.renameSync(tmp, file);
  console.log(`wrote a new seed to ${file} (mode 600). Back it up offline.`);
} else if (cmd === 'args' && a && b && !rest.length) {
  if (!HEX64.test(b)) usage('the vault is 64 lowercase hex characters');
  const bytes = fs.readFileSync(a);
  if (!bytes.length) no(`${a} is empty`);
  const payloadHash = createHash('sha256').update(bytes).digest('hex');
  write('anchor-args.json', { payloadHash, contractAddress: b, idempotencyKey: `anchor-${payloadHash.slice(0, 32)}` });
  console.log(`payloadHash ${payloadHash}\nwrote anchor-args.json`);
} else if (cmd === 'result' && a && !b) {
  const text = fs.readFileSync(a, 'utf8'), j = json(text);
  if (!j || typeof j !== 'object') no(`NOT ANCHORED by this call. ${a} holds: ${text.trim().slice(0, 500) || '(nothing)'}`);
  for (const k of ['status', 'chainStatus', 'errorCode', 'errorMessage', 'attesterId', 'txId', 'txHash', 'anchorTxId', 'anchorTxHash', 'next']) if (j[k] != null) console.log(`${k}: ${j[k]}`);
  const ids = j.check?.args, ready = HEX64.test(ids?.payloadHash);
  if (ready) pair(ids, 'mine.json', 'mine-fake.json');
  if (j.status === 'succeeded' && j.chainStatus === 'success') {
    if (!ready) no('LANDED, but the answer has no check to verify with. Verify it by its vault, attesterId and payloadHash.');
    console.log('LANDED. Now verify mine.json (must be true) and mine-fake.json (must be false).');
  } else no(ready ? 'NOT CONFIRMED: it may be on chain. Verify mine.json first. Do what "next" says only after that.' : 'NOT ANCHORED by this call. Do what "next" says.');
} else usage();
