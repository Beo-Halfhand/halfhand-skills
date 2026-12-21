#!/usr/bin/env node
// midnight-wallet-door self-test: offline, no dependencies, Node 20+. Pretend wallets that act as 1AM and Lace do in their own code
// (see references/wallets.md), a tiny fake page. Prints one line per failure and a count. Exit 0 if all pass.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
let passed = 0;
const failed = [];
// --shard i/n runs only every n-th test, starting at the i-th (0 to n-1); --bail stops at the first failure. Most of a run is
// waiting, so mutants.mjs runs the parts side by side. The parts together are the whole list.
const arg = (k) => { const i = process.argv.indexOf(k); return i < 0 ? null : process.argv[i + 1]; };
const [shardAt, shardOf] = (arg('--shard') ?? '0/1').split('/').map(Number);
if (!Number.isInteger(shardAt) || !(shardOf >= 1) || shardAt < 0 || shardAt >= shardOf) { console.error('usage: self-test.mjs [--shard i/n] [--bail]'); process.exit(2); }
const bail = process.argv.includes('--bail');
let count = 0;
async function t(name, fn) {
  if ((count++) % shardOf !== shardAt) return;
  if (bail && failed.length) { console.log(`FAIL ${failed[0]}`); process.exit(1); }
  try { await fn(); passed += 1; } catch (e) { failed.push(`${name}: ${String(e?.message ?? e).split('\n')[0]}${process.env.WHERE ? String(e?.stack).split('\n').find((l) => /self-test.mjs:\d+/.test(l)) : ''}`); }
}
const wait = (ms = 8) => new Promise((r) => { setTimeout(r, ms); });

// ---- a tiny fake page (just what the module touches) ----
function fakeDom() {
  const mk = (tag) => {
    const el = { tag, children: [], parent: null, className: '', id: '', dataset: {}, attrs: {}, handlers: {}, _text: '', style: { props: {}, setProperty(k, v) { this.props[k] = v; } } };
    el.appendChild = (c) => { c.parent = el; el.children.push(c); return c; };
    el.after = (c) => { const i = el.parent.children.indexOf(el); c.parent = el.parent; el.parent.children.splice(i + 1, 0, c); };
    el.remove = () => { if (el.parent) el.parent.children = el.parent.children.filter((x) => x !== el); el.parent = null; };
    el.setAttribute = (k, v) => { el.attrs[k] = v; };
    el.removeAttribute = (k) => { delete el.attrs[k]; };
    el.addEventListener = (k, f) => { el.handlers[k] = f; };
    Object.defineProperty(el, 'textContent', { get: () => el._text + el.children.map((c) => c.textContent).join(''), set: (v) => { el._text = String(v); } });
    return el;
  };
  const jar = new Map();
  const d = {
    cookieJar: jar,
    get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join('; '); },
    set cookie(s) { const [kv] = s.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i), kv.slice(i + 1)); },
    createElement: mk,
    head: mk('head'),
    body: mk('body'),
    visibilityState: 'visible',
    getElementById(id) { const walk = (e) => (e.id === id ? e : e.children.map(walk).find(Boolean)); return walk(d.head) ?? walk(d.body) ?? null; },
    querySelector(sel) { const c = sel.slice(1); const walk = (e) => (e.className.split(' ').includes(c) ? e : e.children.map(walk).find(Boolean)); return walk(d.body) ?? null; },
  };
  return d;
}

const M = await import('../scripts/net-follow.js');
const { NETWORKS } = await import('../scripts/networks.js');

const LIST = { name: 'Example dapp', default: 'preview', play: ['preview'], read: ['preprod'] };
const apiErr = (code, reason = code) => Object.assign(new Error(reason), { type: 'DAppConnectorAPIError', code, reason });

// ---- the pretend wallets: load the example's file with a stand-in window ----
globalThis.window = {};
await import('../example/pretend-wallet.js');
const pretend = globalThis.window.__pretend;
const wallets = M.listWallets(globalThis.window.midnight);
const w1am = wallets.find((w) => w.kind === '1am');
const wLace = wallets.find((w) => w.kind === 'lace');
delete globalThis.window; // the module must work with no window at all

// ================= networks =================
await t('network ids are trimmed and lower-cased; blanks are null', () => {
  assert.equal(M.normalizeNetworkId(' Preview '), 'preview');
  assert.equal(M.normalizeNetworkId(''), null);
  assert.equal(M.normalizeNetworkId(undefined), null);
  assert.equal(M.normalizeNetworkId('Undeployed'), 'undeployed');
});
await t('addresses name their network by prefix; mainnet has none', () => {
  assert.equal(M.networkOfAddress('mn_addr_preview1abc'), 'preview');
  assert.equal(M.networkOfAddress('mn_addr_preprod1abc'), 'preprod');
  assert.equal(M.networkOfAddress('mn_addr1abc'), 'mainnet');
  assert.equal(M.networkOfAddress('addr1abc'), null);
  assert.equal(M.networkOfAddress(null), null);
});
await t('the table: three networks, mainnet is not a test network, no secrets in any value', () => {
  assert.deepEqual(Object.keys(NETWORKS).sort(), ['mainnet', 'preprod', 'preview']);
  assert.equal(NETWORKS.mainnet.test, false);
  assert.equal(NETWORKS.preview.test && NETWORKS.preprod.test, true);
  for (const n of Object.values(NETWORKS)) for (const v of Object.values(n)) if (typeof v === 'string') assert.doesNotMatch(v, /project_id|api[_-]?key|token=|secret/i);
  assert.equal(NETWORKS.preprod.indexer, null); // retired: no public Preprod indexer to point a page at
});
await t('andList and labels', () => {
  assert.equal(M.andList(['Preprod']), 'Preprod');
  assert.equal(M.andList(['Preprod', 'Preview']), 'Preprod and Preview');
  assert.equal(M.andList(['A', 'B', 'C']), 'A, B and C');
  assert.equal(M.labelOf('preview'), 'Preview');
  assert.equal(M.labelOf('undeployed'), 'undeployed');
  assert.equal(M.labelOf(null), 'an unknown network');
});

// ================= which network this load is for =================
await t('startNetwork: ?net= first, then the saved choice, then the default; only listed networks count', () => {
  assert.equal(M.startNetwork({ list: LIST, search: '?net=preprod', saved: 'preview' }), 'preprod');
  assert.equal(M.startNetwork({ list: LIST, search: '', saved: 'preprod' }), 'preprod');
  assert.equal(M.startNetwork({ list: LIST, search: '?net=mainnet', saved: null }), 'preview'); // not on the list: ignored
  assert.equal(M.startNetwork({ list: LIST, search: '?net=%3Cscript%3E', saved: 'nope' }), 'preview');
  assert.equal(M.startNetwork({ list: { play: ['preprod'] }, search: '', saved: null }), 'preprod'); // no default: first listed
});

// ================= wallets =================
await t('listWallets goes by rdns, not key; API 4.x including prerelease passes', () => {
  assert.equal(wallets.length, 2);
  assert.equal(w1am.rdns, 'com.midnight.1am');
  assert.equal(wLace.rdns, 'io.lace.wallet');
  assert.equal(w1am.ok && wLace.ok, true);
  assert.match(wLace.apiVersion, /^4\.1\.0-/);
  assert.notEqual(wLace.key, 'lace'); // a UUID: nobody may look it up by name
  const odd = M.listWallets({ a: { connect() {}, rdns: 'x.y', apiVersion: '3.1.5', name: 'Old' }, b: null, c: { rdns: 'no connect' } });
  assert.equal(odd.length, 1);
  assert.equal(odd[0].ok, false);
  assert.equal(odd[0].kind, 'other');
  assert.deepEqual(M.listWallets(null), []);
});

// ================= errors =================
await t('isSessionLost: 1AM code, Lace words, messaging shutdown; not an ordinary failure', () => {
  assert.equal(M.isSessionLost(apiErr('Disconnected', 'Network changed - please reconnect')), true);
  assert.equal(M.isSessionLost(apiErr('InternalError', 'No account is connected for this dApp. Please reconnect.')), true);
  assert.equal(M.isSessionLost(new Error('Remote API of lace was shutdown: object can no longer be used')), true);
  assert.equal(M.isSessionLost(apiErr('Rejected', 'User rejected')), false);
  assert.equal(M.isSessionLost(apiErr('InsufficientFunds', 'not enough DUST')), false);
  assert.equal(M.isSessionLost(null), false);
});
await t('networkOfError: 1AM names its network; Lace and unrelated text give null; two names give null', () => {
  assert.equal(M.networkOfError(apiErr('InvalidRequest', 'Network mismatch. Wallet is on preprod, requested preview. Switch networks in 1AM and try again.')), 'preprod');
  assert.equal(M.networkOfError(apiErr('InvalidRequest', 'Network ID mismatch')), null);
  // only the wallet saying where it is counts; a text that merely holds a network's name is a guess 
  assert.equal(M.networkOfError(apiErr('InvalidRequest', 'Unsupported network ID: preprod')), null);
  assert.equal(M.networkOfError(apiErr('InvalidRequest', 'Unknown network: preview')), null);
  assert.equal(M.networkOfError(apiErr('InternalError', 'No account is connected for preprod')), null);
  assert.equal(M.networkOfError(apiErr('InvalidRequest', 'preview or preprod, who knows')), null);
  assert.equal(M.networkOfError(apiErr('InvalidRequest', 'Wallet is on devnet')), 'devnet'); // its own word, even for a network the table doesn't know: decide() says not-here
  assert.equal(M.networkOfError(null), null);
});

// ================= reading the wallet's network =================
function stub(over = {}) {
  const w = { net: 'preview', lost: false, throwsStatus: null, ...over };
  w.api = {
    getConnectionStatus: async () => { if (w.throwsStatus) throw w.throwsStatus; return w.lost ? { status: 'disconnected' } : { status: 'connected', networkId: w.net }; },
    getConfiguration: async () => ({ networkId: w.net, indexerUri: '', indexerWsUri: '', substrateNodeUri: '' }),
  };
  return w;
}
await t('readWalletNetwork: status, configuration as fallback, disconnected both ways, slow is unknown', async () => {
  const w = stub();
  assert.deepEqual(await M.readWalletNetwork(w.api), { status: 'connected', networkId: 'preview', via: 'status' });
  w.throwsStatus = new Error('odd');
  assert.deepEqual(await M.readWalletNetwork(w.api), { status: 'connected', networkId: 'preview', via: 'configuration' });
  w.throwsStatus = apiErr('Disconnected');
  assert.equal((await M.readWalletNetwork(w.api)).status, 'disconnected');
  w.throwsStatus = null; w.lost = true;
  assert.equal((await M.readWalletNetwork(w.api)).status, 'disconnected');
  assert.deepEqual(await M.readWalletNetwork(null), { status: 'disconnected' });
  const slow = { getConnectionStatus: () => new Promise(() => {}), getConfiguration: () => new Promise(() => {}) };
  assert.equal((await M.readWalletNetwork(slow, { askMs: 15 })).status, 'unknown');
});

// ================= deciding =================
await t('decide: stay, move (including to a read-only network), not-here, mainnet', () => {
  assert.deepEqual(M.decide({ here: 'preview', walletNet: 'preview', list: LIST }), { action: 'stay' });
  assert.deepEqual(M.decide({ here: 'preview', walletNet: 'Preprod', list: LIST }), { action: 'move', to: 'preprod' });
  assert.deepEqual(M.decide({ here: 'preview', walletNet: null, list: LIST }), { action: 'stay' });
  const dev = M.decide({ here: 'preview', walletNet: 'undeployed', list: LIST, wallet: '1AM' });
  assert.equal(dev.action, 'not-here');
  assert.equal(dev.text, '1AM is on Midnight undeployed. Example dapp isn’t on undeployed yet: it runs on Preview and Preprod. Switch 1AM to one of those to use it. Nothing was sent.');
  const main = M.decide({ here: 'preview', walletNet: 'mainnet', list: LIST, wallet: 'Lace' });
  assert.equal(main.action, 'not-here');
  assert.match(main.text, /Lace is on Midnight mainnet\. Example dapp doesn’t run on mainnet: it runs on the test networks Preview and Preprod, with test tokens only/);
});
await t('plain words: one network, read-only, left behind', () => {
  assert.match(M.notHereText({ to: 'preview', list: { name: 'Solo', play: ['preprod'] } }), /Switch Your wallet to Preprod to use it\./);
  assert.match(M.readOnlyText({ here: 'preprod', list: { ...LIST, liveUrl: 'https://example.com' } }), /use Preview, or go to https:\/\/example\.com\. Your wallet can still connect/);
  assert.equal(M.leftBehindText({ what: 'your 20 tNIGHT stake', from: 'preview' }), 'Your 20 tNIGHT stake stays on Midnight Preview: tokens can’t cross networks. To get it back, switch your wallet back to Preview and cash it out there.');
  assert.match(M.leftBehindText({ what: 'seat 3', from: 'preprod', how: 'leave it from the table page' }), /^Seat 3 stays on Midnight Preprod.*To get it back, leave it from the table page\.$/);
  assert.match(M.movingText({ to: 'preprod', list: LIST, wallet: 'Lace' }), /^Lace is on Midnight Preprod\. Taking Example dapp to Preprod…$/);
});

// ================= what the wallet holds =================
await t('units: STAR to NIGHT and SPECK to DUST, no float rounding', () => {
  assert.equal(M.fmtNight(20_000_000n), '20');
  assert.equal(M.fmtNight(1_500_000n), '1.5');
  assert.equal(M.fmtNight(1n), '0.000001');
  assert.equal(M.fmtNight(5_000_000_000n), '5,000');
  assert.equal(M.fmtDust(1_300_000_000_000_000n), '1.3');
  assert.equal(M.fmtDust(0n), '0');
  assert.equal(M.NIGHT.length, 64);
});
await t('readWallet on the pretend 1AM: network, NIGHT, DUST and cap, no shielded tokens', async () => {
  pretend.flip('1am', 'preview');
  const api = await w1am.initial.connect('preview');
  const c = await M.readWallet(api);
  assert.equal(c.network, 'preview');
  assert.equal(c.night, 20_000_000n);
  assert.equal(c.dust.balance, 1_300_000_000_000_000n);
  assert.equal(c.shielded, 0);
  assert.deepEqual(c.failed, []);
});
await t('contentsText: 1AM on Preview says what it holds, where, and that tokens stay', async () => {
  const api = await w1am.initial.connect('preview');
  const s = M.contentsText(await M.readWallet(api), { kind: '1am', name: '1AM' });
  assert.equal(s, 'On Midnight Preview, 1AM holds 20 tNIGHT, 1.3 DUST (it can build up to 100 DUST) and no shielded tokens. These are test tokens, and tokens don’t cross networks.');
});
await t('contentsText: a wallet with no DUST is told it cannot pay a fee right now, with no claim about that wallet’s make', async () => {
  pretend.flip('lace', 'preprod');
  const api = await wLace.initial.connect('preprod');
  const s = M.contentsText(await M.readWallet(api), { kind: 'lace', name: 'Lace' });
  assert.match(s, /^On Midnight Preprod, Lace holds 2,000 tNIGHT, no DUST and no shielded tokens\./);
  assert.match(s, /With no DUST it can’t pay a fee right now\./);
  assert.doesNotMatch(s, /Ledger 9|can’t make DUST/); // nothing wallet-specific is claimed to a player: see references/wallets.md
});
await t('contentsText: a read that fails is named, the rest still shows; mainnet says real money; no network says so', async () => {
  const partial = { getConnectionStatus: async () => ({ status: 'connected', networkId: 'preview' }), getUnshieldedBalances: async () => ({ [M.NIGHT]: 3_000_000n }), getShieldedBalances: async () => { throw apiErr('InternalError', 'Wallet is syncing'); }, getDustBalance: async () => { throw new Error('x'); } };
  const c = await M.readWallet(partial);
  assert.deepEqual(c.failed.sort(), ['DUST', 'shielded tokens']);
  assert.equal(M.contentsText(c, { name: 'W' }), 'On Midnight Preview, W holds 3 tNIGHT. It didn’t answer for DUST and shielded tokens. These are test tokens, and tokens don’t cross networks.');
  const main = M.contentsText({ network: 'mainnet', night: 5_000_000n, dust: { balance: 1_000_000_000_000_000n, cap: 0n }, shielded: 2, failed: [] }, { name: 'W' });
  assert.equal(main, 'On Midnight Mainnet, W holds 5 NIGHT, 1 DUST and 2 shielded token types. This is real money, and tokens don’t cross networks.');
  assert.match(M.contentsText({ network: null }, { name: 'W' }), /didn’t say which network it is on, so nothing is shown/);
  const gone = await M.readWallet(stub({ lost: true }).api);
  assert.equal(gone.network, null);
  assert.ok(gone.failed.includes('network'));
});

// ================= after connect, and a refused connect =================
await t('onConnect: stay, move, not-here, unknown', async () => {
  assert.deepEqual(await M.onConnect({ here: 'preview', list: LIST, api: stub({ net: 'preview' }).api }), { action: 'stay' });
  assert.deepEqual(await M.onConnect({ here: 'preview', list: LIST, api: stub({ net: 'preprod' }).api }), { action: 'move', to: 'preprod' });
  assert.equal((await M.onConnect({ here: 'preview', list: LIST, api: stub({ net: 'mainnet' }).api })).action, 'not-here');
  assert.deepEqual(await M.onConnect({ here: 'preview', list: LIST, api: stub({ lost: true }).api }), { action: 'unknown' });
});
await t('connect refused: 1AM names its network, so the page moves; Lace names nothing, so the page asks', async () => {
  pretend.flip('1am', 'preprod');
  let err1;
  try { await w1am.initial.connect('preview'); } catch (e) { err1 = e; }
  assert.deepEqual(await M.onConnect({ here: 'preview', list: LIST, error: err1, wallet: '1AM' }), { action: 'move', to: 'preprod' });
  pretend.flip('lace', 'preprod');
  let err2;
  try { await wLace.initial.connect('preview'); } catch (e) { err2 = e; }
  assert.equal(err2.reason, 'Network ID mismatch');
  assert.deepEqual(await M.onConnect({ here: 'preview', list: LIST, error: err2, wallet: 'Lace' }), { action: 'unknown' });
  pretend.flip('1am', 'mainnet');
  let err3;
  try { await w1am.initial.connect('preview'); } catch (e) { err3 = e; }
  assert.equal((await M.onConnect({ here: 'preview', list: LIST, error: err3, wallet: '1AM' })).action, 'not-here');
});

// ================= following: the flips =================
function harness(initial, extra = {}) {
  const h = { log: [], reloads: 0, api: null, note: null };
  const opts = {
    here: 'preview', list: LIST, getApi: () => h.api, pollMs: 100000, wallet: () => extra.name ?? 'W',
    onMove: (m) => h.log.push(['move', m.to]), onNotHere: (n) => h.log.push(['not-here', n.to]), onBack: () => h.log.push(['back']),
    onLost: () => h.log.push(['lost']), onError: (e) => h.log.push(['error', e.message]), reload: () => { h.reloads += 1; },
    ...extra.opts,
  };
  h.f = M.follow(opts);
  return h;
}
const dom = fakeDom();
globalThis.document = dom;

await t('1AM flips network: session ends, relink is refused naming the new network, page moves once and reloads', async () => {
  pretend.flip('1am', 'preview');
  const h = harness('x', { opts: { relink: async () => { try { return { api: await w1am.initial.connect('preview') }; } catch (error) { return { error }; } } } });
  h.api = await w1am.initial.connect('preview');
  await h.f.check();
  assert.deepEqual(h.log, []); // nothing while the wallet stays
  pretend.flip('1am', 'preprod');
  assert.deepEqual(await h.api.getConnectionStatus(), { status: 'disconnected' }); // what 1AM's code does
  await assert.rejects(h.api.getUnshieldedBalances(), (e) => e.code === 'Disconnected' && /Network changed/.test(e.reason));
  await h.f.check();
  assert.deepEqual(h.log, [['move', 'preprod']]);
  assert.equal(h.reloads, 1);
  assert.equal(dom.cookieJar.get('mn_net'), 'preprod');
  assert.equal(h.f.state.stopped, true);
  await h.f.check();
  assert.equal(h.reloads, 1); // never twice
});
await t('1AM flips and flips back before the poll: relink works, no move, the page holds the new api', async () => {
  dom.cookieJar.clear();
  pretend.flip('1am', 'preview');
  const h = harness('x', { opts: { relink: async () => { try { h.api = await w1am.initial.connect('preview'); return { api: h.api }; } catch (error) { return { error }; } } } });
  h.api = await w1am.initial.connect('preview');
  pretend.flip('1am', 'preprod'); pretend.flip('1am', 'preview');
  await h.f.check();
  assert.deepEqual(h.log, []);
  assert.equal(h.reloads, 0);
  assert.deepEqual(await h.api.getConnectionStatus(), { status: 'connected', networkId: 'preview' }); // a new session, working
  h.f.stop();
});
await t('1AM disconnects with no relink given: the page is told the session is lost, never guesses a move', async () => {
  pretend.flip('1am', 'preview');
  const h = harness();
  h.api = await w1am.initial.connect('preview');
  pretend.flip('1am', 'preprod');
  await h.f.check();
  assert.deepEqual(h.log, [['lost']]);
  assert.equal(h.reloads, 0);
  h.f.stop();
});
await t('Lace flips network: session stays, status reports the new network, page moves; the old api now reads the new network', async () => {
  dom.cookieJar.clear();
  pretend.flip('lace', 'preview');
  const h = harness();
  h.api = await wLace.initial.connect('preview');
  pretend.flip('lace', 'preprod');
  assert.deepEqual(await h.api.getConnectionStatus(), { status: 'connected', networkId: 'preprod' }); // not disconnected
  assert.equal((await M.readWallet(h.api)).network, 'preprod'); // balances are now preprod's: why a send must be guarded
  await h.f.check();
  assert.deepEqual(h.log, [['move', 'preprod']]);
  assert.equal(h.reloads, 1);
  assert.equal(dom.cookieJar.get('mn_net'), 'preprod');
});
await t('wallet goes to mainnet: not-here once (no repeat), nothing moves; back to the page network: onBack once', async () => {
  dom.cookieJar.clear();
  pretend.flip('lace', 'preview');
  const h = harness();
  h.api = await wLace.initial.connect('preview');
  pretend.flip('lace', 'mainnet');
  await h.f.check(); await h.f.check();
  assert.deepEqual(h.log, [['not-here', 'mainnet']]);
  assert.equal(h.reloads, 0);
  assert.equal(dom.cookieJar.has('mn_net'), false);
  pretend.flip('lace', 'preview');
  await h.f.check(); await h.f.check();
  assert.deepEqual(h.log, [['not-here', 'mainnet'], ['back']]);
  h.f.stop();
});
await t('a slow or odd wallet answer is never acted on', async () => {
  const h = harness();
  h.api = { getConnectionStatus: () => new Promise(() => {}), getConfiguration: () => new Promise(() => {}) };
  // readWalletNetwork has its own 8 s limit; use the exported function's option through a short wrapper api
  const slowSoon = { getConnectionStatus: () => Promise.reject(new Error('odd')), getConfiguration: () => Promise.reject(new Error('odd')) };
  h.api = slowSoon;
  await h.f.check();
  assert.deepEqual(h.log, []);
  assert.equal(h.reloads, 0);
  h.f.stop();
});
await t('beforeLeave: a send in flight finishes first, the note is kept for the next page, then the page reloads', async () => {
  dom.cookieJar.clear();
  const store = new Map();
  globalThis.sessionStorage = { setItem: (k, v) => store.set(k, v), getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k) };
  pretend.flip('lace', 'preview');
  const sends = M.inFlight();
  const order = [];
  const h = harness('x', { opts: { beforeLeave: async ({ from, to }) => { order.push('leaving'); await sends.settled(); order.push('settled'); return { note: M.leftBehindText({ what: 'your stake', from }) }; } } });
  h.api = await wLace.initial.connect('preview');
  const sending = sends.run('deposit', async () => { await wait(30); order.push('sent'); });
  pretend.flip('lace', 'preprod');
  await h.f.check();
  await sending;
  assert.deepEqual(order, ['leaving', 'sent', 'settled']);
  assert.equal(h.reloads, 1);
  assert.match(M.takeNote(), /^Your stake stays on Midnight Preview/);
  assert.equal(M.takeNote(), null); // said once
});
await t('beforeLeave throws: the switch stops, the page stays, onError hears it, and the next check may try again', async () => {
  dom.cookieJar.clear();
  pretend.flip('lace', 'preview');
  let fail = true;
  const h = harness('x', { opts: { beforeLeave: async () => { if (fail) throw new Error('could not settle'); } } });
  h.api = await wLace.initial.connect('preview');
  pretend.flip('lace', 'preprod');
  await h.f.check();
  assert.deepEqual(h.log, [['move', 'preprod'], ['error', 'could not settle']]);
  assert.equal(h.reloads, 0);
  assert.equal(h.f.state.moving, false);
  fail = false;
  await h.f.check();
  assert.equal(h.reloads, 1);
});
await t('follow polls on its own timer and stop() ends it', async () => {
  dom.cookieJar.clear();
  pretend.flip('lace', 'preview');
  const h = harness('x', { opts: { pollMs: 250 } });
  h.api = await wLace.initial.connect('preview');
  await wait(650);
  const n = h.f.state.checks;
  assert.ok(n >= 2, `checks ${n}`);
  h.f.stop();
  await wait(400);
  assert.equal(h.f.state.checks, n);
});

// ================= sends =================
await t('inFlight: runs, counts, waits on settle, then refuses new sends until resume', async () => {
  const s = M.inFlight();
  assert.equal(s.busy, false);
  const slow = s.run('a', () => wait(20).then(() => 'done'));
  assert.equal(s.busy, true);
  assert.deepEqual(s.labels, ['a']);
  await s.settled();
  assert.equal(await slow, 'done');
  assert.equal(s.busy, false);
  await assert.rejects(s.run('b', () => 1), (e) => e.leaving === true && /switching networks/.test(e.message));
  s.resume();
  assert.equal(await s.run('c', () => 7), 7);
});
await t('inFlight: a failing send is still waited for without throwing out of settled()', async () => {
  const s = M.inFlight();
  const bad = s.run('x', async () => { await wait(5); throw new Error('boom'); });
  bad.catch(() => {});
  await s.settled();
  await assert.rejects(bad, /boom/);
  assert.equal(s.busy, false);
});
await t('guardSend: ok on the page network; names a mismatch; Lace after a flip is caught; disconnected and silent are refused', async () => {
  pretend.flip('lace', 'preview');
  const api = await wLace.initial.connect('preview');
  assert.deepEqual(await M.guardSend({ here: 'preview', api, list: LIST }), { ok: true });
  pretend.flip('lace', 'preprod'); // Lace keeps the session and quietly serves the new network
  const g = await M.guardSend({ here: 'preview', api, list: LIST, wallet: 'Lace' });
  assert.equal(g.ok, false);
  assert.equal(g.text, 'Lace is on Midnight Preprod, but this page is on Preview. Nothing was sent.');
  pretend.flip('1am', 'preview');
  const a1 = await w1am.initial.connect('preview');
  pretend.flip('1am', 'preprod');
  assert.match((await M.guardSend({ here: 'preview', api: a1, list: LIST, wallet: '1AM' })).text, /^1AM has disconnected from this page\. Connect again\. Nothing was sent\.$/);
  const silent = { getConnectionStatus: () => Promise.reject(new Error('odd')), getConfiguration: () => Promise.reject(new Error('odd')) };
  assert.match((await M.guardSend({ here: 'preview', api: silent, list: LIST })).text, /didn’t answer, so the page can’t be sure/);
});

