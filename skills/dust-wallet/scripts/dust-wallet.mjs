#!/usr/bin/env node
// dust-wallet.mjs: a self-funded Midnight wallet that pays its own fees in DUST (Ledger 9 stack, wallet SDK 2).
//
//   node dust-wallet.mjs init    <name>          make a seed (mode 600) and write the funding address to a file
//   node dust-wallet.mjs address <name>          write the funding address to a file again (no network)
//   node dust-wallet.mjs balance <name>          sync (the first time from genesis), save, print tNIGHT / DUST / registration
//   node dust-wallet.mjs dust    <name>          dry run: sync, show what a registration would do and cost, send nothing
//   node dust-wallet.mjs dust    <name> --send   register the wallet's NIGHT for DUST (one transaction), wait for spendable DUST
//   node dust-wallet.mjs fee-test <name>          dry run: what a 1 tNIGHT transfer to your own address would pay in DUST
//   node dust-wallet.mjs fee-test <name> --send   send that transfer once, to prove the wallet pays its own fee
//                                                it sends one per wallet; --send --again sends another
//   node dust-wallet.mjs self-test               offline checks: refusals, masking, lock, seed file mode, resend guard
//
// Env (no default endpoints, no public fallback; put them in a .env and run `node --env-file=.env dust-wallet.mjs …`):
//   MIDNIGHT_NETWORK      preview or preprod, required for every command (no default). mainnet is refused.
//                         init and address check any endpoints that are set against it, as balance and dust do.
//   MIDNIGHT_NODE_WS      node websocket, wss://…
//   MIDNIGHT_INDEXER      indexer GraphQL over https://…
//   MIDNIGHT_INDEXER_WS   indexer GraphQL over wss://…
//   MIDNIGHT_PROOF_SERVER optional http://host:port of a Ledger 9 proof server; without it the wallet proves in-process (WASM)
//   DUST_WALLET_DIR       optional, default ./.dust-wallet (one folder per wallet name, mode 700)
//   DUST_PER_CALL         optional, DUST per contract call for the "about N calls" line (default 0.8)
//   SYNC_STALL_MIN, SYNC_SAVE_MIN   optional, minutes without progress before a sync stops (5), and between saves of a first sync (3)
//   DUST_FEE_OVERHEAD     optional, DUST added to every fee (default 0.3, as in Midnight's own guides). It is spent, not
//                         returned, so a lower value makes each transaction cheaper. 0 is refused.
//
// Never printed: the seed, keys, endpoint URLs (only their hosts), query strings. All output passes a mask first.
// A host can carry a key too (Demeter puts it in the first label), so the mask covers host labels.
// One process per wallet: a lock file stops a second process opening the same wallet.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { inspect } from 'node:util';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// ---------- 1. mask everything this process writes (installed before any SDK module loads) ----------
const MASKS = [
  [/[^\s/@.'"<>]+(?=\.midnight-(?:preprod|preview|mainnet)\.[a-z0-9-]+\.dmtr\.host\b)/gi, '***'], // Demeter: key = first host label
  [/\bmidnight(?:graphql|rpc)1[a-z0-9]{6,}/gi, 'demeter-key-***'],
  [/(\/\/(?:[^\s/?#@]*@)?)(?=[a-z0-9_-]*\d)[a-z0-9_-]{24,}(?=\.)/gi, '$1***'], // any provider: a long first host label with a digit in it
  [/([?&](?:project_id|api[_-]?key|apikey|auth|access[_-]?token|key|token|secret)(?:=|%3D))[^&\s"'<>]+/gi, '$1***'],
  [/night(preprod|preview|mainnet)[A-Za-z0-9]{32}/g, 'night$1***'],
  [/(\/\/)[^@\s/'"]+@/g, '$1***@'],
  [/\b(bearer\s+)[^\s"',]+/gi, '$1***'],
  [/\bmn_[a-z_]+1[02-9ac-hj-np-z]{20,}/g, 'mn_***'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, 'uuid-***'],
  [/\b((?:wss?|https?):\/\/[^/\s'"?#]+)[/?#][^\s'")]*/g, '$1/…'], // any URL: host only, path and query hidden (keys can sit in a path)
];
// Second layer: the exact secrets in the endpoint URLs this process was given, wherever a library prints them.
const SECRETS = new Set();
export function learnSecrets(env) {
  const plain = /^(preprod|preview|testnet|devnet|midnight|indexer|public|api|rpc|node|graphql|subscriptions?|v\d+)$/i; // ordinary words, not keys
  const add = (v) => { if (plain.test(v)) return; for (const x of [v, (() => { try { return decodeURIComponent(v); } catch { return v; } })()]) if (x && x.length >= 6) SECRETS.add(x); };
  for (const k of ['MIDNIGHT_NODE_WS', 'MIDNIGHT_INDEXER', 'MIDNIGHT_INDEXER_WS', 'MIDNIGHT_PROOF_SERVER']) {
    let u; try { u = new URL(env[k]); } catch { continue; }
    add(u.username); add(u.password); for (const v of u.searchParams.values()) add(v);
    for (const part of u.pathname.split('/')) add(part);
    const label = u.hostname.split('.')[0]; if (/\.dmtr\.host$/i.test(u.hostname) ? !/^midnight-/.test(label) : label.length >= 24 && /\d/.test(label)) add(label);
  }
}
const byShape = (s) => MASKS.reduce((v, [re, to]) => v.replace(re, to), s);
export const mask = (s) => { let t = String(s); for (const x of SECRETS) t = t.replaceAll(x, '***'); return byShape(t); };
learnSecrets(process.env);
const hostOf = (url) => mask(`//${new URL(url).host}`).slice(2); // the host, without a key some providers put in it
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => write(typeof chunk === 'string' || Buffer.isBuffer(chunk) ? mask(chunk.toString()) : chunk, ...rest);
}

const t0 = Date.now();
const log = (m) => console.log(`${new Date().toISOString()} [${Math.round((Date.now() - t0) / 1000)}s] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (b) => Buffer.from(b).toString('hex');
const DUST_UNIT = 10n ** 15n; // SPECK per DUST
const fmtDust = (speck) => (Number(speck / 10n ** 12n) / 1000).toFixed(3);
const fmtNight = (star) => (Number(star) / 1e6).toFixed(6).replace(/\.?0+$/, '');
// Added to every fee. A DUST spend has no refund, so it is spent each time (a first registration is the exception).
// The default is the value in Midnight's wallet guides. 0 is refused: on a quiet chain a fee can round to 0, and the
// node refuses a transaction whose fee is 0 (Custom error: 117).
export function feeOverhead(env = process.env) {
  const v = String(env.DUST_FEE_OVERHEAD ?? '').trim() || '0.3';
  if (!/^\d+(\.\d{1,15})?$/.test(v)) throw new Error('DUST_FEE_OVERHEAD must be a number of DUST, for example 0.3');
  const [i, d = ''] = v.split('.');
  const speck = BigInt(i) * DUST_UNIT + BigInt(d.padEnd(15, '0'));
  if (speck === 0n || speck > 10n * DUST_UNIT) throw new Error('DUST_FEE_OVERHEAD must be above 0 and at most 10');
  return speck;
}

// Minutes from the environment: a number above 0, or stop.
export function minutes(name, dflt, env = process.env) {
  const v = String(env[name] ?? '').trim(); if (!v) return dflt;
  const n = Number(v); if (!(n > 0 && n <= 1440)) throw new Error(`${name} must be a number of minutes above 0 and at most 1440`);
  return n;
}

// ---------- 2. config and refusals ----------
const NETWORKS = ['preview', 'preprod'];
const ENDPOINT_VARS = { node: 'MIDNIGHT_NODE_WS', indexer: 'MIDNIGHT_INDEXER', indexerWS: 'MIDNIGHT_INDEXER_WS', proofServer: 'MIDNIGHT_PROOF_SERVER' };
// MIDNIGHT_NETWORK is required: no default. The funding address differs per network, so a guess writes the wrong one.
function networkOf(env) {
  const network = String(env.MIDNIGHT_NETWORK ?? '').trim().toLowerCase();
  if (!network) {
    const named = new Set();
    for (const v of Object.values(ENDPOINT_VARS)) { try { const m = new URL(env[v]).hostname.toLowerCase().match(/preprod|preview/); if (m) named.add(m[0]); } catch { /* unset or not a URL */ } }
    const hint = named.size === 1 ? ` Your endpoint hosts name ${[...named][0]}, so you probably want MIDNIGHT_NETWORK=${[...named][0]}.` : '';
    throw new Error(`MIDNIGHT_NETWORK is not set: set it to preview or preprod in your .env. There is no default, because the funding address differs per network.${hint}`);
  }
  if (!NETWORKS.includes(network)) throw new Error(`refusing: MIDNIGHT_NETWORK must be preview or preprod (got ${network}). This tool never touches mainnet.`);
  return network;
}
// The same checks for every command: scheme, no mainnet, and a host that names a network must name this one.
function checkEndpoints(c) {
  const scheme = { node: /^wss?:$/, indexer: /^https?:$/, indexerWS: /^wss?:$/, proofServer: /^https?:$/ };
  for (const k of Object.keys(ENDPOINT_VARS)) {
    if (!c[k]) continue;
    let u; try { u = new URL(c[k]); } catch { throw new Error(`${k}: not a URL`); }
    if (!scheme[k].test(u.protocol)) throw new Error(`${k}: wrong scheme ${u.protocol}`);
    if (u.username || u.password) throw new Error(`${k}: a URL with user:password@ doesn't work here; use the provider's key-in-URL form`);
    if (/mainnet/i.test(c[k])) throw new Error(`refusing: the ${k} endpoint names mainnet`);
    const named = u.hostname.toLowerCase().match(/preprod|preview|testnet|devnet/);
    if (named && named[0] !== c.network) throw new Error(`refusing: the ${k} host names ${named[0]} but MIDNIGHT_NETWORK is ${c.network}`);
  }
  return c;
}
const endpointsOf = (env, network) => ({ network, node: env.MIDNIGHT_NODE_WS, indexer: env.MIDNIGHT_INDEXER, indexerWS: env.MIDNIGHT_INDEXER_WS, proofServer: env.MIDNIGHT_PROOF_SERVER || null });
// balance and dust: all three endpoints required.
export function config(env = process.env) {
  const c = endpointsOf(env, networkOf(env));
  const missing = ['MIDNIGHT_NODE_WS', 'MIDNIGHT_INDEXER', 'MIDNIGHT_INDEXER_WS'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`not set: ${missing.join(', ')} (no public fallback; see references/endpoints.md)`);
  return checkEndpoints(c);
}
// init and address: no network is used, so endpoints may be unset; any that are set get the same checks as config().
export function addressConfig(env = process.env) {
  return checkEndpoints(endpointsOf(env, networkOf(env)));
}
export const describe = (c) => ['node', 'indexer', 'indexerWS', 'proofServer'].map((k) => `${k.padEnd(11)} ${c[k] ? hostOf(c[k]) : k === 'proofServer' ? '(in-process WASM prover)' : '-'}`);
const httpOf = (wsUrl) => { const u = new URL(wsUrl); u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:'; return u.toString().replace(/\/$/, ''); };

// ---------- 3. files: seed (600), state (600), address (644), lock ----------
const ROOT = path.resolve(process.env.DUST_WALLET_DIR || '.dust-wallet');
export function filesOf(name, root = ROOT) {
  if (!/^[a-z0-9_][a-z0-9_-]{0,31}$/i.test(name ?? '')) throw new Error('wallet name: 1-32 letters, digits, - or _, not starting with -');
  const dir = path.join(root, name);
  return { dir, seed: path.join(dir, 'seed'), state: path.join(dir, 'state.json'), address: path.join(dir, 'address'), lock: path.join(dir, 'lock'), pending: path.join(dir, 'pending.json'), sent: path.join(dir, 'sent.json'), network: path.join(dir, 'network') };
}
function readSeed(f) {
  if (!fs.existsSync(f.seed)) throw new Error(`no seed for this wallet: run init first`);
  const mode = fs.statSync(f.seed).mode & 0o777;
  if (mode & 0o077) throw new Error(`seed file mode is ${mode.toString(8)}; run chmod 600 on it first`);
  const s = fs.readFileSync(f.seed, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/i.test(s)) throw new Error('seed file is not 64 hex characters');
  SECRETS.add(s); // never expected in any output; masked if a library ever tries
  return Uint8Array.from(Buffer.from(s, 'hex'));
}
export function makeSeed(f) {
  fs.mkdirSync(f.dir, { recursive: true, mode: 0o700 }); fs.chmodSync(f.dir, 0o700);
  if (fs.existsSync(f.seed)) return false; // never overwrite a seed
  fs.writeFileSync(f.seed, crypto.randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  return true;
}
// One folder, one network: its saved state, its notes and its proof of payment all belong to one chain.
export function oneNetwork(f, network) {
  if (!fs.existsSync(f.dir)) throw new Error('no seed for this wallet: run init first');
  const kept = fs.existsSync(f.network) ? fs.readFileSync(f.network, 'utf8').trim() : ''; let is = kept || null;
  if (!is && fs.existsSync(f.address)) is = fs.readFileSync(f.address, 'utf8').match(/^mn_addr_([a-z]+)1/)?.[1] ?? null; // made before 0.2.0
  if (is && is !== network) throw new Error(`this wallet was made for ${is} and MIDNIGHT_NETWORK is ${network}: use another wallet name for ${network} (init <new name>)`);
  if (!kept) fs.writeFileSync(f.network, `${network}\n`, { mode: 0o644 });
}
export function lock(f) {
  if (!fs.existsSync(f.dir)) throw new Error('no seed for this wallet: run init first');
  const take = () => fs.writeFileSync(f.lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  const other = () => new Error('another process just took over this wallet: one process per wallet');
  try { take(); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    try {
    const pidIn = (file) => { const t = fs.readFileSync(file, 'utf8').trim(); return /^[1-9]\d*$/.test(t) ? Number(t) : null; };
    const pid = pidIn(f.lock);
    if (pid === null && Date.now() - fs.statSync(f.lock).mtimeMs < 10_000) throw new Error('another process is just opening this wallet: one process per wallet');
    let alive = false; if (pid) { try { process.kill(pid, 0); alive = true; } catch (k) { alive = k.code === 'EPERM'; } }
    if (alive && pid !== process.pid) throw new Error(`wallet is in use by process ${pid}: one process per wallet. Wait for it, or stop it.`);
    // Move the dead lock aside, then look at what was moved: if another process took over in between, give it back.
    const aside = `${f.lock}.${process.pid}`; fs.renameSync(f.lock, aside);
    if (pidIn(aside) !== pid) { fs.renameSync(aside, f.lock); throw other(); }
    fs.unlinkSync(aside); take();
    } catch (k) { throw k.code === 'ENOENT' || k.code === 'EEXIST' ? other() : k; } // lost the race for a dead lock
  }
  const release = () => { try { if (fs.readFileSync(f.lock, 'utf8').trim() === String(process.pid)) fs.unlinkSync(f.lock); } catch { /* gone */ } };
  process.on('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => process.exit(128 + ({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1 })[sig]));
  return release;
}

// Written just before a transaction is sent, removed once the chain or the node has answered. If the process dies in
// between, the next --send looks the transaction up first and refuses to send another until it landed or ran out of time.
const writeJson = (file, o) => {
  const tmp = `${file}.tmp`; fs.rmSync(tmp, { force: true });
  const fd = fs.openSync(tmp, 'wx', 0o600); try { fs.writeFileSync(fd, JSON.stringify(o)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } // on the disk, not only in memory
  fs.renameSync(tmp, file);
};
// sent.json: every transaction this script sent that landed. It is what makes fee-test --send safe to repeat.
export function sentOf(f) { if (!fs.existsSync(f.sent)) return []; try { const a = JSON.parse(fs.readFileSync(f.sent, 'utf8')); if (Array.isArray(a)) return a; } catch { /* below */ } throw new Error('sent.json is not readable; look at it before sending anything'); }
function settled(f, note, landed) {
  const all = sentOf(f);
  if (!all.some((x) => x.id === note.id)) writeJson(f.sent, [...all, { id: note.id, kind: note.kind, at: note.at, ...(note.spent && { spent: note.spent }), ...(note.coins && { coins: note.coins }), ...landed }]);
  clearPending(f); // last: a crash before this line only means the next run looks it up again
}
const clearPending = (f) => fs.rmSync(f.pending, { force: true });
// look(id) → { now: the indexer's own clock (its newest block, ms), landed: null or where it landed }; it throws when unsure.
export async function settlePending(f, look) {
  if (!fs.existsSync(f.pending)) return null;
  let p; try { p = JSON.parse(fs.readFileSync(f.pending, 'utf8')); } catch { throw new Error('pending.json is not readable; look at it before sending anything'); }
  let now, landed; try { ({ now, landed } = await look(p.id)); } catch { return p; } // can't tell: treat it as open
  if (landed) { settled(f, p, landed); return { ...p, landed }; }
  if (now > p.until) { clearPending(f); return { ...p, expired: true }; }
  return p; // still open: not on the indexer, and its time isn't up by the chain's clock
}
// Event numbers differ between indexers, so a saved state only fits the indexer that made it. The host is kept as a hash.
const indexerTag = (c) => crypto.createHash('sha256').update(byShape(`//${new URL(c.indexer).host}`).slice(2)).digest('hex').slice(0, 16);
export function stateFits(saved, c) { return !saved?.indexer || saved.indexer === indexerTag(c); }

// ---------- 4. wallet ----------
let SDK;
const sdk = async () => (SDK ??= {
  W: await import('@midnightntwrk/wallet-sdk'),
  L: await import('@midnightntwrk/ledger-v9'),
});
async function keysOf(f, network) {
  const { W } = await sdk();
  const seeds = W.WalletSeeds.fromMasterSeed(readSeed(f)); // account 0; Zswap, NightExternal and Dust keys at index 0
  const ks = W.createKeystore({ kind: 'schnorr', secret: seeds.unshielded }, network);
  return { seeds, ks };
}
async function writeAddress(f, network) {
  oneNetwork(f, network);
  const { ks } = await keysOf(f, network);
  fs.writeFileSync(f.address, `${ks.getBech32Address()}\n`, { mode: 0o644 });
}

const nightOf = (s, L) => s.unshielded.balances?.[L.unshieldedToken().raw] ?? 0n;
const dustOf = (s) => s.dust.balance(new Date());
const coinsOf = (s) => s.unshielded.availableCoins ?? [];
const registered = (s) => coinsOf(s).filter((c) => c.meta?.registeredForDustGeneration === true);
function balanceLine(s, L) {
  const per = Number(process.env.DUST_PER_CALL || 0.8);
  const dust = Number(fmtDust(dustOf(s)));
  return `tNIGHT ${fmtNight(nightOf(s, L))} · DUST ${dust.toFixed(3)} (about ${per > 0 ? Math.floor(dust / per) : '?'} calls at ${per} DUST) · NIGHT coins ${coinsOf(s).length}, registered for DUST ${registered(s).length}`;
}

async function reachable(c) {
  try {
    const r = await fetch(c.indexer, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ __typename }' }), signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) { throw new Error(`cannot reach the indexer at ${hostOf(c.indexer)} (${e?.message ?? e}). Check MIDNIGHT_INDEXER, the network and any key it needs.`); }
}

export async function openWallet(f, c) {
  await reachable(c);
  oneNetwork(f, c.network);
  const { W, L } = await sdk();
  const { WebSocket } = await import('ws');
  globalThis.WebSocket ??= WebSocket;
  const { seeds, ks } = await keysOf(f, c.network);
  const saved = fs.existsSync(f.state) ? JSON.parse(fs.readFileSync(f.state, 'utf8')) : null;
  if (!stateFits(saved, c)) throw new Error('state.json was synced from another indexer, and event numbers differ between indexers. Move state.json away and run balance: it syncs again from the start (the seed is not touched)');
  const configuration = W.WalletFacade.resolveConfiguration({
    networkId: c.network,
    relayURL: new URL(c.node),
    indexerClientConnection: { indexerHttpUrl: c.indexer, indexerWsUrl: c.indexerWS },
    provers: { v9: c.proofServer ? { kind: 'server', url: new URL(c.proofServer) } : { kind: 'wasm' } },
    txHistoryStorage: new W.InMemoryTransactionHistoryStorage(W.WalletEntrySchema, W.mergeWalletEntries),
    costParameters: { additionalFeeOverhead: feeOverhead(), feeBlocksMargin: 5 },
    skipLedgerV8DustHistory: true, // Preprod: start the DUST side at the ledger 9 upgrade, where the chain wrote its DUST out again. Only the DUST history from before it is missing
  });
  const wallet = await W.WalletFacade.init({
    configuration,
    shielded: () => (saved ? W.ShieldedWallet(configuration).restore(saved.shielded) : W.ShieldedWallet(configuration).startWithSeed(seeds.shielded)),
    unshielded: () => (saved ? W.UnshieldedWallet(configuration).restore(saved.unshielded) : W.UnshieldedWallet(configuration).startWithPublicKey(W.PublicKey.fromKeyStore(ks))),
    dust: () => (saved ? W.DustWallet(configuration).restore(saved.dust) : W.DustWallet(configuration).startWithSeed(seeds.dust)),
  });
  await wallet.start(seeds);
  describe(c).forEach((l) => log(l));
  log(saved ? `restored from ${path.basename(f.state)} (saved ${saved.savedAt}${saved.partial ? ', first sync not finished' : ''}), catching up…` : `no saved state: first sync, several minutes or more; progress every 30 s.`);
  const save = async (partial) => {
    writeJson(f.state, { savedAt: new Date().toISOString(), ...(partial === true && { partial }), indexer: indexerTag(c), shielded: await wallet.shielded.serializeState(), unshielded: await wallet.unshielded.serializeState(), dust: await wallet.dust.serializeState() });
  };
  const prog = (p) => { if (!p || typeof p !== 'object') return '?'; const a = p.appliedIndex ?? p.appliedId, t = p.highestRelevantWalletIndex ?? p.highestTransactionId ?? p.highestIndex; return `${a ?? '?'}/${t ?? '?'}`; };
  let last = null;
  const sub = wallet.state().subscribe({ next: (x) => { last = x; }, error: (e) => log(`state stream error: ${inspect(e, { depth: 3 }).slice(0, 600)}`) });
  const tick = setInterval(() => log(last ? `syncing · shielded ${prog(last.shielded?.progress)} · unshielded ${prog(last.unshielded?.progress)} · dust ${prog(last.dust?.progress)}` : 'connecting…'), 30_000);
  // No progress for SYNC_STALL_MIN minutes (default 5) means an endpoint is down or refusing us: stop instead of hanging.
  const stallMs = minutes('SYNC_STALL_MIN', 5) * 60_000;
  let seen = '', movedAt = Date.now(), stallTimer;
  const stalled = new Promise((_, reject) => { stallTimer = setInterval(() => {
    const now = last ? `${prog(last.shielded?.progress)} ${prog(last.unshielded?.progress)} ${prog(last.dust?.progress)}` : '';
    if (now !== seen) { seen = now; movedAt = Date.now(); }
    else if (Date.now() - movedAt > stallMs) reject(new Error(`no sync progress for ${stallMs / 60_000} min: the node or indexer is unreachable or refusing requests (check the endpoints, the network, your request quota). ${first ? 'What it has is saved: run' : 'Run'} balance again later to go on.`));
  }, 10_000); });
  // A first sync can take hours: keep what it has every SYNC_SAVE_MIN minutes (default 3), so a stopped one goes on from there.
  const first = !saved || saved.partial === true;
  let keeping = Promise.resolve();
  const keep = () => (keeping = keeping.then(() => save(true)).catch((e) => log(`could not save the partial sync: ${e?.message ?? e}`)));
  const keeper = first ? setInterval(keep, minutes('SYNC_SAVE_MIN', 3) * 60_000) : null;
  let synced;
  try {
    synced = await Promise.race([wallet.waitForSyncedState(), stalled]);
    // From genesis, the first "synced" can fire before the DUST wallet has caught up. Wait once more.
    if (first) { await sleep(5_000); synced = await Promise.race([wallet.waitForSyncedState(), stalled]); }
  } catch (e) { if (first) { clearInterval(keeper); await keep(); } await wallet.stop().catch(() => {}); throw e; }
  finally { clearInterval(keeper); await keeping; clearInterval(tick); clearInterval(stallTimer); sub.unsubscribe(); }
  if (synced.unshielded.address?.data && hex(synced.unshielded.address.data) !== String(ks.getAddress()).toLowerCase()) throw new Error('the saved state belongs to a different seed; move state.json away and sync again');
  await save();
  log(`synced · protocol ${synced.activeProtocolVersion} · ${balanceLine(synced, L)} · state saved (600)`);
  const open = await settlePending(f, (id) => lookUp(c, id));
  if (open) log(open.landed ? `the ${open.kind} sent at ${open.at} did land: block ${open.landed.height}, ${open.landed.status}`
    : open.expired ? `the ${open.kind} sent at ${open.at} never landed and its time is up: safe to send again`
      : `a ${open.kind} was sent at ${open.at} and is not on the indexer yet. Nothing new will be sent before ${new Date(open.until).toISOString()}`);
  return { wallet, ks, save, synced, L, W, files: f, open: open && !open.landed && !open.expired ? open : null, justLanded: open?.landed ? open : null };
}
const latest = async (wallet) => { const { firstValueFrom } = await import('rxjs'); return firstValueFrom(wallet.state()); };

// ---------- 5. submit once, never resend blind ----------
async function lookUp(c, id) {
  const query = `{ block { timestamp } transactions(offset:{identifier:"${id}"}) { hash block { height } ... on RegularTransaction { transactionResult { status } fees { paidFees } } } }`;
  const r = await fetch(c.indexer, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const { data, errors } = await r.json(), now = Number(data?.block?.timestamp);
  if (errors?.length || !Array.isArray(data?.transactions) || !(now > 0)) throw new Error('no clear answer from the indexer');
  const t = data.transactions[0];
  return { now, landed: t?.block?.height == null ? null : { hash: t.hash, height: t.block.height, status: t.transactionResult?.status ?? '?', fee: t.fees?.paidFees } };
}
const probeLanded = (c, id) => lookUp(c, id).then((x) => x.landed, () => null);
async function waitLanded(c, id, ms) { const end = Date.now() + ms; for (;;) { const x = await probeLanded(c, id); if (x || Date.now() > end) return x; await sleep(6_000); } }

// The answers that mean the transaction was not taken: the node's own pool codes, and a request turned away at the door
// (malformed, method not allowed, over a rate limit). Anything else may have been passed on: -32603 from a gateway,
// or 1012 (temporarily banned), which a pool also answers for a transaction it has just seen into a block.
const NOT_TAKEN = new Set([1001, 1002, 1010, 1011, 1014, 1015, 1016, -32700, -32600, -32601, -32602, -32005]);
// The ledger's own code comes beside the message, in `data`: "Custom error: 170", or { palletIndex, error: 170 } from newer nodes.
const refusalText = ({ code, message, data }) => `node refused: ${code} ${message}${typeof data === 'string' ? `: ${mask(data).slice(0, 200)}` : Number.isInteger(data?.error) ? `: Custom error: ${data.error}` : ''}`;
function sendRaw(c, extrinsicHex, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const ws = new globalThis.WebSocket(c.node); let done = false;
    const settle = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { ws.close(); } catch { /* gone */ } fn(v); };
    const lost = (m) => settle(reject, new Error(m));
    const timer = setTimeout(() => lost(`no reply in ${timeoutMs / 1000}s`), timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'author_submitExtrinsic', params: [extrinsicHex] }));
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } if (m?.id !== 1) return;
      if (m.error) settle(reject, Object.assign(new Error(refusalText(m.error)), { refused: NOT_TAKEN.has(m.error.code), said: m.error }));
      else settle(resolve, String(m.result)); };
    ws.onerror = () => lost('websocket error during submit');
    ws.onclose = (ev) => lost(`socket closed before the reply (${ev?.code ?? '?'})`);
  });
}
export async function submitOnce(c, w, tx, { kind = 'transaction', until = Date.now() + 65 * 60_000, spent, coins } = {}) {
  if (w.open || fs.existsSync(w.files.pending)) { const p = await settlePending(w.files, (x) => lookUp(c, x)); w.open = p && !p.landed && !p.expired ? p : null; }
  const bytes = tx.serialize();
  const id = String(w.L.Transaction.deserialize('signature', 'proof', 'binding', bytes).identifiers().at(-1));
  if (w.open) { // free this one's coins, unless this one is the very transaction that may still land
    if (w.open.id !== id) await w.wallet.revert(tx).catch(() => {});
    throw new Error(`an earlier ${w.open.kind} ${later(w.open.until)}`);
  }
  const { ApiPromise, HttpProvider } = await import('@polkadot/api');
  let api, xt, timer;
  try {
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('the node did not answer in 60 s')), 60_000); });
    const making = ApiPromise.create({ provider: new HttpProvider(httpOf(c.node)), noInitWarn: true, throwOnConnect: true });
    making.catch(() => {}); // if the timer wins, a later failure is not news
    api = await Promise.race([making, late]);
    xt = api.tx.midnight.sendMnTransaction('0x' + hex(bytes)).toHex();
  } catch (e) { await w.wallet.revert(tx).catch(() => {}); throw new Error(`could not encode the transaction (nothing sent): ${e?.message ?? e}`); }
  finally { clearTimeout(timer); await api?.disconnect().catch(() => {}); }
  return sendNoted(w, tx, { id, kind, until, spent, coins }, () => sendRaw(c, xt), () => waitLanded(c, id, 90_000));
}
// The note goes to disk first, then the bytes go out once. Only a clear refusal by the node takes the note away.
export async function sendNoted(w, tx, { id, kind, until, spent, coins }, send, landed) {
  if (fs.existsSync(w.files.pending)) { await w.wallet.revert(tx).catch(() => {}); throw new Error('pending.json names an earlier transaction: nothing sent. Run balance'); }
  const note = { id, kind, at: new Date().toISOString(), until, ...(spent && { spent }), ...(coins && { coins }) };
  writeJson(w.files.pending, note); w.open = note;
  log(`submitting ${id.slice(0, 16)}… once`);
  try { await send(); return id; }
  catch (e) {
    // only the node's own answer counts: a socket that closes with 1013 ("try again later") says nothing about the transaction
    if (e.said && (e.said.code === 1013 || /already imported/i.test(e.said.message))) { log('node: already in the pool, so the first send worked'); return id; }
    if (!e.refused) { // no answer, or one we don't know: it may be on its way
      log(`${e.message}. NOT resending; asking the indexer for 90 s`);
      if (await landed()) return id;
      throw new Error(`outcome unknown for ${id}: it may still land. Run balance before any retry; do not resend.`);
    }
    clearPending(w.files); w.open = null;
    await w.wallet.revert(tx).catch(() => {});
    throw new Error(`${e.message}. Refused before the pool: nothing spent.`);
  }
}

// ---------- 6. commands ----------
async function withWallet(f, c, fn) {
  const release = lock(f), w = await openWallet(f, c);
  try { return await fn(w); } finally { await w.wallet.stop().catch(() => {}); release(); }
}
export const cmdDust = (f, c, send) => withWallet(f, c, (w) => registerDust(w, c, send));
export const cmdFeeTest = (f, c, send, again) => withWallet(f, c, (w) => feeTest(w, c, send, chain, again));
// The transaction is on chain: keep the record, then drop the note.
const done = (w, id, kind, landed, extra) => { settled(w.files, { id, kind, at: new Date().toISOString(), ...(w.open?.id === id ? w.open : {}), ...extra }, landed); w.open = null; };
const chain = { submit: submitOnce, landed: waitLanded }; // sim-test.mjs passes the SDK's in-memory ledger instead
const later = (until) => `may still land: nothing sent. Run balance; sending is possible again after ${new Date(until).toISOString()}`;

const coinId = (x) => `${x.utxo.intentHash}:${x.utxo.outputNo}`;
export async function registerDust(w, c, send, io = chain) {
  const limit = minutes('DUST_WAIT_MIN', 30) * 60_000; // a typo stops here, not after the send
  let s = w.synced;
  if (nightOf(s, w.L) === 0n) throw new Error('no tNIGHT yet: fund the address in the address file from the faucet, then run balance until it shows');
  const unregistered = () => coinsOf(s).filter((x) => x.meta?.registeredForDustGeneration !== true);
  // A registration that landed spent these coins. If the wallet still lists one, it is behind the chain: wait, never send it twice.
  const spentCoins = new Map(sentOf(w.files).filter((x) => x.kind === 'registration' && x.status === 'SUCCESS').flatMap((x) => (x.coins ?? []).map((k) => [k, x.height])));
  const behind = () => unregistered().find((x) => spentCoins.has(coinId(x)));
  for (const end = Date.now() + (io.catchUpMs ?? 120_000); behind() && Date.now() < end;) { await sleep(Math.min(5_000, io.catchUpMs ?? 5_000)); s = await latest(w.wallet); }
  if (behind()) throw new Error(`an earlier registration landed in block ${spentCoins.get(coinId(behind()))}, and this wallet hasn't seen it yet: nothing sent. Run it again in a minute`);
  const todo = unregistered();
  if (!todo.length) log('all NIGHT coins are already registered for DUST: nothing to send');
  else {
    const { fee } = await w.wallet.estimateRegistration(todo);
    log(`${todo.length} NIGHT coin(s) not registered · registration fee about ${fmtDust(fee)} DUST, paid from the DUST those coins generate first`);
    if (!send) { log('dry run: nothing sent. Run again with --send to register.'); return; }
    if (w.open) throw new Error(`an earlier ${w.open.kind} ${later(w.open.until)}`);
    const register = () => w.wallet.registerNightUtxosForDustGeneration(todo, w.ks.getPublicKey(), (d) => w.ks.signDataAsync(d));
    const recipe = await register().catch(async (e) => {
      if (!w.W.isInsufficientDustForFeeError(e) || e.estimate?._tag !== 'Reachable') throw e;
      const ms = Number(e.estimate.seconds) * 1000 + 60_000;
      log(`not enough DUST generated for the fee yet; waiting up to ${Math.round(ms / 1000)} s`);
      await w.wallet.waitForGeneratedDust(todo, e.fee, { timeoutMs: ms });
      return register();
    });
    const tx = await w.wallet.finalizeRecipe(recipe);
    const id = await io.submit(c, w, tx, { kind: 'registration', coins: todo.map(coinId) });
    const landed = await io.landed(c, id, 240_000);
    if (landed) done(w, id, 'registration', landed, { coins: todo.map(coinId) });
    if (landed && landed.status !== 'SUCCESS') throw new Error(`the registration landed as ${landed.status}, block ${landed.height}. Run balance, then dust (dry run)`);
    log(landed ? `TX dust-register · hash ${landed.hash} · block ${landed.height} · ${landed.status}` : `TX dust-register · id ${id.slice(0, 16)}… · not on the indexer after 4 min; run balance later`);
    await w.save();
  }
  if (!send && todo.length) return;
  const end = Date.now() + limit;
  log('waiting for spendable DUST…');
  for (;;) {
    s = await latest(w.wallet);
    if (s.isSynced && dustOf(s) > 0n) break;
    if (Date.now() > end) throw new Error(`no spendable DUST after ${limit / 60_000} min; run balance later (generation is gradual)`);
    await sleep(10_000);
  }
  await w.save();
  log(`DUST READY · ${balanceLine(s, w.L)}`);
}

// One small transaction that pays its own fee: 1 tNIGHT from this wallet to its own address.
const feeLine = (x) => `TX fee-test · hash ${x.hash} · block ${x.height} · ${x.status} · DUST spent ${x.spent ? fmtDust(BigInt(x.spent)) : '?'} · fee the ledger required ${x.fee == null ? '?' : fmtDust(BigInt(x.fee))}`;
export async function feeTest(w, c, send, io = chain, again = false) {
  const { wallet, W, L, ks, synced } = w;
  const before = sentOf(w.files).findLast((x) => x.kind === 'fee test' && x.status === 'SUCCESS');
  if (send && before && (!again || w.justLanded?.id === before.id)) { // --again after a crash: the one just found is the one you asked for
    log(`a fee test already landed: nothing sent (that one went out ${before.at}). To send another one, add --again`); log(feeLine(before)); log(`ALREADY PROVEN · ${balanceLine(synced, L)}`); return;
  }
  if (nightOf(synced, L) < 1_000_000n) throw new Error('the fee test needs 1 tNIGHT: fund the address first');
  if (dustOf(synced) === 0n) throw new Error('no spendable DUST yet: run dust <name> --send first, or wait a few minutes');
  if (send && w.open) throw new Error(`an earlier ${w.open.kind} ${later(w.open.until)}`);
  const receiverAddress = W.MidnightBech32m.parse(String(ks.getBech32Address())).decode(W.UnshieldedAddress, c.network);
  const until = Date.now() + 10 * 60_000, ttl = new Date(until);
  const plain = await wallet.transferTransaction([{ type: 'unshielded', outputs: [{ type: L.unshieldedToken().raw, receiverAddress, amount: 1_000_000n }] }], { ttl, payFees: false });
  let fee; try { fee = await wallet.estimateTransactionFee(plain.transaction, { ttl }); } catch (e) { await wallet.revert(plain).catch(() => {}); throw e; }
  log(`fee test: 1 tNIGHT to this wallet's own address · fee about ${fmtDust(fee)} DUST, of which ${fmtDust(feeOverhead())} is DUST_FEE_OVERHEAD`);
  if (!send) { await wallet.revert(plain); log('dry run: nothing sent. Run again with --send to send it once.'); return; }
  const balanced = await wallet.balanceUnprovenTransaction(plain.transaction, { ttl, tokenKindsToBalance: ['dust'] });
  const tx = await wallet.finalizeRecipe(await wallet.signRecipe(balanced, (d) => ks.signDataAsync(d)));
  let paid = 0n;
  for (const [, i] of L.Transaction.deserialize('signature', 'proof', 'binding', tx.serialize()).intents ?? []) for (const s of i.dustActions?.spends ?? []) paid += s.vFee;
  const id = await io.submit(c, w, tx, { kind: 'fee test', until: until + 5 * 60_000, spent: String(paid) });
  const landed = await io.landed(c, id, 240_000);
  if (!landed) throw new Error(`outcome unknown for ${id}: not on the indexer after 4 min. Run balance; do not resend.`);
  done(w, id, 'fee test', landed, { spent: String(paid) });
  log(feeLine({ ...landed, spent: String(paid) }));
  if (landed.status !== 'SUCCESS') throw new Error(`the transaction landed as ${landed.status}`);
  // Save only a state that has seen the transaction: the unshielded side can trail the chain by some minutes.
  const end = Date.now() + 6 * 60_000; let s;
  do { await sleep(5_000); s = await latest(wallet); } while (!(s.isSynced && !(s.unshielded.pendingCoins?.length) && nightOf(s, L) === nightOf(synced, L)) && Date.now() < end);
  await w.save();
  log(`FEE PAID · ${balanceLine(s, L)}`);
}

async function selfTest() {
  let ok = 0, failed = 0;
  const t = (name, fn) => { try { fn(); ok++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}: ${e.message}`); } };
  const ta = async (name, fn) => { try { await fn(); ok++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}: ${e.message}`); } };
  const refusal = (env, fn = config) => { try { fn(env); return null; } catch (e) { return e.message; } };
  const refuses = (env, fn = config) => refusal(env, fn) !== null;
  const GOOD = { MIDNIGHT_NETWORK: 'preprod', MIDNIGHT_NODE_WS: 'wss://node.preprod.example.org/', MIDNIGHT_INDEXER: 'https://indexer.preprod.example.org/api/v4/graphql', MIDNIGHT_INDEXER_WS: 'wss://indexer.preprod.example.org/api/v4/graphql/ws' };
  const { MIDNIGHT_NETWORK: _n, ...NO_NETWORK } = GOOD;
  // SKILL.md step 3's .env, Midnight's public Preview endpoints
  const PREVIEW = { MIDNIGHT_NODE_WS: 'wss://rpc.preview.midnight.network', MIDNIGHT_INDEXER: 'https://indexer.preview.midnight.network/api/v4/graphql', MIDNIGHT_INDEXER_WS: 'wss://indexer.preview.midnight.network/api/v4/graphql/ws' };
  const namesBoth = (m) => m && /preview/.test(m) && /preprod/.test(m) && /MIDNIGHT_NETWORK/.test(m);
  t('preprod endpoints accepted', () => { if (refuses(GOOD)) throw new Error('refused'); });
  t('MIDNIGHT_NETWORK=mainnet refused', () => { if (!refuses({ ...GOOD, MIDNIGHT_NETWORK: 'mainnet' })) throw new Error('accepted'); });
  t('mainnet node host refused', () => { if (!refuses({ ...GOOD, MIDNIGHT_NODE_WS: 'wss://rpc.mainnet.example.org/' })) throw new Error('accepted'); });
  t('preview host on preprod refused', () => { if (!refuses({ ...GOOD, MIDNIGHT_INDEXER: 'https://indexer.preview.example.org/' })) throw new Error('accepted'); });
  t('missing endpoint refused', () => { const m = refusal({ MIDNIGHT_NETWORK: 'preprod', MIDNIGHT_NODE_WS: GOOD.MIDNIGHT_NODE_WS }); if (!/not set: MIDNIGHT_INDEXER, MIDNIGHT_INDEXER_WS/.test(m ?? '')) throw new Error(m ?? 'accepted'); });
  t('http node refused (must be ws/wss)', () => { if (!refuses({ ...GOOD, MIDNIGHT_NODE_WS: 'https://node.preprod.example.org/' })) throw new Error('accepted'); });
  t('no MIDNIGHT_NETWORK: refused, naming both networks (no default)', () => { const m = refusal(NO_NETWORK); if (!namesBoth(m)) throw new Error(m ?? 'accepted'); });
  t('blank MIDNIGHT_NETWORK: refused as not set', () => { const m = refusal({ ...GOOD, MIDNIGHT_NETWORK: ' ' }); if (!namesBoth(m) || !/is not set/.test(m)) throw new Error(m ?? 'accepted'); });
  t('MIDNIGHT_NETWORK " PREVIEW " read as preview', () => { const n = addressConfig({ MIDNIGHT_NETWORK: ' PREVIEW ' }).network; if (n !== 'preview') throw new Error(n); });
  t('proof server host on another network refused', () => { const m = refusal({ ...GOOD, MIDNIGHT_PROOF_SERVER: 'http://prover.preview.example.org:6300' }); if (!/proofServer host names preview/.test(m ?? '')) throw new Error(m ?? 'accepted'); });
  t('testnet host refused', () => { if (!refuses({ ...GOOD, MIDNIGHT_NODE_WS: 'wss://rpc.testnet-02.example.org/' })) throw new Error('accepted'); });
  t('no network line, hosts naming two networks: no guess in the message', () => { const m = refusal({ ...PREVIEW, MIDNIGHT_INDEXER: GOOD.MIDNIGHT_INDEXER }); if (!namesBoth(m) || /probably want/.test(m)) throw new Error(m ?? 'accepted'); });
  t('preview endpoints + MIDNIGHT_NETWORK=preview accepted', () => { const m = refusal({ ...PREVIEW, MIDNIGHT_NETWORK: 'preview' }); if (m) throw new Error(m); });
  t('init/address: preview hosts, no network line: refused, naming both and hinting preview', () => { const m = refusal(PREVIEW, addressConfig); if (!namesBoth(m) || !/MIDNIGHT_NETWORK=preview/.test(m)) throw new Error(m ?? 'accepted'); });
  t('init/address: preview hosts + preview: preview', () => { const n = addressConfig({ ...PREVIEW, MIDNIGHT_NETWORK: 'preview' }).network; if (n !== 'preview') throw new Error(n); });
  t('init/address: preview hosts + preprod: refused', () => { const m = refusal({ ...PREVIEW, MIDNIGHT_NETWORK: 'preprod' }, addressConfig); if (!/host names preview but MIDNIGHT_NETWORK is preprod/.test(m ?? '')) throw new Error(m ?? 'accepted'); });
  t('init/address: preprod placeholder hosts + preprod: preprod', () => { const n = addressConfig(GOOD).network; if (n !== 'preprod') throw new Error(n); });
  t('init/address: no endpoints at all + preview: preview (address-only, no network used)', () => { const n = addressConfig({ MIDNIGHT_NETWORK: 'preview' }).network; if (n !== 'preview') throw new Error(n); });
  t('init/address: no endpoints and no network line: refused', () => { if (!namesBoth(refusal({}, addressConfig))) throw new Error('accepted'); });
  // The CLI line itself: init in a child process, in a temp folder, with nothing from this shell's env. It refuses before loading the SDK.
  const cliInit = (env) => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'dust-wallet-cli-'));
    try {
      const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'init', 'cli'], { env: { PATH: process.env.PATH, DUST_WALLET_DIR: dir, ...env }, encoding: 'utf8', timeout: 30_000 });
      return { status: r.status, out: `${r.stdout}${r.stderr}`, seed: fs.existsSync(path.join(dir, 'cli', 'seed')) };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  t('CLI init: preview hosts, no network line: exit 1, no seed', () => { const r = cliInit(PREVIEW); if (r.status !== 1 || r.seed || !/MIDNIGHT_NETWORK is not set/.test(r.out)) throw new Error(`exit ${r.status}, seed ${r.seed}: ${r.out.slice(0, 200)}`); });
  t('CLI init: preview hosts + preprod: exit 1, no seed', () => { const r = cliInit({ ...PREVIEW, MIDNIGHT_NETWORK: 'preprod' }); if (r.status !== 1 || r.seed || !/host names preview but MIDNIGHT_NETWORK is preprod/.test(r.out)) throw new Error(`exit ${r.status}, seed ${r.seed}: ${r.out.slice(0, 200)}`); });
  t('init/address: mainnet network or host refused', () => { if (!refuses({ MIDNIGHT_NETWORK: 'mainnet' }, addressConfig) || !refuses({ ...GOOD, MIDNIGHT_NODE_WS: 'wss://rpc.mainnet.example.org/' }, addressConfig)) throw new Error('accepted'); });
  const fakeId = 'night' + 'preprod' + 'A'.repeat(32);
  t('mask: query-string key', () => { const m = mask(`wss://x.example/?project_id=${'z'.repeat(20)}&a=1`); if (/z{20}/.test(m)) throw new Error(m); });
  t('mask: bare project id', () => { if (mask(`id ${fakeId}`).includes('A'.repeat(32))) throw new Error('kept'); });
  t('mask: bech32 address', () => { const a = 'mn_addr_preprod1' + 'q'.repeat(50); if (mask(a).includes('q'.repeat(50))) throw new Error('kept'); });
  t('mask: user:pass@host', () => { if (mask('https://me:' + 'p'.repeat(12) + '@h.example/').includes('p'.repeat(12))) throw new Error('kept'); });
  t('mask: key in a URL path', () => { const m = mask('disconnected from wss://rpc.example.org/v1/' + 'K'.repeat(20) + ': 1006'); if (m.includes('KKKK') || !m.includes('rpc.example.org')) throw new Error(m); });
  t('describe() shows hosts only', () => { const d = describe(config({ ...GOOD, MIDNIGHT_NODE_WS: GOOD.MIDNIGHT_NODE_WS + '?project_id=' + 'k'.repeat(16) })).join(' '); if (d.includes('kkkk') || d.includes('/api/')) throw new Error(d); });
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'dust-wallet-test-'));
  const f = filesOf('t1', tmp);
  t('seed: written 600 in a 700 folder', () => { makeSeed(f); const m = fs.statSync(f.seed).mode & 0o777, d = fs.statSync(f.dir).mode & 0o777; if (m !== 0o600 || d !== 0o700) throw new Error(`${m.toString(8)} ${d.toString(8)}`); });
  t('seed: never overwritten', () => { const a = fs.readFileSync(f.seed, 'utf8'); if (makeSeed(f) !== false || fs.readFileSync(f.seed, 'utf8') !== a) throw new Error('overwritten'); });
  t('seed: refused when group/other can read it', () => { fs.chmodSync(f.seed, 0o644); try { readSeed(f); throw new Error('accepted'); } catch (e) { if (e.message === 'accepted') throw e; } finally { fs.chmodSync(f.seed, 0o600); } });
  t('lock: second holder refused', () => { fs.writeFileSync(f.lock, String(process.ppid)); try { lock(f); throw new Error('accepted'); } catch (e) { if (!/in use/.test(e.message)) throw e; } finally { fs.unlinkSync(f.lock); } });
  t('lock: stale lock taken over', () => { fs.writeFileSync(f.lock, '999999'); const r = lock(f); r(); if (fs.existsSync(f.lock)) throw new Error('not released'); });
  t('wallet name checked', () => { try { filesOf('../x'); throw new Error('accepted'); } catch (e) { if (e.message === 'accepted') throw e; } });
  // A key in the host name: Demeter's form is https://<key>.midnight-preprod.midnight-graphql-m1.dmtr.host/…
  const dmtr = (key, port = 'graphql') => `${key}.midnight-preprod.midnight-${port}-m1.dmtr.host`;
  t('mask: key in the host (Demeter), in a URL and on its own', () => { for (const k of ['midnightgraphql1' + 'q7'.repeat(12), 'short-key_1']) for (const line of [`https://${dmtr(k)}/api/v4/graphql`, `getaddrinfo ENOTFOUND ${dmtr(k)}`, `wss://${dmtr(k, 'rpc')}/: 1006`]) { const m = mask(line); if (m.includes(k) || !m.includes('dmtr.host')) throw new Error(m); } });
  t('mask: a Demeter key alone', () => { const k = 'midnightrpc1' + 'w9'.repeat(10); if (mask(`key ${k}`).includes(k)) throw new Error('kept'); });
  t('mask: a long first host label with a digit, any provider', () => { const k = 'a1'.repeat(16); const m = mask(`disconnected from wss://${k}.rpc.example.org/`); if (m.includes(k) || !m.includes('rpc.example.org')) throw new Error(m); });
  t('mask: ordinary hosts stay readable', () => { for (const h of ['wss://rpc.preview.midnight.network', 'https://midnight-preprod.blockfrost.io', 'http://127.0.0.1:8088']) if (!mask(`${h}/x`).startsWith(h)) throw new Error(mask(`${h}/x`)); });
  t('describe(): no key from a host', () => { const k = 'midnightgraphql1' + 'q7'.repeat(12); const d = describe(config({ ...GOOD, MIDNIGHT_INDEXER: `https://${dmtr(k)}/api/v4/graphql` })).join(' '); if (d.includes(k) || !d.includes('dmtr.host')) throw new Error(d); });
  t('fee overhead: 0.3 DUST unless set', () => { if (feeOverhead({}) !== 3n * 10n ** 14n || feeOverhead({ DUST_FEE_OVERHEAD: '0.01' }) !== 10n ** 13n || feeOverhead({ DUST_FEE_OVERHEAD: '10' }) !== 10n ** 16n) throw new Error('wrong'); });
  t('fee overhead: 0, negative, text and over 10 refused', () => { for (const v of ['0', '0.0', '-1', 'abc', '11', '1e3']) if (!refuses({ DUST_FEE_OVERHEAD: v }, feeOverhead)) throw new Error(`accepted ${v}`); });
  t('saved state: only for the indexer that made it; a new key on the same host is fine; an old file without the mark is accepted', () => {
    const at = (h) => ({ indexer: `https://${h}/api/v4/graphql` }), mark = (h) => ({ indexer: indexerTag(at(h)) });
    if (!stateFits(mark('a.example'), at('a.example')) || stateFits(mark('a.example'), at('b.example'))) throw new Error('host');
    if (!stateFits(mark(dmtr('key1aaaaaaaa')), at(dmtr('key2bbbbbbbb'))) || !stateFits({}, at('a.example')) || !stateFits(null, at('a.example'))) throw new Error('key or old file');
  });
  const pend = (o) => fs.writeFileSync(f.pending, JSON.stringify({ id: 'ab', kind: 'registration', at: 'then', until: 1000, ...o }));
  await ta('resend guard: nothing pending', async () => { if (await settlePending(f, async () => ({ now: 1, landed: null })) !== null) throw new Error('not null'); });
  await ta('resend guard: not on chain and in time: still open, note kept', async () => { pend(); const p = await settlePending(f, async () => ({ now: 999, landed: null })); if (!p || p.landed || p.expired || !fs.existsSync(f.pending)) throw new Error(JSON.stringify(p)); });
  await ta('resend guard: the indexer gives no clear answer: still open, note kept', async () => { pend(); const p = await settlePending(f, async () => { throw new Error('HTTP 502'); }); if (!p || p.landed || p.expired || !fs.existsSync(f.pending)) throw new Error(JSON.stringify(p)); });
  await ta('resend guard: --send refuses while one is open; its coins are freed, unless it is the open one itself', async () => { const L = { Transaction: { deserialize: () => ({ identifiers: () => ['ab'] }) } }; for (const [openId, want] of [['ab', 0], ['zz', 1]]) { let m = '', frees = 0; fs.writeFileSync(f.pending, JSON.stringify({ id: openId, kind: 'registration', until: Date.now() + 1e6 })); await submitOnce({ indexer: 'http://127.0.0.1:9/x', node: 'ws://127.0.0.1:9' }, { files: f, L, wallet: { revert: async () => { frees++; } } }, { serialize: () => new Uint8Array(1) }).catch((e) => { m = e.message; }); fs.rmSync(f.pending); if (!/may still land: nothing sent/.test(m) || frees !== want) throw new Error(`${openId} ${frees} ${m || 'accepted'}`); } });
  await ta('resend guard: landed: reported, note removed', async () => { pend(); const p = await settlePending(f, async (id) => ({ now: 999, landed: id === 'ab' ? { height: 5, status: 'SUCCESS' } : null })); if (p?.landed?.height !== 5 || fs.existsSync(f.pending)) throw new Error(JSON.stringify(p)); });
  await ta('resend guard: time up by the chain clock and not on chain: free again', async () => { pend(); const p = await settlePending(f, async () => ({ now: 1001, landed: null })); if (!p?.expired || fs.existsSync(f.pending)) throw new Error(JSON.stringify(p)); });
  await ta('resend guard: a broken note stops, and is kept', async () => { fs.writeFileSync(f.pending, '{'); let m = ''; await settlePending(f, async () => ({ now: 1, landed: null })).catch((e) => { m = e.message; }); const kept = fs.existsSync(f.pending); fs.rmSync(f.pending, { force: true }); if (!/not readable/.test(m) || !kept) throw new Error(m || 'accepted'); });
  const noted = async (send, landed = async () => null) => {
    fs.rmSync(f.pending, { force: true }); let sends = 0, before, reverts = 0, m = '';
    const say = console.log; console.log = () => {}; // nothing is sent here: don't print the send's own lines
    let note; const id = await sendNoted({ files: f, wallet: { revert: async () => { reverts++; } } }, {}, { id: 'cd', kind: 'x', until: 5 }, async () => { sends++; before = fs.existsSync(f.pending); if (before) note = { ...JSON.parse(fs.readFileSync(f.pending, 'utf8')), mode: fs.statSync(f.pending).mode & 0o777 }; return send(); }, landed).catch((e) => { m = e.message; }).finally(() => { console.log = say; });
    const after = fs.existsSync(f.pending), open = after ? await settlePending(f, async () => ({ now: 4, landed: null })) : null; fs.rmSync(f.pending, { force: true });
    return { id, sends, before, after, reverts, m, note, open };
  };
  // sendRaw with a stand-in socket: what it answers, or 'close' / 'error' / 'silent'
  let wire = 0; // how many times the bytes left, seen from outside the send: a throw in there would only look like a lost reply
  const socket = async (answer) => {
    const real = globalThis.WebSocket; let got = 0;
    globalThis.WebSocket = class { constructor() { setTimeout(() => this.onopen(), 1); } send() { got++; setTimeout(() => (answer === 'close' ? this.onclose({ code: 1006 }) : answer === 'busy' ? this.onclose({ code: 1013 }) : answer === 'error' ? this.onerror() : answer === 'silent' ? 0 : this.onmessage({ data: JSON.stringify({ id: 1, ...answer }) })), 1); } close() {} };
    try { return await sendRaw({ node: 'ws://127.0.0.1:1' }, '0x00', answer === 'silent' ? 50 : 2_000); } finally { globalThis.WebSocket = real; wire = got; }
  };
  const lostReply = () => { throw new Error('socket closed before the reply (1006)'); };
  await ta('send: the note is on disk (600) before the bytes go out, stays after, and the next run reads it as still open', async () => { const x = await noted(async () => 'ok'); if (x.id !== 'cd' || x.sends !== 1 || x.note?.id !== 'cd' || x.note.kind !== 'x' || x.note.until !== 5 || x.note.mode !== 0o600 || x.open?.id !== 'cd' || x.reverts) throw new Error(JSON.stringify(x)); });
  await ta('send: a lost reply is never resent; the note stays', async () => { const x = await noted(lostReply); if (x.sends !== 1 || !x.after || x.reverts || !/outcome unknown/.test(x.m)) throw new Error(JSON.stringify(x)); });
  await ta('send: a lost reply, then found on chain: fine, and no coin is freed', async () => { const x = await noted(lostReply, async () => ({ height: 5 })); if (x.id !== 'cd' || x.sends !== 1 || x.reverts) throw new Error(JSON.stringify(x)); });
  for (const [how, data] of [['as text', 'Custom error: 170'], ['as an object', { palletIndex: 5, error: 170 }]])
    await ta(`send: the ledger's code beside a refusal is shown (${how})`, async () => { const x = await noted(() => socket({ error: { code: 1010, message: 'Invalid Transaction', data } })); if (x.after || x.reverts !== 1 || !/node refused: 1010 Invalid Transaction: Custom error: 170\. Refused before the pool: nothing spent/.test(x.m)) throw new Error(JSON.stringify(x)); });
  await ta('send: what stands beside a refusal is only shown, it never makes the refusal count as sent', async () => { for (const data of ['already imported', 'Custom error: 1013']) { const x = await noted(() => socket({ error: { code: 1010, message: 'Invalid Transaction', data } })); if (x.id || x.after || x.reverts !== 1 || !x.m.includes(data) || !/nothing spent/.test(x.m)) throw new Error(JSON.stringify(x)); } });
  await ta('send: a clear refusal takes the note away and frees the coins', async () => { const x = await noted(() => socket({ error: { code: 1010, message: 'Invalid Transaction: Custom error: 170' } })); if (wire !== 1 || x.sends !== 1 || x.after || x.reverts !== 1 || !/nothing spent/.test(x.m)) throw new Error(JSON.stringify(x)); });
  await ta('send: a socket that closes, errors or stays silent after the bytes left counts as may-still-land, not as refused', async () => { for (const how of ['close', 'busy', 'error', 'silent']) { const x = await noted(() => socket(how)); if (wire !== 1 || x.sends !== 1 || !x.after || x.reverts || !/outcome unknown/.test(x.m)) throw new Error(`${how}: ${JSON.stringify(x)}`); } });
  await ta('send: "already in the pool" counts as sent', async () => { const x = await noted(() => socket({ error: { code: 1013, message: 'Transaction Already Imported' } })); if (wire !== 1 || x.id !== 'cd' || !x.after || x.reverts) throw new Error(JSON.stringify(x)); });
  await ta('indexer look-up: an HTTP or GraphQL error is "unsure", never "not there"; the clock is the chain\'s', async () => {
    const real = globalThis.fetch, ask = async (status, body) => { globalThis.fetch = async () => new Response(JSON.stringify(body), { status }); try { return await lookUp({ indexer: 'http://127.0.0.1:1' }, 'ab'); } catch (e) { return e.message; } finally { globalThis.fetch = real; } };
    const block = { timestamp: 77 };
    for (const [st, body] of [[502, { data: { block, transactions: [] } }], [200, { errors: [{ message: 'x' }], data: null }], [200, { errors: [{ message: 'x' }], data: { block, transactions: [] } }], [200, { data: { block: null, transactions: [] } }]]) if (typeof await ask(st, body) !== 'string') throw new Error(`${st} ${JSON.stringify(body)} accepted`);
    const none = await ask(200, { data: { block, transactions: [] } }), found = await ask(200, { data: { block, transactions: [{ hash: 'h', block: { height: 5 }, transactionResult: { status: 'SUCCESS' }, fees: { paidFees: '9' } }] } });
    if (none.now !== 77 || none.landed !== null || found.landed?.height !== 5 || found.landed.status !== 'SUCCESS') throw new Error(JSON.stringify({ none, found }));
  });
  await ta('send: 1012, temporarily banned, counts as may-still-land', async () => { const x = await noted(() => socket({ error: { code: 1012, message: 'Transaction is temporarily banned' } })); if (wire !== 1 || !x.after || x.reverts || !/outcome unknown/.test(x.m)) throw new Error(JSON.stringify(x)); });
  // The wallet lists one coin that isn't registered; sent.json holds a registration that spent coin h:0.
  const afterOne = async (hash, send) => {
    fs.writeFileSync(f.sent, JSON.stringify([{ id: 'r', kind: 'registration', status: 'SUCCESS', height: 7, coins: ['h:0'] }]));
    const s = { isSynced: true, unshielded: { balances: { n: 5n }, availableCoins: [{ utxo: { intentHash: hash, outputNo: 0 }, meta: {} }] }, dust: { balance: () => 0n } };
    let m = '', built = 0; const say = console.log; console.log = () => {};
    const w = { synced: s, files: f, L: { unshieldedToken: () => ({ raw: 'n' }) }, wallet: { estimateRegistration: async (c) => { built += c.length; return { fee: 1n }; } } };
    try { await registerDust(w, {}, send, { catchUpMs: 0 }); } catch (e) { m = e.message; } finally { console.log = say; fs.rmSync(f.sent); }
    return { m, built };
  };
  await ta('dust --send while the wallet still lists a coin whose registration landed: nothing sent', async () => { const x = await afterOne('h', true); if (x.built || !/landed in block 7/.test(x.m) || !/nothing sent/.test(x.m)) throw new Error(JSON.stringify(x)); });
  await ta('dust after an earlier registration: a new coin still gets registered, dry run and --send', async () => { const x = await afterOne('h2', false), y = await afterOne('h2', true); if (x.built !== 1 || x.m || y.built !== 1 || /landed in block/.test(y.m)) throw new Error(JSON.stringify([x, y])); });
  t('one folder, one network: preprod is refused in a preview wallet, also one made before 0.2.0; the same network is fine', () => { const d = path.join(tmp, 'nets'); fs.mkdirSync(d); const g = filesOf('nets', tmp); fs.writeFileSync(g.network, ''); const no = () => { try { oneNetwork(g, 'preprod'); return ''; } catch (e) { return e.message; } }; oneNetwork(g, 'preview'); const mended = fs.readFileSync(g.network, 'utf8'); oneNetwork(g, 'preview'); const a = no(); fs.rmSync(g.network); fs.writeFileSync(g.address, 'mn_addr_preview1abc\n'); const b = no(); if (mended !== 'preview\n' || ![a, b].every((m) => /made for preview/.test(m) && /another wallet name/.test(m))) throw new Error(`${a} | ${b}`); });
  t('mask: an ordinary word in an endpoint path is left alone, and the indexer mark depends on the indexer only', () => { const c1 = { indexer: 'https://idx.preview.example.org/x' }, saved = { indexer: indexerTag(c1) }; learnSecrets({ MIDNIGHT_NODE_WS: 'wss://n.example.org/preview/idx.preview' }); const m = mask('synced on preview'), known = SECRETS.has('idx.preview'), same = stateFits(saved, c1); SECRETS.delete('idx.preview'); if (m !== 'synced on preview' || !known || !same) throw new Error(`${m} ${same}`); });
  t('sent.json: a damaged one stops, it does not read as "nothing sent"', () => { for (const bad of ['{', '{}']) { fs.writeFileSync(f.sent, bad); let m = ''; try { sentOf(f); } catch (e) { m = e.message; } fs.rmSync(f.sent); if (!/sent.json is not readable/.test(m)) throw new Error(`accepted ${bad}`); } });
  await ta('send: an error we do not know (-32603 from a gateway) counts as may-still-land', async () => { const x = await noted(() => socket({ error: { code: -32603, message: 'upstream timed out' } })); if (wire !== 1 || !x.after || x.reverts || !/outcome unknown/.test(x.m)) throw new Error(JSON.stringify(x)); });
  await ta('send: a second send in the same process is refused while the first is open', async () => { pend(); let sends = 0, frees = 0, m = ''; await sendNoted({ files: f, wallet: { revert: async () => { frees++; } } }, {}, { id: 'ef', kind: 'x', until: 5 }, async () => { sends++; }, async () => null).catch((e) => { m = e.message; }); const kept = JSON.parse(fs.readFileSync(f.pending, 'utf8')).id; fs.rmSync(f.pending); if (sends || frees !== 1 || kept !== 'ab' || !/nothing sent/.test(m)) throw new Error(`${sends} ${kept} ${m}`); });
  await ta('sent.json: a transaction found on chain after a crash is kept there, once', async () => { fs.rmSync(f.sent, { force: true }); const yes = async () => ({ now: 1, landed: { hash: 'h', height: 5, status: 'SUCCESS', fee: '9' } }); for (let i = 0; i < 2; i++) { pend({ kind: 'fee test', spent: '7' }); await settlePending(f, yes); } const a = sentOf(f); if (a.length !== 1 || a[0].kind !== 'fee test' || a[0].height !== 5 || a[0].spent !== '7') throw new Error(JSON.stringify(a)); });
  await ta('fee-test --send after one landed: nothing is built or sent', async () => { let m = ''; const say = console.log, out = []; console.log = (l) => out.push(l); const no = new Proxy({}, { get(_, k) { if (k === 'then') return undefined; throw new Error(`touched ${String(k)}`); } }); try { await feeTest({ wallet: no, W: no, ks: no, L: { unshieldedToken: () => ({ raw: 'n' }) }, files: f, synced: { unshielded: { balances: { n: 5n }, availableCoins: [] }, dust: { balance: () => 0n } } }, {}, true); } catch (e) { m = e.message; } finally { console.log = say; } fs.rmSync(f.sent, { force: true }); if (m || !out.some((l) => /already landed: nothing sent/.test(l)) || !out.some((l) => /ALREADY PROVEN/.test(l)) || out.some((l) => /FEE PAID/.test(l))) throw new Error(m || out.join(' | ')); });
  t('mask: the exact keys in the endpoints given, wherever they turn up', () => { const keys = ['PathKey77', 'QueryVal88', 'hostkey' + '4k'.repeat(10)]; learnSecrets({ MIDNIGHT_INDEXER: `https://${keys[2]}.rpc.example.org/v1/${keys[0]}/graphql?auth=${keys[1]}` }); const m = mask(`getaddrinfo ENOTFOUND ${keys[2]}.rpc.example.org { pathname: '/v1/${keys[0]}', auth: "${keys[1]}" }`); for (const k of keys) SECRETS.delete(k); if (keys.some((k) => m.includes(k)) || !m.includes('rpc.example.org')) throw new Error(m); });
  t('mask: user@, :password@, bearer', () => { const at = '@'; for (const line of [`https://abcKEYabc${at}h.example/x`, `https://:abcKEYabc${at}h.example/x`, `https://u:abcKEYabc${at}h.example/x`, `Authorization: ${'Bear'}er abcKEYabc`]) if (mask(line).includes('abcKEYabc')) throw new Error(mask(line)); });
  t('endpoints: user:password@ in a URL is refused, without printing it', () => { const m = refusal({ ...GOOD, MIDNIGHT_INDEXER: `https://abcKEYabc${'@'}indexer.preprod.example.org/x` }); if (!/user:password@/.test(m ?? '') || m.includes('abcKEYabc')) throw new Error(m || 'accepted'); });
  t('minutes: 0, negative and text refused; unset is the default', () => { for (const v of ['0', '-1', 'abc', 'NaN', '99999']) { let m = ''; try { minutes('X', 5, { X: v }); } catch (e) { m = e.message; } if (!m) throw new Error(`accepted ${v}`); } if (minutes('X', 5, {}) !== 5 || minutes('X', 5, { X: '0.5' }) !== 0.5) throw new Error('value'); });
  t('lock: an empty lock file: refused while fresh, taken over once old', () => { fs.writeFileSync(f.lock, ''); let m = ''; try { lock(f)(); } catch (e) { m = e.message; } fs.writeFileSync(f.lock, ''); fs.utimesSync(f.lock, 1, 1); lock(f)(); if (!/just opening/.test(m) || fs.existsSync(f.lock)) throw new Error(m || 'accepted'); });
  t('CLI: an uncaught error is masked too', () => { const k = 'midnightrpc1' + 'w9'.repeat(10); const file = path.join(tmp, 'boom.mjs'); fs.mkdirSync(path.join(tmp, 'boom', 'cli'), { recursive: true }); fs.writeFileSync(file, `globalThis.fetch = () => { setTimeout(() => { throw new Error('getaddrinfo ENOTFOUND ${k}.midnight-preprod.midnight-rpc-m1.dmtr.host'); }, 0); return new Promise(() => {}); };`); const r = spawnSync(process.execPath, ['--import', file, fileURLToPath(import.meta.url), 'balance', 'cli'], { env: { PATH: process.env.PATH, MIDNIGHT_NETWORK: 'preview', MIDNIGHT_NODE_WS: 'ws://127.0.0.1:9', MIDNIGHT_INDEXER: 'http://127.0.0.1:9/x', MIDNIGHT_INDEXER_WS: 'ws://127.0.0.1:9', DUST_WALLET_DIR: path.join(tmp, 'boom') }, encoding: 'utf8', timeout: 30_000 }); const o = r.stdout + r.stderr; if (r.status !== 1 || o.includes(k) || !/uncaughtException/.test(o)) throw new Error(`exit ${r.status}: ${mask(o).slice(0, 200)}`); });
  t('CLI: a wallet that was never made: "run init first", nothing written', () => { const dir = path.join(tmp, 'none'); const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'balance', 'cli'], { env: { PATH: process.env.PATH, MIDNIGHT_NETWORK: 'preview', MIDNIGHT_NODE_WS: 'ws://127.0.0.1:9', MIDNIGHT_INDEXER: 'http://127.0.0.1:9/x', MIDNIGHT_INDEXER_WS: 'ws://127.0.0.1:9', DUST_WALLET_DIR: dir }, encoding: 'utf8', timeout: 30_000 }); if (r.status !== 1 || !/run init first/.test(r.stdout + r.stderr) || fs.existsSync(dir)) throw new Error(`exit ${r.status}: ${(r.stdout + r.stderr).slice(0, 200)}`); });
  t('CLI: --again is taken by fee-test and by nothing else', () => { const go = (cmd) => { const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), cmd, 'cli', '--send', '--again'], { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 30_000 }); return r.stdout + r.stderr; }; const a = go('fee-test'), b = go('dust'); if (/unknown option/.test(a) || !/MIDNIGHT_NETWORK/.test(a) || !/unknown option --again/.test(b)) throw new Error(`${a} | ${b}`); });
  t('CLI: address for a wallet that was never made: "run init first", nothing written', () => { const dir = path.join(tmp, 'none2'); const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'address', 'cli'], { env: { PATH: process.env.PATH, MIDNIGHT_NETWORK: 'preview', DUST_WALLET_DIR: dir }, encoding: 'utf8', timeout: 30_000 }); if (r.status !== 1 || !/run init first/.test(r.stdout + r.stderr) || fs.existsSync(dir)) throw new Error(`exit ${r.status}: ${(r.stdout + r.stderr).slice(0, 200)}`); });
  t('CLI: mainnet is refused, and nothing is written', () => { const dir = path.join(tmp, 'mainnet'); const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'init', 'cli'], { env: { PATH: process.env.PATH, MIDNIGHT_NETWORK: 'mainnet', DUST_WALLET_DIR: dir }, encoding: 'utf8', timeout: 30_000 }); if (r.status !== 1 || !/never touches mainnet/.test(r.stdout + r.stderr) || fs.existsSync(dir)) throw new Error(`exit ${r.status}: ${(r.stdout + r.stderr).slice(0, 200)}`); });
  t('CLI: an unknown option is refused (--sned is not a dry run)', () => { const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'dust', 'cli', '--sned'], { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 30_000 }); if (r.status !== 1 || !/unknown option --sned/.test(r.stdout + r.stderr)) throw new Error(`exit ${r.status}: ${(r.stdout + r.stderr).slice(0, 200)}`); });
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`self-test: ${ok} ok, ${failed} failed`);
  return failed ? 1 : 0;
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [cmd, name, ...flags] = process.argv.slice(2);
  // Node prints an uncaught error past the mask, so catch it here: masked, then out (the lock goes with the process).
  for (const ev of ['uncaughtException', 'unhandledRejection']) process.on(ev, (e) => { log(`FAILED (${ev}): ${e?.message ?? inspect(e, { depth: 1 })}`); process.exit(1); });