// ================= storage per network =================
await t('netKey: the home network keeps bare keys, the others get their own; shared keys are shared', () => {
  const o = { here: 'preview', home: 'preprod', shared: ['sound', 'terms.*'] };
  assert.equal(M.netKey('player', { ...o, here: 'preprod' }), 'player');
  assert.equal(M.netKey('player', o), 'net.preview.player');
  assert.equal(M.netKey('sound', o), 'sound');
  assert.equal(M.netKey('terms.v2', o), 'terms.v2');
  assert.equal(M.netKey('net.preview.player', o), 'net.preview.player'); // never doubled
  assert.equal(M.netKey('player', { here: 'preview' }), 'net.preview.player'); // no home named: every network is namespaced
});
await t('ownKey and netStorage: each network sees only its own keys', () => {
  const mem = new Map();
  const ls = {}; // like localStorage: Object.keys() lists the stored keys, the methods are not among them
  Object.defineProperties(ls, { getItem: { value: (k) => mem.get(k) ?? null }, setItem: { value: (k, v) => { mem.set(k, v); ls[k] = v; } }, removeItem: { value: (k) => { mem.delete(k); delete ls[k]; } } });
  const storage = () => ls;
  const base = { home: 'preprod', shared: ['sound'], storage };
  const pre = M.netStorage({ ...base, here: 'preprod' });
  const prv = M.netStorage({ ...base, here: 'preview' });
  pre.setItem('player', 'preprod-token'); prv.setItem('player', 'preview-token'); prv.setItem('sound', 'on');
  assert.equal(pre.getItem('player'), 'preprod-token');
  assert.equal(prv.getItem('player'), 'preview-token');
  assert.equal(pre.getItem('sound'), 'on'); // shared
  assert.deepEqual(prv.keys().sort(), ['player', 'sound']);
  assert.deepEqual(pre.keys().sort(), ['player', 'sound']);
  assert.equal(prv.ownKey('net.preprod.player'), null);
  prv.removeItem('player');
  assert.equal(pre.getItem('player'), 'preprod-token');
});

// ================= the badge and notices (fake page) =================
await t('badge: label, colour, read-only tag, tap-to-pick only without a wallet, pick moves via cookie', () => {
  const d = fakeDom(); globalThis.document = d;
  const host = d.createElement('div'); d.body.appendChild(host);
  const b = M.badge(host, { here: 'preprod', list: LIST });
  assert.equal(b.el.textContent, 'Preprod· read-only');
  assert.equal(b.el.style.props['--mn-net'], NETWORKS.preprod.color);
  assert.equal(b.el.dataset.pick, '1');
  assert.ok(d.getElementById('mn-net-style'), 'stylesheet link added once');
  b.el.handlers.click();
  assert.equal(host.children.length, 2); // badge + menu
  const menuButton = host.children[1].children.find((c) => c.tag === 'button');
  assert.match(menuButton.textContent, /^Midnight Preview$/);
  let reloaded = 0;
  b.setWalletBound(true);
  assert.equal(b.el.dataset.pick, undefined);
  assert.equal(host.children.length, 1); // menu closed
  assert.match(b.el.title, /follows your wallet/);
  const b2 = M.badge(host, { here: 'preview', list: LIST, pick: false });
  assert.equal(b2.el.textContent, 'Preview');
  M.moveTo('preview', { reload: () => { reloaded += 1; } });
  assert.equal(d.cookieJar.get('mn_net'), 'preview');
  assert.equal(reloaded, 1);
  assert.equal(d.head.children.filter((c) => c.id === 'mn-net-style').length, 1);
});
await t('notice: one at a time, closable, choices; askWhichNetwork has one button per other network and the words say nothing was sent', () => {
  const d = fakeDom(); globalThis.document = d;
  M.notice('one', { here: 'preview' });
  M.notice('two', { here: 'preview' });
  assert.equal(d.body.children.filter((c) => c.className === 'mn-net-notice').length, 1);
  assert.match(d.body.children[0].textContent, /^two/);
  const close = M.askWhichNetwork({ here: 'preview', list: LIST, wallet: 'Lace' });
  const box = d.querySelector('.mn-net-notice');
  assert.match(box.textContent, /Lace isn’t on Midnight Preview, and didn’t say which network it is on\. Nothing was sent\. Example dapp is also on Preprod: pick the one Lace is on\./);
  const choices = box.children.find((c) => c.className === 'mn-net-choices').children;
  assert.deepEqual(choices.map((c) => c.textContent), ['Lace is on Preprod']);
  close();
  assert.equal(d.querySelector('.mn-net-notice'), null);
  assert.match(M.askWhichNetwork.toString(), /moveTo/);
});
await t('setNetwork drops a stale ?net= from the address, keeps the rest; a page with no address bar still sets the cookie', () => {
  const d = fakeDom(); globalThis.document = d;
  const calls = [];
  globalThis.location = { href: 'https://example.com/app/?net=preview&a=1#top', protocol: 'https:' };
  globalThis.history = { state: null, replaceState: (...a) => calls.push(a) };
  M.setNetwork('preprod');
  assert.equal(d.cookieJar.get('mn_net'), 'preprod');
  assert.deepEqual(calls, [[null, '', '/app/?a=1#top']]);
  globalThis.location = { href: 'https://example.com/app/?a=1', protocol: 'https:' };
  M.setNetwork('preview');
  assert.equal(calls.length, 1); // nothing to drop: the address is left alone
  delete globalThis.location; delete globalThis.history;
  M.setNetwork('preprod'); // no location at all: no throw
  assert.equal(d.cookieJar.get('mn_net'), 'preprod');
});
await t('with no page at all the browser parts do nothing instead of throwing', () => {
  delete globalThis.document; delete globalThis.sessionStorage;
  assert.equal(M.chosenNetwork(), null);
  assert.equal(M.badge(null, { here: 'preview', list: LIST }), null);
  assert.equal(typeof M.notice('x', { here: 'preview' }), 'function');
  M.setNetwork('preview');
  M.leaveNote('x');
  assert.equal(M.takeNote(), null);
});

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
await t('example page: strict CSP, no inline style or script, every local file it names exists', () => {
  const html = read('example/index.html');
  assert.match(html, /Content-Security-Policy[^>]*script-src 'self'[^>]*style-src 'self'/);
  assert.doesNotMatch(html, /<style[\s>]/i);
  assert.doesNotMatch(html, /\sstyle=/i);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/i);
  assert.doesNotMatch(html, /\son[a-z]+=/i);
  for (const [, href] of html.matchAll(/(?:src|href)="([^"#]+)"/g)) if (!/^https?:/.test(href)) assert.ok(fs.existsSync(path.join(ROOT, 'example', href)), `missing ${href}`);
});
await t('example app: imports only names the modules export, the files exist, pretend wallets only on ?pretend, every send asks the guard', async () => {
  const app = read('example/app.js');
  const W = await import('../scripts/wallet-door.js');
  const found = [...app.matchAll(/import \{([^}]+)\} from '([^']+)'/g)];
  assert.equal(found.length, 2);
  for (const [, names, file] of found) {
    assert.ok(fs.existsSync(path.join(ROOT, 'example', file)), `missing ${file}`);
    const mod = file.includes('wallet-door') ? W : M;
    for (const name of names.split(',').map((x) => x.trim())) assert.ok(name in mod, `${file} has no export ${name}`);
  }
  assert.match(app, /has\('pretend'\)\) await import\('\.\/pretend-wallet\.js'\)/);
  assert.match(app, /onGuest:/); // a page with a door still works without a wallet
  assert.match(app, /await door\.guard\(\);\s+if \(!g\.ok\) return/);
  assert.doesNotMatch(app, /\.connect\(/); // the page never calls a wallet's connect itself: the door does, from a click
});
await t('example server: serves the page and its modules on 127.0.0.1 only, refuses other file types and paths outside the folder', async () => {
  const { serve } = await import('../scripts/serve-example.mjs');
  const server = await serve(0);
  const { port, address } = server.address();
  try {
    assert.equal(address, '127.0.0.1');
    const get = (p) => fetch(`http://127.0.0.1:${port}${p}`);
    const page = await get('/example/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.equal((await get('/scripts/net-follow.js')).status, 200);
    assert.equal((await get('/scripts/wallet-door.js')).status, 200);
    assert.match((await get('/scripts/wallet-door.css')).headers.get('content-type'), /text\/css/);
    assert.match((await get('/scripts/net.css')).headers.get('content-type'), /text\/css/);
    assert.equal((await get('/SKILL.md')).status, 404);
    assert.notEqual((await get('/%2e%2e/%2e%2e/etc/passwd')).status, 200);
    assert.notEqual((await get('/..%2f..%2fetc/passwd')).status, 200);
  } finally { server.close(); }
});
await t('the skill folder holds no secret shapes: no full addresses, no project ids or keys, no .env, no absolute home paths', () => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.name === 'node_modules') continue; e.isDirectory() ? walk(p) : files.push(p); } };
  walk(ROOT);
  const self = fileURLToPath(import.meta.url);
  for (const f of files) {
    assert.doesNotMatch(path.basename(f), /^\.env|\.(key|pem|seed)$/, `a file that must not be published: ${f}`);
    if (f === self) continue;
    const s = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(s, /mn_(addr|shield-addr|dust)(_[a-z]+)?1[0-9a-z]{30,}/, `a full address in ${path.relative(ROOT, f)}`);
    assert.doesNotMatch(s, /project_id=[A-Za-z0-9]{6,}/, `a project id in ${path.relative(ROOT, f)}`);
    assert.doesNotMatch(s, /\/Users\/[a-z]|\/home\/[a-z]+\//i, `a home path in ${path.relative(ROOT, f)}`);
    for (const h of s.match(/\b[0-9a-f]{64}\b/gi) ?? []) assert.match(h, /^0{64}$/, `a 64-hex value (an address or key?) in ${path.relative(ROOT, f)}`);
  }
});

// ================= the network chips (title screen) and the in-game tag =================
await t('chips: Preview/Preprod tappable without a wallet, the page network lit, mainnet greyed "later"; a wallet makes them follow it', () => {
  const d = fakeDom(); globalThis.document = d;
  const host = d.createElement('div'); d.body.appendChild(host);
  const L2 = { name: 'Test', play: ['preview', 'preprod'], read: [], default: 'preview' };
  let picked = null;
  const c = M.chips(host, { here: 'preview', list: L2, place: 'Example dapp', logoSrc: '/m.svg', onPick: (id) => { picked = id; } });
  const chipEls = () => c.el.children.at(-1).children;
  const state = () => chipEls().map((b) => `${b.dataset.net}:${b.dataset.lit ? 'LIT' : b.disabled ? 'off' : 'tap'}`).join(' ');
  assert.equal(state(), 'preview:LIT preprod:tap mainnet:off');
  assert.equal(chipEls()[2].textContent, 'Mainnet · later');
  assert.equal(c.el.children[0].children[0].textContent, 'Built on');
  chipEls()[1].handlers.click();
  assert.equal(picked, 'preprod');
  c.setWallet('preprod');
  assert.equal(state(), 'preview:off preprod:LIT mainnet:off');
  assert.match(chipEls()[0].title, /follows your wallet/);
  c.setWallet('mainnet');                                   // a wallet on a network the page isn't on: the page network stays lit
  assert.equal(state(), 'preview:LIT preprod:off mainnet:off');
});
await t('hudTag: label and colour, a two-letter code for phones', () => {
  const d = fakeDom(); globalThis.document = d;
  const host = d.createElement('div'); d.body.appendChild(host);
  const el = M.hudTag(host, { here: 'preprod' });
  assert.equal(el.dataset.net, 'preprod');
  assert.equal(el.style.props['--mn-net'], NETWORKS.preprod.color);
  assert.equal(el.children[0].textContent, 'Preprod'); assert.equal(el.children[1].textContent, 'PP');
});

// ================= hardening carried from the reviews of the earlier copies (each failed before its fix) =================
const BOTH = { name: 'Example dapp', default: 'preview', play: ['preview', 'preprod'], read: [] };
await t('mainnet is off whatever the list says: not on the list, never the start network, never a move, never a send', async () => {
  const hasty = { name: 'X', default: 'mainnet', play: ['preview', 'mainnet'], read: ['mainnet'] };
  assert.equal(M.onList(hasty, 'mainnet'), false);
  assert.equal(M.playsOn(hasty, 'mainnet'), false);
  assert.deepEqual(M.listed(hasty), ['preview']);
  assert.equal(M.startNetwork({ list: hasty, search: '', saved: null }), 'preview');
  assert.equal(M.startNetwork({ list: hasty, search: '?net=mainnet', saved: 'mainnet' }), 'preview');
  assert.equal(M.decide({ here: 'preview', walletNet: 'mainnet', list: hasty }).action, 'not-here');
  const g = await M.guardSend({ here: 'mainnet', api: stub({ net: 'mainnet' }).api, list: hasty });
  assert.equal(g.ok, false); assert.equal(g.code, 'ReadOnly');
  assert.equal(M.chipModel({ here: 'preview', list: hasty }).find((c) => c.id === 'mainnet').later, true);
});
await t('startNetwork: a default that is not on the list gives the first listed network; a list with no usable network throws', () => {
  assert.equal(M.startNetwork({ list: { play: ['preprod'], default: 'typo' }, search: '', saved: null }), 'preprod');
  assert.throws(() => M.startNetwork({ list: { play: ['mainnet'], default: 'mainnet' }, search: '', saved: null }), /names no network/);
  assert.throws(() => M.startNetwork({ list: {}, search: '', saved: null }), /names no network/);
});
await t('guardSend: needs the list, refuses a network the page only shows, and a wallet that never answers is refused in time', async () => {
  await assert.rejects(M.guardSend({ here: 'preview', api: stub().api }), /needs your list/);
  const ro = await M.guardSend({ here: 'preprod', api: stub({ net: 'preprod' }).api, list: LIST }); // LIST only reads preprod
  assert.deepEqual([ro.ok, ro.code], [false, 'ReadOnly']);
  const hung = { getConnectionStatus: () => new Promise(() => {}), getConfiguration: () => new Promise(() => {}) };
  const t0 = Date.now();
  const g = await M.guardSend({ here: 'preview', api: hung, list: LIST, askMs: 30 });
  assert.deepEqual([g.ok, g.code], [false, 'NoAnswer']);
  assert.ok(Date.now() - t0 < 1000);
});
await t('onConnect: a refusal that names this page’s own network is no answer', async () => {
  const e = apiErr('InvalidRequest', 'Network mismatch. Wallet is on preview, requested preview.');
  assert.deepEqual(await M.onConnect({ here: 'preview', list: BOTH, error: e }), { action: 'error', error: e });
});
await t('follow: a relink the player refuses is ONE connect and one onLost, then the follower is stopped for good (was: a connect every poll)', async () => {
  let connects = 0; const lost = [];
  const w = stub({ lost: true });
  const h = harness('x', { opts: { getApi: () => w.api, relink: async () => { connects += 1; return { error: apiErr('Rejected', 'User rejected') }; }, onLost: (e) => lost.push(e?.code) } });
  for (let i = 0; i < 10; i += 1) await h.f.check();
  assert.equal(connects, 1);
  assert.deepEqual(lost, ['Rejected']);
  assert.equal(h.f.state.stopped, true);
});
await t('follow: a relink that never answers times out, its signal is aborted, and the follower stops', async () => {
  let aborted = false; const lost = [];
  const w = stub({ lost: true });
  const h = harness('x', { opts: { getApi: () => w.api, relinkMs: 30, relink: ({ signal }) => { signal.addEventListener('abort', () => { aborted = true; }); return new Promise(() => {}); }, onLost: (e) => lost.push(e?.code) } });
  await h.f.check(); await h.f.check();
  assert.deepEqual(lost, ['Timeout']);
  assert.equal(aborted, true);
  assert.equal(h.f.state.stopped, true);
});
await t('follow: a wallet that keeps ending the session though connect works is asked at most maxRelinks times', async () => {
  let connects = 0; const lost = [];
  const w = stub({ lost: true });
  const h = harness('x', { opts: { getApi: () => w.api, maxRelinks: 3, relink: async () => { connects += 1; return { api: w.api }; }, onLost: (e) => lost.push(e?.code) } });
  for (let i = 0; i < 8; i += 1) await h.f.check();
  assert.equal(connects, 3);
  assert.deepEqual(lost, ['RelinkCap']);
});
await t('follow: with no relink a disconnect stops it and says so once; a refusal naming this page’s own network also stops it', async () => {
  const w = stub({ lost: true }); const lost = [];
  const h = harness('x', { opts: { getApi: () => w.api, onLost: (e) => lost.push(e) } });
  await h.f.check(); await h.f.check();
  assert.deepEqual(lost, [null]);
  let connects = 0;
  const h2 = harness('x', { opts: { getApi: () => w.api, relink: async () => { connects += 1; return { error: apiErr('InvalidRequest', 'Network mismatch. Wallet is on preview, requested preview.') }; } } });
  await h2.f.check(); await h2.f.check(); await h2.f.check();
  assert.equal(connects, 1);
  assert.deepEqual(h2.log, [['lost']]);
});
await t('follow: a wallet whose status call hangs does not freeze the follower', async () => {
  const hung = { getConnectionStatus: () => new Promise(() => {}), getConfiguration: () => new Promise(() => {}) };
  const h = harness('x', { opts: { getApi: () => hung, askMs: 20 } });
  const st = await h.f.check();
  assert.equal(st.checks, 1);
  assert.deepEqual(h.log, []); // no answer is never acted on
  await h.f.check();
  assert.equal(h.f.state.checks, 2);
});
await t('follow: after beforeLeave throws the timer keeps polling; a stop() during beforeLeave means no reload, and stays a stop', async () => {
  const w = stub({ net: 'preprod' });
  let boom = true;
  const h = harness('x', { opts: { list: BOTH, getApi: () => w.api, pollMs: 250, beforeLeave: async () => { if (boom) { boom = false; throw new Error('not yet'); } } } });
  await h.f.check();
  assert.deepEqual(h.log, [['move', 'preprod'], ['error', 'not yet']]);
  assert.equal(h.reloads, 0);
  await wait(400); // the timer, not a call from the test, tries again
  assert.equal(h.reloads, 1);
  let release; const w2 = stub({ net: 'preprod' });
  const h2 = harness('x', { opts: { list: BOTH, getApi: () => w2.api, beforeLeave: () => new Promise((r) => { release = r; }) } });
  const p = h2.f.check(); await wait(5);
  h2.f.stop(); release();
  await p;
  assert.equal(h2.reloads, 0);
  assert.equal(h2.f.state.userStopped, true);
  await h2.f.check();
  assert.equal(h2.reloads, 0);
});
await t('a browser that will not keep the cookie: follow says so and stays, moveTo returns false and does not reload', async () => {
  const keep = globalThis.document;
  const d = fakeDom(); Object.defineProperty(d, 'cookie', { get: () => '', set: () => {} }); globalThis.document = d;
  try {
    let reloads = 0;
    assert.equal(M.moveTo('preprod', { reload: () => { reloads += 1; } }), false);
    assert.equal(reloads, 0);
    const w = stub({ net: 'preprod' });
    const h = harness('x', { opts: { list: BOTH, getApi: () => w.api } });
    await h.f.check();
    assert.equal(h.reloads, 0);
    assert.match(h.log.at(-1)[1], /cookies are off/);
    h.f.stop();
  } finally { globalThis.document = keep; }
});

// ================= the wallets on the page =================
const W = await import('../scripts/wallet-door.js');
const ids = (l) => l.map((w) => w.id);
await t('listWallets: one per rdns whatever the key order, one entry per rdns (the usable, then the newest), usable wallets first then A to Z', () => {
  const lace = pretend.make('lace'), one = pretend.make('1am');
  const a = M.listWallets({ zzz: lace, '1am': one });
  const b = M.listWallets({ '1am': one, aaa: lace });
  assert.deepEqual(ids(a), ['com.midnight.1am', 'io.lace.wallet']);
  assert.deepEqual(ids(a), ids(b)); // never "whichever loaded first"
  const old = { ...one, apiVersion: '3.0.0' }, newer = { ...one, apiVersion: '4.1.0' };
  const twice = M.listWallets({ a: old, b: newer });
  assert.equal(twice.length, 1); assert.equal(twice[0].apiVersion, '4.1.0'); assert.equal(twice[0].key, 'b');
  const mixed = M.listWallets({ a: { ...lace, apiVersion: '3.9.0' }, b: one });
  assert.deepEqual(mixed.map((w) => w.ok), [true, false]);
});
await t('listWallets: a name is cleaned and cut, an icon is kept only as an inline image, an entry that throws is skipped', () => {
  const evil = { name: '  <img src=x onerror=alert(1)>\n' + 'x'.repeat(80), rdns: 'evil.example', apiVersion: '4.0.0', icon: 'https://tracker.example/pixel.png', connect() {} };
  const good = { name: 'Good', rdns: 'good.example', apiVersion: '4.0.0', icon: 'data:image/png;base64,AAAA', connect() {} };
  const thrower = new Proxy({}, { get() { throw new Error('no'); } });
  const l = M.listWallets({ a: evil, b: good, c: thrower, d: null, e: { name: 'no connect' } });
  assert.equal(l.length, 2);
  const e = l.find((w) => w.id === 'evil.example');
  assert.equal(e.name.length, 40); assert.doesNotMatch(e.name, /\n/);
  assert.equal(e.icon, '');
  assert.equal(l.find((w) => w.id === 'good.example').icon, 'data:image/png;base64,AAAA');
  assert.equal(M.listWallets({ a: { name: 'NoRdns', apiVersion: '4.0.0', connect() {} } })[0].id, 'name:NoRdns');
  assert.deepEqual(M.listWallets(null), []);
});
await t('watchWallets: a wallet that injects late is noticed, and the watch ends on its own', async () => {
  const map = {}; const seen = [];
  const stop = W.watchWallets((l) => seen.push(ids(l)), { midnight: () => map, forMs: 300, everyMs: 50 });
  await wait(120); map.x = pretend.make('1am');
  await wait(130);
  assert.deepEqual(seen, [['com.midnight.1am']]);
  await wait(250); map.y = pretend.make('lace');
  await wait(150);
  assert.equal(seen.length, 1); // it stopped looking
  stop();
});
await t('the choice is remembered as an rdns and a name only, survives bad storage, and can be forgotten', () => {
  const mem = new Map(); const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  assert.equal(W.loadChoice(storage), null);
  W.saveChoice({ id: 'com.midnight.1am', name: '1AM', initial: { secret: 1 }, key: 'k' }, storage);
  assert.deepEqual(JSON.parse(mem.get('mn_wallet')), { id: 'com.midnight.1am', name: '1AM' });
  assert.deepEqual(W.loadChoice(storage), { id: 'com.midnight.1am', name: '1AM' });
  mem.set('mn_wallet', '{not json'); assert.equal(W.loadChoice(storage), null);
  mem.set('mn_wallet', JSON.stringify({ id: 5 })); assert.equal(W.loadChoice(storage), null);
  W.saveChoice({ id: 'a', name: 'A' }, storage); W.clearChoice(storage); assert.equal(mem.has('mn_wallet'), false);
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(W.loadChoice(broken), null); W.saveChoice({ id: 'a', name: 'A' }, broken); W.clearChoice(broken);
});

// ================= plain words =================
await t('explain: every kind, code before words, the wallet’s own words only as a clipped quote', () => {
  const ctx = { wallet: 'Lace', walletKind: 'lace', here: 'preview' };
  const k = (e, c = ctx) => W.explain(e, c).kind;
  assert.equal(k({ kind: 'timeout', ms: 90000 }), 'timeout');
  assert.match(W.explain({ kind: 'timeout', ms: 90000 }, ctx).text, /didn’t answer in 90 seconds.*Nothing was connected\..*unlock it if it asks/);
  assert.equal(k({ kind: 'cancelled' }), 'cancelled');
  assert.equal(k({ kind: 'old', apiVersion: '3.0.0' }), 'old');
  assert.equal(k(apiErr('InvalidRequest', 'Network ID mismatch')), 'network');
  assert.match(W.explain(apiErr('InvalidRequest', 'Network mismatch. Wallet is on preprod, requested preview.'), { ...ctx, wallet: '1AM' }).text, /^1AM is on Midnight Preprod, and this page is on Preview\./);
  assert.equal(k(apiErr('Rejected', 'Access to wallet api denied')), 'rejected');
  assert.equal(k(apiErr('PermissionRejected', 'no')), 'rejected');
  assert.equal(k(apiErr('Rejected', 'Wallet is locked. Please unlock the wallet first.')), 'locked'); // Lace: the words decide before the code
  assert.equal(k(apiErr('InternalError', 'No Midnight wallet available. Please create or restore a wallet first.')), 'no-account');
  assert.equal(k(apiErr('InternalError', 'Midnight wallet API is not available. The DApp connector functionality may be disabled.')), 'disabled');
  assert.equal(k(apiErr('InsufficientFunds', 'could not balance dust')), 'funds');
  assert.equal(k(new Error('Extension context invalidated.')), 'extension');
  assert.equal(k(new Error('Could not establish connection. Receiving end does not exist.')), 'extension');
  assert.equal(k(new Error('Proof server returned 502: bad gateway')), 'proof');
  assert.match(W.explain(new Error('Proof server returned 502'), { ...ctx, doing: 'send' }).text, /proof server on your own computer.*Nothing was sent|Nothing was sent.*proof server on your own computer/);
  assert.equal(k(new Error('Proof server returned 502'), { wallet: '1AM', walletKind: '1am', here: 'preview' }), 'proof');
  assert.doesNotMatch(W.explain(new Error('Proof server returned 502'), { wallet: '1AM', walletKind: '1am' }).text, /your own computer/);
  assert.equal(k(apiErr('InternalError', 'no dust available')), 'dust');
  assert.equal(k(apiErr('InvalidRequest', 'Unknown network: preview')), 'network-unknown');
  assert.equal(k(apiErr('InvalidRequest', 'Unsupported network ID: preview\nSupported networks are: mainnet')), 'network-unknown');
  assert.equal(k(apiErr('Disconnected', 'Network changed - please reconnect')), 'lost');
  assert.equal(k(apiErr('InternalError', 'No account is connected for this dApp. Please reconnect.')), 'lost');
  assert.equal(k(new TypeError('Failed to fetch')), 'unreachable');
  assert.equal(k(apiErr('InternalError', 'wallet is still syncing')), 'unreachable');
  const odd = W.explain(apiErr('InternalError', `<b>boom</b> ${'z'.repeat(400)}`), ctx);
  assert.equal(odd.kind, 'other');
  assert.ok(odd.text.length < 260, 'a long wallet message is clipped');
  assert.equal(k(undefined), 'other'); assert.equal(k(null), 'other'); assert.equal(k('a string'), 'other');
  for (const e of [{ kind: 'timeout' }, apiErr('Rejected', 'x'), new Error('y')]) assert.match(W.explain(e, ctx).text, /Nothing was connected\./);
});
await t('walletWarnings: no DUST, a read that failed, Lace with a proof server on this computer; nothing for a sign-in-only page', () => {
  const dry = { network: 'preview', night: 5n, dust: { balance: 0n, cap: 0n }, shielded: 0, failed: [] };
  const fine = { network: 'preview', night: 5n, dust: { balance: 9n, cap: 10n }, shielded: 0, failed: [] };
  assert.equal(W.walletWarnings(fine, { networkId: 'preview' }, { walletKind: '1am', wallet: '1AM' }).length, 0);
  assert.match(W.walletWarnings(dry, null, { walletKind: '1am', wallet: '1AM' })[0], /^1AM has no DUST on Midnight Preview, so it can’t pay a fee yet/);
  const lace = W.walletWarnings(dry, { proverServerUri: 'http://localhost:6300' }, { walletKind: 'lace', wallet: 'Lace' });
  assert.equal(lace.length, 2); assert.match(lace[1], /proof server on your own computer/);
  assert.equal(W.walletWarnings(fine, { proverServerUri: undefined }, { walletKind: 'lace', wallet: 'Lace' }).length, 0); // Lace proving on the device names no server
  assert.equal(W.walletWarnings(fine, { proverServerUri: 'https://prover.example/' }, { walletKind: 'lace', wallet: 'Lace' }).length, 0);
  assert.equal(W.walletWarnings(fine, { proverServerUri: 'http://localhost:6300' }, { walletKind: '1am', wallet: '1AM' }).length, 0);
  assert.match(W.walletWarnings({ ...fine, dust: null, failed: ['DUST'] }, null, { wallet: 'W' })[0], /didn’t answer for DUST/);
  assert.deepEqual(W.walletWarnings(dry, { proverServerUri: 'http://localhost:6300' }, { walletKind: 'lace', sends: false }), []);
});

// ================= one connect that always ends =================
const pick = (kind) => { const map = { [crypto.randomUUID()]: pretend.make('lace'), '1am': pretend.make('1am') }; return M.listWallets(map).find((w) => w.kind === kind); };
await t('connectOnce: connects; calls the wallet inside the call (the click); a wallet too old is refused without being called', async () => {
  pretend.reset();
  const a = W.connectOnce(pick('1am'), { here: 'preview' });
  assert.equal(pretend.state['1am'].connects, 1); // before any await: still inside the click
  const r = await a.done;
  assert.equal(r.ok, true); assert.equal(r.networkId, 'preview'); assert.equal(typeof r.api.getConnectionStatus, 'function');
  assert.equal(await a.late, null);
  const old = { ...pick('1am'), ok: false, apiVersion: '3.0.0' };
  const o = await W.connectOnce(old, { here: 'preview' }).done;
  assert.deepEqual([o.ok, o.kind, o.retry], [false, 'old', false]);
  assert.equal(pretend.state['1am'].connects, 1);
});
await t('connectOnce: a wallet that never answers ends in a timeout, never a hang; nothing is thrown', async () => {
  pretend.reset(); pretend.mode('1am', 'hang');
  const t0 = Date.now();
  const a = W.connectOnce(pick('1am'), { here: 'preview', timeoutMs: 40 });
  const r = await a.done;
  assert.deepEqual([r.ok, r.kind], [false, 'timeout']);
  assert.ok(Date.now() - t0 < 1000);
  assert.match(r.text, /didn’t answer in 1 second, so/);
});
await t('connectOnce: locked, then unlocked after the timeout: `late` hands over the connection; after a cancel it never does', async () => {
  pretend.reset(); pretend.mode('lace', 'locked'); pretend.flip('lace', 'preview');
  const a = W.connectOnce(pick('lace'), { here: 'preview', timeoutMs: 30 });
  assert.equal((await a.done).kind, 'timeout');
  pretend.unlock('lace');
  const late = await a.late;
  assert.equal(late.ok, true); assert.equal(late.networkId, 'preview');
  pretend.mode('lace', 'locked');
  const b = W.connectOnce(pick('lace'), { here: 'preview', timeoutMs: 5000 });
  await wait(10); b.cancel();
  const rb = await b.done;
  assert.deepEqual([rb.ok, rb.kind], [false, 'cancelled']);
  pretend.unlock('lace'); await wait(10);
  assert.equal(await b.late, null);
  pretend.mode('lace', 'locked');
  const c = W.connectOnce(pick('lace'), { here: 'preview', timeoutMs: 20 });
  await c.done; c.cancel(); pretend.unlock('lace'); // gave up after the timeout too
  assert.equal(await c.late, null);
});
await t('connectOnce: said no, dead extension, 1AM names its network, Lace names nothing, a throw inside connect()', async () => {
  pretend.reset(); pretend.mode('1am', 'reject');
  assert.equal((await W.connectOnce(pick('1am'), { here: 'preview' }).done).kind, 'rejected');
  pretend.mode('1am', 'dead');
  const dead = await W.connectOnce(pick('1am'), { here: 'preview' }).done;
  assert.deepEqual([dead.kind, dead.retry], ['extension', false]);
  pretend.mode('1am', 'ok'); pretend.flip('1am', 'preprod');
  const n1 = await W.connectOnce(pick('1am'), { here: 'preview' }).done;
  assert.deepEqual([n1.kind, n1.walletNet], ['network', 'preprod']);
  const n2 = await W.connectOnce(pick('lace'), { here: 'preview' }).done; // the pretend Lace starts on preprod
  assert.deepEqual([n2.kind, n2.walletNet], ['network', null]);
  const thrower = { id: 'x', name: 'X', kind: 'other', ok: true, initial: { connect() { throw new Error('sync boom'); } } };
  const th = await W.connectOnce(thrower, { here: 'preview' }).done;
  assert.equal(th.ok, false); assert.match(th.text, /sync boom/);
});
await t('connectOnce: a wallet that connects but is on another network, says nothing, or returns junk is never handed to the page', async () => {
  const mk = (api) => ({ id: 'x', name: 'X', kind: 'other', ok: true, initial: { connect: async () => api } });
  const elsewhere = await W.connectOnce(mk(stub({ net: 'preprod' }).api), { here: 'preview' }).done;
  assert.deepEqual([elsewhere.ok, elsewhere.kind, elsewhere.walletNet, 'api' in elsewhere], [false, 'network', 'preprod', false]);
  const silent = { getConnectionStatus: () => new Promise(() => {}), getConfiguration: () => new Promise(() => {}) };
  const quiet = await W.connectOnce(mk(silent), { here: 'preview', askMs: 20 }).done;
  assert.deepEqual([quiet.ok, quiet.kind], [false, 'no-answer']);
  assert.equal((await W.connectOnce(mk(null), { here: 'preview' }).done).ok, false);
  assert.equal((await W.connectOnce(mk({}), { here: 'preview' }).done).ok, false);
  const gone = await W.connectOnce(mk(stub({ lost: true }).api), { here: 'preview' }).done;
  assert.deepEqual([gone.ok, gone.kind], [false, 'lost']);
});

// ================= the door =================
function rig(over = {}) {
  pretend.reset();
  const d = fakeDom(); globalThis.document = d;
  over.prep?.(d);
  const mem = new Map();
  const notes = new Map();
  globalThis.sessionStorage = { getItem: (k) => notes.get(k) ?? null, setItem: (k, v) => notes.set(k, String(v)), removeItem: (k) => notes.delete(k) };
  const map = over.map ?? { [crypto.randomUUID()]: pretend.make('lace'), '1am': pretend.make('1am') };
  const r = { d, mem, notes, map, reloads: 0, events: [] };
  r.storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const host = d.createElement('div'); d.body.appendChild(host);
  r.door = W.walletDoor(host, {
    list: BOTH, here: 'preview', storage: r.storage, midnight: () => map, reload: () => { r.reloads += 1; }, pollMs: 100000, watchMs: 0, hintMs: 15, timeoutMs: 60, armMs: 0,
    onGuest: () => r.events.push('guest'), onConnected: (i) => r.events.push(['connected', i.wallet.id, i.networkId, i.warnings.length]),
    onDisconnected: (x) => r.events.push(['gone', x.reason]), onReconnected: () => r.events.push('relinked'),
    ...over.opts,
  });
  const all = (e) => [e, ...e.children.flatMap(all)];
  r.buttons = () => all(r.door.el).filter((e) => e.tag === 'button');
  r.labels = () => r.buttons().map((b) => b.textContent);
  r.press = (re) => { const b = r.buttons().find((x) => re.test(x.textContent)); assert.ok(b, `no button ${re} among ${JSON.stringify(r.labels())}`); assert.notEqual(b.disabled, true, `button ${re} is disabled`); return b.handlers.click(); };
  r.find = (re) => r.buttons().find((x) => re.test(x.textContent));
  r.text = () => r.door.el.textContent;
  r.connects = () => pretend.state['1am'].connects + pretend.state.lace.connects;
  return r;
}
/** The press did nothing at all: no wallet was called, and no wallet's button was even chosen. */
const nothing = (r, why = '') => { assert.equal(r.connects(), 0, why); assert.equal(r.buttons().filter((b) => b.dataset.chosen).length, 0, `${why} (the press chose a button)`); };
const chosenOf = (r) => r.buttons().filter((b) => b.dataset.chosen).map((b) => b.dataset.wallet ?? b.textContent);
/** A wallet's button takes two presses: choose it, wait out the hold, press again. `press` finds the button afresh each time. */
const twice = async (press, ms = 80) => { press(); await wait(ms); return press(); };
await t('door: on load nothing is connected or asked; the guest button is first; one wallet installed is still a choice, not a pick', async () => {
  const r = rig();
  await wait(5);
  assert.equal(r.connects(), 0);
  assert.equal(r.door.state.face, 'idle');
  const labels = r.labels().filter((l) => !/^(Preview|Preprod|Mainnet)/.test(l));
  assert.deepEqual(labels, ['Continue without a wallet', 'Connect a wallet']);
  assert.ok(r.d.getElementById('mn-door-style'));
  r.door.destroy();
  const solo = rig({ map: { '1am': pretend.make('1am') } });
  solo.press(/^Connect a wallet$/);
  assert.equal(solo.connects(), 0); // the picker shows even for one wallet
  assert.equal(solo.door.state.face, 'picking');
  solo.door.destroy();
});
await t('door: the picker lists every wallet by its own name, none first by key order, an old one disabled with the reason', () => {
  const r = rig({ map: { a: pretend.make('lace'), b: pretend.make('1am'), c: { ...pretend.make('other'), apiVersion: '3.2.0' } } });
  r.press(/^Connect a wallet$/);
  const w = r.buttons().filter((b) => b.dataset.wallet);
  assert.deepEqual(w.map((b) => b.dataset.wallet), ['com.midnight.1am', 'io.lace.wallet', 'example.wallet.pretend']);
  assert.equal(w[2].disabled, true);
  assert.match(w[2].textContent, /needs an update \(connector 3\.2\.0, this page needs 4\)/);
  assert.match(r.text(), /asks nothing of a wallet until you press its button/);
  r.door.destroy();
  const none = rig({ map: {} });
  none.press(/^Connect a wallet$/);
  assert.match(none.text(), /No Midnight wallet was found in this browser\. You can carry on without one\./);
  assert.ok(none.labels().includes('Look again'));
  none.door.destroy();
});
await t('door: choosing 1AM connects it, says so, remembers it, and hands the page its api; next visit offers it but still waits for a click', async () => {
  const r = rig();
  r.press(/^Connect a wallet$/);
  await r.press(/^1AM/);
  await wait(5);
  assert.equal(r.door.state.face, 'connected');
  assert.match(r.door.state.text, /^Connected: 1AM \(pretend\) on Midnight Preview\.$/);
  assert.deepEqual(r.events, [['connected', 'com.midnight.1am', 'preview', 0]]);
  assert.equal(pretend.state.lace.connects, 0); // the other wallet was never touched
  assert.deepEqual(JSON.parse(r.mem.get('mn_wallet')), { id: 'com.midnight.1am', name: '1AM (pretend)' });
  assert.equal((await r.door.guard()).ok, true);
  r.door.destroy();
  const again = rig(); for (const [k, v] of r.mem) again.mem.set(k, v);
  again.door.forget(); for (const [k, v] of r.mem) again.mem.set(k, v); again.door.useGuest(); // redraw with the remembered choice in place
  assert.ok(again.labels().includes('Connect 1AM (pretend)'));
  assert.ok(again.labels().includes('Use another wallet'));
  assert.equal(again.connects(), 0);
  again.door.destroy();
});
await t('door: Lace with no DUST and a local proof server gets both warnings; a sign-in-only page gets none', async () => {
  const r = rig(); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
  assert.equal(r.door.state.warnings.length, 2);
  assert.match(r.text(), /has no DUST on Midnight Preview/);
  r.door.destroy();
  const s = rig({ opts: { sends: false } }); pretend.flip('lace', 'preview');
  s.press(/^Connect a wallet$/); await s.press(/^lace/); await wait(5);
  assert.equal(s.door.state.warnings.length, 0);
  s.door.destroy();
});
await t('door: a wallet that never answers shows Cancel at once and a hint soon after; Cancel goes back to the picker; a second click never stacks a second connect', async () => {
  const r = rig({ opts: { timeoutMs: 5000 } }); pretend.mode('1am', 'hang');
  r.press(/^Connect a wallet$/);
  const p = r.press(/^1AM/);
  assert.equal(r.door.state.face, 'waiting');
  assert.match(r.door.state.text, /^Waiting for 1AM \(pretend\)\. Approve the request in its window\.$/);
  assert.ok(r.labels().includes('Cancel'));
  assert.equal(r.door.el.attrs['aria-busy'], 'true');
  assert.equal(await r.door.connect('com.midnight.1am'), null); // a double click
  assert.equal(await r.door.connect('io.lace.wallet'), null);
  assert.equal(r.connects(), 1);
  await wait(30);
  assert.match(r.text(), /Don’t see 1AM \(pretend\)’s window\? Click its icon in the browser’s toolbar/);
  r.press(/^Cancel$/); await p;
  assert.equal(r.door.state.face, 'picking');
  assert.match(r.door.state.text, /You stopped waiting for 1AM/);
  assert.deepEqual(r.events, []);
  r.door.destroy();
});
await t('door: no answer in time ends the wait with Try again; a retry is one new connect; a late approval is taken if nothing else was pressed', async () => {
  const r = rig({ opts: { timeoutMs: 30 } }); pretend.mode('1am', 'hang');
  r.press(/^Connect a wallet$/); await r.press(/^1AM/);
  assert.equal(r.door.state.face, 'failed'); assert.equal(r.door.state.failKind, 'timeout');
  assert.deepEqual(r.labels().filter((l) => /Try again|Choose another|Continue without/.test(l)), ['Continue without a wallet', 'Try again', 'Choose another wallet']);
  pretend.mode('1am', 'ok');
  await r.press(/^Try again$/); await wait(5);
  assert.equal(r.door.state.face, 'connected'); assert.equal(pretend.state['1am'].connects, 2);
  r.door.destroy();
  const l = rig({ opts: { timeoutMs: 30 } }); pretend.mode('lace', 'locked'); pretend.flip('lace', 'preview');
  l.press(/^Connect a wallet$/); await l.press(/^lace/);
  assert.equal(l.door.state.failKind, 'timeout');
  pretend.unlock('lace'); await wait(10);
  assert.equal(l.door.state.face, 'connected'); assert.equal(pretend.state.lace.connects, 1);
  l.door.destroy();
});
await t('door: the guest button works while a wallet is being waited for, and that wallet’s late answer is never used', async () => {
  const r = rig({ opts: { timeoutMs: 5000 } }); pretend.mode('lace', 'locked'); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/);
  const p = r.press(/^lace/);
  const t0 = Date.now();
  r.press(/^Continue without a wallet$/); await p;
  assert.ok(Date.now() - t0 < 1000, 'the wait for the wallet ends when the guest button is pressed, not at the timeout');
  assert.deepEqual(r.events, ['guest']);
  assert.equal(r.door.state.guest, true); assert.equal(r.door.state.face, 'idle');
  pretend.unlock('lace'); await wait(10);
  assert.equal(r.door.state.connected, false); assert.equal(r.door.api, null);
  assert.deepEqual(r.events, ['guest']);
  const g = await r.door.guard();
  assert.deepEqual([g.ok, g.code], [false, 'NoWallet']);
  assert.ok(r.labels().includes('Connect a wallet') || r.labels().some((x) => /^Connect lace/.test(x))); // a guest can still connect later
  r.door.destroy();
});
await t('door: said no, and a dead extension, each get plain words and the right buttons', async () => {
  const r = rig(); pretend.mode('1am', 'reject');
  r.press(/^Connect a wallet$/); await r.press(/^1AM/);
  assert.equal(r.door.state.failKind, 'rejected');
  assert.match(r.door.state.text, /didn’t give this page permission.*Nothing was connected\./);
  assert.ok(r.labels().includes('Try again'));
  pretend.mode('1am', 'dead');
  await r.press(/^Try again$/);
  assert.equal(r.door.state.failKind, 'extension');
  assert.match(r.door.state.text, /Reload this page, then try again\./);
  assert.ok(!r.labels().includes('Try again')); // pressing it again can't help
  r.door.destroy();
});
await t('door: 1AM on another network the page runs on: the page moves there once, with a note for the next load; nothing is connected first', async () => {
  const r = rig(); pretend.flip('1am', 'preprod');
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(5);
  assert.equal(r.reloads, 1);
  assert.equal(r.d.cookieJar.get('mn_net'), 'preprod');
  assert.match(r.notes.get('mn_net.note'), /moved to Midnight Preprod, where 1AM \(pretend\) is\. Press Connect 1AM \(pretend\) to carry on\./);
  assert.deepEqual(r.events, []);
  assert.equal(r.door.state.face, 'moving');
  r.door.destroy();
  const stay = rig({ opts: { followWallet: false } }); pretend.flip('1am', 'preprod');
  stay.press(/^Connect a wallet$/); await stay.press(/^1AM/); await wait(5);
  assert.equal(stay.reloads, 0);
  assert.match(stay.door.state.text, /is on Midnight Preprod, and this page is on Preview\. Switch 1AM \(pretend\) to Preview, then try again\. Nothing was connected\./);
  stay.door.destroy();
});
await t('door: Lace on another network names nothing, so the door asks; one button per other network, and pressing it moves the page', async () => {
  const r = rig(); // the pretend Lace starts on preprod
  r.press(/^Connect a wallet$/); await r.press(/^lace/);
  assert.equal(r.door.state.face, 'asking');
  assert.match(r.door.state.text, /isn’t on Midnight Preview, and didn’t say which network it is on\. Nothing was connected\./);
  assert.equal(pretend.state.lace.connects, 1); // it never tries connect() network by network
  await r.press(/is on Preprod$/);
  assert.equal(r.reloads, 1); assert.equal(r.d.cookieJar.get('mn_net'), 'preprod');
  assert.match(r.notes.get('mn_net.note'), /moved to Midnight Preprod, where you said lace \(pretend\) is\. Press Connect lace \(pretend\) to carry on\./);
  r.door.destroy();
});
await t('door: a wallet on mainnet, or on a network the page is not on, is told so in one sentence and nothing moves', async () => {
  const r = rig(); pretend.flip('1am', 'mainnet');
  r.press(/^Connect a wallet$/); await r.press(/^1AM/);
  assert.equal(r.reloads, 0);
  assert.match(r.door.state.text, /is on Midnight mainnet\. Example dapp doesn’t run on mainnet.*Nothing was connected\./);
  assert.equal(r.door.state.connected, false);
  assert.ok(r.labels().includes('Try again')); // after switching the wallet's network, one press tries again
  r.door.destroy();
});
await t('door: Lace flips to mainnet mid-session: the door says so and the guard refuses a send; flipping back clears it', async () => {
  const r = rig(); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
  pretend.flip('lace', 'mainnet');
  await r.door.check();
  assert.match(r.text(), /is on Midnight mainnet/);
  const g = await r.door.guard();
  assert.deepEqual([g.ok, g.code], [false, 'NetworkMoved']);
  assert.equal(r.reloads, 0);
  pretend.flip('lace', 'preview'); await r.door.check();
  assert.doesNotMatch(r.text(), /mainnet\. Example dapp/);
  assert.equal((await r.door.guard()).ok, true);
  r.door.destroy();
});
await t('door: stop using the wallet, switch wallet, forget; a network chip moves the page only while no wallet is being waited for', async () => {
  const r = rig();
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(5);
  r.press(/^Stop using 1AM/);
  assert.equal(r.door.state.face, 'idle'); assert.equal(r.door.api, null);
  assert.match(r.door.state.text, /stopped using 1AM \(pretend\)\. To take away its permission, use 1AM \(pretend\)’s own list of connected sites\./);
  assert.deepEqual(r.events.at(-1), ['gone', 'player']);
  assert.ok(r.mem.has('mn_wallet'));
  r.door.forget(); assert.equal(r.mem.has('mn_wallet'), false);
  pretend.mode('1am', 'hang');
  r.press(/^Connect a wallet$/); const p = r.press(/^1AM/);
  const chip = r.buttons().find((b) => b.dataset.net === 'preprod');
  chip.handlers.click?.(); await wait(5);
  assert.equal(r.reloads, 0); // not while a wallet is deciding
  r.press(/^Cancel$/); await p;
  r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click(); await wait(5);
  assert.equal(r.reloads, 1); assert.equal(r.d.cookieJar.get('mn_net'), 'preprod');
  r.door.destroy();
});
await t('door: a wallet name is put on the page as text; no script in this skill writes HTML from a string', () => {
  const evil = { ...pretend.make('other'), name: '<img src=x onerror=alert(1)>', rdns: 'evil.example' };
  const r = rig({ map: { e: evil } });
  r.press(/^Connect a wallet$/);
  const b = r.buttons().find((x) => x.dataset.wallet === 'evil.example');
  assert.equal(b.children.find((c) => c.className === 'mn-door-name')._text, '<img src=x onerror=alert(1)>');
  assert.equal(b.children.some((c) => c.tag === 'img'), false);
  r.door.destroy();
  for (const f of ['scripts/wallet-door.js', 'scripts/net-follow.js', 'example/app.js', 'example/pretend-wallet.js']) {
    assert.doesNotMatch(read(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(/, f);
  }
});
await t('door: the note from the last network move is shown once; destroy stops everything; `here` must be on the list', async () => {
  const r0 = rig(); r0.door.destroy();
  globalThis.sessionStorage.setItem('mn_net.note', 'Example dapp moved to Midnight Preview.');
  const d = fakeDom(); globalThis.document = d;
  const host = d.createElement('div'); d.body.appendChild(host);
  const door = W.walletDoor(host, { list: BOTH, here: 'preview', midnight: () => ({}), watchMs: 0, storage: r0.storage });
  assert.equal(door.state.text, 'Example dapp moved to Midnight Preview.');
  assert.equal(globalThis.sessionStorage.getItem('mn_net.note'), null);
  assert.equal(door.state.face, 'idle');
  assert.equal(host.children.length, 1);
  door.destroy();
  assert.equal(host.children.length, 0);
  assert.equal(await door.connect('x'), null); door.open(); door.useGuest();
  assert.equal(door.state.face, 'gone');
  assert.throws(() => W.walletDoor(host, { list: BOTH, here: 'mainnet' }), /on your list/);
  assert.throws(() => W.walletDoor(host, { list: BOTH, here: 'nonsense' }), /on your list/);
});

// ================= from the outside review of this skill (each failed before its fix) =================
await t('review: forget() or disconnect() while a wallet is being waited for ends the wait; the door is never left on a dead Cancel', async () => {
  for (const how of ['forget', 'disconnect']) {
    const r = rig({ opts: { timeoutMs: 40, onGuest: null } }); pretend.mode('1am', 'hang');
    r.press(/^Connect a wallet$/); const p = r.press(/^1AM/);
    r.door[how](); await p; await wait(60);
    assert.equal(r.door.state.face, 'idle', how);
    assert.ok(r.labels().some((l) => /^Connect/.test(l)), how);
    pretend.mode('1am', 'ok');
    await r.press(/^Connect 1AM|^Connect a wallet$/); if (r.door.state.face === 'picking') await r.press(/^1AM/);
    await wait(5);
    assert.equal(r.door.state.face, 'connected', how);
    r.door.destroy();
  }
});
await t('review: the wallet is on another listed network and beforeLeave throws: the door says so with Try again, and onStayed is told', async () => {
  const stayed = [];
  const r = rig({ opts: { beforeLeave: async () => { throw new Error('seat server down'); }, onStayed: (x) => stayed.push(x) } }); pretend.flip('1am', 'preprod');
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(5);
  assert.equal(r.door.state.face, 'failed');
  assert.match(r.door.state.text, /couldn’t leave Preview yet: seat server down\./);
  assert.deepEqual(stayed, [{ to: 'preprod', reason: 'before-leave' }]);
  assert.equal(r.reloads, 0);
  assert.ok(r.labels().includes('Try again')); assert.ok(!r.labels().includes('Cancel'));
  r.door.destroy();
});
await t('review: a beforeLeave that never finishes: Stay is on the door at once, and after leaveMs the page stays by itself and says so', async () => {
  const stayed = [];
  const r = rig({ opts: { beforeLeave: () => new Promise(() => {}), leaveMs: 40, onStayed: (x) => stayed.push(x.reason) } });
  r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click();
  assert.equal(r.door.state.face, 'moving');
  assert.ok(r.labels().includes('Stay on Preview'));
  r.press(/^Stay on Preview$/);
  assert.equal(r.door.state.face, 'idle'); assert.match(r.door.state.text, /stays on Midnight Preview\./);
  r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click();
  await wait(80);
  assert.equal(r.door.state.face, 'idle');
  assert.match(r.door.state.text, /couldn’t leave Preview yet: what you started on Preview hasn’t finished after 0 seconds\./);
  assert.deepEqual(stayed, ['player', 'before-leave']);
  assert.equal(r.reloads, 0);
  r.door.destroy();
});
await t('review: a wallet-driven move whose beforeLeave never finishes can be left by stopping the wallet; a late finish reloads nothing', async () => {
  let release;
  const r = rig({ opts: { beforeLeave: () => new Promise((res) => { release = res; }), leaveMs: 5000 } }); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
  pretend.flip('lace', 'preprod');
  const c = r.door.check(); await wait(5);
  assert.equal(r.door.state.face, 'moving');
  assert.equal(r.door.api, null); // nothing is handed out while the page is leaving
  r.press(/^Stop using lace \(pretend\) and stay on Preview$/);
  assert.equal(r.door.state.face, 'idle');
  release(); await c; await wait(5);
  assert.equal(r.reloads, 0);
  r.door.destroy();
  const f = rig({ opts: { beforeLeave: () => new Promise(() => {}) } }); pretend.flip('lace', 'preview');
  f.press(/^Connect a wallet$/); await f.press(/^lace/); await wait(5);
  pretend.flip('lace', 'preprod'); f.door.check(); await wait(5);
  f.door.forget();
  assert.equal(f.door.state.face, 'idle');
  f.door.destroy();
});
await t('review: by default the door never calls connect() without a press: 25 session ends make 0 more connects, and the door asks for a press', async () => {
  const r = rig();
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(5);
  for (let i = 0; i < 25; i += 1) { pretend.expire('1am'); await r.door.check(); }
  assert.equal(pretend.state['1am'].connects, 1);
  assert.equal(r.door.state.face, 'failed'); assert.equal(r.door.state.failKind, 'lost');
  assert.match(r.door.state.text, /ended its connection to this page\. It does that when its network or account changes, and after a day\. Press Connect 1AM \(pretend\) to carry on\./);
  assert.deepEqual(r.events.at(-1), ['gone', 'lost']);
  assert.ok(r.labels().includes('Connect 1AM (pretend)'));
  r.door.destroy();
});
await t('review: 1AM flips network, default door: one press later the page moves to where the wallet is', async () => {
  const order = [];
  const r = rig({ opts: { beforeLeave: async ({ from, to }) => { order.push(`leave ${from}>${to}`); return { note: 'Your stake stays on Preview.' }; } } });
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(5);
  pretend.flip('1am', 'preprod');
  await r.door.check();
  assert.equal(r.reloads, 0); assert.equal(pretend.state['1am'].connects, 1);
  await r.press(/^Connect 1AM \(pretend\)$/); await wait(5);
  assert.deepEqual(order, ['leave preview>preprod']);
  assert.equal(r.reloads, 1); assert.equal(pretend.state['1am'].connects, 2);
  assert.match(r.notes.get('mn_net.note'), /Press Connect 1AM \(pretend\) to carry on\. Your stake stays on Preview\./);
  r.door.destroy();
});
await t('review: with quietRelink the door makes at most one connect() nobody pressed for, per press, however many times the session ends', async () => {
  const r = rig({ opts: { quietRelink: true } });
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(5);
  const first = r.door.api;
  pretend.expire('1am'); await r.door.check();
  assert.equal(r.door.state.face, 'connected'); assert.notEqual(r.door.api, first); assert.ok(r.events.includes('relinked'));
  assert.equal(pretend.state['1am'].connects, 2);
  for (let i = 0; i < 25; i += 1) { pretend.expire('1am'); await r.door.check(); }
  assert.equal(pretend.state['1am'].connects, 2); // one press, one quiet connect, ever
  assert.equal(r.door.state.failKind, 'lost');
  assert.match(r.door.state.text, /ended its connection to this page again\. Press Connect/);
  r.door.destroy();
  const m = rig({ opts: { quietRelink: true } });
  m.press(/^Connect a wallet$/); await m.press(/^1AM/); await wait(5);
  pretend.flip('1am', 'preprod'); await m.door.check(); // the quiet connect is refused naming preprod: the page moves on its own
  assert.equal(m.reloads, 1); assert.equal(pretend.state['1am'].connects, 2);
  m.door.destroy();
  const n = rig({ opts: { quietRelink: true } });
  n.press(/^Connect a wallet$/); await n.press(/^1AM/); await wait(5);
  pretend.flip('1am', 'mainnet');
  for (let i = 0; i < 5; i += 1) await n.door.check();
  assert.equal(pretend.state['1am'].connects, 2); // not three, and not "keeps ending its connection"
  assert.match(n.door.state.text, /is on Midnight mainnet\. Example dapp doesn’t run on mainnet/);
  assert.equal(n.door.api, null);
  n.door.destroy();
});
await t('review: a quiet relink that answers after the player stopped using the wallet is never adopted', async () => {
  const r = rig({ opts: { quietRelink: true } }); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
  const dead = { getConnectionStatus: async () => ({ status: 'disconnected' }), getConfiguration: async () => { throw new Error('gone'); } };
  // swap in a session that says disconnected, with the wallet locked so the relink waits
  pretend.mode('lace', 'locked');
  const real = r.door.api; real.getConnectionStatus = dead.getConnectionStatus;
  const c = r.door.check(); await wait(5);
  r.press(/^Stop using lace/);
  pretend.unlock('lace'); await c; await wait(10);
  assert.equal(r.door.api, null); assert.equal(r.door.state.face, 'idle');
  assert.ok(!r.events.includes('relinked'));
  assert.equal((await r.door.guard()).code, 'NoWallet'); // the door holds no api at all, not a stale one it merely hides
  r.door.destroy();
});
await t('review: open() and useGuest() do nothing while a wallet is connected; the page keeps one truth about who is connected', async () => {
  const r = rig();
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(5);
  r.door.open(); assert.equal(r.door.state.face, 'connected');
  r.door.useGuest(); assert.equal(r.door.state.face, 'connected'); assert.ok(!r.events.includes('guest'));
  assert.equal(await r.door.connect('io.lace.wallet'), null); assert.equal(pretend.state.lace.connects, 0);
  r.press(/^Use another wallet$/);
  assert.equal(r.door.state.face, 'picking'); assert.equal(r.door.api, null); assert.equal(r.door.state.connected, false);
  r.door.destroy();
});
await t('review: the wallet answers slowly for balances and the door relinks meanwhile: onConnected still fires, with the api the door holds now', async () => {
  let got = null;
  const slow = pretend.make('1am'); const orig = slow.connect.bind(slow);
  slow.connect = async (n) => { const api = await orig(n); const dust = api.getDustBalance.bind(api); api.getDustBalance = async () => { await wait(40); return dust(); }; return api; };
  const r = rig({ map: { '1am': slow }, opts: { quietRelink: true, onConnected: (i) => { got = i; } } });
  r.press(/^Connect a wallet$/); const p = r.press(/^1AM/); await wait(10);
  pretend.expire('1am'); await r.door.check(); // relinks while arrive() is still reading
  await p; await wait(60);
  assert.ok(got, 'onConnected was called');
  assert.equal(got.api, r.door.api);
  r.door.destroy();
});
await t('review: while the connected wallet is on a network the page is not on, door.api is null and the status line says where it went', async () => {
  const r = rig(); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
  const api = r.door.api; assert.ok(api);
  pretend.flip('lace', 'mainnet'); await r.door.check();
  assert.equal(r.door.api, null); assert.equal(r.door.wallet, null);
  assert.deepEqual([r.door.state.connected, r.door.state.away], [false, 'mainnet']);
  assert.match(r.door.state.text, /is on Midnight Mainnet now\. Nothing can be sent from this page until it is back on Preview\./);
  pretend.flip('lace', 'preview'); await r.door.check();
  assert.equal(r.door.api, api); assert.match(r.door.state.text, /^Connected: lace/);
  r.door.destroy();
});
await t('review: destroy() during a move: no reload, no cookie, and the door stays gone whether beforeLeave resolves or throws', async () => {
  for (const end of ['resolve', 'reject']) {
    let fin;
    const r = rig({ opts: { beforeLeave: () => new Promise((res, rej) => { fin = end === 'resolve' ? res : () => rej(new Error('x')); }) } });
    r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click();
    await wait(1); r.door.destroy(); fin(); await wait(5);
    assert.equal(r.reloads, 0, end); assert.equal(r.d.cookieJar.get('mn_net'), undefined, end);
    assert.equal(r.door.state.face, 'gone', end);
  }
});
await t('review: a chip press waits for beforeLeave before it moves', async () => {
  const order = [];
  const r = rig({ opts: { beforeLeave: async () => { await wait(10); order.push('left'); }, reload: () => { order.push('reload'); } } });
  r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click(); await wait(30);
  assert.deepEqual(order, ['left', 'reload']);
  r.door.destroy();
});
await t('review: Stop using and destroy() both stop the follower: the wallet is asked nothing afterwards', async () => {
  for (const how of ['disconnect', 'destroy']) {
    let asks = 0;
    const w = pretend.make('1am'); const orig = w.connect.bind(w);
    w.connect = async (n) => { const api = await orig(n); const s = api.getConnectionStatus.bind(api); api.getConnectionStatus = () => { asks += 1; return s(); }; return api; };
    const r = rig({ map: { '1am': w }, opts: { pollMs: 250, sends: false } });
    r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(650);
    assert.ok(asks >= 2, 'the follower was polling');
    r.door[how](); await wait(15); const after = asks; await wait(600);
    assert.equal(asks, after, how);
    if (how !== 'destroy') r.door.destroy();
  }
});
await t('review: after a timeout, pressing anything else means the wallet’s late answer is not taken', async () => {
  const r = rig({ opts: { timeoutMs: 30 } }); pretend.mode('lace', 'locked'); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/);
  assert.equal(r.door.state.failKind, 'timeout');
  r.press(/^Choose another wallet$/);
  pretend.unlock('lace'); await wait(10);
  assert.equal(r.door.state.face, 'picking'); assert.equal(r.door.api, null); assert.deepEqual(r.events, []);
  r.door.destroy();
});
await t('review: cookies off: the door says so once, tells the page (onStayed), and the follower stops retrying the same move after three tries', async () => {
  const keep = globalThis.document;
  const stayed = []; let leaves = 0;
  const r = rig({ opts: { onStayed: (x) => stayed.push(x.reason), beforeLeave: async () => { leaves += 1; } } }); pretend.flip('lace', 'preview');
  Object.defineProperty(r.d, 'cookie', { get: () => '', set: () => {} });
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
  pretend.flip('lace', 'preprod');
  for (let i = 0; i < 8; i += 1) await r.door.check();
  assert.equal(leaves, 3); assert.equal(r.reloads, 0);
  assert.match(r.door.state.text, /couldn’t switch networks: .*cookies are off/);
  assert.equal(stayed.length, 3);
  r.door.destroy(); globalThis.document = keep;
});
await t('review: mainnet stays off in any spelling; ids in a list are compared trimmed and lower-cased', async () => {
  for (const spelt of ['Mainnet', 'MAINNET', ' mainnet ']) {
    const hasty = { name: 'X', default: spelt, play: ['preview', spelt], read: [spelt] };
    assert.equal(M.onList(hasty, spelt), false, spelt); assert.equal(M.playsOn(hasty, spelt), false, spelt);
    assert.equal(M.startNetwork({ list: hasty, search: '', saved: null }), 'preview', spelt);
    assert.deepEqual(M.listed(hasty), ['preview'], spelt);
  }
  const caps = { play: ['Preview', 'PREPROD'], default: 'Preprod' };
  assert.equal(M.startNetwork({ list: caps, search: '', saved: null }), 'preprod');
  assert.deepEqual(M.listed(caps), ['preview', 'preprod']);
  assert.equal(M.playsOn(caps, 'preview'), true);
});
await t('review: two entries with one rdns give the same wallet whatever order they were injected in; same-named wallets with no rdns are both listed', () => {
  const a = { ...pretend.make('lace'), apiVersion: '4.1.0', tag: 'A' }, b = { ...pretend.make('lace'), apiVersion: '4.2.0', tag: 'B' };
  assert.equal(M.listWallets({ x: a, y: b })[0].initial.tag, 'B');
  assert.equal(M.listWallets({ x: b, y: a })[0].initial.tag, 'B');
  const v5 = { ...pretend.make('lace'), apiVersion: '5.0.0', tag: '5' };
  assert.deepEqual([M.listWallets({ x: a, y: v5 })[0].ok, M.listWallets({ x: v5, y: a })[0].ok], [true, true]); // the usable one wins either way
  const same = { ...a, tag: 'same' };
  assert.equal(M.listWallets({ k1: a, k2: same })[0].key, M.listWallets({ k2: same, k1: a })[0].key);
  const n1 = { name: 'Twin', apiVersion: '4.0.0', connect() {} }, n2 = { name: 'Twin', apiVersion: '4.0.0', connect() {} };
  assert.deepEqual(ids(M.listWallets({ p: n1, q: n2 })), ['name:Twin', 'name:Twin#2']);
});
await t('review: reconnects are counted over the follower’s whole life: a wallet that links again each time still gets at most maxRelinks', async () => {
  let connects = 0;
  const w = stub({ lost: true });
  const h = harness('x', { opts: { getApi: () => w.api, maxRelinks: 3, relink: async () => { connects += 1; w.lost = false; return { api: w.api }; } } });
  for (let i = 0; i < 10; i += 1) { w.lost = true; await h.f.check(); await h.f.check(); } // ends, links again, reads fine, ends…
  assert.equal(connects, 3);
  assert.deepEqual(h.log, [['lost']]);
});
await t('review: guardSend says not ok, by code, for a disconnected wallet; a relink naming an unlisted network stops the follower with the not-here words', async () => {
  const g = await M.guardSend({ here: 'preview', api: stub({ lost: true }).api, list: LIST });
  assert.deepEqual([g.ok, g.code], [false, 'Disconnected']);
  let connects = 0; const seen = [];
  const w = stub({ lost: true });
  const h = harness('x', { opts: { getApi: () => w.api, maxRelinks: 5, relink: async () => { connects += 1; return { error: apiErr('InvalidRequest', 'Network mismatch. Wallet is on mainnet, requested preview.') }; }, onLost: (e) => seen.push(e.code), onNotHere: (n) => seen.push(n.to) } });
  for (let i = 0; i < 5; i += 1) await h.f.check();
  assert.equal(connects, 1);
  assert.deepEqual(seen, ['mainnet', 'NotHere']);
});
await t('review: a nonsense timeout gets the default, not an instant failure; "block" in an error is not "locked"; a long note is clipped', async () => {
  pretend.reset(); pretend.mode('1am', 'hang');
  for (const ms of [Infinity, NaN, -1, 0]) {
    const a = W.connectOnce(pick('1am'), { here: 'preview', timeoutMs: ms });
    const first = await Promise.race([a.done, wait(30).then(() => 'still waiting')]);
    assert.equal(first, 'still waiting', String(ms)); a.cancel(); await a.done;
  }
  assert.equal(W.explain(apiErr('InternalError', 'block height not found'), {}).kind, 'other');
  assert.equal(W.explain(apiErr('InternalError', 'deadlock detected'), {}).kind, 'other');
  const r0 = rig(); r0.door.destroy();
  globalThis.sessionStorage.setItem('mn_net.note', 'n'.repeat(5000));
  const d = fakeDom(); globalThis.document = d; const host = d.createElement('div'); d.body.appendChild(host);
  const door = W.walletDoor(host, { list: BOTH, here: 'preview', midnight: () => ({}), watchMs: 0, storage: r0.storage });
  assert.ok(door.state.text.length <= 300);
  door.destroy();
});
await t('review: an async onConnected that rejects is shown on the door, not left unhandled; the example server answers a bad address with 400', async () => {
  const r = rig({ opts: { onConnected: async () => { throw new Error('page bug'); } } });
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(10);
  assert.match(r.door.state.text, /hit an error after connecting: page bug/);
  r.door.destroy();
  const { serve } = await import('../scripts/serve-example.mjs');
  const server = await serve(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/%`);
    assert.equal(res.status, 400);
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/example/`)).status, 200); // still up
  } finally { server.close(); }
});