try {
  const allowed = { dust: ['--send'], 'fee-test': ['--send', '--again'] }[cmd] ?? [];
  const odd = flags.find((x) => !allowed.includes(x)); if (odd) throw new Error(`unknown option ${odd}${allowed.length ? `: ${cmd} takes ${allowed.join(' and ')}` : `: ${cmd} takes none`}`);
  if (cmd === 'self-test') process.exitCode = await selfTest();
  else if (cmd === 'init' || cmd === 'address') {
    const f = filesOf(name), { network } = addressConfig(); // before any file is written
    if (cmd === 'init') log(makeSeed(f) ? `new seed written (mode 600) in ${path.relative(process.cwd(), f.dir) || '.'}` : 'seed already exists: kept, not overwritten');
    await writeAddress(f, network);
    log(`${network} funding address (unshielded, for tNIGHT) written to ${path.relative(process.cwd(), f.address)}. Paste it into the ${network} faucet.`);
  } else if (cmd === 'balance' || cmd === 'sync') {
    const f = filesOf(name), c = config(), release = lock(f);
    const w = await openWallet(f, c);
    await w.wallet.stop(); release();
  } else if (cmd === 'dust' || cmd === 'fee-test') {
    await (cmd === 'dust' ? cmdDust : cmdFeeTest)(filesOf(name), config(), flags.includes('--send'), flags.includes('--again'));
  } else {
    console.log('usage: dust-wallet.mjs init|address|balance|dust|fee-test <name> [--send] [--again] | self-test');
    process.exitCode = 2;
  }
} catch (e) {
  log(`FAILED: ${e?.message ?? e}`);
  if (process.env.DEBUG) console.error(inspect(e, { depth: 4 }).slice(0, 2000));
  process.exitCode = 1;
}
if (cmd !== 'self-test') process.exit();
}