// ================= from the second outside review (each failed before its fix) =================
await t('review 2: followWallet false holds after connect too: a wallet that goes to another listed network moves nothing, and no api is handed out', async () => {
  const r = rig({ opts: { followWallet: false } }); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
  pretend.flip('lace', 'preprod');
  for (let i = 0; i < 3; i += 1) await r.door.check();
  assert.equal(r.reloads, 0); assert.equal(r.d.cookieJar.get('mn_net'), undefined);
  assert.equal(r.door.api, null); assert.equal(r.door.state.away, 'preprod');
  assert.match(r.text(), /is on Midnight Preprod, and this page stays on Preview\. Switch lace \(pretend\) back to Preview to carry on here\./);
  pretend.flip('lace', 'preview'); await r.door.check();
  assert.ok(r.door.api); assert.equal(r.door.state.away, null);
  r.door.destroy();
});
await t('review 2: stopping the wallet, or forget(), while the page is leaving tells the page the move is off (onStayed), so it can let sends start again', async () => {
  for (const how of ['press', 'forget', 'disconnect']) {
    const stayed = [];
    const r = rig({ opts: { beforeLeave: () => new Promise(() => {}), onStayed: (x) => stayed.push([x.to, x.reason]) } }); pretend.flip('lace', 'preview');
    r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
    pretend.flip('lace', 'preprod'); r.door.check(); await wait(5);
    assert.equal(r.door.state.face, 'moving', how);
    if (how === 'press') r.press(/^Stop using lace/); else r.door[how]();
    assert.deepEqual(stayed, [['preprod', 'player']], how);
    assert.deepEqual(r.events.at(-1), ['gone', 'player'], how);
    r.door.destroy();
  }
});
await t('review 2: a move to a listed network that fails leaves no usable api and says where the wallet is; when the wallet comes back the door is plain Connected again', async () => {
  const r = rig({ opts: { beforeLeave: async () => { throw new Error('busy'); } } }); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
  pretend.flip('lace', 'preprod');
  for (let i = 0; i < 5; i += 1) await r.door.check();
  assert.equal(r.door.api, null);
  assert.deepEqual([r.door.state.connected, r.door.state.away], [false, 'preprod']);
  assert.match(r.door.state.text, /couldn’t switch networks: busy\. lace \(pretend\) is on Midnight Preprod; nothing can be sent from this page until it is back on Preview\./);
  pretend.flip('lace', 'preview'); await r.door.check();
  assert.ok(r.door.api); assert.match(r.door.state.text, /^Connected: lace \(pretend\) on Midnight Preview\.$/);
  r.door.destroy();
});
await t('review 2: "Use another wallet" tells the page the first wallet is gone, stops its follower and drops its api', async () => {
  const r = rig({ opts: { quietRelink: true } });
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(5);
  r.press(/^Use another wallet$/);
  assert.deepEqual(r.events.at(-1), ['gone', 'player']);
  assert.equal(r.door.api, null); assert.equal(r.door.state.face, 'picking');
  pretend.expire('1am'); assert.equal(await r.door.check(), null); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
});
await t('review 2: the page is told "connected" exactly once, only when the wallet is usable here, and never "disconnected" without it', async () => {
  const slowLace = () => { const w = pretend.make('lace'); const orig = w.connect.bind(w); w.connect = async (n) => { const api = await orig(n); const dust = api.getDustBalance.bind(api); api.getDustBalance = async () => { await wait(40); return dust(); }; return api; }; return w; };
  // (a) a move begins during the balance read and then fails: told when the wallet is back
  const a = rig({ map: { l: slowLace() }, opts: { beforeLeave: async () => { await wait(60); throw new Error('busy'); } } }); pretend.flip('lace', 'preview');
  a.press(/^Connect a wallet$/); const pa = a.press(/^lace/); await wait(10);
  pretend.flip('lace', 'preprod'); const ca = a.door.check(); await pa; await ca; await wait(10);
  assert.equal(a.events.filter((e) => e[0] === 'connected').length, 0);
  pretend.flip('lace', 'preview'); await a.door.check();
  assert.equal(a.events.filter((e) => e[0] === 'connected').length, 1);
  await a.door.check(); assert.equal(a.events.filter((e) => e[0] === 'connected').length, 1);
  a.door.destroy();
  // (b) the wallet goes to mainnet during the read: not told with a dead api; told once it is back
  let got = null;
  const b = rig({ map: { l: slowLace() }, opts: { onConnected: (i) => { got = i; } } }); pretend.flip('lace', 'preview');
  b.press(/^Connect a wallet$/); const pb = b.press(/^lace/); await wait(10);
  pretend.flip('lace', 'mainnet'); await b.door.check(); await pb; await wait(10);
  assert.equal(got, null);
  pretend.flip('lace', 'preview'); await b.door.check();
  assert.ok(got?.api); assert.equal(got.api, b.door.api);
  b.door.destroy();
  // (c) the player stops during the read: the page hears nothing at all
  const c = rig({ map: { l: slowLace() } }); pretend.flip('lace', 'preview');
  c.press(/^Connect a wallet$/); const pc = c.press(/^lace/); await wait(10);
  c.door.disconnect(); await pc; await wait(60);
  assert.deepEqual(c.events, []);
  c.door.forget(); assert.equal(c.door.state.wallet, null);
  c.door.destroy();
});
await t('review 2: after a timeout, a chip press and Stay is "something else was pressed": the late approval is not taken', async () => {
  const r = rig({ opts: { timeoutMs: 30, beforeLeave: () => new Promise(() => {}) } }); pretend.mode('lace', 'locked'); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/);
  assert.equal(r.door.state.failKind, 'timeout');
  r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click();
  r.buttons().find((b) => b.dataset.net === 'preprod')?.handlers.click?.(); // a second press during the move starts nothing
  r.press(/^Stay on Preview$/);
  pretend.unlock('lace'); await wait(10);
  assert.equal(r.door.api, null); assert.notEqual(r.door.state.face, 'connected');
  r.door.destroy();
});
await t('review 2: one move at a time; a nonsense leaveMs gets the default; destroy() with quietRelink leaves no follower to reconnect', async () => {
  let leaves = 0;
  const r = rig({ opts: { leaveMs: NaN, beforeLeave: () => { leaves += 1; return new Promise(() => {}); } } });
  const chip = r.buttons().find((b) => b.dataset.net === 'preprod');
  chip.handlers.click(); chip.handlers.click(); await wait(40);
  assert.equal(leaves, 1);
  assert.equal(r.door.state.face, 'moving'); // still waiting on the page's own work: NaN did not mean "no time at all"
  r.door.destroy();
  const q = rig({ opts: { quietRelink: true, pollMs: 250 } });
  q.press(/^Connect a wallet$/); await q.press(/^1AM/); await wait(5);
  q.door.destroy(); pretend.expire('1am'); await wait(600);
  assert.equal(pretend.state['1am'].connects, 1);
});
await t('review 2: follow() by hand: a beforeLeave that never ends is called off after leaveMs and following carries on; nothing is said after stop()', async () => {
  const w = stub({ net: 'preprod' });
  const h = harness('x', { opts: { list: BOTH, getApi: () => w.api, leaveMs: 30, beforeLeave: () => new Promise(() => {}) } });
  await h.f.check();
  assert.match(h.log.at(-1)[1], /hasn’t finished after 0 seconds/);
  assert.equal(h.f.state.moving, false);
  await h.f.check(); assert.equal(h.log.filter((x) => x[0] === 'error').length, 2);
  h.f.stop();
  let rej; const w2 = stub({ net: 'preprod' });
  const h2 = harness('x', { opts: { list: BOTH, getApi: () => w2.api, beforeLeave: () => new Promise((_, no) => { rej = no; }) } });
  const p = h2.f.check(); await wait(5); h2.f.stop(); rej(new Error('late')); await p;
  assert.deepEqual(h2.log.filter((x) => x[0] === 'error'), []);
});
await t('review 2: follow() and guardSend() take the page network in any spelling; a poll time of nothing is not a tight loop; a hidden tab asks the wallet nothing', async () => {
  const w = stub({ net: 'preview' });
  const h = harness('x', { opts: { here: ' Preview ', getApi: () => w.api } });
  await h.f.check(); assert.deepEqual(h.log, []); assert.equal(h.reloads, 0);
  h.f.stop();
  assert.equal((await M.guardSend({ here: 'PREVIEW', api: w.api, list: LIST })).ok, true);
  for (const pollMs of [0, null, NaN, -1, 5]) {
    let reads = 0; const c = stub(); const s = c.api.getConnectionStatus; c.api.getConnectionStatus = () => { reads += 1; return s(); };
    const f = M.follow({ here: 'preview', list: LIST, getApi: () => c.api, pollMs });
    await wait(60); f.stop();
    assert.equal(reads, 0, `pollMs ${pollMs}`);
  }
  let reads = 0; const c = stub(); const s = c.api.getConnectionStatus; c.api.getConnectionStatus = () => { reads += 1; return s(); };
  const keepWin = globalThis.window; const handlers = {};
  globalThis.window = { addEventListener: (k, f) => { handlers[k] = f; }, removeEventListener: () => {} };
  const dd = fakeDom(); const keepDoc = globalThis.document; globalThis.document = dd;
  dd.addEventListener = (k, f) => { handlers[k] = f; }; dd.removeEventListener = () => {};
  const f = M.follow({ here: 'preview', list: LIST, getApi: () => c.api, pollMs: 250 });
  dd.visibilityState = 'hidden';
  handlers.focus(); handlers.visibilitychange(); await wait(350);
  assert.equal(reads, 0, 'hidden');
  dd.visibilityState = 'visible'; handlers.visibilitychange(); await wait(10);
  assert.equal(reads, 1, 'visible again');
  f.stop(); globalThis.document = keepDoc; if (keepWin === undefined) delete globalThis.window; else globalThis.window = keepWin;
});
await t('review 2: cookies off during a wallet-driven move leaves no "moved" note for the next load; a guard never passes a wallet that names no network', async () => {
  const keep = globalThis.document;
  const d = fakeDom(); Object.defineProperty(d, 'cookie', { get: () => '', set: () => {} }); globalThis.document = d;
  const notes = new Map(); globalThis.sessionStorage = { getItem: (k) => notes.get(k) ?? null, setItem: (k, v) => notes.set(k, String(v)), removeItem: (k) => notes.delete(k) };
  const w = stub({ net: 'preprod' });
  const h = harness('x', { opts: { list: BOTH, getApi: () => w.api, beforeLeave: async () => ({ note: 'moved to Preprod' }) } });
  await h.f.check(); h.f.stop();
  assert.equal(notes.get('mn_net.note'), undefined);
  globalThis.document = keep;
  const mute = { getConnectionStatus: async () => ({ status: 'connected' }), getConfiguration: async () => ({ indexerUri: '' }) };
  const g = await M.guardSend({ here: 'preview', api: mute, list: LIST });
  assert.deepEqual([g.ok, g.code], [false, 'NoAnswer']);
});
await t('review 2: same-named wallets with no rdns get the same ids whatever order they were injected in; the example server answers "//" with 400', async () => {
  const n1 = { name: 'Twin', apiVersion: '4.0.0', connect() {}, tag: 1 }, n2 = { name: 'Twin', apiVersion: '4.0.0', connect() {}, tag: 2 };
  const one = M.listWallets({ p: n1, q: n2 }), two = M.listWallets({ q: n2, p: n1 });
  assert.deepEqual(one.map((w) => [w.id, w.initial.tag]), two.map((w) => [w.id, w.initial.tag]));
  const { serve } = await import('../scripts/serve-example.mjs');
  const server = await serve(0);
  try {
    const port = server.address().port;
    const raw = await new Promise((ok, no) => { import('node:http').then(({ default: http }) => { http.get({ host: '127.0.0.1', port, path: '//' }, (res) => { res.resume(); ok(res.statusCode); }).on('error', no); }); });
    assert.ok(raw === 400 || raw === 404, `status ${raw}`);
    assert.equal((await fetch(`http://127.0.0.1:${port}/example/`)).status, 200);
  } finally { server.close(); }
});

// ================= from the third outside review (each failed before its fix) =================
await t('review 3: a held key is one press: every door button swallows repeated Enter and Space keydowns, and leaves a single keydown alone', () => {
  const r = rig();
  r.press(/^Connect a wallet$/);
  const all = r.buttons().filter((b) => !b.dataset.net);
  assert.ok(all.length >= 4);
  for (const b of all) {
    assert.equal(typeof b.handlers.keydown, 'function', b.textContent);
    for (const key of ['Enter', ' ']) {
      let stopped = 0;
      b.handlers.keydown({ repeat: true, key, preventDefault: () => { stopped += 1; } });
      assert.equal(stopped, 1, `${b.textContent} ${key}`);
      b.handlers.keydown({ repeat: false, key, preventDefault: () => { stopped += 1; } });
      assert.equal(stopped, 1, `${b.textContent} first ${key}`);
    }
    let tab = 0; b.handlers.keydown({ repeat: true, key: 'Tab', preventDefault: () => { tab += 1; } }); assert.equal(tab, 0);
  }
  r.door.destroy();
});
await t('review 3: guard() never says ok while door.api is held back; it looks again first, so a wallet that is back is usable at once', async () => {
  const r = rig(); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(5);
  pretend.flip('lace', 'mainnet'); await r.door.check();
  assert.equal((await r.door.guard()).ok, false);
  pretend.flip('lace', 'preview'); // back, but the follower has not looked yet
  assert.equal(r.door.api, null);
  const g = await r.door.guard();
  assert.equal(g.ok, true); assert.ok(r.door.api, 'when the guard says ok there is an api to send with');
  r.door.destroy();
  // the page is on its way out and the wallet flips back meanwhile: the wallet is on this network again, but the door holds the api
  const m = rig({ opts: { beforeLeave: () => new Promise(() => {}) } }); pretend.flip('lace', 'preview');
  m.press(/^Connect a wallet$/); await m.press(/^lace/); await wait(5);
  pretend.flip('lace', 'preprod'); m.door.check(); await wait(5);
  assert.equal(m.door.state.face, 'moving');
  pretend.flip('lace', 'preview');
  const gm = await m.door.guard();
  assert.deepEqual([gm.ok, gm.code, m.door.api], [false, 'NetworkMoved', null]);
  m.door.destroy();
});
await t('review 3: the page hears "disconnected" only after "connected"; a session that ends during the balance read is silent and leaves no warnings', async () => {
  const w = pretend.make('lace'); const orig = w.connect.bind(w);
  w.connect = async (n) => { const api = await orig(n); const dust = api.getDustBalance.bind(api); api.getDustBalance = async () => { await wait(40); return dust(); }; const s = api.getConnectionStatus.bind(api); api.getConnectionStatus = async () => (w.dead ? { status: 'disconnected' } : s()); return api; };
  const r = rig({ map: { l: w } }); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); const p = r.press(/^lace/); await wait(10);
  w.dead = true; await r.door.check(); await p; await wait(60);
  assert.deepEqual(r.events, []);
  assert.equal(r.door.state.face, 'failed'); assert.deepEqual(r.door.state.warnings, []);
  r.door.destroy();
});
await t('review 3: cookies off is reported as "cookies", and a chip move that cookies stopped leaves no note; a remembered wallet that needs an update gets no Connect button', async () => {
  const stayed = [];
  const r = rig({ opts: { onStayed: (x) => stayed.push(x.reason), beforeLeave: async () => ({ note: 'left a seat' }) } }); pretend.flip('lace', 'preview');
  Object.defineProperty(r.d, 'cookie', { get: () => '', set: () => {} });
  r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click(); await wait(10);
  assert.deepEqual(stayed, ['cookies']); assert.equal(r.notes.get('mn_net.note'), undefined);
  r.press(/^Choose another wallet$/); await r.press(/^lace/); await wait(5);
  pretend.flip('lace', 'preprod'); await r.door.check();
  assert.deepEqual(stayed, ['cookies', 'cookies']);
  r.door.destroy();
  const old = rig({ map: { o: { ...pretend.make('1am'), apiVersion: '3.0.0' } } });
  old.mem.set('mn_wallet', JSON.stringify({ id: 'com.midnight.1am', name: '1AM' })); old.door.useGuest();
  assert.ok(!old.labels().some((l) => /^Connect 1AM/.test(l)));
  assert.ok(old.labels().includes('Connect a wallet'));
  old.door.destroy();
});
await t('review 3: a network word under another error code is not a network refusal; destroy() during a move tells the page; a wallet list that throws still gives a guest door', async () => {
  assert.notEqual(W.explain(apiErr('InternalError', 'Network ID mismatch'), {}).kind, 'network');
  assert.equal(M.isNetworkRefusal(apiErr('Rejected', 'Network mismatch. Wallet is on preprod, requested preview.')), false);
  const stayed = [];
  const r = rig({ opts: { beforeLeave: () => new Promise(() => {}), onStayed: (x) => stayed.push([x.to, x.reason]) } });
  r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click(); await wait(2);
  r.door.destroy(); r.door.destroy();
  assert.deepEqual(stayed, [['preprod', 'player']]);
  const d = fakeDom(); globalThis.document = d; const host = d.createElement('div'); d.body.appendChild(host);
  let guest = 0;
  const door = W.walletDoor(host, { list: BOTH, here: 'preview', midnight: () => { throw new Error('blocked'); }, watchMs: 100, storage: r.storage, onGuest: () => { guest += 1; } });
  door.open(); door.useGuest();
  assert.equal(guest, 1);
  door.destroy();
});
await t('review 3: a move whose reload never came can be called off: Stay puts the network choice back and takes the note; watchWallets never runs for ever or in a tight loop', async () => {
  const r = rig({ opts: { reload: () => {}, beforeLeave: async () => ({ note: 'left a seat' }) } });
  r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click(); await wait(10);
  assert.equal(r.d.cookieJar.get('mn_net'), 'preprod'); assert.equal(r.door.state.face, 'moving'); // the browser was asked to reload and didn't
  r.press(/^Stay on Preview$/);
  assert.equal(r.d.cookieJar.get('mn_net'), 'preview'); assert.equal(r.notes.get('mn_net.note'), undefined);
  r.door.destroy();
  for (const o of [{ forMs: Infinity, everyMs: 0 }, { forMs: NaN, everyMs: -5 }, { forMs: 100, everyMs: 1 }]) {
    let looks = 0;
    const stop = W.watchWallets(() => {}, { midnight: () => { looks += 1; return {}; }, ...o });
    await wait(120); stop();
    assert.ok(looks <= 4, `looked ${looks} times with ${JSON.stringify(o)}`);
  }
  const two = (k1, k2) => ids(M.listWallets({ [k1]: { name: 'Same', rdns: 'b.b', apiVersion: '4.0.0', connect() {} }, [k2]: { name: 'Same', rdns: 'a.a', apiVersion: '4.0.0', connect() {} } }));
  assert.deepEqual(two('x', 'y'), two('y', 'x')); assert.deepEqual(two('x', 'y'), ['a.a', 'b.b']);
});

// ================= from the fourth outside review (each failed before its fix) =================
await t('review 4: a button the door has just drawn ignores presses for armMs, so the second half of a double click never reaches a wallet', async () => {
  const r = rig({ opts: { armMs: 60, timeoutMs: 5000 } });
  await wait(120);
  r.press(/^Connect a wallet$/);                 // first click: the picker is drawn where the pointer is
  r.press(/^1AM/); r.press(/^lace/);             // the second click of a double click lands on a wallet's button
  await wait(5);
  nothing(r); assert.equal(r.door.state.face, 'picking');
  await wait(120);
  await twice(() => r.press(/^1AM/)); await wait(5); // presses the player meant
  assert.equal(pretend.state['1am'].connects, 1); assert.equal(r.door.state.face, 'connected');
  await wait(120);
  r.press(/^Stop using 1AM/); r.press(/^Connect 1AM/); await wait(5); // "Stop using", then a stray second press
  assert.equal(pretend.state['1am'].connects, 1); assert.equal(r.door.state.face, 'idle'); assert.deepEqual(chosenOf(r), []);
  await wait(120);
  pretend.mode('1am', 'hang');
  const p = twice(() => r.press(/^(Connect 1AM|Press again)/)); await wait(200);
  r.press(/^Cancel$/); await p; // the picker is drawn as the wait ends
  r.press(/^1AM/); r.press(/^lace/); await wait(5); // a stray second press, on whatever the picker put there
  assert.equal(r.connects(), 2); assert.equal(r.door.state.face, 'picking'); assert.deepEqual(chosenOf(r), []);
  r.door.destroy();
});
await t('review 4: after a redraw the keyboard is on the status line, never on a wallet’s button; the hint keeps it on Cancel', async () => {
  const r = rig({ opts: { timeoutMs: 5000 } }); pretend.mode('1am', 'hang');
  const focused = [];
  const all = (e) => [e, ...e.children.flatMap(all)];
  const status = all(r.door.el).find((e) => e.className === 'mn-door-status');
  status.focus = () => focused.push('status'); r.door.el.focus = () => focused.push('door');
  for (const b of r.buttons()) b.focus = () => focused.push(`button ${b.textContent}`);
  for (const part of all(r.door.el).filter((e) => e.className === 'mn-door-guest' || e.className === 'mn-door-body')) part.contains = (x) => all(part).includes(x);
  const hold = (re) => { const b = r.buttons().find((x) => re.test(x.textContent)); r.d.activeElement = b; return b; };
  hold(/^Connect a wallet$/).handlers.click();
  assert.deepEqual(focused, ['door']); // the picker has no status text, so the door itself takes the keyboard
  assert.equal(status.tabIndex, -1);
  const p = hold(/^1AM/).handlers.click();
  assert.deepEqual(focused, ['door', 'status']);
  const cancel = hold(/^Cancel$/); let onCancel = 0;
  await wait(30); // the hint redraws the face: the new Cancel gets the focus, not the status line
  const cancel2 = r.buttons().find((x) => /^Cancel$/.test(x.textContent));
  assert.notEqual(cancel2, cancel);
  assert.equal(focused.length, 2);
  cancel2.handlers.click(); await p;
  assert.equal(onCancel, 0);
  r.door.destroy();
});
await t('review 4: connectOnce never asks a wallet for mainnet or for "whatever network"; a cancelled wait asks the wallet nothing more', async () => {
  pretend.reset();
  for (const here of [undefined, '', '  ', 'mainnet', 'MAINNET']) {
    const r = await W.connectOnce(pick('1am'), { here }).done;
    assert.deepEqual([r.ok, r.kind], [false, 'no-network'], String(here));
  }
  assert.equal(pretend.state['1am'].connects, 0);
  assert.equal((await W.connectOnce(pick('1am'), { here: ' Preview ' }).done).ok, true);
  let reads = 0; let answer;
  const w = { id: 'x', name: 'X', kind: 'other', ok: true, initial: { connect: () => new Promise((ok) => { answer = ok; }) } };
  const a = W.connectOnce(w, { here: 'preview' });
  a.cancel(); await a.done;
  answer({ getConnectionStatus: async () => { reads += 1; return { status: 'connected', networkId: 'preview' }; }, getConfiguration: async () => { reads += 1; return {}; } });
  await wait(10);
  assert.equal(reads, 0);
});
await t('review 4: an rdns can’t take another wallet’s place by spelling its id; the default follower allows three reconnects in its life, not more', async () => {
  const honest = { name: 'Foo', apiVersion: '4.0.0', connect() {}, tag: 'honest' };
  const evil = { name: 'Evil', rdns: 'name:Foo', apiVersion: '4.9.0', connect() {}, tag: 'evil' };
  const l = M.listWallets({ a: honest, b: evil });
  assert.equal(l.length, 2);
  assert.equal(l.find((w) => w.id === 'name:Foo').initial.tag, 'honest');
  assert.equal(M.listWallets({ a: { ...evil, rdns: 'x y<z>' } })[0].rdns, '');
  let connects = 0; const w = stub({ lost: true });
  const h = harness('x', { opts: { getApi: () => w.api, relink: async () => { connects += 1; w.lost = false; return { api: w.api }; } } });
  for (let i = 0; i < 12; i += 1) { w.lost = true; await h.f.check(); await h.f.check(); }
  assert.equal(connects, 3);
});
await t('review 4: Stay undoes only what this move saved, and works where cookies can’t be touched at all; onReconnected never comes before onConnected', async () => {
  const r = rig({ opts: { beforeLeave: () => new Promise(() => {}) } });
  r.d.cookieJar.set('mn_net', 'preprod'); // another tab chose Preprod; this tab is on Preview
  r.buttons().find((b) => b.dataset.net === 'preprod').handlers.click(); await wait(5);
  r.press(/^Stay on Preview$/);
  assert.equal(r.d.cookieJar.get('mn_net'), 'preprod');
  r.door.destroy();
  const t2 = rig({ opts: { beforeLeave: () => new Promise(() => {}) } });
  Object.defineProperty(t2.d, 'cookie', { get() { throw new Error('sandboxed'); }, set() { throw new Error('sandboxed'); } });
  t2.buttons().find((b) => b.dataset.net === 'preprod').handlers.click(); await wait(5);
  t2.press(/^Stay on Preview$/);
  assert.equal(t2.door.state.face, 'idle');
  t2.door.forget(); t2.door.disconnect(); t2.door.destroy();
  const slow = pretend.make('1am'); const orig = slow.connect.bind(slow);
  slow.connect = async (n) => { const api = await orig(n); const dust = api.getDustBalance.bind(api); api.getDustBalance = async () => { await wait(40); return dust(); }; return api; };
  const q = rig({ map: { '1am': slow }, opts: { quietRelink: true } });
  q.press(/^Connect a wallet$/); const p = q.press(/^1AM/); await wait(10);
  pretend.expire('1am'); await q.door.check(); await p; await wait(60);
  assert.deepEqual(q.events.map((e) => (Array.isArray(e) ? e[0] : e)), ['connected']);
  q.door.destroy();
});

// ================= from the fifth outside review (each failed before its fix) =================
await t('review 5: with no armMs given, a just-drawn button ignores presses for half a second', async () => {
  const r = rig({ opts: { armMs: undefined } });
  await wait(520);
  r.press(/^Connect a wallet$/); r.press(/^1AM/); await wait(300); r.press(/^1AM/); await wait(5);
  nothing(r, '300 ms after an ignored press is still inside the hold');
  await wait(520);
  r.press(/^1AM/); await wait(300); r.press(/^1AM/); await wait(5);
  assert.equal(r.connects(), 0, 'the second press came 300 ms after the first: too soon'); assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  await wait(520);
  await r.press(/^1AM/); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
});
await t('review 5: a wallet that injects late redraws the picker, and that redraw holds presses back too: a click aimed at one button never lands on another', async () => {
  const map = { [crypto.randomUUID()]: pretend.make('lace') };
  const r = rig({ map, opts: { armMs: 60, watchMs: 700 } }); pretend.flip('lace', 'preview');
  await wait(120); r.press(/^Connect a wallet$/); await wait(120); // the picker is up and its buttons can be pressed
  map['1am'] = pretend.make('1am'); // an extension finishes loading: 1AM now sorts above Lace
  for (let i = 0; i < 200 && r.buttons().filter((b) => b.dataset.wallet).length < 2; i += 1) await wait(3); // until the watcher redraws
  assert.deepEqual(r.buttons().filter((b) => b.dataset.wallet).map((b) => b.dataset.wallet), ['com.midnight.1am', 'io.lace.wallet']);
  r.buttons().filter((b) => b.dataset.wallet)[0].handlers.click(); // the click that was on its way to the first row
  r.press(/^Close$/); r.press(/^Look again$/);
  await wait(5);
  nothing(r); assert.equal(r.door.state.face, 'picking');
  await wait(120);
  await twice(() => r.press(/^lace/)); await wait(5);
  assert.equal(pretend.state.lace.connects, 1); assert.equal(pretend.state['1am'].connects, 0);
  r.door.destroy();
});
await t('review 5: a burst of clicks never ends on a button: an ignored press starts the hold again, and the later clicks of a multi-click are never presses', async () => {
  const r = rig({ opts: { armMs: 60 } });
  await wait(120); r.press(/^Connect a wallet$/);
  for (let i = 0; i < 5; i += 1) { r.press(/^1AM/); await wait(40); } // five clicks, each inside the hold the last one restarted
  nothing(r);
  await wait(120);
  const b = r.buttons().find((x) => /^1AM/.test(x.textContent));
  r.press(/^Look again$/);                                   // a press that counts, and redraws the picker
  const b2 = r.buttons().find((x) => /^1AM/.test(x.textContent));
  b2.handlers.click({ detail: 2 }); b2.handlers.click({ detail: 3 }); await wait(5); // the tail of a double and a triple click
  nothing(r);
  await wait(120);
  b2.handlers.click({ detail: 2 }); await wait(5);            // a slow, separate press that the OS still numbers 2 is a press
  assert.deepEqual(chosenOf(r), ['com.midnight.1am']); assert.equal(r.connects(), 0);
  await wait(120); b2.handlers.click({ detail: 1 }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
  // a quick second click counts as the tail of a double click even after the hold, when nothing was redrawn in between
  const q = rig({ opts: { armMs: 60 } });
  await wait(120); q.press(/^Connect a wallet$/); await wait(120);
  const guest = q.buttons().find((x) => /^Continue without/.test(x.textContent));
  const one = q.buttons().find((x) => /^1AM/.test(x.textContent));
  guest.handlers.keydown({ key: 'Tab' });                    // (any earlier door click sets the clock: use Look again's sibling)
  q.buttons().find((x) => /^Close$/.test(x.textContent)).handlers.click({ detail: 1, timeStamp: 1 }); // ignored: it "happened" long ago
  one.handlers.click({ detail: 2 }); await wait(5);          // 0 ms after another door click, numbered 2: a double click's tail
  nothing(q);
  q.door.destroy();
});
await t('review 5: after a timeout any other press stops the door listening to that wallet: its late answer is read by nobody', async () => {
  let reads = 0; let answer;
  const w = { name: 'Slow', rdns: 'slow.example', apiVersion: '4.0.0', connect: () => new Promise((ok) => { answer = ok; }) };
  const r = rig({ map: { s: w }, opts: { timeoutMs: 30 } });
  r.press(/^Connect a wallet$/); await r.press(/^Slow/);
  assert.equal(r.door.state.failKind, 'timeout');
  r.press(/^Choose another wallet$/);
  answer({ getConnectionStatus: async () => { reads += 1; return { status: 'connected', networkId: 'preview' }; }, getConfiguration: async () => { reads += 1; return {}; } });
  await wait(10);
  assert.equal(reads, 0); assert.equal(r.door.api, null);
  r.door.destroy();
});
await t('review 5: a quiet reconnect for a wallet the player has since replaced never puts its api in the door; followWallet false offers Try again', async () => {
  const r = rig({ opts: { quietRelink: true } }); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(5);
  pretend.expire('1am'); pretend.mode('1am', 'locked');
  const c = r.door.check(); await wait(5); // the quiet reconnect is waiting on a locked 1AM
  r.press(/^Use another wallet$/); await r.press(/^lace/); await wait(5);
  const laceApi = r.door.api; assert.ok(laceApi);
  pretend.unlock('1am'); await c; await wait(10);
  assert.equal(r.door.api, laceApi); assert.equal(r.door.wallet.id, 'io.lace.wallet');
  assert.equal((await r.door.api.getConfiguration()).proverServerUri, 'http://localhost:6300'); // Lace's, not 1AM's
  r.door.destroy();
  const f = rig({ opts: { followWallet: false } }); pretend.flip('1am', 'preprod');
  f.press(/^Connect a wallet$/); await f.press(/^1AM/); await wait(5);
  assert.ok(f.labels().includes('Try again'));
  f.door.destroy();
});

// ================= from the sixth outside review (each failed before its fix) =================
await t('review 6: the hold starts when the new buttons are painted, not when the door asked for them: a busy page cannot use it up', async () => {
  const frames = []; const keepRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (f) => { frames.push(f); return frames.length; };
  const paint = async () => { for (const f of frames.splice(0)) f(); await wait(5); };
  try {
    const r = rig({ opts: { armMs: 60 } });
    await paint(); await wait(120);
    r.press(/^Connect a wallet$/);          // the picker is asked for…
    await wait(300);                        // …and the page is busy: nothing has been painted yet
    r.press(/^1AM/); r.press(/^lace/); await wait(5);
    nothing(r, 'pressed before the buttons were painted');
    assert.equal(r.door.el.dataset.held, '1');
    await paint();
    r.press(/^1AM/); await wait(5);
    nothing(r, 'pressed right after the paint');
    await wait(120); await paint();
    assert.equal(r.door.el.dataset.held, undefined); // the dimming is off once presses count
    r.press(/^1AM/); await wait(150); r.press(/^1AM/); await wait(5); // chosen, but "press again" has not been painted yet
    assert.equal(r.connects(), 0, 'a second press before "press again" was painted'); assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
    await paint(); await wait(80);
    r.press(/^1AM/); await paint(); await wait(5);
    assert.equal(pretend.state['1am'].connects, 1);
    r.door.destroy();
  } finally { if (keepRaf) globalThis.requestAnimationFrame = keepRaf; else delete globalThis.requestAnimationFrame; }
});
await t('review 6: a press is judged by when it happened: a click made during the hold is ignored even if its handler runs after it', async () => {
  const r = rig({ opts: { armMs: 60 } });
  await wait(120); r.press(/^Connect a wallet$/);
  const clickedAt = performance.now() + 20; // the player clicked 20 ms after the picker appeared…
  await wait(200);                           // …and the page only got to the handler 200 ms later
  const b = r.buttons().find((x) => /^1AM/.test(x.textContent));
  b.handlers.click({ detail: 1, timeStamp: clickedAt }); await wait(5);
  nothing(r);
  await wait(120);
  b.handlers.click({ detail: 1, timeStamp: performance.now() }); await wait(5);
  assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  const again = performance.now() + 20;       // the second press, 20 ms after the first…
  await wait(200);
  b.handlers.click({ detail: 1, timeStamp: again }); await wait(5); // …handled 200 ms later: still too soon
  assert.equal(r.connects(), 0, 'the second press is judged by when it happened');
  await wait(120);
  b.handlers.click({ detail: 1, timeStamp: performance.now() }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
});
await t('review 6 and 7: a pointer press counts only if the point pressed has been inside that same visible button for the hold time, whatever moved the button; a pointer that went down during the hold does not count', async () => {
  const shift = { y: 0, hidden: false, grow: 0 };
  const r = rig({ opts: { armMs: 60 }, prep: (d) => { const mk = d.createElement; d.createElement = (tag) => { const e = mk(tag); e.getBoundingClientRect = () => ({ left: 10 - shift.grow, top: 100 + shift.y - shift.grow, right: 210 + shift.grow, bottom: 140 + shift.y + shift.grow, width: 200 + 2 * shift.grow, height: 40 + 2 * shift.grow }); e.checkVisibility = () => !shift.hidden; return e; }; } });
  const at = (y) => ({ detail: 1, clientX: 50, clientY: y, timeStamp: performance.now() });
  const one = () => r.buttons().find((x) => /^1AM/.test(x.textContent));
  await wait(150); r.buttons().find((x) => /^Connect a wallet$/.test(x.textContent)).handlers.click(at(120)); await wait(150);
  assert.equal(r.door.state.face, 'picking');
  shift.y = 48;                                  // a banner above the door goes away, the page scrolls, the phone turns
  one().handlers.click(at(120)); await wait(5);  // the pointer is where the button was
  one().handlers.click(at(168)); await wait(5);  // …and where it is now, but it only just got there
  nothing(r, 'pressed a button that had just moved');
  await wait(60); shift.y = 0; await wait(60);   // it moves away and back: the point wasn't inside it the whole time
  one().handlers.click(at(120)); await wait(5);
  nothing(r, 'pressed a button that came back a moment ago');
  shift.hidden = true; await wait(150); shift.hidden = false; // hidden, then shown again in the same place
  one().handlers.click(at(120)); await wait(5);
  nothing(r, 'pressed a button that was only just uncovered');
  await wait(150); shift.grow = 3;               // a hover effect: the button grows a little around the pointer
  await wait(60);
  one().handlers.click(at(120)); await wait(5);
  assert.deepEqual(chosenOf(r), ['com.midnight.1am'], 'a small hover effect does not cost a press');
  shift.y = 48; await wait(120);                 // the chosen button is carried off…
  assert.deepEqual(chosenOf(r), [], 'a chosen button that moved is no longer chosen');
  shift.y = 0;                                   // …and comes back
  await wait(150); one().handlers.click(at(120)); await wait(150); one().handlers.click(at(120)); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  shift.grow = 0;
  await wait(150);
  r.buttons().find((x) => /^Use another wallet$/.test(x.textContent)).handlers.click(at(120)); // the picker again: its buttons are held
  const l = r.buttons().find((x) => /^lace/.test(x.textContent));
  l.handlers.pointerdown({ timeStamp: performance.now() }); // the pointer goes down during the hold…
  await wait(200);
  l.handlers.click(at(120)); await wait(5);      // …and comes up after it
  assert.equal(pretend.state.lace.connects, 0); assert.deepEqual(chosenOf(r), []);
  l.handlers.click({ detail: 0 }); await wait(5); // a keyboard press carries no point: time is its only rule
  assert.deepEqual(chosenOf(r), ['io.lace.wallet']);
  l.handlers.pointerdown({ timeStamp: performance.now() }); // the second press goes down too soon after the first…
  await wait(200);
  l.handlers.click(at(120)); await wait(5);      // …and comes up late: it is judged by when it went down
  assert.equal(pretend.state.lace.connects, 0, 'a second press that went down too soon');
  await wait(120); l.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(pretend.state.lace.connects, 1);
  r.door.destroy();
});
await t('review 7 and 10: steady presses a little too fast open the picker but never connect a wallet, until a pause; a page whose animation frames never come still gets its buttons', async () => {
  const r = rig({ opts: { armMs: 300 } });
  await wait(360); r.press(/^Connect a wallet$/);
  for (let i = 0; i < 8; i += 1) { await wait(200); r.press(/^1AM/); await wait(5); } // every 200 ms against a 300 ms hold
  assert.equal(r.connects(), 0, 'steady quick presses connected'); assert.deepEqual(chosenOf(r), ['com.midnight.1am']); // the first-press rule let one through: it chose
  await wait(340); await r.press(/^1AM/); await wait(5); // after a pause, one more press
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
  const keepRaf = globalThis.requestAnimationFrame; globalThis.requestAnimationFrame = () => 0; // frames never come
  try {
    const n = rig({ opts: { armMs: 60 } });
    await wait(900);
    n.press(/^Connect a wallet$/);
    assert.equal(n.door.state.face, 'picking');
    n.door.destroy();
  } finally { if (keepRaf) globalThis.requestAnimationFrame = keepRaf; else delete globalThis.requestAnimationFrame; }
});
await t('review 6: the first draw is held too; a nonsense armMs means the default, not no hold; a remembered wallet that is gone gives no wallet its button', async () => {
  const r = rig({ opts: { armMs: 60 } });
  r.press(/^Connect a wallet$/);
  assert.equal(r.door.state.face, 'idle'); // a click that was on its way to the page before the door was there
  r.door.destroy();
  for (const armMs of [NaN, -5, 'soon']) {
    const n = rig({ opts: { armMs } });
    await wait(150); n.press(/^Connect a wallet$/);
    assert.equal(n.door.state.face, 'idle', String(armMs)); // 150 ms in, the default half second still holds
    n.door.destroy();
  }
  const g = rig();
  g.mem.set('mn_wallet', JSON.stringify({ id: 'gone.example', name: 'Gone' })); g.door.useGuest();
  assert.ok(!g.labels().some((x) => /^Connect (1AM|lace)/.test(x)), g.labels().join(' | '));
  assert.ok(g.labels().includes('Connect a wallet'));
  g.door.destroy();
});
await t('review 6: when the status line had the keyboard and then empties, focus goes to the door, not off it', () => {
  const r = rig();
  const focused = [];
  const all = (e) => [e, ...e.children.flatMap(all)];
  const status = all(r.door.el).find((e) => e.className === 'mn-door-status');
  status.focus = () => focused.push('status'); r.door.el.focus = () => focused.push('door');
  r.d.activeElement = status;
  r.press(/^Connect a wallet$/); // the picker has no status text: the line it was on is no longer drawn
  assert.deepEqual(focused, ['door']);
  r.d.activeElement = r.door.el;
  r.press(/^Close$/);
  assert.deepEqual(focused, ['door', 'door']);
  r.door.destroy();
});

// ================= from the eighth outside review (each failed before its fix, or covers a rule no test was checking) =================
// A page with real places: every element has a box, and the test moves, hides or covers the buttons.
const placed = (env) => (d) => {
  const mk = d.createElement;
  d.createElement = (tag) => {
    const e = mk(tag);
    e.getBoundingClientRect = () => ({ left: 10, top: 100 + env.y, right: 210, bottom: 140 + env.y, width: 200, height: 40 });
    e.checkVisibility = () => !(env.hideWhenHeld && env.door?.el.dataset.held === '1');
    e.contains = (x) => x === e || e.children.some((c) => c.contains(x));
    e.focus = () => { env.focused?.push(e.tag); };
    if (env.shadow) e.getRootNode = () => ({ elementFromPoint: () => (env.covered ? env.cover : e) });
    return e;
  };
  d.elementFromPoint = () => (env.shadow ? env.host : env.covered ? env.cover : null); // inside a shadow root the document only ever names the host
};
const at = (y) => ({ detail: 1, clientX: 50, clientY: y, timeStamp: performance.now() });
const stall = (ms) => { const end = performance.now() + ms; while (performance.now() < end) { /* the page is busy: no timer runs, the door takes no look */ } };
const named = (r, re) => r.buttons().find((x) => re.test(x.textContent));
await t('review 8: a page that stalls and then moves the buttons: the last look from before the stall counts, so a press where a wallet’s button has just arrived does nothing; an honest press after a stall still counts', async () => {
  const env = { y: 0 };
  const r = rig({ opts: { armMs: 60 }, prep: placed(env) });
  await wait(200);
  stall(200);                                         // nothing moved: the press is where the button has been all along
  named(r, /^Connect a wallet$/).handlers.click(at(120)); await wait(5);
  assert.equal(r.door.state.face, 'picking', 'an honest press after a stall');
  await wait(200);
  stall(200); env.y = 48;                             // a long task ends by shifting the page: 1AM's row is now under the pointer
  named(r, /^1AM/).handlers.click(at(168)); await wait(5);
  nothing(r, 'pressed a button that moved during a stall');
  await wait(200);
  await twice(() => named(r, /^1AM/).handlers.click(at(168)), 200); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
});
await t('review 8: a button that was covered and is only just uncovered is not pressed; a door inside a shadow root can be pressed, and is still not pressed when just uncovered', async () => {
  for (const shadow of [false, true]) {
    const env = { y: 0, shadow, host: { tag: 'the-host' }, cover: { tag: 'a-curtain' }, covered: false };
    const r = rig({ opts: { armMs: 60 }, prep: placed(env) });
    await wait(200);
    named(r, /^Connect a wallet$/).handlers.click(at(120)); await wait(5);
    assert.equal(r.door.state.face, 'picking', `shadow ${shadow}: a plain press`);
    await wait(200); env.covered = true; await wait(200); env.covered = false; // a loading curtain, a dialog closing
    named(r, /^1AM/).handlers.click(at(120)); await wait(5);
    nothing(r, `shadow ${shadow}: pressed a button that was only just uncovered`);
    await wait(200);
    await twice(() => named(r, /^1AM/).handlers.click(at(120)), 200); await wait(5);
    assert.equal(pretend.state['1am'].connects, 1, `shadow ${shadow}`);
    r.door.destroy();
  }
});
await t('review 8: a page style that hides the buttons while they are held does not start the hold again: the door settles and takes a press', async () => {
  const env = { y: 0, hideWhenHeld: true };
  const r = rig({ opts: { armMs: 60 }, prep: placed(env) }); env.door = r.door;
  await wait(450);
  let on = 0;
  for (let i = 0; i < 30; i += 1) { if (r.door.el.dataset.held === '1') on += 1; await wait(10); }
  assert.equal(on, 0, `held again ${on} times out of 30 looks with nothing happening`);
  named(r, /^Connect a wallet$/).handlers.click(at(120)); await wait(5);
  assert.equal(r.door.state.face, 'picking');
  r.door.destroy();
});
await t('review 8: back from a hidden tab the buttons are held again; a key that went down during a hold is not a press when it comes up', async () => {
  const h = {};
  const r = rig({ opts: { armMs: 60 }, prep: (d) => { d.addEventListener = (k, f) => { h[k] = f; }; d.removeEventListener = () => {}; } });
  await wait(150);
  h.visibilitychange();                               // the tab is shown again
  r.press(/^Connect a wallet$/);
  assert.equal(r.door.state.face, 'idle', 'pressed the moment the tab came back');
  await wait(150); r.press(/^Connect a wallet$/);
  assert.equal(r.door.state.face, 'picking');
  const one = named(r, /^1AM/);
  one.handlers.keydown({ key: ' ', timeStamp: performance.now() }); // Space goes down while the picker is held…
  await wait(200);
  one.handlers.click({ detail: 0 }); await wait(5);   // …and comes up after
  nothing(r);
  await twice(() => { one.handlers.keydown({ key: ' ', timeStamp: performance.now() }); return one.handlers.click({ detail: 0 }); }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
});
await t('review 8: connectOnce: a cancel after the timeout, while the wallet is already answering, still means `late` hands over nothing', async () => {
  const slow = () => { const x = {}; x.wallet = M.listWallets({ s: { rdns: 'slow.example', name: 'Slow', apiVersion: '4.1.0', connect: () => new Promise((res) => { x.give = res; }) } })[0]; return x; };
  const api = { getConnectionStatus: () => new Promise((res) => { setTimeout(() => res({ status: 'connected', networkId: 'preview' }), 60); }) };
  const a = slow(); const ca = W.connectOnce(a.wallet, { here: 'preview', timeoutMs: 20 });
  assert.equal((await ca.done).kind, 'timeout');
  a.give(api); assert.equal((await ca.late).ok, true); // left alone, the late answer is handed over
  const b = slow(); const cb = W.connectOnce(b.wallet, { here: 'preview', timeoutMs: 20 });
  await cb.done; b.give(api); await wait(10); cb.cancel(); // the wallet said yes and is being asked its network when the player cancels
  assert.equal(await cb.late, null);
});
await t('review 8: after a redraw the keyboard is never left on a button of another face with the same words, nor on a wallet’s button', async () => {
  const env = { y: 0, focused: [] };
  const r = rig({ prep: placed(env) });
  r.d.activeElement = named(r, /^Continue without/);   // the keyboard is on the guest button…
  env.focused.length = 0;
  r.press(/^Connect a wallet$/);                      // …and the picker, another face, has a guest button too
  assert.deepEqual(env.focused, ['section'], 'another face: the door, not its guest button');
  r.door.destroy();
  const map = { [crypto.randomUUID()]: pretend.make('lace') };
  const w = rig({ map, opts: { watchMs: 700 }, prep: placed(env) });
  w.press(/^Connect a wallet$/);
  w.d.activeElement = named(w, /^lace/);              // the keyboard is on Lace's row…
  env.focused.length = 0;
  map['1am'] = pretend.make('1am');                   // …when 1AM joins the list and the picker is drawn again
  for (let i = 0; i < 200 && w.buttons().filter((b) => b.dataset.wallet).length < 2; i += 1) await wait(3);
  assert.equal(w.buttons().filter((b) => b.dataset.wallet).length, 2);
  assert.ok(env.focused.length > 0 && !env.focused.includes('button'), `focus went to ${env.focused.join(', ')}`);
  w.door.destroy();
});
await t('review 8: destroy() stops the door looking at its buttons; an armMs past the cap means five seconds, not for ever', async () => {
  let looks = 0;
  const live = new Set(); const keepSet = globalThis.setInterval; const keepClear = globalThis.clearInterval;
  globalThis.setInterval = (...a) => { const id = keepSet(...a); live.add(id); return id; };
  globalThis.clearInterval = (id) => { live.delete(id); return keepClear(id); };
  const r = rig({ opts: { armMs: 60 }, prep: (d) => { const mk = d.createElement; d.createElement = (tag) => { const e = mk(tag); e.getBoundingClientRect = () => { looks += 1; return { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }; }; return e; }; } });
  await wait(150); assert.ok(looks > 0);
  r.door.destroy(); const before = looks;
  globalThis.setInterval = keepSet; globalThis.clearInterval = keepClear;
  const left = live.size; for (const id of live) keepClear(id);
  assert.equal(left, 0, `${left} repeating timer(s) still running after destroy()`);
  await wait(150); assert.equal(looks, before);
  const n = rig({ opts: { armMs: 1e9 } });
  await wait(30);
  const keep = globalThis.performance.now; const jump = keep.call(globalThis.performance) + 5100;
  globalThis.performance.now = () => jump;            // five seconds on
  try { n.press(/^Connect a wallet$/); } finally { globalThis.performance.now = keep; }
  assert.equal(n.door.state.face, 'picking');
  n.door.destroy();
});

// ================= from the ninth outside review: a wallet's button takes two presses =================
await t('review 9: one press never calls a wallet, on any button that would: it chooses the button and says so; the second press connects', async () => {
  const r = rig({ opts: { armMs: 60 } }); pretend.flip('lace', 'preprod');
  const all = (e) => [e, ...e.children.flatMap(all)];
  const said = () => all(r.door.el).find((e) => e.className === 'mn-door-said').textContent;
  const lace = () => pretend.state.lace.connects;
  await wait(120); r.press(/^Connect a wallet$/); await wait(120);
  r.press(/^1AM/); await wait(150);                    // a wallet's row in the picker
  assert.equal(r.connects(), 0, 'one press on a row'); assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  assert.match(named(r, /^1AM/).textContent, /press again to connect$/); assert.match(said(), /chosen\. Press its button again/);
  r.press(/^lace/); await wait(5);                     // another wallet: the first is no longer chosen
  assert.equal(r.connects(), 0, 'one press on each of two rows'); assert.deepEqual(chosenOf(r), ['io.lace.wallet']);
  assert.doesNotMatch(named(r, /^1AM/).textContent, /press again/);
  await wait(120); await r.press(/^lace/); await wait(5); // Lace is on Preprod and doesn't say so: the door asks
  assert.equal(lace(), 1); assert.equal(said(), ''); assert.equal(r.door.state.face, 'asking');
  await wait(120);
  r.press(/^I switched it to Preview/); await wait(150); // "try again" calls the wallet too
  assert.equal(lace(), 1, 'one press on "I switched it"'); assert.ok(r.labels().some((x) => /^Press again$/.test(x)), r.labels().join(' | '));
  pretend.mode('lace', 'reject'); await r.press(/^Press again$/); await wait(5);
  assert.equal(lace(), 2); assert.equal(r.door.state.face, 'failed');
  await wait(120); r.press(/^Try again$/); await wait(150);
  assert.equal(lace(), 2, 'one press on Try again');
  pretend.mode('lace', 'ok'); pretend.flip('lace', 'preview'); await r.press(/^Press again$/); await wait(5);
  assert.equal(lace(), 3); assert.equal(r.door.state.face, 'connected');
  await wait(120); r.press(/^Stop using lace/); await wait(120);
  r.press(/^Connect lace/); await wait(150);           // the remembered wallet's own button
  assert.equal(lace(), 3, 'one press on Connect lace'); assert.equal(r.door.state.face, 'idle');
  await r.press(/^Press again$/); await wait(5);
  assert.equal(lace(), 4); assert.equal(pretend.state['1am'].connects, 0);
  r.door.destroy();
  const off = rig();                                   // armMs 0, for tests: every press rule is off, this one too
  off.press(/^Connect a wallet$/); await off.press(/^1AM/); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  off.door.destroy();
});
await t('review 9: a chosen button goes back to plain by itself, and on any redraw; a burst of presses never walks through both steps', async () => {
  const keep = globalThis.setTimeout; const waits = [];
  globalThis.setTimeout = (f, ms, ...a) => { waits.push(ms); return keep(f, ms === 8000 ? 150 : ms, ...a); }; // the eight seconds, made short
  let r;
  try {
    r = rig({ opts: { armMs: 60, watchMs: 2000 } });
    await wait(120); r.press(/^Connect a wallet$/); await wait(120);
    r.press(/^1AM/); await wait(5);
    assert.deepEqual(chosenOf(r), ['com.midnight.1am']); assert.ok(waits.includes(8000), 'the choice has no end');
    await wait(220);
    assert.deepEqual(chosenOf(r), [], 'still chosen after its time'); assert.doesNotMatch(named(r, /^1AM/).textContent, /press again/);
    r.press(/^1AM/); await wait(5);                      // a press after that only chooses again
    assert.equal(r.connects(), 0); assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  } finally { globalThis.setTimeout = keep; }
  r.map.zz = { name: 'Late', rdns: 'late.example', apiVersion: '4.1.0', connect: async () => { throw new Error('no'); } }; // a wallet joins: the picker is drawn again
  for (let i = 0; i < 200 && r.buttons().filter((b) => b.dataset.wallet).length < 3; i += 1) await wait(3);
  assert.equal(r.buttons().filter((b) => b.dataset.wallet).length, 3);
  await wait(120); r.press(/^1AM/); await wait(5);
  assert.equal(r.connects(), 0, 'the press after a redraw connected: the old choice was kept'); assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  r.door.destroy();
  const b = rig({ opts: { armMs: 300 } });
  await wait(360); b.press(/^Connect a wallet$/); await wait(360);
  for (let i = 0; i < 12; i += 1) { b.press(/^1AM/); await wait(100); } // twelve presses, 100 ms apart, against a 300 ms hold
  assert.equal(b.connects(), 0, 'a burst connected'); assert.deepEqual(chosenOf(b), ['com.midnight.1am']);
  await wait(320); await b.press(/^1AM/); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  b.door.destroy();
});
await t('review 9: the list moves and then the page stalls: a press made during the stall is judged by when it was made, so it does nothing', async () => {
  const env = { y: 0 };
  const r = rig({ opts: { armMs: 60 }, prep: placed(env) });
  await wait(200); named(r, /^Connect a wallet$/).handlers.click(at(120)); await wait(300);
  env.y = 48; await wait(30);                         // the list drops a row, and the door may look once…
  const pressed = at(168);                            // …the press comes right then, where 1AM's row now is…
  stall(200);                                         // …and the page is busy for a while before it handles it
  named(r, /^1AM/).handlers.click(pressed); await wait(5);
  nothing(r, 'a press during a stall, on a button that had just moved');
  r.door.destroy();
});
await t('review 9: the place rule has no slack at the edges: a press a pixel outside where the button was is not on it', async () => {
  const env = { y: 0 };
  const r = rig({ opts: { armMs: 60 }, prep: placed(env) });
  await wait(200); named(r, /^Connect a wallet$/).handlers.click(at(120)); await wait(300);
  env.y = 41; await wait(20);                         // rows with no gap: the next row is now where this one's bottom edge was
  named(r, /^1AM/).handlers.click(at(141)); await wait(5); // one pixel below the old box (100 to 140), inside the new one
  nothing(r, 'a press one pixel outside the old box');
  env.y = 0; await wait(300);
  named(r, /^1AM/).handlers.click(at(140)); await wait(5); // on the very edge counts
  assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  r.door.destroy();
});
await t('review 9: a button that jumps is dimmed while it can’t be pressed; destroy() stops listening for the tab being shown', async () => {
  const env = { y: 0 }; const on = new Map();
  const r = rig({ opts: { armMs: 60 }, prep: (d) => { placed(env)(d); d.addEventListener = (k, f) => on.set(k, f); d.removeEventListener = (k, f) => { if (on.get(k) === f) on.delete(k); }; } });
  await wait(300);
  assert.equal(r.door.el.dataset.held, undefined);
  env.y = 48; await wait(70);
  assert.equal(r.door.el.dataset.held, '1', 'a moved button was not dimmed');
  await wait(300);
  assert.equal(r.door.el.dataset.held, undefined, 'the dimming never ended');
  assert.ok(on.has('visibilitychange'));
  r.door.destroy();
  assert.equal(on.has('visibilitychange'), false, 'still listening after destroy()');
});

// ================= from the tenth outside review (each failed before its fix, or covers a rule no test was checking) =================
await t('review 10: three presses, each a little too soon after the last, never connect: every too-soon press starts the wait again', async () => {
  const r = rig({ opts: { armMs: 300 } });
  await wait(360); r.press(/^Connect a wallet$/); await wait(400);
  r.press(/^1AM/); await wait(200);                    // chooses
  r.press(/^1AM/); await wait(200);                    // 200 ms on: too soon
  r.press(/^1AM/); await wait(5);                      // 400 ms after the first, but only 200 after the last
  assert.equal(r.connects(), 0, 'the third of three quick presses connected'); assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  await wait(340); await r.press(/^1AM/); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
});
await t('review 11: a press the door ignores for another reason still starts the wait again: choose, the tail of a double click, then a third press connect nothing; a key press is timed by when the key went down', async () => {
  const r = rig({ opts: { armMs: 300 } });
  await wait(360); r.press(/^Connect a wallet$/); await wait(400);
  const b = named(r, /^1AM/);
  b.handlers.click({ detail: 1 }); await wait(150);    // chooses
  b.handlers.click({ detail: 2 }); await wait(200);    // the second click of a double click: ignored as such
  b.handlers.click({ detail: 1 }); await wait(5);      // 350 ms after the first, 200 after the one ignored
  assert.equal(r.connects(), 0, 'choose, a double click\'s tail, then a third press connected'); assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  await wait(340);
  b.handlers.keydown({ key: ' ', type: 'keydown', timeStamp: performance.now() }); await wait(20); b.handlers.click({ detail: 0 }); await wait(5); // an honest Space after the pause
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
  const k = rig({ opts: { armMs: 300 } });
  await wait(360); k.press(/^Connect a wallet$/); await wait(400);
  const c = named(k, /^1AM/);
  c.handlers.click({ detail: 0 }); await wait(40);     // chooses
  c.handlers.keydown({ key: ' ', type: 'keydown', timeStamp: performance.now() }); // Space goes down too soon…
  await wait(450);
  c.handlers.click({ detail: 0 }); await wait(5);      // …and comes up late: it is judged by when it went down
  assert.equal(k.connects(), 0, 'a key that went down too soon and came up late connected');
  k.door.destroy();
});
await t('review 11: a press handled late is still judged by the looks from when it happened: an honest tap is not dropped because the door looked again in between', async () => {
  const env = { y: 0 };
  const r = rig({ opts: { armMs: 60 }, prep: placed(env) });
  await wait(200); named(r, /^Connect a wallet$/).handlers.click(at(120)); await wait(400);
  const b = named(r, /^1AM/);
  const tap = at(120);                                // the tap happens now…
  await wait(130);                                    // …the door takes two or three more looks…
  b.handlers.click(tap); await wait(5);               // …and only then is the tap handled
  assert.deepEqual(chosenOf(r), ['com.midnight.1am'], 'an honest tap, handled 130 ms late, did nothing');
  await wait(150);
  const again = at(120); await wait(600); await b.handlers.click(again); await wait(5); // handled more than half a second late: its looks are still kept
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
});
await t('review 10: a held press is judged from when it went down: a button that arrived under the pointer just before is not pressed, however long the hold', async () => {
  const env = { y: 0 };
  const r = rig({ opts: { armMs: 60 }, prep: placed(env) });
  await wait(200); named(r, /^Connect a wallet$/).handlers.click(at(120)); await wait(300);
  env.y = 48; await wait(20);                         // the list moves…
  const b = named(r, /^1AM/);
  b.handlers.pointerdown({ timeStamp: performance.now() }); // …the pointer goes down right then…
  await wait(400);                                    // …and is held long past the hold
  b.handlers.click(at(168)); await wait(5);
  nothing(r, 'a long press on a button that had just arrived');
  await wait(150);
  b.handlers.pointerdown({ timeStamp: performance.now() }); await wait(400); b.handlers.click(at(168)); await wait(5); // an honest long press counts
  assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  r.door.destroy();
});
await t('review 10: a choice older than its time is no choice even if the page stalled over its timer; a mouse press that went down before the choice does not finish it', async () => {
  const r = rig({ opts: { armMs: 60, chosenMs: 1000 }, prep: placed({ y: 0 }) });
  await wait(200); r.press(/^Connect a wallet$/); await wait(200);
  r.press(/^1AM/); await wait(100);
  assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  stall(1050);                                        // the page is busy across the end of the choice: its timer has not run
  r.press(/^1AM/);                                    // a press that waited in the queue
  assert.equal(r.connects(), 0, 'a press after the choice ran out connected'); assert.deepEqual(chosenOf(r), ['com.midnight.1am']); // chosen afresh
  await wait(1200);
  assert.deepEqual(chosenOf(r), [], 'the new choice has no end');
  const b = named(r, /^1AM/);
  b.handlers.pointerdown({ timeStamp: performance.now() }); // the mouse goes down…
  await wait(30);
  b.handlers.keydown({ key: 'Enter', type: 'keydown', timeStamp: performance.now() }); b.handlers.click({ detail: 0 }); await wait(150); // …Enter chooses…
  assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  b.handlers.click(at(120)); await wait(5);           // …and the mouse comes up 150 ms later: it went down before the choice
  assert.equal(r.connects(), 0, 'a mouse press from before the choice finished it');
  await wait(120);
  b.handlers.keydown({ key: 'Enter', type: 'keydown', timeStamp: performance.now() }); await b.handlers.click({ detail: 0 }); await wait(5); // a fresh press, after the wait
  assert.equal(pretend.state['1am'].connects, 1);
  r.door.destroy();
});
await t('review 10: a redraw empties the screen reader’s line; destroy() ends the choice’s timer; a chosen button keeps its width; the door looks again after changing a button’s words', async () => {
  const all = (e) => [e, ...e.children.flatMap(all)];
  const live = new Set(); const keepSet = globalThis.setTimeout; const keepClear = globalThis.clearTimeout;
  const env = { y: 0 }; let looks = 0;
  const r = rig({ opts: { armMs: 60, chosenMs: 1000 }, prep: (d) => { placed(env)(d); const mk = d.createElement; d.createElement = (tag) => { const e = mk(tag); const box = e.getBoundingClientRect; e.getBoundingClientRect = () => { looks += 1; return box(); }; return e; }; } });
  const said = () => all(r.door.el).find((e) => e.className === 'mn-door-said').textContent;
  pretend.flip('lace', 'preview'); pretend.mode('lace', 'ok');
  await wait(200); r.press(/^Connect a wallet$/); await wait(200);
  r.press(/^lace/); await wait(5);
  assert.equal(named(r, /^lace/).style.minHeight, '40px', 'a chosen row may get shorter');
  await wait(100); await r.press(/^lace/); await wait(5); // connected
  await wait(120); r.press(/^Stop using lace/); await wait(150);
  const b = named(r, /^Connect lace/);
  const before = looks; b.handlers.click({ detail: 0 }); const after = looks; // choosing changes the button's words…
  assert.ok(after - before >= 3, `the door took ${after - before} looks while choosing`); // …its width is read (one look), and the door's buttons are all looked at again at once
  assert.equal(b.style.minWidth, '200px', 'a chosen button may shrink');
  assert.equal(b.style.minHeight, '40px', 'a chosen button may get shorter, and the button below slide up under the pointer');
  assert.match(said(), /chosen/);
  r.door.useGuest(); await wait(5);                   // a redraw
  assert.equal(said(), '', 'the screen reader’s line outlived the choice');
  assert.equal(b.style.minHeight, '', 'the height held for the choice was never let go');
  await wait(150);
  globalThis.setTimeout = (f, ms, ...a) => { const id = keepSet(f, ms, ...a); if (ms === 1000) live.add(id); return id; };
  globalThis.clearTimeout = (id) => { live.delete(id); return keepClear(id); };
  try { named(r, /^Connect lace/).handlers.click({ detail: 0 }); assert.equal(live.size, 1); r.door.destroy(); }
  finally { globalThis.setTimeout = keepSet; globalThis.clearTimeout = keepClear; }
  const left = live.size; for (const id of live) keepClear(id);
  assert.equal(left, 0, 'the choice’s timer was still running after destroy()');
});

// ================= from the twelfth outside review =================
const heard = () => { // what the door listens for on the page (on, with caps: was it asked for on the way down?) and on the window (win)
  const on = new Map(); const caps = new Map(); const win = new Map();
  return { on, caps, win, prep: (d) => {
    d.addEventListener = (k, f, c) => { on.set(k, f); caps.set(k, c); };
    d.removeEventListener = (k, f, c) => { if (on.get(k) === f && caps.get(k) === c) on.delete(k); };
    d.defaultView = { addEventListener: (k, f) => win.set(k, f), removeEventListener: (k, f) => { if (win.get(k) === f) win.delete(k); } };
  } };
};
await t('review 12: with a wallet chosen, a press that goes down anywhere too soon starts the wait again, even if it never becomes a click on a button; other keys and held keys do not', async () => {
  for (const [kind, extra, restarts] of [['pointerdown', {}, true], ['mousedown', { button: 1 }, true], ['keydown', { key: 'Enter' }, true], ['keydown', { key: ' ' }, true], ['keydown', { key: 'a' }, false], ['keydown', { key: 'Enter', repeat: true }, false]]) {
    const h = heard();
    const r = rig({ opts: { armMs: 300 }, prep: h.prep });
    await wait(360); r.press(/^Connect a wallet$/); await wait(400);
    const b = named(r, /^1AM/);
    b.handlers.click({ detail: 0 }); await wait(150);                                   // chooses
    h.on.get(kind)({ type: kind, timeStamp: performance.now(), ...extra });              // a press somewhere on the page, 150 ms on
    await wait(200);
    b.handlers.click({ detail: 0 }); await wait(5);                                     // 350 ms after the choice, 200 after that press
    assert.equal(r.connects(), restarts ? 0 : 1, `${kind} ${JSON.stringify(extra)}`);
    if (restarts) { await wait(340); await b.handlers.click({ detail: 0 }); await wait(5); assert.equal(pretend.state['1am'].connects, 1, `${kind}: a press after the pause`); }
    r.door.destroy();
    for (const k of ['pointerdown', 'mousedown', 'keydown', 'pointerup', 'pointercancel', 'keyup']) assert.equal(h.on.has(k), false, `still listening for ${k} on the page after destroy()`);
  }
});
await t('review 12: a press ignored for its place (not only the tail of a double click) starts the wait again', async () => {
  const r = rig({ opts: { armMs: 300 }, prep: placed({ y: 0 }) });
  await wait(360); r.press(/^Connect a wallet$/); await wait(700);
  const b = named(r, /^1AM/);
  b.handlers.click({ detail: 0 }); await wait(150);            // chooses
  b.handlers.click(at(300)); await wait(200);                  // a single click whose point is outside the button: ignored for its place
  b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(r.connects(), 0, 'a press ignored for its place did not start the wait again');
  r.door.destroy();
});
await t('review 12: a press the door saw go down only as a mousedown, or under a key that comes up later, is timed by when it went down', async () => {
  const r = rig({ opts: { armMs: 300 }, prep: placed({ y: 0 }) });
  await wait(360); r.press(/^Connect a wallet$/); await wait(700);
  const b = named(r, /^1AM/);
  b.handlers.click({ detail: 0 }); await wait(40);             // chooses
  b.handlers.mousedown({ button: 0, timeStamp: performance.now() }); // the left button goes down too soon, with another button held: no pointerdown comes
  await wait(420);
  b.handlers.click(at(120)); await wait(5);                    // …and comes up late
  assert.equal(r.connects(), 0, 'a press seen only as a mousedown was timed by when it came up');
  r.door.destroy();
  const k = rig({ opts: { armMs: 300 }, prep: placed({ y: 0 }) });
  await wait(360); k.press(/^Connect a wallet$/); await wait(700);
  const c = named(k, /^1AM/);
  c.handlers.click({ detail: 0 }); await wait(40);             // chooses
  c.handlers.pointerdown({ timeStamp: performance.now() });    // the mouse goes down too soon and is held…
  await wait(420);
  c.handlers.click({ detail: 0 }); await wait(5);              // …and a key coming up clicks the button the mouse is holding
  assert.equal(k.connects(), 0, 'a key’s click was not timed by the mouse press still down on the button');
  k.door.destroy();
});
await t('review 12: a press that went down on a button and never became a click is dropped a second after it comes up; a key’s time is not kept for a later click', async () => {
  const h = heard();
  const r = rig({ opts: { armMs: 300 }, prep: h.prep });
  await wait(360); r.press(/^Connect a wallet$/); await wait(400);
  const b = named(r, /^1AM/);
  b.handlers.pointerdown({ timeStamp: performance.now() });    // pressed, dragged off, let go elsewhere: no click
  h.on.get('pointerup')({ type: 'pointerup' });
  await wait(1150);
  b.handlers.keydown({ key: 'Enter', type: 'keydown', timeStamp: performance.now() }); b.handlers.click({ detail: 0 }); await wait(360); // chooses, by keyboard
  assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  b.handlers.click({ detail: 0 }); await wait(5);              // a script or assistive click, with no key going down: timed by itself
  assert.equal(pretend.state['1am'].connects, 1, 'an old pointer press, or the first press’s key, was still standing for this one');
  r.door.destroy();
});
await t('review 12: what the door looks at counts only once it has been drawn: a button moved on a page that draws nothing is not pressed where it will be', async () => {
  const frames = []; const keepRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (f) => { frames.push(f); return frames.length; };
  const paint = async () => { for (const f of frames.splice(0)) f(); await wait(5); };
  try {
    const env = { y: 0 };
    const r = rig({ opts: { armMs: 60 }, prep: placed(env) });
    await paint(); await wait(120); await paint(); await wait(150);   // drawn, looked at, that look drawn too, and time to stand still
    named(r, /^Connect a wallet$/).handlers.click(at(120)); await paint(); await wait(120); await paint(); await wait(150);
    assert.equal(r.door.state.face, 'picking');
    env.y = 48; await wait(250);                       // the list is laid out a row lower; the door has looked, but no frame has been drawn
    named(r, /^1AM/).handlers.click(at(168)); await wait(5);
    nothing(r, 'a press where the button is laid out but not yet drawn');
    await paint(); await wait(150);                    // drawn, and stood still since
    named(r, /^1AM/).handlers.click(at(168)); await wait(5);
    assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
    r.door.destroy();
  } finally { if (keepRaf) globalThis.requestAnimationFrame = keepRaf; else delete globalThis.requestAnimationFrame; }
});
await t('review 12: a frozen page is not taken for one whose frames never come: the buttons stay held until it has time to draw', async () => {
  const keepRaf = globalThis.requestAnimationFrame; globalThis.requestAnimationFrame = () => 0;
  try {
    const n = rig({ opts: { armMs: 60 } });
    for (let i = 0; i < 9; i += 1) { stall(110); await wait(1); }   // a second of long tasks back to back: nothing can have been drawn
    n.press(/^Connect a wallet$/);
    assert.equal(n.door.state.face, 'idle', 'a frozen page was taken for painted');
    await wait(700);                                   // the page is free again, and still no frame comes: that is "never"
    n.press(/^Connect a wallet$/);
    assert.equal(n.door.state.face, 'picking');
    n.door.destroy();
  } finally { if (keepRaf) globalThis.requestAnimationFrame = keepRaf; else delete globalThis.requestAnimationFrame; }
});
await t('review 12: the place rule looks back the whole hold, not half of it; a too-soon second press counts towards a burst', async () => {
  const env = { y: 0 };
  const r = rig({ opts: { armMs: 300 }, prep: placed(env) });
  await wait(360); named(r, /^Connect a wallet$/).handlers.click(at(120)); await wait(800);
  env.y = 48; await wait(200);                         // moved 200 ms ago: more than half the hold, less than all of it
  named(r, /^1AM/).handlers.click(at(168)); await wait(5);
  nothing(r, 'a press 200 ms after a move, against a 300 ms hold');
  r.door.destroy();
  const b = rig({ opts: { armMs: 300 } });
  await wait(360); b.press(/^Connect a wallet$/); await wait(700);
  const one = named(b, /^1AM/);
  one.handlers.click({ detail: 1 }); await wait(100);  // chooses
  one.handlers.click({ detail: 1 }); await wait(60);   // too soon
  assert.equal(b.door.el.dataset.held, undefined);
  one.handlers.click({ detail: 2 }); await wait(5);    // and the tail of a double click right behind it: a burst, so the buttons are held again
  assert.equal(b.door.el.dataset.held, '1', 'a too-soon second press was not counted towards a burst');
  b.door.destroy();
});

// ================= from the thirteenth outside review =================
const picker = async (over = {}) => { // a door with the picker open and settled; armMs 300
  const h = heard();
  const r = rig({ opts: { armMs: 300, ...over.opts }, prep: (d) => { h.prep(d); over.prep?.(d); } });
  await wait(360); r.press(/^Connect a wallet$/); await wait(over.settle ?? 400);
  return { h, r, b: named(r, /^1AM/) };
};
const key = (k, more = {}) => ({ type: 'keydown', key: k === 'Space' ? ' ' : k, code: k, timeStamp: performance.now(), ...more });
const keyUp = (k) => ({ type: 'keyup', key: k === 'Space' ? ' ' : k, code: k, timeStamp: performance.now() });
const mouse = (more = {}) => ({ pointerId: 1, pointerType: 'mouse', button: 0, timeStamp: performance.now(), ...more });
const mouseClick = (more = {}) => ({ detail: 1, clientX: 50, clientY: 120, pointerId: 1, pointerType: 'mouse', timeStamp: performance.now(), ...more });
await t('review 13: a press that went down too soon is still the press that is down when another key or pointer comes up', async () => {
  for (const [what, first, other] of [
    ['Enter chooses, Space goes down, Enter comes up', 'Enter', keyUp('Enter')],
    ['a click chooses, Space goes down, Shift is tapped', null, keyUp('ShiftLeft')],
  ]) {
    const { h, r, b } = await picker();
    if (first) b.handlers.keydown(key(first));
    b.handlers.click({ detail: 0 }); await wait(60);            // chooses
    b.handlers.keydown(key('Space'));                           // Space goes down too soon, and is held
    h.on.get('keyup')(other);                                   // some other key comes up
    await wait(1150);
    h.on.get('keyup')(keyUp('Space')); b.handlers.click({ detail: 0 }); await wait(5); // Space comes up at last: its click
    assert.equal(r.connects(), 0, what);
    await wait(340);
    b.handlers.keydown(key('Enter')); await b.handlers.click({ detail: 0 }); await wait(5); // a fresh press after the pause
    assert.equal(pretend.state['1am'].connects, 1, `${what}: a fresh press after the pause`);
    r.door.destroy();
  }
  const { h, r, b } = await picker();
  b.handlers.click({ detail: 0 }); await wait(60);              // chooses
  b.handlers.pointerdown({ type: 'pointerdown', ...mouse() });  // the mouse goes down too soon, and is held
  h.on.get('pointerup')({ type: 'pointerup', pointerId: 7, pointerType: 'touch' }); // a finger comes up somewhere else
  await wait(1150);
  b.handlers.click(mouseClick()); await wait(5);                // the mouse comes up
  assert.equal(r.connects(), 0, 'the mouse’s press was forgotten when a finger came up');
  r.door.destroy();
  const md = await picker();
  md.b.handlers.click({ detail: 0 }); await wait(60);           // chooses
  md.b.handlers.mousedown({ type: 'mousedown', button: 0, timeStamp: performance.now() }); // the left button goes down too soon (seen as a mousedown only), and is held
  md.h.on.get('pointerup')({ type: 'pointerup', pointerId: 7, pointerType: 'touch' }); // a finger comes up somewhere else
  await wait(1150);
  md.b.handlers.click(mouseClick()); await wait(5);             // the mouse comes up
  assert.equal(md.r.connects(), 0, 'the left button’s press was forgotten when a finger came up');
  md.r.door.destroy();
  const w = await picker();
  w.b.handlers.click({ detail: 0 }); await wait(60);            // chooses
  w.b.handlers.pointerdown({ type: 'pointerdown', ...mouse() }); // the mouse goes down too soon, and is held…
  await wait(400);
  w.b.handlers.keydown(key('Space'));                           // …a key goes down on the button much later…
  await wait(20);
  w.b.handlers.click(mouseClick()); await wait(5);              // …and the mouse comes up
  assert.equal(w.r.connects(), 0, 'a key going down moved the time the mouse went down');
  w.r.door.destroy();
  // one press's click ends that press only: another key, pointer or mouse button still down on the button stays down
  const finger = { pointerId: 5, pointerType: 'touch' };
  for (const [what, held, between, late] of [
    ['Space held, Enter pressed', (x) => x.keydown(key('Space')), (x) => { x.keydown(key('Enter')); x.click({ detail: 0 }); }, (x, h) => { h.on.get('keyup')(keyUp('Space')); x.click({ detail: 0 }); }],
    ['the mouse held, a finger taps', (x) => x.pointerdown({ type: 'pointerdown', ...mouse() }), (x) => { x.pointerdown({ type: 'pointerdown', ...finger, timeStamp: performance.now() }); x.click(mouseClick(finger)); }, (x) => x.click(mouseClick())],
    ['the left button held (seen as a mousedown only), a finger taps', (x) => x.mousedown({ type: 'mousedown', button: 0, timeStamp: performance.now() }), (x) => { x.pointerdown({ type: 'pointerdown', ...finger, timeStamp: performance.now() }); x.mousedown({ type: 'mousedown', button: 0, timeStamp: performance.now() }); x.click(mouseClick(finger)); }, (x) => x.click(mouseClick())],
  ]) {
    const o = await picker();
    o.b.handlers.click({ detail: 0 }); await wait(60);          // chooses
    held(o.b.handlers);                                         // the first press goes down too soon, and is held
    await wait(100);
    between(o.b.handlers); await wait(420);                     // another press on the same button: it does nothing
    late(o.b.handlers, o.h); await wait(5);                     // the first press comes up at last
    assert.equal(o.r.connects(), 0, what);
    o.r.door.destroy();
  }
});
await t('review 13: the press that connects comes armMs after every earlier press heard on the page, however long after “press again”; the window losing focus is such a press', async () => {
  for (const [what, elsewhere] of [
    ['a pointer', (h) => h.on.get('pointerdown')({ type: 'pointerdown', ...mouse() })],
    ['a mouse button', (h) => h.on.get('mousedown')({ type: 'mousedown', ...mouse({ button: 2 }) })],
    ['Enter', (h) => h.on.get('keydown')(key('Enter'))],
    ['the window losing focus', (h) => h.win.get('blur')({ type: 'blur' })],
  ]) {
    const { h, r, b } = await picker();
    b.handlers.click({ detail: 0 }); await wait(450);           // chooses; the wait after “press again” is long over
    elsewhere(h); await wait(60);                               // a press somewhere else on the page
    b.handlers.click({ detail: 0 }); await wait(5);             // and the wallet’s button 60 ms after it
    assert.equal(r.connects(), 0, `${what}, then the button 60 ms later`);
    await wait(340);
    await b.handlers.click({ detail: 0 }); await wait(5);
    assert.equal(pretend.state['1am'].connects, 1, `${what}: a press after the pause`);
    r.door.destroy();
    assert.equal(h.win.has('blur'), false, 'still listening for the window losing focus after destroy()');
  }
});
await t('review 13: a press’s own pointerdown and mousedown, heard on the page, are not earlier presses; a press elsewhere is timed by when it happened', async () => {
  for (const kind of ['mouse', 'touch']) {
    const { h, r, b } = await picker();
    b.handlers.click({ detail: 0 }); await wait(450);           // chooses
    const p = kind === 'mouse' ? mouse({ composedPath: () => [b] }) : { pointerId: 5, pointerType: 'touch', timeStamp: performance.now(), composedPath: () => [b] };
    h.on.get('pointerdown')({ type: 'pointerdown', ...p }); b.handlers.pointerdown({ type: 'pointerdown', ...p });
    if (kind === 'touch') await wait(40);                       // a finger’s mousedown is made up when it comes up
    const m = { type: 'mousedown', button: 0, timeStamp: kind === 'mouse' ? p.timeStamp : performance.now(), composedPath: () => [b] }; // a mouse's two events carry one time
    h.on.get('mousedown')(m); b.handlers.mousedown(m);
    await wait(20);
    await b.handlers.click(mouseClick({ pointerId: p.pointerId, pointerType: kind })); await wait(5);
    assert.equal(pretend.state['1am'].connects, 1, `${kind}: the press’s own events held it back`);
    r.door.destroy();
  }
  for (const ms of [0, 1]) {                                      // a press elsewhere at the very moment the button's press goes down, or a millisecond before, is still another press
    const o = await picker();
    o.b.handlers.click({ detail: 0 }); await wait(450);         // chooses
    const ts = performance.now();
    o.h.on.get('pointerdown')({ type: 'pointerdown', ...mouse({ pointerId: 9, timeStamp: ts - ms }) });
    o.h.on.get('pointerdown')({ type: 'pointerdown', ...mouse({ timeStamp: ts, composedPath: () => [o.b] }) });
    await wait(20);
    o.b.handlers.click(mouseClick()); await wait(5);
    assert.equal(o.r.connects(), 0, `a press elsewhere ${ms} ms before the button’s was taken for the button’s own`);
    o.r.door.destroy();
  }
  const { h, r, b } = await picker();
  b.handlers.click({ detail: 0 }); await wait(500);             // chooses
  h.on.get('pointerdown')({ type: 'pointerdown', ...mouse({ timeStamp: performance.now() - 340 }) }); // a press elsewhere 340 ms ago, that a busy page hears only now
  await wait(20);
  await b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a press elsewhere was timed by when the page got round to it');
  r.door.destroy();
});
await t('review 13: the door listens for presses on their way down, so a page that stops them cannot hide them: a press on a button is timed by when it went down, and a held key’s repeats are swallowed', async () => {
  const first = await picker();
  for (const k of ['pointerdown', 'mousedown', 'keydown', 'pointerup', 'pointercancel', 'keyup']) assert.equal(first.h.caps.get(k), true, `${k} is not heard on its way down`);
  let stopped = 0;
  first.h.on.get('keydown')(key('Enter', { repeat: true, preventDefault: () => { stopped += 1; }, composedPath: () => [first.b] }));
  assert.equal(stopped, 1, 'a held key’s repeat on a door button was let through');
  first.h.on.get('keydown')(key('Enter', { repeat: true, preventDefault: () => { stopped += 1; }, composedPath: () => [first.r.d.body] }));
  assert.equal(stopped, 1, 'the door swallowed a key repeat that was not on its buttons');
  first.r.door.destroy();
  for (const [kind, ev, click] of [['keydown', () => key('Space'), () => ({ detail: 0 })], ['pointerdown', () => mouse(), () => mouseClick()], ['mousedown', () => mouse(), () => mouseClick()]]) {
    const { h, r, b } = await picker();
    b.handlers.click({ detail: 0 }); await wait(60);            // chooses
    h.on.get(kind)({ ...ev(), type: kind, composedPath: () => [b] }); // the press goes down too soon; the page stops it before the button hears it
    await wait(420);
    b.handlers.click(click()); await wait(5);                   // and comes up late
    assert.equal(r.connects(), 0, `${kind}: a press the page hid from the button was timed by when it came up`);
    r.door.destroy();
  }
});
await t('review 13: a wallet’s button does not stick on “press again”: a right button going down is not a press still down, and a key held when the window lost focus is let go a second later (not at once)', async () => {
  const a = await picker();
  a.b.handlers.pointerdown({ type: 'pointerdown', ...mouse({ button: 2 }) }); // the right button goes down on the row; a menu opens and the page never hears it come up
  await wait(100);
  a.b.handlers.click({ detail: 0 }); await wait(400);           // chooses
  await a.b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a right button that went down stood for every later press');
  a.r.door.destroy();
  const k = await picker();
  k.b.handlers.keydown(key('Space'));                           // Space goes down on the row…
  k.h.win.get('blur')({ type: 'blur' });                        // …the window loses focus, and the key comes up where the page can’t hear it
  await wait(1150);
  k.b.handlers.click({ detail: 0 }); await wait(400);           // chooses
  await k.b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a key whose release was never heard stood for every later press');
  k.r.door.destroy();
  const km = await picker();                                   // the same, and the later presses are the mouse’s: a click of its own never ends a key’s press
  km.b.handlers.keydown(key('Space'));
  km.h.win.get('blur')({ type: 'blur' });
  await wait(1150);
  km.b.handlers.pointerdown({ type: 'pointerdown', ...mouse() }); km.b.handlers.click(mouseClick()); await wait(400); // chooses
  km.b.handlers.pointerdown({ type: 'pointerdown', ...mouse() }); await km.b.handlers.click(mouseClick()); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a key whose release was never heard stood for every later press of the mouse');
  km.r.door.destroy();
  const s = await picker();
  s.b.handlers.click({ detail: 0 }); await wait(60);            // chooses
  s.b.handlers.keydown(key('Space'));                           // Space goes down too soon, and is held…
  s.h.win.get('blur')({ type: 'blur' });                        // …across the window losing focus and getting it back
  await wait(500);
  s.h.on.get('keyup')(keyUp('Space')); s.b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(s.r.connects(), 0, 'a held key was forgotten the moment the window lost focus');
  s.r.door.destroy();
});
await t('review 13: after a finger’s tap, a key or a screen reader’s press is not timed by the mousedown the browser made up for the tap', async () => {
  const { h, r, b } = await picker();
  const f = { pointerId: 5, pointerType: 'touch', timeStamp: performance.now() };
  b.handlers.pointerdown({ type: 'pointerdown', ...f }); await wait(40);
  b.handlers.mousedown({ type: 'mousedown', button: 0, timeStamp: performance.now() }); // made up by the browser as the finger comes up
  b.handlers.click(mouseClick({ pointerId: 5, pointerType: 'touch' })); await wait(400); // the tap chooses
  assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  await b.handlers.click({ detail: 0 }); await wait(5);         // a screen reader’s press: no pointer, no key
  assert.equal(pretend.state['1am'].connects, 1, 'the tap’s made-up mousedown stood for a later press');
  r.door.destroy(); h.on.clear();
});
await t('review 13: more presses than the door keeps, since the press went down: it does not connect', async () => {
  const { h, r, b } = await picker();
  b.handlers.click({ detail: 0 }); await wait(450);             // chooses
  h.on.get('pointerdown')({ type: 'pointerdown', ...mouse({ pointerId: 9 }) }); // a press elsewhere…
  await wait(40);
  b.handlers.pointerdown({ type: 'pointerdown', ...mouse() });  // …the button 40 ms later, held…
  await wait(10);
  for (let i = 0; i < 70; i += 1) h.on.get('pointerdown')({ type: 'pointerdown', ...mouse({ pointerId: 9 }) }); // …and a flood of presses while it is held
  b.handlers.click(mouseClick()); await wait(5);
  assert.equal(r.connects(), 0, 'a flood of presses pushed the earlier press out of mind');
  await wait(340);
  await b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a fresh press after the pause');
  r.door.destroy();
});
await t('review 13: a newer press is not dropped with an older one; a mousedown during the hold is a press from the hold; a right button’s mousedown is not the left’s', async () => {
  const n = await picker();
  n.b.handlers.pointerdown({ type: 'pointerdown', ...mouse() }); // pressed, dragged off…
  n.h.on.get('pointerup')({ type: 'pointerup', pointerId: 1, pointerType: 'mouse' }); // …and let go elsewhere: dropped in a second
  await wait(700);
  n.b.handlers.keydown(key('Enter')); n.b.handlers.click({ detail: 0 }); await wait(40); // Enter chooses
  n.b.handlers.pointerdown({ type: 'pointerdown', ...mouse() }); // the mouse goes down again, too soon, and is held past that second
  await wait(420);
  n.b.handlers.click(mouseClick()); await wait(5);
  assert.equal(n.r.connects(), 0, 'the newer press was dropped along with the older one');
  n.r.door.destroy();
  const q = await picker();
  q.b.handlers.keydown(key('Space'));                           // Space goes down on the row, and comes up somewhere else…
  q.h.on.get('keyup')(keyUp('Space'));                          // …dropped in a second
  await wait(700);
  q.b.handlers.click(mouseClick()); await wait(40);             // the mouse chooses
  q.b.handlers.keydown(key('Space'));                           // Space goes down again, too soon, and is held past that second
  await wait(420);
  q.h.on.get('keyup')(keyUp('Space')); q.b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(q.r.connects(), 0, 'the newer key press was dropped along with the older one');
  q.r.door.destroy();
  const h = heard();
  const r = rig({ opts: { armMs: 300 }, prep: h.prep });
  await wait(360); r.press(/^Connect a wallet$/); await wait(30); // the picker has only just been drawn: presses are held
  const b = named(r, /^1AM/);
  b.handlers.mousedown({ type: 'mousedown', button: 0, timeStamp: performance.now() }); // the left button goes down during the hold (another was held: no pointerdown)
  await wait(500);
  b.handlers.click(mouseClick()); await wait(5);                // and comes up after it
  nothing(r, 'a press that went down during the hold, seen only as a mousedown');
  await wait(60); b.handlers.click({ detail: 0 }); await wait(40); // a fresh press chooses
  assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
  b.handlers.mousedown({ type: 'mousedown', button: 2, timeStamp: performance.now() }); // the right button, too soon
  await wait(420);
  await b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a right button’s mousedown was taken for the left one’s');
  r.door.destroy();
});
await t('review 13: a mouse press’s place is judged from when the mouse went down, not from a key held since before the button moved', async () => {
  const env = { y: 0 };
  const { r, b } = await picker({ prep: placed(env), settle: 800 });
  b.handlers.keydown(key('Space'));                             // Space goes down on the row, and is held
  await wait(100); env.y = 48; await wait(600);                 // the list moves a row down, and has stood there longer than the hold
  b.handlers.click(mouseClick({ clientY: 168 })); await wait(5); // a mouse press where the button now is
  assert.deepEqual(chosenOf(r), ['com.midnight.1am'], 'the place of a mouse press was judged from when a key went down');
  r.door.destroy();
});
await t('review 13: a button just uncovered counts only once that has been drawn; a hidden tab is not taken for painted', async () => {
  const frames = []; const keepRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (f) => { frames.push(f); return frames.length; };
  const paint = async () => { for (const f of frames.splice(0)) f(); await wait(5); };
  try {
    const env = { y: 0, cover: {} };
    const r = rig({ opts: { armMs: 60 }, prep: placed(env) });
    await paint(); await wait(120); await paint(); await wait(150);
    named(r, /^Connect a wallet$/).handlers.click(at(120)); await paint(); await wait(120); await paint(); await wait(150);
    assert.equal(r.door.state.face, 'picking');
    env.covered = true; await wait(120); await paint(); await wait(120); await paint(); await wait(100); // a curtain over the list, and drawn
    env.covered = false; await wait(250);              // lifted in the page’s layout; no frame has been drawn since
    named(r, /^1AM/).handlers.click(at(120)); await wait(5);
    nothing(r, 'a press on a button uncovered in layout but not yet on the screen');
    await paint(); await wait(150);                    // drawn, and stood uncovered since
    named(r, /^1AM/).handlers.click(at(120)); await wait(5);
    assert.deepEqual(chosenOf(r), ['com.midnight.1am']);
    r.door.destroy();
    globalThis.requestAnimationFrame = () => 0;        // a hidden tab: no frames
    const n = rig({ opts: { armMs: 60 }, prep: (d) => { d.visibilityState = 'hidden'; } });
    await wait(900);
    n.press(/^Connect a wallet$/);
    assert.equal(n.door.state.face, 'idle', 'a hidden tab was taken for painted');
    n.d.visibilityState = 'visible'; await wait(1100); // shown again, and still no frame comes: that is "never"
    n.press(/^Connect a wallet$/);
    assert.equal(n.door.state.face, 'picking');
    n.door.destroy();
  } finally { if (keepRaf) globalThis.requestAnimationFrame = keepRaf; else delete globalThis.requestAnimationFrame; }
});

// ================= from the fourteenth outside review =================
await t('review 14: someone pressing steadily, a little slower than the wait, gets through: an ignored press starts the wait again from when it went down', async () => {
  // armMs 300: presses 390 ms apart, each held 130 ms (600 and 200 at the real 500)
  for (const [what, down, up] of [
    ['mouse', (b, h) => { const e = { type: 'pointerdown', ...mouse() }; h.on.get('pointerdown')(e); b.handlers.pointerdown(e); const m = { type: 'mousedown', ...mouse() }; h.on.get('mousedown')(m); b.handlers.mousedown(m); }, (b, h) => { h.on.get('pointerup')({ type: 'pointerup', ...mouse() }); return b.handlers.click(mouseClick()); }],
    ['finger', (b, h) => { const e = { type: 'pointerdown', pointerId: 5, pointerType: 'touch', timeStamp: performance.now() }; h.on.get('pointerdown')(e); b.handlers.pointerdown(e); }, (b, h) => { h.on.get('pointerup')({ type: 'pointerup', pointerId: 5, pointerType: 'touch', timeStamp: performance.now() }); const m = { type: 'mousedown', button: 0, timeStamp: performance.now() }; h.on.get('mousedown')(m); b.handlers.mousedown(m); return b.handlers.click(mouseClick({ pointerId: 5, pointerType: 'touch' })); }],
    ['Space', (b, h) => { const e = key('Space'); h.on.get('keydown')(e); b.handlers.keydown(e); }, (b, h) => { h.on.get('keyup')(keyUp('Space')); return b.handlers.click({ detail: 0, timeStamp: performance.now() }); }],
  ]) {
    const { h, r, b } = await picker();
    let presses = 0; const t0 = performance.now();
    while (r.connects() === 0 && presses < 4) {
      await wait(Math.max(0, t0 + presses * 390 - performance.now()));
      down(b, h); await wait(130); up(b, h); presses += 1; await wait(5);
    }
    assert.equal(r.connects(), 1, `${what}: ${presses} steady presses, never connected`);
    assert.ok(presses >= 2, `${what}: one press connected`);
    r.door.destroy();
  }
});
await t('review 14: … but quick presses still never connect: not right behind a long press, and not when an old key is still held on the button', async () => {
  const { h, r, b } = await picker();
  const press = (e) => { h.on.get('pointerdown')(e); b.handlers.pointerdown(e); };
  b.handlers.click({ detail: 0 }); await wait(60);               // chooses
  press({ type: 'pointerdown', ...mouse() }); await wait(330);   // a second press, too soon, held for longer than the wait
  b.handlers.click(mouseClick()); await wait(40);                // it comes up: ignored
  press({ type: 'pointerdown', ...mouse() }); b.handlers.click(mouseClick()); await wait(5); // 40 ms behind it: a double click's tail
  assert.equal(r.connects(), 0, 'a press right behind a long one connected');
  r.door.destroy();
  const k = await picker();                                      // clicks with no press the door can hear (a script, a screen reader), while Space is held
  k.b.handlers.keydown(key('Space')); await wait(330);
  k.b.handlers.click(mouseClick()); await wait(30);              // chooses
  for (let i = 0; i < 6; i += 1) { k.b.handlers.click(mouseClick()); await wait(70); }
  assert.equal(k.r.connects(), 0, 'quick clicks connected: the wait ran from an old key');
  k.r.door.destroy();
  const s = await picker();                                      // a run of clicks with no press behind them, 200 ms apart
  for (let i = 0; i < 8; i += 1) { s.b.handlers.click({ detail: 0, timeStamp: performance.now() }); await wait(200); }
  assert.equal(s.r.connects(), 0, 'a run of quick clicks connected');
  s.r.door.destroy();
});
await t('review 14: a finger that went down before a redraw and comes up on the new button leaves nothing behind: the button still works for a finger and a key', async () => {
  for (const type of ['touch', 'pen']) {
    const { h, r, b } = await picker();
    const f = { pointerId: 5, pointerType: type };
    h.on.get('pointerdown')({ type: 'pointerdown', ...f, timeStamp: performance.now() }); await wait(40); // goes down where another button was
    h.on.get('pointerup')({ type: 'pointerup', ...f, timeStamp: performance.now() });
    const m = { type: 'mousedown', button: 0, timeStamp: performance.now() };
    h.on.get('mousedown')(m); b.handlers.mousedown(m);           // the browser makes up a mousedown, on this button
    await wait(400);
    const tap = async () => { const e = { type: 'pointerdown', ...f, timeStamp: performance.now() }; h.on.get('pointerdown')(e); b.handlers.pointerdown(e); await wait(20); h.on.get('pointerup')({ type: 'pointerup', ...f, timeStamp: performance.now() }); await b.handlers.click(mouseClick(f)); await wait(5); };
    await tap(); await wait(400); await tap();
    assert.equal(pretend.state['1am'].connects, 1, `${type}: the row is dead after a redraw under the finger`);
    r.door.destroy();
  }
  const { h, r, b } = await picker();                            // a real mouse press after a tap is still heard
  h.on.get('pointerdown')({ type: 'pointerdown', pointerId: 5, pointerType: 'touch', timeStamp: performance.now() });
  h.on.get('pointerup')({ type: 'pointerup', pointerId: 5, pointerType: 'touch', timeStamp: performance.now() });
  b.handlers.click({ detail: 0 }); await wait(420);              // chooses
  h.on.get('pointerdown')({ type: 'pointerdown', ...mouse({ button: 2 }) }); h.on.get('mousedown')({ type: 'mousedown', ...mouse({ button: 2 }) });
  await wait(60); b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(r.connects(), 0, 'a mouse press after a tap was taken for a made-up one');
  r.door.destroy();
});
await t('review 14: a chosen button never gets a longer text, so it can’t wrap and grow over the button below it', async () => {
  const mem = new Map([['mn_wallet', JSON.stringify({ id: 'com.midnight.1am', name: '1AM' })]]);
  const r = rig({ opts: { armMs: 60, storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) } } });
  await wait(100);
  const b = r.buttons().find((x) => /^Connect 1AM/.test(x.textContent)); const was = b.textContent;
  b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(b.dataset.chosen, '1');
  assert.ok(b.textContent.length <= was.length, `“${was}” became “${b.textContent}”`);
  r.door.destroy();
});
await t('review 14: a pen is a finger, a key let go elsewhere is dropped a second later and not before, and sixty presses later the first is still remembered', async () => {
  const p = await picker();
  const pen = { pointerId: 7, pointerType: 'pen' };
  p.b.handlers.pointerdown({ type: 'pointerdown', ...pen, timeStamp: performance.now() });
  p.b.handlers.mousedown({ type: 'mousedown', button: 0, timeStamp: performance.now() }); await wait(30);
  p.b.handlers.click(mouseClick(pen)); await wait(420);          // chooses
  await p.b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a pen’s made-up mousedown stood for a later press');
  p.r.door.destroy();
  const f = await picker();                                      // 40 presses elsewhere, all after this one went down: it is still timed right
  f.b.handlers.click({ detail: 0 }); await wait(420);            // chooses
  const e = { type: 'pointerdown', ...mouse() }; f.h.on.get('pointerdown')(e); f.b.handlers.pointerdown(e);
  await wait(5);
  for (let i = 0; i < 40; i += 1) f.h.on.get('keydown')(key('Enter'));
  await f.b.handlers.click(mouseClick()); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'presses after it went down pushed an honest press out');
  f.r.door.destroy();
  const u = await picker();
  u.b.handlers.keydown(key('Space')); await wait(20); u.h.on.get('keyup')(keyUp('Space')); // comes up elsewhere: no click
  await wait(1100);
  u.b.handlers.click({ detail: 0 }); await wait(420); await u.b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a key let go elsewhere stood for later presses');
  u.r.door.destroy();
});

await t('review 14: what an ignored press restarts is judged by that press alone; a mouse button after a tap, an event with no time of its own, and a key let go elsewhere', async () => {
  const k = await picker();                                      // an old key on the button, then a quick click nobody else heard
  k.b.handlers.click({ detail: 0 }); await wait(100);            // chooses
  k.b.handlers.keydown(key('Space')); await wait(100);           // Space goes down, and is held
  k.b.handlers.click(mouseClick()); await wait(10);              // a click with no press the door heard: ignored; the wait starts again here
  k.b.handlers.click({ detail: 0 }); await wait(235);            // Space comes up: ignored too
  k.b.handlers.click({ detail: 0 }); await wait(5);              // 245 ms after the quick click, 345 after Space went down
  assert.equal(k.r.connects(), 0, 'the wait ran from the old key, not from the quick click');
  k.r.door.destroy();
  const m = await picker();                                      // a tap, then the mouse: its left button goes down while the right one is held (no pointerdown)
  m.h.on.get('pointerdown')({ type: 'pointerdown', pointerId: 5, pointerType: 'touch', timeStamp: performance.now() });
  m.h.on.get('pointerup')({ type: 'pointerup', pointerId: 5, pointerType: 'touch', timeStamp: performance.now() });
  m.b.handlers.click({ detail: 0 }); await wait(20);             // chooses
  m.h.on.get('pointerdown')({ type: 'pointerdown', ...mouse({ button: 2 }) }); await wait(330);
  m.h.on.get('mousedown')({ type: 'mousedown', ...mouse() }); await wait(50);
  m.b.handlers.click({ detail: 0 }); await wait(5);
  assert.equal(m.r.connects(), 0, 'a real mousedown after a tap was taken for a made-up one');
  m.r.door.destroy();
  const n = await picker();                                      // an event with no time: every place that reads it gets the same one
  n.b.handlers.click({ detail: 0 }); await wait(420);            // chooses
  const e = { type: 'mousedown', button: 0 }; n.h.on.get('mousedown')(e); await wait(3); n.b.handlers.mousedown(e);
  await n.b.handlers.click(mouseClick()); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a press was taken for an earlier press of its own');
  n.r.door.destroy();
  const u = await picker();                                      // Space goes down on the button and comes up elsewhere; the mouse is used from then on
  u.b.handlers.keydown(key('Space')); await wait(20); u.h.on.get('keyup')(keyUp('Space')); await wait(1100);
  u.b.handlers.click(mouseClick()); await wait(420); await u.b.handlers.click(mouseClick()); await wait(5);
  assert.equal(pretend.state['1am'].connects, 1, 'a key let go elsewhere stood for later presses');
  u.r.door.destroy();
});

// ================= carried from the two older skills =================
await t('onConnect: a plain “no”, a locked wallet or a broken one is not a network problem, so nobody is asked about networks', async () => {
  for (const e of [apiErr('Rejected', 'User rejected the connection'), apiErr('InternalError', 'Wallet is locked'), new Error('Extension context invalidated.'), apiErr('InvalidRequest', 'Unknown network: preview')]) {
    const a = await M.onConnect({ here: 'preview', list: BOTH, error: e, wallet: 'W' });
    assert.equal(a.action, 'error', e.message); assert.equal(a.error, e);
  }
  assert.equal((await M.onConnect({ here: 'preview', list: BOTH, error: apiErr('InvalidRequest', 'Network mismatch. Wallet is on preview, requested preview'), wallet: 'W' })).action, 'error'); // “you are on X” while refusing X
  assert.deepEqual(await M.onConnect({ here: 'preview', list: BOTH, error: apiErr('InvalidRequest', 'Network ID mismatch'), wallet: 'W' }), { action: 'unknown' });
});
await t('1AM 6.4.37: its window closed, an earlier request still open, a live session on another network', async () => {
  const x = { wallet: '1AM', walletKind: '1am', here: 'preview' };
  assert.equal(W.explain(apiErr('InternalError', 'Wallet UI disconnected'), x).kind, 'rejected');
  const p = W.explain(apiErr('InternalError', 'Connection request already pending — please wait'), x);
  assert.equal(p.kind, 'pending'); assert.match(p.text, /still waiting for an answer to an earlier request/);
  for (const m of ['Wallet UI disconnected', 'Request timed out']) { // a send that broke off may have gone out: never “Nothing was sent”
    const s = W.explain(apiErr('InternalError', m), { ...x, doing: 'send' });
    assert.equal(s.kind, 'unsure', m); assert.equal(s.retry, false); assert.doesNotMatch(s.text, /Nothing was sent/); assert.match(s.text, /can’t tell whether it was sent/);
  }
  const r = rig(); pretend.flip('1am', 'preprod');
  await pretend.make('1am').connect('preprod');                  // this site already has a session on Preprod
  const api = await pretend.make('1am').connect('preview');      // asked for Preview, 1AM answers for Preprod
  assert.equal((await api.getConnectionStatus()).networkId, 'preprod');
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(60);
  assert.equal(r.d.cookieJar.get('mn_net'), 'preprod'); assert.equal(r.reloads, 1); // the door asks the wallet again after connect, and moves
  r.door.destroy();
});
await t('a connected wallet that is locked (1AM keeps its session, and answers no reads) is said to be locked', async () => {
  const no = async () => { throw apiErr('InternalError', 'Wallet is locked — open 1AM to unlock it'); };
  const c = await M.readWallet({ getConnectionStatus: async () => ({ status: 'connected', networkId: 'preview' }), getUnshieldedBalances: no, getShieldedBalances: no, getDustBalance: no });
  assert.equal(c.locked, true);
  assert.deepEqual(W.walletWarnings(c, null, { wallet: '1AM' }), ['1AM is locked, so this page can’t read it. Unlock 1AM before you send anything.']);
  assert.equal((await M.readWallet(stub().api)).locked, false); // a read that fails for another reason is not “locked”
});
await t('the checklist page and references/wallet-checklist.md say the same, and neither asks for mainnet or a phrase', async () => {
  const { STEPS } = await import('../example/checklist.js');
  const md = fs.readFileSync(path.join(ROOT, 'references/wallet-checklist.md'), 'utf8');
  const rows = STEPS.flatMap(([, x]) => x);
  assert.equal(new Set(rows.map(([id]) => id)).size, rows.length);
  for (const [id, doThis, see] of rows) assert.ok(md.includes(`| ${id} | ${doThis} | ${see} |`), `${id} differs between the page and the text`);
  for (const [id, doThis] of rows) if (id !== 's1') assert.doesNotMatch(doThis, /mainnet|phrase|seed/i, id);
});
const R = await import('../scripts/worker-router.js');
await t('router: no cookie, own cookie or unknown cookie is answered by the front; another network goes to its binding with the same URL', async () => {
  const seen = [];
  const env = { NET_PREVIEW: { fetch: async (q) => { seen.push([q.url, q.method, q.headers.get('x-mn-net-front'), await q.text()]); return new Response('from preview'); } }, NET_MAIN: { fetch: async () => new Response('mainnet!') } };
  const opts = { here: 'preprod', bindings: { preview: 'NET_PREVIEW', mainnet: 'NET_MAIN' }, keep: [/^\/admin(\/|$)/] };
  const req = (u, headers = {}, more = {}) => new Request(`https://example.com${u}`, { headers, ...more });
  const go = (u, headers, more) => R.routeByNetwork(req(u, headers, more), env, opts);
  for (const cookie of [null, 'mn_net=preprod', 'mn_net=<script>', 'mn_net=mainnet', 'mn_net=toString', 'xmn_net=preview']) assert.equal(await go('/', cookie ? { cookie } : {}), null, String(cookie));
  assert.equal(await (await go('/play?x=1', { cookie: 'a=b; mn_net=preview' })).text(), 'from preview');
  assert.equal(await (await go('/api', { cookie: 'mn_net=preview' }, { method: 'POST', body: 'hello' })).text(), 'from preview');
  assert.deepEqual(seen, [['https://example.com/play?x=1', 'GET', 'preprod', ''], ['https://example.com/api', 'POST', 'preprod', 'hello']]);
  assert.equal(await go('/admin/x', { cookie: 'mn_net=preview' }), null);           // kept by the front
  assert.equal(await go('/', { cookie: 'mn_net=preview', 'x-mn-net-front': 'preprod' }), null); // never a loop
  assert.equal(await R.routeByNetwork(req('/', { cookie: 'mn_net=preview' }), {}, opts), null); // no such binding here
});
await t('router: the network the page says it is on beats the cookie two tabs share; one not served here gets 421, never another network’s answer', async () => {
  const env = { NET_PREVIEW: { fetch: async () => new Response('from preview') }, NET_MAIN: { fetch: async () => new Response('mainnet!') } };
  const go = (headers) => R.routeByNetwork(new Request('https://example.com/api', { headers }), env, { here: 'preprod', bindings: { preview: 'NET_PREVIEW', mainnet: 'NET_MAIN' } });
  assert.equal(await go({ cookie: 'mn_net=preview', 'x-mn-net': 'preprod' }), null);  // the tab on Preprod, after the other one moved
  assert.equal(await (await go({ cookie: 'mn_net=preprod', 'x-mn-net': 'preview' })).text(), 'from preview');
  for (const id of ['mainnet', 'undeployed', '__proto__']) assert.equal((await go({ 'x-mn-net': id }))?.status, 421, id);
});
await t('router: ?net= sets the cookie and redirects to the same page on the same site; only for a network served here', async () => {
  const env = { NET_PREVIEW: { fetch: async () => new Response('from preview') }, NET_MAIN: { fetch: async () => new Response('mainnet!') } };
  const go = (u, method = 'GET') => R.routeByNetwork(new Request(u, { method }), env, { here: 'preprod', bindings: { preview: 'NET_PREVIEW', mainnet: 'NET_MAIN' } });
  const a = await go('https://example.com/play?net=Preview&x=1');
  assert.equal(a.status, 302); assert.equal(a.headers.get('location'), 'https://example.com/play?x=1');
  assert.match(a.headers.get('set-cookie'), /^mn_net=preview; Path=\/; Max-Age=\d+; SameSite=Lax; Secure$/); assert.equal(a.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch((await go('http://127.0.0.1:8787/?net=preprod')).headers.get('set-cookie'), /Secure/);
  const evil = await go('https://example.com//evil.example/x?net=preview');
  assert.equal(new URL(evil.headers.get('location'), 'https://example.com/').host, 'example.com', 'a path that starts with // sent the browser to another site');
  for (const u of ['https://example.com/?net=mainnet', 'https://example.com/?net=nope']) assert.equal(await go(u), null, u);
  assert.equal(await go('https://example.com/?net=preview', 'POST'), null);
});

// ================= outside review, 21 December =================
await t('a send that broke off is never called “not sent”, and a retry is never offered; only errors from before the send say so', async () => {
  const x = { wallet: '1AM', walletKind: '1am', here: 'preview', doing: 'send' };
  const maybe = [new TypeError('Failed to fetch'), new Error('Transaction submitted; timed out waiting for finality'), new Error('WebSocket connection closed while watching for tx'), new Error('Transaction failed: status FailFallible'),
    new Error('timed out while the dust spend was waiting'), new Error('Extension context invalidated.'), apiErr('Disconnected', 'Network changed'), new Error('something nobody has seen'), { kind: 'timeout', ms: 1000 }, { kind: 'cancelled' }, new Error('proof accepted, transaction submitted, no answer'), undefined];
  for (const e of maybe) { const s = W.explain(e, x); assert.equal(s.kind, 'unsure', String(e?.message ?? e?.kind)); assert.equal(s.retry, false); assert.doesNotMatch(s.text, /Nothing was sent|then try again|Reload this page/); }
  const before = { rejected: apiErr('Rejected', 'User rejected'), locked: apiErr('InternalError', 'Wallet is locked'), funds: apiErr('InsufficientFunds', 'no'), proof: new Error('Proof server timed out'), dust: new Error('not enough DUST'), unreachable: apiErr('InternalError', 'Wallet is syncing') };
  for (const [kind, e] of Object.entries(before)) assert.equal(W.explain(e, x).kind, kind);
  for (const e of [before.rejected, before.locked, apiErr('InternalError', 'No Midnight wallet available'), apiErr('InternalError', 'The DApp connector functionality may be disabled')]) assert.match(W.explain(e, x).text, /Nothing was sent/);
  for (const m of ["Unexpected error executing scoped transaction 'unlock': Error: Failed to fetch", 'Transaction sent, wallet is syncing', 'Transaction sent. DUST balance could not be refreshed', 'submitTx: connection lost; prover output discarded', 'connection lost; prover output discarded', 'Wallet UI disconnected', 'the vault is locked until block 9', 'Duplicate request — a similar request is already pending', 'Tx is in the mempool; wallet is syncing'])
    assert.equal(W.explain(new Error(m), x).kind, 'unsure', m);
  assert.equal(W.explain(apiErr('Rejected', 'User declined to confirm the transaction'), x).kind, 'rejected'); // the wallet's own code decides before any word
  assert.equal(W.explain(apiErr('Rejected', 'Node rejected the broadcast transaction'), x).kind, 'unsure');
  for (const m of ['Proof generation failed', 'proving failed']) { const s = W.explain(new Error(m), x); assert.equal(s.kind, 'proof', m); assert.equal(s.retry, false); }
  assert.equal(W.explain(apiErr('InsufficientFunds', 'not enough, transaction not submitted'), x).kind, 'funds');
  assert.equal(W.explain(new TypeError('Failed to fetch'), { ...x, doing: 'connect' }).kind, 'unreachable'); // a connect may be tried again
});
await t('a connect ends whatever the wallet hands back: an api or an error that throws when it is looked at', async () => {
  const bomb = (keys) => new Proxy({}, { get(_, k) { if (k === 'then') return undefined; if (!keys || keys.includes(k)) throw new Error('Remote API was shutdown'); return undefined; } });
  const badWords = { code: 'InternalError', reason: { toString() { throw new Error('no words'); } } };
  const cases = [async () => bomb(), async () => { throw badWords; }, async () => { throw bomb(['code']); }, async () => { throw bomb(); }, async () => { throw Object.create(null); }];
  for (const [i, connect] of cases.entries()) {
    const r = await Promise.race([W.connectOnce({ ok: true, name: 'Odd', kind: 'other', initial: { connect } }, { here: 'preview', timeoutMs: 5000 }).done, wait(1500).then(() => 'still waiting')]);
    assert.equal(r.ok, false, `case ${i}: ${r}`); assert.equal(typeof r.text, 'string');
  }
  for (const f of [M.isSessionLost, M.isNetworkRefusal, M.networkOfError, W.explain]) f(bomb()); // none of them throws
});
await t('a wallet that is gone ends the connection on the page: a dead extension (no error code), and a site taken off Lace’s list', async () => {
  for (const [why, text] of [[new Error('Extension context invalidated.'), /extension stopped answering this page.*Reload this page/], [new Error('Remote API of lace was shutdown'), /extension stopped answering/], [apiErr('InvalidRequest', 'Unauthorized request origin'), /no longer lists this page as connected/]]) {
    const r = rig(); pretend.flip('lace', 'preview');
    r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(40);
    assert.equal(r.door.state.connected, true);
    r.door.api.getConfiguration = async () => { throw why; }; r.door.api.getConnectionStatus = async () => { throw why; };
    await r.door.check(); await wait(5);
    assert.equal(r.door.state.face, 'failed'); assert.match(r.door.state.text, text); assert.equal(r.door.api, null);
    const g = await r.door.guard(); assert.equal(g.code, 'Disconnected', 'a wallet that was lost is not a guest'); assert.match(g.text, /no longer connected.*Nothing was sent/);
    assert.equal(!!r.find(/^(Connect lace|Try again)/), !/extension/.test(r.door.state.text)); // only a reload helps a dead extension
    r.door.destroy();
  }
});
await t('one lost message is not the end of a connection; two in a row are', async () => {
  const w = stub(); let bad = 0; const said = [];
  const was = { s: w.api.getConnectionStatus, c: w.api.getConfiguration };
  const lossy = (f) => async () => { if (bad > 0) throw new Error('The message port closed before a response was received.'); return f(); };
  w.api.getConnectionStatus = lossy(was.s); w.api.getConfiguration = lossy(was.c);
  const f = M.follow({ here: 'preview', list: BOTH, getApi: () => w.api, pollMs: 100000, onLost: (e) => said.push(M.isExtensionGone(e)) });
  bad = 2; await f.check(); bad = 0; await f.check(); await wait(1020); // lost once, then a good answer: forgotten
  bad = 9; await f.check(); assert.deepEqual(said, []);
  await f.check(); assert.deepEqual(said, [], 'two checks close together are one piece of bad luck'); bad = 9; await wait(1020);
  await f.check(); assert.deepEqual(said, [true]); f.stop();
  assert.equal(M.isSessionLost(new Error('Indexer proxy was shutdown')), false);
  assert.equal(M.isExtensionGone(new Error('Could not establish connection to the indexer')), false);
  assert.equal(M.isExtensionGone(new Error('Could not establish connection. Receiving end does not exist.')), true);
  let asked = 0; const r = await W.connectOnce({ ok: true, name: 'W', kind: 'other', initial: { connect: async () => { asked += 1; } } }, { here: 'undeployed' }).done;
  assert.equal(r.kind, 'no-network'); assert.equal(asked, 0);
});
await t('a connected Lace that is locked, or a wallet that stops answering, is said so; the line goes when it answers again', async () => {
  const r = rig(); pretend.flip('lace', 'preview');
  r.press(/^Connect a wallet$/); await r.press(/^lace/); await wait(40);
  pretend.lock('lace'); await r.door.check();
  assert.match(r.door.state.text, /lace \(pretend\) is locked, so this page can’t tell which network/);
  const g = await r.door.guard(); assert.equal(g.code, 'Locked'); assert.match(g.text, /is locked\. Unlock it.*Nothing was sent/);
  pretend.unlock('lace'); await r.door.check();
  assert.match(r.door.state.text, /^Connected: lace/); assert.equal((await r.door.guard()).ok, true);
  const quiet = []; const w = stub({}); w.api.getConfiguration = w.api.getConnectionStatus = () => new Promise(() => {});
  const f = M.follow({ here: 'preview', list: BOTH, getApi: () => w.api, askMs: 10, pollMs: 100000, onQuiet: (q) => quiet.push(q.locked), onLost: () => quiet.push('lost') });
  await f.check(); assert.deepEqual(quiet, [false]); f.stop();       // no answer at all: said at once, never acted on
  const odd = []; const o = stub({ throwsStatus: new Error('odd') }); o.api.getConfiguration = async () => { throw new Error('odd'); };
  const f2 = M.follow({ here: 'preview', list: BOTH, getApi: () => o.api, askMs: 10, pollMs: 100000, onQuiet: () => odd.push('q') });
  await f2.check(); assert.deepEqual(odd, []); await f2.check(); assert.deepEqual(odd, ['q']); f2.stop(); // one odd answer is nothing; two in a row are said
  r.door.destroy();
});
await t('a warning goes when it stops being true: a 1AM that is unlocked, DUST that arrives; and the page is told', async () => {
  const told = []; const r = rig({ opts: { rereadMs: 0, onContents: (c) => told.push(c.contentsText) } });
  pretend.lock('1am');
  r.press(/^Connect a wallet$/); await r.press(/^1AM/); await wait(40);
  assert.match(r.door.state.warnings.join(' '), /is locked/);
  await r.door.check(); await wait(20); assert.equal(told.length, 0, 'nothing changed, so nobody is told');
  pretend.unlock('1am'); await r.door.check(); await wait(20);
  assert.deepEqual(r.door.state.warnings, []); assert.equal(told.length, 1); assert.match(told[0], /holds 20 tNIGHT/);
  let reads = 0; const api = r.door.api; const was = api.getDustBalance; api.getDustBalance = async () => { reads += 1; return was(); };
  await r.door.check(); await wait(20); assert.equal(reads, 0, 'with no warning up the balances are left alone');
  r.door.destroy();
  const s = rig(); pretend.lock('1am'); s.press(/^Connect a wallet$/); await s.press(/^1AM/); await wait(40);
  let n = 0; s.door.api.getDustBalance = async () => { n += 1; throw new Error('x'); };
  await s.door.check(); await wait(10); assert.equal(n, 0, 'read again sooner than rereadMs'); pretend.unlock('1am'); s.door.destroy();
});
await t('the picker shows the id of a wallet it doesn’t know and of two with one name; hidden and turning characters are dropped', async () => {
  const fake = { ...pretend.make('other'), rdns: 'com.evil.wallet', name: '1\u202eAM (pre\u200btend)' };
  assert.equal(M.listWallets({ x: fake })[0].name, '1 AM (pre tend)');
  const r = rig({ map: { a: { ...fake, name: '1am (PRETEND)' }, '1am': pretend.make('1am') } });
  r.press(/^Connect a wallet$/);
  assert.ok(r.find(/com\.evil\.wallet/)); assert.ok(r.find(/com\.midnight\.1am/));
  r.door.destroy();
  const one = rig({ map: { a: { ...fake, name: 'My Wallet' }, '1am': pretend.make('1am') } });
  one.press(/^Connect a wallet$/); assert.ok(one.find(/com\.evil\.wallet/)); assert.equal(one.find(/com\.midnight\.1am/), undefined);
  one.door.destroy();
  assert.doesNotMatch(W.explain(new Error('a\u202eb'), { wallet: 'W' }).text, /\u202e/);
});
await t('only Preview and Preprod can be on a list', () => {
  assert.deepEqual(M.listed({ play: ['undeployed', 'stagenet', 'preview', 'mainnet'], read: ['qanet', 'preprod'] }), ['preview', 'preprod']);
  assert.throws(() => M.startNetwork({ list: { play: ['undeployed'] }, search: '', saved: null }));
});
await t('router: a kept path keeps its own ?net=, so does a page’s own call; a forwarded request for another network is refused; answers are marked per network', async () => {
  const env = { NET_PREVIEW: { fetch: async () => new Response('from preview', { headers: { vary: 'Accept', 'cache-control': 'public, max-age=600' } }) } };
  const go = (u, headers = {}) => R.routeByNetwork(new Request(`https://example.com${u}`, { headers }), env, { here: 'preprod', bindings: { preview: 'NET_PREVIEW' }, keep: [/^\/admin(\/|$)/] });
  assert.equal(await go('/admin?net=preview'), null);
  assert.equal(await go('/api?net=preview', { 'x-mn-net': 'preprod' }), null);
  assert.equal((await go('/api', { 'x-mn-net': 'preview', 'x-mn-net-front': 'x' })).status, 421);
  const a = await go('/config.json', { cookie: 'mn_net=preview' });
  assert.equal(a.headers.get('vary'), 'Accept, Cookie, x-mn-net'); assert.equal(a.headers.get('cache-control'), 'private, no-cache'); assert.equal(await a.text(), 'from preview');
  const keep = R.perNetwork(new Response('x', { status: 201, headers: { 'cache-control': 'private, max-age=60', vary: 'cookie' } }));
  assert.equal(keep.status, 201); assert.equal(keep.headers.get('cache-control'), 'private, max-age=60'); assert.equal(keep.headers.get('vary'), 'cookie, x-mn-net');
  const sock = { status: 101 }; assert.equal(R.perNetwork(sock), sock);
});

console.log(failed.length ? failed.map((f) => `FAIL ${f}`).join('\n') : '');
console.log(`self-test: ${passed} ok, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
