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
    el.contains = (x) => { for (let n = x; n; n = n.parent) if (n === el) return true; return false; };
    el.focus = () => { d.activeElement = el; };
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
const M = await import('../door/wallet-net.js');
const W = await import('../door/wallet-door.js');
const { NETWORKS } = await import('../door/networks.js');
const LIST = { name: 'Example', default: 'preview', play: ['preview'], read: ['preprod'] };
const BOTH = { name: 'Example', default: 'preview', play: ['preview', 'preprod'], read: [] };
const apiErr = (code, reason = code) => Object.assign(new Error(reason), { type: 'DAppConnectorAPIError', code, reason });

// ---- the pretend wallets: the demo's own file, with a stand-in window ----
globalThis.window = {};
await import('../example/pretend-wallet.js');
const pretend = globalThis.window.__pretend;
delete globalThis.window; // the door must load with no window at all
pretend.blockMs = 0;
const P = pretend.state;
const pick = (kind) => M.listWallets(pretend.midnight).find((w) => w.kind === kind);
const w1am = pick('1am'); const wLace = pick('lace');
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
  const wallets = M.listWallets(pretend.midnight);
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
  assert.equal(g.text, 'Lace is on Preprod, and this page is on Preview. Nothing was sent.');
  pretend.flip('1am', 'preview');
  const a1 = await w1am.initial.connect('preview');
  pretend.flip('1am', 'preprod');
  assert.match((await M.guardSend({ here: 'preview', api: a1, list: LIST, wallet: '1AM' })).text, /^1AM is no longer connected\. Nothing was sent\. Connect again\.$/);
  const silent = { getConnectionStatus: () => Promise.reject(new Error('odd')), getConfiguration: () => Promise.reject(new Error('odd')) };
  assert.match((await M.guardSend({ here: 'preview', api: silent, list: LIST })).text, /didn’t answer, so this page can’t be sure/);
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

// ================= the wallets on the page =================
const ids = (l) => l.map((w) => w.id);
await t('listWallets: one per rdns whatever the key order, one entry per rdns (the usable, then the newest), usable wallets first then A to Z', () => {
  const lace = wLace.initial, one = w1am.initial;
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

// ================= the server side =================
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
// ================= words =================
const { WORDS, SEND_WORDS } = W;
const BANNED = /\b(chips?|dapps?|sessions?|states?|refus\w*|connectors?|midnight network)\b/i; // words that mean nothing to a visitor
const sayAll = (o) => Object.entries(o).map(([k, v]) => [k, typeof v === 'function' ? v('Lace', 'Preprod') : v]);
await t('words: no line says chip, dapp, session, state, refuse or connector, and "lace" is always Lace', async () => {
  const T = await import('../example/tour-words.js');
  const c = (o) => ({ w: 'Lace', lace: true, pretend: false, on: 'Preview', to: 'Preprod', button: 'Connect Lace', back: false, ...T.BUTTONS.lace, ...o });
  const facts = [c(), c({ w: '1AM', lace: false, ...T.BUTTONS['1am'] }), c({ pretend: true, back: true }), { ...c({ w: 'Other', lace: false }), yes: undefined }];
  const flat = (o) => Object.entries(o).flatMap(([k, v]) => (k === 'NOW' ? Object.values(v).flatMap((f) => facts.map((x) => f(x))) : typeof v === 'object' ? flat(v) : typeof v !== 'function' ? [v] : /^\(?c\)? =>/.test(String(v)) ? facts.map((x) => v(x)) : [String(v('Lace', 'Preprod'))])).map((x) => String(x).replaceAll('“Authorized DApps”', '')); // what Lace’s own settings call it
  for (const s of [...sayAll(WORDS).map((x) => x[1]), ...sayAll(SEND_WORDS).map((x) => x[1]), ...flat(T)]) { assert.doesNotMatch(s, BANNED, s); assert.doesNotMatch(s, /\blace\b/, s); assert.doesNotMatch(s, /undefined/, s); }
  const page = fs.readFileSync(path.join(ROOT, 'example/index.html'), 'utf8').replace(/<!--[\s\S]*?-->|<head>[\s\S]*?<\/head>|<[^>]+>/g, ' ');
  assert.doesNotMatch(page, BANNED);
});
await t('words: the door uses every line it lists, and says nothing that is not on the list', () => {
  const src = fs.readFileSync(path.join(ROOT, 'door/wallet-door.js'), 'utf8');
  for (const k of Object.keys(WORDS)) assert.match(src, new RegExp(`\\bT\\.${k}\\b`), `WORDS.${k} is never used`);
  for (const k of Object.keys(SEND_WORDS)) assert.match(src, new RegExp(`\\b(S|SEND_WORDS)\\.${k}\\b`), `SEND_WORDS.${k} is never used`);
  for (const m of src.matchAll(/\bT\.(\w+)/g)) assert.ok(m[1] in WORDS, `T.${m[1]} is not in WORDS`);
});
await t('references/every-line.md names every line, with the words the code has now', () => {
  const md = fs.readFileSync(path.join(ROOT, 'references/every-line.md'), 'utf8');
  const row = (k) => md.split('\n').filter((l) => l.endsWith(`| \`${k}\` |`)).map((l) => l.split(' | ')[0].slice(2));
  const fits = (v, said) => { const parts = (typeof v === 'function' ? v('\u0001', '\u0001') : v).split('\u0001').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); return new RegExp(`^${parts.join('.*')}$`).test(said); };
  for (const [k, v] of [...Object.entries(WORDS), ...Object.entries(SEND_WORDS)]) assert.ok(row(k).some((said) => fits(v, said)), `${k} is missing, or its words changed`);
  const named = [...md.matchAll(/\| `(\w+)` \|$/gm)].map((m) => m[1]); for (const k of named) assert.ok(k in WORDS || k in SEND_WORDS, `${k} is on the page, and not in the code any more`);
});
const sheet = () => { // the run with real wallets: { head, rows: [[number, …cells]] } for each of its tables
  const out = []; for (const l of fs.readFileSync(path.join(ROOT, 'references/wallet-checklist.md'), 'utf8').split('\n')) { if (/^## /.test(l)) out.push({ head: l.slice(3), rows: [] }); else if (/^\| \d+ \|/.test(l)) out.at(-1).rows.push(l.slice(2, -2).split(' | ')); }
  return out.filter((x) => x.rows.length);
};
await t('the run with real wallets: a short tour of 17 steps, one wallet at a time, each step names where you are; the odd cases are optional', () => {
  const [one, lace, more, ...rest] = sheet(); assert.deepEqual([one.head, lace.head, more.head, rest.length], ['1AM', 'Lace', 'Optional: the odd cases', 0]);
  const all = [...one.rows, ...lace.rows, ...more.rows]; all.forEach((r, i) => { assert.equal(r.length, 4, r[0]); assert.equal(r[0], String(i + 1)); assert.doesNotMatch(r.join(' '), /phrase|seed|mainnet/i); assert.doesNotMatch(r.join(' ').replaceAll('"Authorized DApps"', ''), BANNED); }); // that one is what Lace’s own settings call it
  assert.equal(one.rows.length + lace.rows.length, 17);
  for (const r of one.rows) assert.doesNotMatch(r.join(' '), /Lace/, r[0]); for (const r of lace.rows) assert.doesNotMatch(r.join(' '), /1AM/, r[0]);
  for (const r of [...one.rows, ...lace.rows]) { assert.match(r[3], /Preview|Preprod|^Not connected/, `step ${r[0]} says where you are`); if (/switch the network/.test(r[1])) assert.match(r[1], /to (Preview|Preprod)\b/, r[0]); }
  for (const r of all) { assert.doesNotMatch(r.join(' '), /the other network|the same network/i, `line ${r[0]} names the network`); if (/switch/i.test(r[1])) assert.match(r[1], /Preview|Preprod/, r[0]); }
});
await t('words: what people hold on a test network is tNIGHT, everywhere in the skill, and never called unreal', () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const bad = new RegExp(`\\b(${['practice', 'pretend', 'fake', 'play'].join('|')})[ -](money|tokens?|coins?|funds)\\b`, 'i');
  for (const f of walk(ROOT)) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), bad, path.relative(ROOT, f));
  assert.match(WORDS.mainnetSub('1AM', 'Preview and Preprod'), /This page is for tNIGHT, on Preview and Preprod\./);
});
await t('holdsText: what a wallet holds, in a few words; nothing told is null', () => {
  const c = (o) => ({ network: 'preview', night: 5_000_000n, dust: { balance: 4n * 10n ** 14n, cap: 0n }, shielded: 0, failed: [], ...o });
  assert.equal(M.holdsText(c()), '5 tNIGHT and 0.4 DUST');
  assert.equal(M.holdsText(c({ night: 0n, dust: { balance: 0n } })), 'no tNIGHT and no DUST');
  assert.equal(M.holdsText(c({ shielded: 2 })), '5 tNIGHT, 0.4 DUST and 2 kinds of private token');
  assert.equal(M.holdsText(c({ dust: null, failed: ['DUST'] })), '5 tNIGHT');
  assert.equal(M.holdsText({ network: null }), null); assert.equal(M.holdsText(null), null);
});
await t('explain, connecting: every kind of trouble, by code before words; the wallet’s own words only as a clipped quote', () => {
  const x = { wallet: 'Lace', walletKind: 'lace', here: 'preview' };
  const k = (e) => W.explain(e, x).kind;
  for (const [e, kind] of [[{ kind: 'timeout' }, 'timeout'], [{ kind: 'cancelled' }, 'cancelled'], [{ kind: 'old' }, 'old'], [apiErr('InvalidRequest', 'Network ID mismatch'), 'network'], [apiErr('Rejected', 'Access to wallet api denied'), 'rejected'], [apiErr('PermissionRejected', 'no'), 'rejected'],
    [apiErr('InternalError', 'Wallet UI disconnected'), 'rejected'], [apiErr('Rejected', 'Connection was denied — all requests from this origin are blocked'), 'blocked'], [apiErr('Rejected', 'Wallet is locked. Please unlock the wallet first.'), 'locked'], [apiErr('InternalError', 'No Midnight wallet available. Please create or restore a wallet first.'), 'no-account'],
    [apiErr('InternalError', 'Midnight wallet API is not available. The DApp connector functionality may be disabled.'), 'disabled'], [apiErr('InternalError', 'Connection request already pending — please wait'), 'pending'], [new Error('Extension context invalidated.'), 'extension'], [new Error('Could not establish connection. Receiving end does not exist.'), 'extension'],
    [apiErr('InvalidRequest', 'Unknown network: preview'), 'network-unknown'], [apiErr('Disconnected', 'Network changed'), 'lost'], [new TypeError('Failed to fetch'), 'unreachable'], [apiErr('InternalError', 'wallet is still syncing'), 'unreachable'], [undefined, 'other'], [null, 'other'], ['a string', 'other']]) assert.equal(k(e), kind, String(e?.message ?? e?.kind ?? e));
  const odd = W.explain(apiErr('InternalError', `<b>boom</b> ${'z'.repeat(400)}`), x);
  assert.equal(odd.kind, 'other'); assert.ok(odd.text.length < 200); assert.equal(odd.now, 'Lace couldn’t connect.');
  assert.equal(W.explain(new Error('x'), { ...x, words: { other: (w) => `${w}?!` } }).now, 'Lace?!'); // a builder's own words
});
await t('explain, sending: a send that broke off is never called “not sent”, and never offered again; only errors from before it say so', () => {
  const x = { wallet: '1AM', walletKind: '1am', here: 'preview', doing: 'send' };
  for (const e of [new TypeError('Failed to fetch'), new Error('Transaction submitted; timed out waiting for finality'), new Error('Transaction failed: status FailFallible'), new Error('timed out while the dust spend was waiting'), new Error('Extension context invalidated.'), apiErr('Disconnected', 'Network changed'), new Error('something nobody has seen'), { kind: 'timeout' }, { kind: 'cancelled' }, undefined,
    apiErr('InternalError', 'Wallet UI disconnected'), apiErr('Rejected', 'Node rejected the broadcast transaction'), ...["Unexpected error executing scoped transaction 'unlock': Error: Failed to fetch", 'Transaction sent, wallet is syncing', 'Transaction sent. DUST balance could not be refreshed', 'connection lost; prover output discarded', 'the vault is locked until block 9', 'Duplicate request — a similar request is already pending', 'Tx is in the mempool; wallet is syncing'].map((m) => new Error(m))]) {
    const s = W.explain(e, x); assert.equal(s.kind, 'unsure', String(e?.message ?? e?.kind)); assert.equal(s.retry, false); assert.doesNotMatch(s.text, /Nothing was sent|then try again|Try again/);
  }
  for (const [e, kind] of [[apiErr('Rejected', 'User rejected'), 'rejected'], [apiErr('InternalError', 'Wallet is locked'), 'locked'], [apiErr('InsufficientFunds', 'no'), 'funds'], [apiErr('InsufficientFunds', 'not enough, transaction not submitted'), 'funds'], [new Error('Proof server timed out'), 'proof'], [new Error('proving failed'), 'proof'], [new Error('not enough DUST'), 'dust'], [apiErr('InternalError', 'Wallet is syncing'), 'syncing'], [apiErr('InvalidRequest', 'Network ID mismatch'), 'network']]) { const s = W.explain(e, x); assert.equal(s.kind, kind, e.message); assert.match(s.text, /Nothing was sent/); }
});
await t('walletWarnings: no DUST, and a Lace that makes proofs on this computer; nothing for a page that sends nothing', () => {
  const dry = { network: 'preview', night: 5n, dust: { balance: 0n }, failed: [] }; const fine = { ...dry, dust: { balance: 9n } };
  assert.equal(W.walletWarnings(fine, null, { walletKind: '1am' }).length, 0);
  assert.match(W.walletWarnings(dry, null, { wallet: '1AM' })[0], /^1AM has no DUST here yet/);
  assert.equal(W.walletWarnings(dry, { proverServerUri: 'http://localhost:6300' }, { walletKind: 'lace', wallet: 'Lace' }).length, 2);
  assert.equal(W.walletWarnings(fine, { proverServerUri: 'https://prover.example/' }, { walletKind: 'lace' }).length, 0);
  assert.deepEqual(W.walletWarnings(dry, { proverServerUri: 'http://localhost:6300' }, { walletKind: 'lace', sends: false }), []);
});
await t('watchWallets: a wallet that turns up late is noticed, and the watch ends by itself; the choice survives bad storage', async () => {
  const map = {}; const seen = [];
  W.watchWallets((l) => seen.push(l.map((w) => w.id)), { midnight: () => map, forMs: 300, everyMs: 50 });
  await wait(120); map.x = w1am.initial; await wait(130); assert.deepEqual(seen, [['com.midnight.1am']]);
  await wait(250); map.y = wLace.initial; await wait(150); assert.equal(seen.length, 1);
  const s = box(); W.saveChoice({ id: 'com.midnight.1am', name: '1AM', net: 'preprod', initial: { secret: 1 } }, s);
  assert.deepEqual(JSON.parse(s.getItem('mn_wallet')), { id: 'com.midnight.1am', name: '1AM', net: 'preprod' });
  s.setItem('mn_wallet', '{"id":"a","name":"A","net":"mainnet"}'); assert.equal(W.loadChoice(s).net, null); // never remembered as a place to ask for
  s.setItem('mn_wallet', '{not json'); assert.equal(W.loadChoice(s), null); s.setItem('mn_wallet', '{"id":5}'); assert.equal(W.loadChoice(s), null);
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(W.loadChoice(broken), null); W.saveChoice({ id: 'a', name: 'A' }, broken); W.clearChoice(broken);
});

// ================= one connect that always ends =================
await t('connectOnce: asks inside the press; an old wallet is never asked; no answer ends in "timeout"; a late yes is handed over, but not after a stop', async () => {
  pretend.reset();
  const a = W.connectOnce(pick('1am'), { here: 'preview' }); assert.equal(P['1am'].connects, 1); // before any await: still inside the press
  const r = await a.done; assert.equal(r.ok, true); assert.equal(r.networkId, 'preview'); assert.equal(await a.late, null);
  assert.equal((await W.connectOnce({ ...pick('1am'), ok: false }, { here: 'preview' }).done).kind, 'old'); assert.equal(P['1am'].connects, 1);
  pretend.reset(); pretend.flip('lace', 'preview'); pretend.lock('lace');
  const b = W.connectOnce(pick('lace'), { here: 'preview', timeoutMs: 30 }); assert.equal((await b.done).kind, 'timeout'); pretend.unlock('lace'); assert.equal((await b.late).ok, true);
  pretend.lock('lace'); const c = W.connectOnce(pick('lace'), { here: 'preview', timeoutMs: 20 }); await c.done; c.cancel(); pretend.unlock('lace'); assert.equal(await c.late, null);
  pretend.lock('lace'); const e = W.connectOnce(pick('lace'), { here: 'preview', timeoutMs: 5000 }); await wait(5); e.cancel(); assert.equal((await e.done).kind, 'cancelled'); pretend.unlock('lace'); assert.equal(await e.late, null);
});
await t('connectOnce: a wallet on another network, a silent one, junk, or one asked for mainnet is never handed to the page', async () => {
  const mk = (api) => ({ id: 'x', name: 'X', kind: 'other', ok: true, initial: { connect: async () => api } });
  const away = await W.connectOnce(mk(stub({ net: 'preprod' }).api), { here: 'preview' }).done; assert.deepEqual([away.kind, away.walletNet, 'api' in away], ['network', 'preprod', false]);
  const silent = { getConnectionStatus: () => new Promise(() => {}), getConfiguration: () => new Promise(() => {}) };
  assert.equal((await W.connectOnce(mk(silent), { here: 'preview', askMs: 20 }).done).kind, 'no-answer');
  for (const junk of [null, {}]) assert.equal((await W.connectOnce(mk(junk), { here: 'preview' }).done).ok, false);
  assert.equal((await W.connectOnce(mk(stub({ lost: true }).api), { here: 'preview' }).done).kind, 'lost');
  let asked = 0; for (const here of ['mainnet', '', null, 'undeployed']) assert.equal((await W.connectOnce({ ok: true, name: 'W', kind: 'other', initial: { connect: async () => { asked += 1; } } }, { here }).done).kind, 'no-network');
  assert.equal(asked, 0);
});

// ================= the door =================
function box() { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; }
let ss = box();
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: () => ss });
/** A page with the door on it. `heard` is what the page was told, in order. */
function rig({ opts = {}, keep = null, reset = true, midnight = () => pretend.midnight } = {}) {
  if (reset) { pretend.reset(); pretend.auto = true; ss = box(); }
  const d = keep?.d ?? fakeDom(); globalThis.document = d;
  if (keep) for (const c of [...d.body.children]) c.remove();
  const storage = keep?.storage ?? box();
  const r = { d, storage, heard: [], reloads: 0, moves: [] };
  r.door = W.walletDoor(d.body, {
    list: BOTH, here: M.startNetwork({ list: BOTH, search: '', saved: M.chosenNetwork() }), midnight, storage, armMs: 0, lookMs: 100_000, watchMs: 0, holdsMs: 0, sends: false,
    onConnected: (x) => { r.heard.push(`+${x.wallet.name} ${x.networkId}`); r.api = x.api; }, onDisconnected: (x) => r.heard.push(`-${x.reason}`), onHoldings: (x) => r.heard.push(`=${x.text}`), onGuest: () => r.heard.push('guest'),
    onNetwork: ({ from, to }) => { r.moves.push(`${from}>${to}`); }, onStayed: ({ to }) => r.heard.push(`stayed off ${to}`), reload: () => { r.reloads += 1; }, ...opts,
  });
  r.all = () => { const out = []; const walk = (e) => { if (e.tag === 'button') out.push(e); e.children.forEach(walk); }; walk(r.door.el); return out; };
  r.label = (b) => b.children.find((c) => c.className === 'mn-door-label')?.textContent;
  r.labels = () => r.all().map(r.label);
  r.find = (x) => r.all().find((b) => (x instanceof RegExp ? x.test(r.label(b)) : r.label(b) === x));
  r.press = async (x, ms = 15) => { const b = r.find(x); assert.ok(b && !b.disabled, `no button “${x}” among: ${r.labels().join(' | ')}`); b.handlers.click({ detail: 0 }); await wait(ms); };
  r.now = () => r.door.state.now; r.said = () => { const s = r.door.state; return [s.now, s.sub, s.ask].filter(Boolean).join(' '); };
  r.shown = () => r.door.el.textContent;
  r.look = async () => { await r.door.check(); await wait(5); };
  return r;
}
const on = async (kind, net, o) => { const r = rig(o); pretend.flip(kind, net); await r.press(kind === '1am' ? 'Connect 1AM' : 'Connect Lace'); return r; };

await t('on load: nothing is asked, nothing is lit, it says "Not connected.", one button per wallet with its own icon, and a way in without one', async () => {
  const r = rig(); await wait(10);
  assert.equal(r.said(), 'Not connected.'); assert.deepEqual(r.labels(), ['Connect 1AM', 'Connect Lace', 'Continue without a wallet']);
  assert.equal(P['1am'].connects + P.lace.connects, 0); assert.equal(r.door.el.dataset.net, undefined); assert.equal(r.all().filter((b) => b.attrs['aria-pressed'] === 'true').length, 0);
  assert.match(r.find('Connect Lace').children[0].src, /^data:image/); assert.equal(r.door.api, null); assert.deepEqual(r.heard, []);
  r.door.destroy();
});
await t('one press, same network: connected, with the wallet, the network and what it holds; the page is told once', async () => {
  const r = await on('1am', 'preview');
  assert.equal(r.said(), 'Connected to 1AM on Preview. It holds 20 tNIGHT and 1.3 DUST.');
  assert.deepEqual(r.heard, ['+1AM preview', '=20 tNIGHT and 1.3 DUST']); assert.equal(r.door.el.dataset.net, 'preview'); assert.ok(r.door.api);
  assert.equal(P['1am'].windows, 1); assert.equal(P['1am'].empty, 0); await r.look(); assert.equal(r.heard.length, 2, 'nothing changed, so nobody is told');
  r.door.destroy();
});
await t('one press, 1AM on the other network: it reads the wallet and asks "Your 1AM is on Preprod. Use Preprod?"; one window, one more press, done', async () => {
  const r = await on('1am', 'preprod');
  assert.equal(r.said(), 'Your 1AM is on Preprod. It holds 5 tNIGHT and 0.4 DUST. Use Preprod?'); assert.deepEqual(r.labels(), ['Use Preprod', 'Stay on Preview']);
  assert.equal(r.door.api, null, 'not handed out before the person says so'); assert.deepEqual(r.heard, []); assert.equal(P['1am'].windows, 1); assert.ok(P['1am'].session);
  await r.press('Use Preprod');
  assert.match(r.said(), /^Connected to 1AM on Preprod\. It holds 5 tNIGHT/); assert.deepEqual(r.moves, ['preview>preprod']); assert.equal(r.heard[0], '+1AM preprod'); assert.equal(r.d.cookieJar.get('mn_net'), 'preprod'); assert.equal(r.door.here, 'preprod');
  assert.equal(P['1am'].windows, 1, 'no second window'); assert.equal(r.reloads, 0);
  r.door.destroy();
});
await t('one press, Lace on the other network: it won’t say where it is, so the door tries the other one itself; the person never has to know', async () => {
  const r = await on('lace', 'preprod');
  assert.match(r.said(), /^Your Lace is on Preprod\..*Use Preprod\?$/); assert.equal(P.lace.windows, 1); assert.equal(P.lace.asks, 1);
  await r.press('Use Preprod'); assert.match(r.now(), /^Connected to Lace on Preprod\.$/); assert.equal(P.lace.asks, 1); assert.equal(P.lace.strays, 0);
  r.door.destroy();
});
await t('the next visit asks for the network that wallet was on last, so 1AM’s window never opens empty', async () => {
  const a = await on('1am', 'preprod'); await a.press('Stay on Preview'); a.door.destroy(); pretend.drop('1am');
  const before = P['1am'].empty; const r = rig({ keep: a, reset: false });
  assert.equal(r.said(), 'Not connected. You used 1AM here last time.'); assert.deepEqual(r.labels(), ['Connect 1AM', 'Continue without a wallet', 'Use another wallet']);
  await r.press('Connect 1AM'); assert.match(r.now(), /^Your 1AM is on Preprod/); assert.equal(P['1am'].empty, before);
  r.door.disconnect(); await r.press('Use another wallet'); assert.ok(r.find('Connect Lace')); r.door.destroy();
});
await t('"Stay": it says where the wallet is and where the page is, hands out nothing, and does not ask again until the wallet changes', async () => {
  const r = await on('lace', 'preprod'); await r.press('Stay on Preview');
  assert.equal(r.said(), 'Lace is on another network: Preprod. This page stays on Preview.'); assert.equal(r.door.api, null); assert.equal(r.door.el.dataset.net, undefined);
  for (let i = 0; i < 4; i += 1) await r.look();
  assert.equal(r.door.state.face, 'away'); assert.deepEqual(r.heard, []);
  pretend.flip('lace', 'mainnet'); await r.look(); assert.match(r.said(), /^Lace is on another network: Mainnet\. That’s real money/);
  pretend.flip('lace', 'preprod'); await r.look(); assert.match(r.said(), /^You switched Lace to Preprod\..*Use Preprod now\?$/, 'it changed again, so it may ask again');
  assert.equal(P.lace.strays, 0); r.door.destroy();
});
await t('1AM switched while connected (it hangs up and won’t say where it went): noticed at the next look, asked in plain words, and no window opens', async () => {
  const r = await on('1am', 'preprod'); await r.press('Use Preprod'); const asks = P['1am'].asks;
  pretend.flip('1am', 'preview'); await r.look();
  assert.equal(r.said(), 'You switched networks in 1AM. 1AM will ask you again in its own window. It does that after every switch. Use Preview now?'); assert.deepEqual(r.labels(), ['Use Preview', 'Stay on Preprod']); assert.equal(r.door.api, null); assert.equal(r.heard.at(-1), '-switched');
  for (let i = 0; i < 4; i += 1) await r.look();
  assert.equal(P['1am'].asks, asks, 'nothing opened a window');
  await r.press('Use Preview'); assert.match(r.said(), /^Connected to 1AM on Preview\. It holds 20 tNIGHT/); assert.equal(P['1am'].asks, asks + 1, 'one yes, because they pressed'); assert.deepEqual(r.moves, ['preview>preprod', 'preprod>preview']);
  r.door.destroy();
});
await t('1AM switched, and "Stay": it says 1AM is elsewhere, never brings it up again, and one press reads it again', async () => {
  const r = await on('1am', 'preview'); pretend.flip('1am', 'preprod'); await r.look(); const c = P['1am'].connects;
  await r.press('Stay on Preview'); assert.equal(r.said(), 'Not connected. You switched networks in 1AM. This page stays on Preview.');
  for (let i = 0; i < 4; i += 1) await r.look(); assert.equal(P['1am'].connects, c); assert.equal(r.door.state.face, 'idle');
  await r.press('Connect 1AM'); assert.match(r.now(), /^Your 1AM is on Preprod\.$/); r.door.destroy();
});
await t('1AM went somewhere the door didn’t guess (mainnet): pressing finds out, nothing is connected, and Try again works once it is back', async () => {
  const r = await on('1am', 'preview'); pretend.flip('1am', 'mainnet'); await r.look(); assert.match(r.said(), /Use Preprod now\?$/);
  await r.press('Use Preprod'); assert.equal(r.said(), '1AM was on another network: Mainnet. That’s real money. This page is for tNIGHT, on Preview and Preprod. Switch 1AM to one of them. Then press “Try again”.'); assert.equal(r.door.api, null); assert.equal(P['1am'].session, null);
  pretend.flip('1am', 'preview'); await r.press('Try again'); assert.match(r.now(), /^Connected to 1AM on Preview/); r.door.destroy();
});
await t('1AM switched there and straight back between two looks: still connected, nothing said', async () => {
  const r = await on('1am', 'preview'); pretend.flip('1am', 'preprod'); pretend.flip('1am', 'preview'); await r.look(); assert.match(r.now(), /^Connected to 1AM on Preview/); assert.equal(r.heard.length, 2); r.door.destroy();
});
await t('Lace switched while connected: named, asked, and its other account is never read before the person says yes (Lace would open a window)', async () => {
  const r = await on('lace', 'preview'); assert.match(r.now(), /^Connected to Lace on Preview/); const asks = P.lace.asks;
  pretend.flip('lace', 'preprod'); await r.look(); await r.look();
  assert.equal(r.said(), 'You switched Lace to Preprod. Use Preprod now?'); assert.equal(r.door.api, null); assert.equal(r.heard.at(-1), '-switched'); assert.equal(P.lace.strays, 0);
  await r.press('Use Preprod'); assert.match(r.said(), /^Connected to Lace on Preprod\. It holds 2,000 tNIGHT/); assert.equal(P.lace.asks, asks, 'Lace remembers the page: no window at all');
  pretend.flip('lace', 'preview'); await r.look(); await r.press('Stay on Preprod'); pretend.flip('lace', 'preprod'); await r.look(); assert.match(r.now(), /^Connected to Lace on Preprod/, 'back where the page is: ready again, no question'); assert.equal(P.lace.strays, 0);
  r.door.destroy();
});
await t('Lace comes to the page’s network after a detour: asked once, because it lent us the other network’s account', async () => {
  const r = await on('lace', 'preprod'); await r.press('Stay on Preview'); pretend.flip('lace', 'preview'); await r.look();
  assert.equal(r.said(), 'You switched Lace to Preview. Use Preview now?'); assert.deepEqual(r.labels(), ['Use Preview', 'Not now']); assert.equal(P.lace.strays, 0);
  await r.press('Use Preview'); assert.match(r.said(), /^Connected to Lace on Preview\. It holds 5,000/); assert.equal(P.lace.strays, 0); r.door.destroy();
});
await t('locked: Lace says so and the door says so; unlocked, it picks up where it was. Nothing is handed out while it is locked', async () => {
  const r = await on('lace', 'preview'); pretend.lock('lace'); await r.look();
  assert.equal(r.said(), 'Lace is locked. Unlock it and we’ll pick up where you were.'); assert.equal(r.door.api, null); assert.equal(r.heard.at(-1), '-locked'); assert.equal((await r.door.guard()).code, 'Locked');
  pretend.unlock('lace'); await r.look(); assert.match(r.said(), /^Connected to Lace on Preview\. It holds 5,000/); assert.equal(r.heard.at(-1).startsWith('+') || r.heard.at(-1).startsWith('='), true); assert.equal((await r.door.guard()).ok, true);
  pretend.lock('lace'); await r.look(); pretend.flip('lace', 'preprod'); pretend.unlock('lace'); await r.look(); assert.match(r.said(), /^You switched Lace to Preprod/, 'switched while it was locked');
  r.door.destroy();
});
await t('locked 1AM: it answers from memory and stays connected; if it does say it is locked, the door says so until it answers again', async () => {
  const r = await on('1am', 'preview'); pretend.lock('1am'); await r.look(); assert.match(r.now(), /^Connected to 1AM/);
  P['1am'].synced = false; await r.look(); assert.equal(r.door.state.connected, true, 'not asked again by itself'); await r.press('Check what it holds'); assert.equal(r.said(), '1AM is locked. Unlock it and we’ll pick up where you were.'); assert.equal(r.door.api, null);
  await r.look(); assert.equal(r.door.state.face, 'locked'); pretend.unlock('1am'); P['1am'].synced = true; await r.look(); assert.match(r.now(), /^Connected to 1AM on Preview/); r.door.destroy();
});
await t('1AM still catching up: connected, and it says why there is no amount yet', async () => {
  const r = rig(); P['1am'].synced = false; await r.press('Connect 1AM'); assert.equal(r.said(), 'Connected to 1AM on Preview. 1AM is still catching up. What it holds will show here soon.');
  P['1am'].synced = true; await r.look(); assert.match(r.said(), /It holds 20 tNIGHT/); r.door.destroy();
});
await t('the wallet hangs up for another reason: account, a day, taken off its list, a restarted extension: each in its own words', async () => {
  for (const [kind, act, text, again] of [
    ['1am', () => pretend.account('1am'), 'You switched accounts in 1AM. Connect again to use this one.', true], ['1am', () => pretend.expire(), '1AM ended the connection. It does that after a day. Connect again to carry on.', true],
    ['1am', () => pretend.drop('1am'), '1AM ended the connection. Connect again to carry on.', true], ['lace', () => pretend.drop('lace'), 'Lace took this page off its list. Connect again to carry on.', true]]) {
    const r = await on(kind, 'preview'); act(); await r.look(); assert.equal(r.said(), text); assert.equal(r.heard.at(-1), '-ended'); assert.equal((await r.door.guard()).code, 'Disconnected'); assert.equal(!!r.find(/^Connect /), again);
    await r.press(/^Connect /); assert.equal(r.door.state.connected, true, text); r.door.destroy();
  }
  const r = await on('lace', 'preview'); const gone = async () => { throw new Error('Extension context invalidated.'); }; Object.assign(r.api, { getConnectionStatus: gone, getConfiguration: gone }); await r.look();
  assert.equal(r.said(), 'Lace restarted and lost touch with this page. Reload the page, then connect again.'); assert.ok(!r.find(/^Connect Lace/)); r.door.destroy();
});
await t('one lost message is nothing; a wallet that stays silent is said to be silent, and is ready again when it answers', async () => {
  const r = await on('lace', 'preview', { opts: { lookMs: 100_000, askMs: 10 } }); const { getConnectionStatus: a, getConfiguration: b } = r.api; const say = (f) => Object.assign(r.api, { getConnectionStatus: f, getConfiguration: f });
  const later = async () => { r.door.check(); await wait(40); const real = Date.now; const n = real(); Date.now = () => n + 5000 + (later.n = (later.n ?? 0) + 5000); await r.door.check(); Date.now = real; };
  say(async () => { throw new Error('The message port closed before a response was received.'); }); await r.look(); Object.assign(r.api, { getConnectionStatus: a, getConfiguration: b }); await r.look(); assert.equal(r.door.state.connected, true);
  say(() => new Promise(() => {})); await r.look(); assert.equal(r.door.state.connected, true, 'one missed answer'); await r.look(); assert.equal(r.door.state.connected, true, 'two looks close together are one piece of bad luck');
  await later(); assert.equal(r.said(), 'Lace isn’t answering. We’ll keep trying. If this stays, reload the page.'); assert.equal(r.door.api, null);
  Object.assign(r.api, { getConnectionStatus: a, getConfiguration: b }); await r.look(); assert.equal(r.door.state.connected, true);
  say(async () => { throw new Error('The message port closed before a response was received.'); }); await r.look(); await later(); assert.match(r.said(), /restarted and lost touch/); r.door.destroy();
});
await t('no, a closed window, no answer, a hint, stop, a late yes: each says what happened, and nothing is ever left hanging', async () => {
  for (const [m, text] of [['reject', '1AM didn’t get a yes. You said no, or its window was closed. That’s fine: nothing was connected.'], ['closed', '1AM didn’t get a yes. You said no, or its window was closed. That’s fine: nothing was connected.'], ['dead', '1AM restarted and lost touch with this page. Reload the page, then connect again.']]) {
    const r = rig(); pretend.mode('1am', m); await r.press('Connect 1AM'); assert.equal(r.said(), text); assert.equal(r.door.state.face, 'failed'); if (m !== 'dead') { pretend.mode('1am', 'ok'); await r.press('Try again'); assert.equal(r.door.state.connected, true); } r.door.destroy();
  }
  const r = rig({ opts: { hintMs: 30 } }); pretend.mode('1am', 'hang'); await r.press('Connect 1AM'); assert.equal(r.said(), 'Asking 1AM… Answer in 1AM’s own window, not on this page.'); assert.deepEqual(r.labels(), ['Stop asking', 'Continue without a wallet']);
  await wait(40); assert.match(r.said(), /Don’t see a window\? Click 1AM’s icon/); await r.press('Stop asking'); assert.equal(r.said(), 'Not connected. You stopped asking. Nothing was connected.'); r.door.destroy();
  const s = rig({ opts: { timeoutMs: 30 } }); pretend.auto = false; await s.press('Connect 1AM', 50); assert.match(s.said(), /^1AM didn’t answer\. Click 1AM’s icon/); pretend.answer('1am', 'yes'); await wait(15); assert.equal(s.door.state.connected, true, 'they found the window after all'); s.door.destroy();
  const u = rig({ opts: { timeoutMs: 30 } }); pretend.auto = false; await u.press('Connect 1AM', 50); await u.press('Continue without a wallet'); pretend.answer('1am', 'yes'); await wait(15); assert.equal(u.door.state.guest, true, 'they pressed something else since'); assert.equal(u.door.api, null); u.door.destroy(); pretend.auto = true;
});
await t('visitor: right after a no 1AM turns the page away for a few seconds, and the door says so instead of looking dead; "Look again" answers', async () => {
  const r = rig(); pretend.blockMs = 3000; pretend.mode('1am', 'reject'); await r.press('Connect 1AM'); pretend.mode('1am', 'ok'); await r.press('Try again'); assert.equal(r.said(), '1AM waits a few seconds after a no. Count to five, then try again.'); P['1am'].blockedUntil = 0; pretend.blockMs = 0; await r.press('Try again'); assert.equal(r.door.state.connected, true); r.door.destroy();
  const q = rig({ midnight: () => ({}), opts: { watchMs: 20 } }); await wait(40); assert.match(q.said(), /There’s no Midnight wallet/); await q.press('Look again'); assert.match(q.said(), /We looked again\. There’s still no/); q.door.destroy();
});
await t('a guest is let in, is asked nothing, and hears nothing about wallets, whatever the wallets do; they can look at the other network', async () => {
  const r = rig(); await r.press('Continue without a wallet'); assert.equal(r.said(), 'Not connected. You’re using this page without a wallet.'); assert.deepEqual(r.heard, ['guest']);
  const was = r.shown(); pretend.flip('1am', 'preprod'); pretend.lock('lace'); for (let i = 0; i < 3; i += 1) await r.look(); assert.equal(r.shown(), was); assert.equal(P['1am'].connects + P.lace.connects, 0);
  assert.equal(r.all().filter((b) => b.attrs['aria-pressed'] === 'true').length, 0, 'no network is lit for a guest'); assert.match(r.shown(), /You’re looking at Preview\./);
  await r.press('Look at Preprod instead'); assert.deepEqual(r.moves, ['preview>preprod']); assert.match(r.shown(), /You’re looking at Preprod\./); r.door.destroy();
});
await t('the network buttons appear once connected; pressing the other one says how to get there, and changes nothing by itself', async () => {
  const r = await on('1am', 'preview'); const nets = () => r.all().filter((b) => b.className.includes('mn-door-net')).map((b) => `${r.label(b)}:${b.attrs['aria-pressed']}`);
  assert.deepEqual(nets(), ['Preview:true', 'Preprod:false']); await r.press('Preprod'); assert.match(r.said(), /To use Preprod, switch 1AM to Preprod\. This page will notice\.$/); assert.equal(r.door.here, 'preview'); assert.equal(P['1am'].connects, 1); r.door.destroy();
});
await t('without onNetwork the page reloads, and then finishes the connection by itself: once, at once, with no window', async () => {
  const a = await on('1am', 'preprod', { opts: { onNetwork: null } }); await a.press('Use Preprod'); assert.equal(a.reloads, 1); assert.equal(a.door.state.face, 'moving'); assert.equal(a.d.cookieJar.get('mn_net'), 'preprod'); const asks = P['1am'].asks;
  const r = rig({ keep: a, reset: false, opts: { onNetwork: null } }); assert.equal(r.door.here, 'preprod'); await wait(15); assert.match(r.said(), /^Connected to 1AM on Preprod\. It holds 5 tNIGHT/); assert.equal(P['1am'].asks, asks); r.door.destroy();
  const n = P['1am'].connects; const again = rig({ keep: a, reset: false, opts: { onNetwork: null } }); await wait(15); assert.equal(again.door.state.face, 'idle', 'an ordinary reload asks nobody anything'); assert.equal(P['1am'].connects, n); again.door.destroy();
  ss.setItem('mn_wallet.resume', JSON.stringify({ id: 'com.midnight.1am', net: 'preprod', at: Date.now() - 60_000 })); const old = rig({ keep: a, reset: false }); await wait(15); assert.equal(P['1am'].connects, n, 'too old to act on'); old.door.destroy();
  ss.setItem('mn_wallet.resume', JSON.stringify({ id: 'com.midnight.1am', net: 'preview', at: Date.now() })); const other = rig({ keep: a, reset: false }); await wait(15); assert.equal(P['1am'].connects, n, 'the page is not where that press was going'); other.door.destroy();
});
await t('after the reload a wallet may want one more yes: the page says so in one sentence, with one way to stop', async () => {
  const a = await on('lace', 'preprod', { opts: { onNetwork: null } }); P.lace.accounts = 2; await a.press('Use Preprod'); pretend.auto = false; const r = rig({ keep: a, reset: false, opts: { onNetwork: null } }); await wait(15);
  assert.equal(r.said(), 'Finishing with Lace on Preprod… If Lace opens, it wants one more yes.'); assert.ok(r.find('Stop asking')); pretend.answer('lace', 'yes'); await wait(15); assert.match(r.now(), /^Connected to Lace on Preprod/); r.door.destroy(); pretend.auto = true;
});
await t('the wallet that shows up late after that reload is still finished with; on an ordinary load a late wallet only gets its button', async () => {
  const a = await on('1am', 'preprod', { opts: { onNetwork: null } }); await a.press('Use Preprod'); let here = {};
  const r = rig({ keep: a, reset: false, midnight: () => here, opts: { onNetwork: null, watchMs: 2000 } }); await wait(20); assert.equal(r.door.state.face, 'idle'); here = pretend.midnight; await wait(300); assert.match(r.now(), /^Connected to 1AM on Preprod/); r.door.destroy();
  here = {}; const n = P['1am'].connects; const q = rig({ keep: a, reset: false, midnight: () => here, opts: { watchMs: 1500 } }); assert.doesNotMatch(q.shown(), /no Midnight wallet/, 'too early to say so'); await wait(1050); assert.match(q.shown(), /There’s no Midnight wallet in this browser/); here = pretend.midnight; await wait(300); assert.ok(q.find('Connect 1AM')); assert.equal(P['1am'].connects, n); q.door.destroy();
});
await t('leaving waits for the page to finish; it can be called off; a page that can’t or won’t finish stays, and is told', async () => {
  let go; const gate = () => new Promise((ok) => { go = ok; }); const r = await on('1am', 'preprod', { opts: { beforeLeave: gate } }); await r.press('Use Preprod'); assert.equal(r.said(), 'Taking you to Preprod… Finishing what you started first.'); assert.deepEqual(r.moves, []); assert.deepEqual(r.labels(), ['Stay on Preview']);
  await r.press('Stay on Preview'); assert.equal(r.said(), '1AM is on another network: Preprod. This page stays on Preview.'); assert.deepEqual(r.heard, ['stayed off preprod']); go(); await wait(10); assert.deepEqual(r.moves, [], 'a late finish moves nothing');
  await r.press('Use Preprod'); go({ note: 'Your seat stays on Preview.' }); await wait(15); assert.match(r.now(), /^Connected to 1AM on Preprod/); assert.match(r.shown(), /Your seat stays on Preview\./); r.door.destroy();
  for (const [opts, text] of [[{ beforeLeave: async () => { throw new Error('a send is running'); } }, /couldn’t leave Preview yet: a send is running/], [{ beforeLeave: () => new Promise(() => {}), leaveMs: 20 }, /couldn’t leave Preview yet: something you started on Preview hadn’t finished/], [{ onNetwork: async () => { throw new Error('no data'); } }, /couldn’t leave Preview yet: no data/]]) {
    const q = await on('lace', 'preprod', { opts }); await q.press('Use Preprod', 60); assert.match(q.shown(), text); assert.equal(q.door.here, 'preview'); assert.equal(q.door.api, null); assert.equal(q.heard.at(-1), 'stayed off preprod'); assert.ok(q.find('Use Preprod')); q.door.destroy();
  }
});
await t('cookies off: the page can’t keep the change, says so once, and stays; a reload that never came is undone by Stay', async () => {
  const r = rig({ opts: { onNetwork: null } }); pretend.flip('1am', 'preprod'); Object.defineProperty(r.d, 'cookie', { get: () => '', set: () => {} }); await r.press('Connect 1AM'); await r.press('Use Preprod'); assert.match(r.shown(), /Your browser didn’t keep the change, so this page stays on Preview\. Allow cookies/); assert.equal(r.reloads, 0); assert.equal(ss.getItem('mn_wallet.resume'), null); assert.equal(ss.getItem('mn_net.note'), null); r.door.destroy();
  const q = await on('1am', 'preprod', { opts: { onNetwork: null } }); await q.press('Use Preprod'); await q.press('Stay on Preview'); assert.equal(q.d.cookieJar.get('mn_net'), 'preview'); assert.equal(ss.getItem('mn_wallet.resume'), null); q.door.destroy();
});
await t('"Stop using", forget and destroy let go for good: the wallet is asked nothing afterwards', async () => {
  const r = await on('lace', 'preview'); let asked = 0; for (const k of Object.keys(r.api)) { const f = r.api[k]; r.api[k] = (...a) => { asked += 1; return f(...a); }; }
  await r.press('Stop using Lace'); assert.equal(r.said(), 'Not connected. This page stopped using Lace. To take this page off its list too, open Lace.'); assert.equal(r.heard.at(-1), '-player'); await r.look(); assert.equal(asked, 0); r.door.forget(); assert.equal(W.loadChoice(r.storage), null); assert.ok(r.find('Connect 1AM')); r.door.destroy();
  const q = await on('1am', 'preview', { opts: { lookMs: 10 } }); q.door.destroy(); assert.equal(q.heard.at(-1), '-player'); assert.equal(q.door.api, null); assert.equal(q.d.body.children.length, 0); const n = P['1am'].connects; q.door.connect('com.midnight.1am'); q.door.useGuest(); q.door.disconnect(); assert.equal(P['1am'].connects, n);
});
await t('it looks by itself while the page is open, at once when the person comes back, and not while the page is hidden', async () => {
  const r = await on('1am', 'preview', { opts: { lookMs: 20 } }); pretend.flip('1am', 'preprod'); await wait(60); assert.match(r.said(), /^You switched networks in 1AM/); r.door.destroy();
  const hear = {}; const q = rig(); q.door.destroy(); q.d.addEventListener = (k, f) => { (hear[k] ??= []).push(f); }; q.d.removeEventListener = (k, f) => { hear[k] = (hear[k] ?? []).filter((x) => x !== f); }; q.d.defaultView = { addEventListener: q.d.addEventListener, removeEventListener: q.d.removeEventListener };
  const p = rig({ keep: q }); await p.press('Connect 1AM'); p.d.visibilityState = 'hidden'; pretend.flip('1am', 'preprod'); hear.visibilitychange.forEach((f) => f()); await wait(10); assert.equal(p.door.state.connected, true, 'hidden: nobody is asked'); p.d.visibilityState = 'visible'; hear.focus.forEach((f) => f()); await wait(10); assert.match(p.said(), /^You switched networks in 1AM/); p.door.destroy(); assert.equal(Object.values(hear).flat().length, 0);
});
await t('guard: before a send it looks again; a guest, an ended, a switched and a silent wallet are each told no', async () => {
  const r = rig(); assert.equal((await r.door.guard()).code, 'NoWallet'); r.door.destroy(); const q = await on('1am', 'preview'); assert.deepEqual(await q.door.guard(), { ok: true }); pretend.flip('1am', 'preprod'); const g = await q.door.guard(); assert.equal(g.ok, false); assert.match(g.text, /Nothing was sent/); assert.equal(q.door.api, null); q.door.destroy();
  const l = await on('lace', 'preview'); pretend.flip('lace', 'preprod'); assert.equal((await l.door.guard()).code, 'NetworkMoved'); l.door.destroy(); const ro = await on('lace', 'preprod', { opts: { list: LIST } }); await ro.press('Use Preprod'); assert.equal((await ro.door.guard()).code, 'ReadOnly'); ro.door.destroy();
});
await t('wallets it doesn’t know show their id; an old one is off with the reason; names are text, never HTML; a page error is shown, not lost', async () => {
  const mk = (name, rdns, apiVersion = '4.0.0') => ({ name, rdns, apiVersion, connect: async () => stub().api }); const m = { a: mk('<b>1AM</b>\u202e', 'evil.example'), b: mk('Old', 'old.example', '3.0.0'), c: w1am.initial, d: mk('1am', 'fake.example') };
  const r = rig({ midnight: () => m }); assert.match(r.find(/<b>1AM/).textContent, /evil\.example/); assert.doesNotMatch(r.shown(), /\u202e/); assert.match(r.find('Connect Old').textContent, /needs an update/); assert.equal(r.find('Connect Old').disabled, true); assert.match(r.find('Connect 1am').textContent, /fake\.example/); assert.match(r.find('Connect 1AM').textContent, /com\.midnight\.1am/, 'the real one shows its id too, so they can be told apart'); r.door.destroy();
  for (const f of ['door/wallet-door.js', 'door/wallet-net.js', 'door/press-guard.js', 'door/door-words.js', 'door/networks.js', 'example/app.js', 'example/tour.js', 'example/tour-words.js', 'example/pretend-hand.js', 'example/pretend-wallet.js', 'example/sends.js']) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, f);
  const q = rig({ opts: { onConnected: async () => { throw new Error('page bug'); } } }); await q.press('Connect 1AM'); assert.match(q.shown(), /This page had a problem after connecting: page bug/); assert.equal(q.door.state.connected, true); q.door.destroy();
  assert.throws(() => W.walletDoor(fakeDom().body, { list: BOTH, here: 'mainnet' }), /startNetwork/);
});
await t('the page’s own words win; the look can be switched; mainnet can’t be put on the list by any spelling', async () => {
  const r = rig({ opts: { words: { notConnected: 'Hello.' }, look: 'bare' } }); assert.equal(r.now(), 'Hello.'); assert.equal(r.door.el.dataset.look, 'bare'); r.door.look = 'glass'; assert.equal(r.door.el.dataset.look, 'glass'); r.door.destroy();
  assert.deepEqual(M.listed({ play: ['Mainnet ', 'preview'], read: ['MAINNET', 'undeployed'] }), ['preview']);
});
await t('1000 random things in a row: windows only after a press, never one from a read, the page always told in pairs, and the words always true', async () => {
  let seed = 20261222; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 9) % n; };
  const r = rig(); const kinds = ['1am', 'lace']; let asks = 0; let calls = 0; const count = () => P['1am'].asks + P.lace.asks; const connects = () => P['1am'].connects + P.lace.connects; const seen = new Set();
  for (let i = 0; i < 1000; i += 1) {
    const k = kinds[rnd(2)]; const what = rnd(9); asks = count(); calls = connects(); const was = r.door.state.face; let pressed = false;
    if (what <= 1) pretend.flip(k, ['preview', 'preprod', 'preprod', 'preview', 'mainnet'][rnd(5)]); else if (what === 2) { if (P[k].locked) pretend.unlock(k); else pretend.lock(k); } else if (what === 3 && rnd(4) === 0) { if (k === '1am') [() => pretend.account(k), () => pretend.expire(), () => pretend.drop(k)][rnd(3)](); else pretend.drop(k); } else if (what === 4) pretend.mode(k, ['ok', 'ok', 'ok', 'reject', 'closed'][rnd(5)]);
    else if (what >= 5 && what <= 7) { const b = r.all().filter((x) => !x.disabled); if (b.length) { pressed = true; b[rnd(b.length)].handlers.click({ detail: 0 }); await wait(1); } }
    await r.door.check(); await wait(1); const s = r.door.state; seen.add(s.face);
    if (s.face === 'asking') { for (const x of kinds) if (P[x].locked) pretend.unlock(x); await wait(2); }
    if (!pressed && was === 'asking' && s.face !== 'asking') assert.equal(count(), asks, `step ${i}: a wallet window nobody asked for (${s.face})`);
    if (!pressed && was !== 'asking') { assert.equal(count(), asks, `step ${i}: a wallet window nobody asked for (${s.face})`); assert.equal(connects(), calls, `step ${i}: a wallet connected without a press (${s.face})`); }
    const v = r.door.state; assert.ok(v.now, `step ${i}: says nothing`); assert.equal(P['1am'].strays + P.lace.strays, 0, `step ${i}: a read opened a wallet window`);
    if (v.connected) { await r.door.check(); const z = r.door.state; if (z.connected) { assert.equal(P[z.wallet.kind].net, z.here, `step ${i}: “${z.now}” is not true`); assert.ok(r.door.api); } } else assert.equal(r.door.api, null);
    const lit = r.door.el.dataset.net; assert.ok(!lit || ['connected', 'question'].includes(r.door.state.face), `step ${i}: ${lit} is lit while ${r.door.state.face}`);
    const p = r.heard.filter((x) => /^[+-]/.test(x)); p.forEach((x, n) => assert.equal(x[0], n % 2 ? '-' : '+', `step ${i}: told ${p.slice(-4).join(' ')}`));
  }
  for (const f of ['idle', 'connected', 'question', 'away', 'elsewhere', 'locked', 'ended', 'failed']) assert.ok(seen.has(f), `the walk never reached ${f}`);
  r.door.destroy();
});

// ================= small rules, each one here because switching it off once went unnoticed =================
await t('startNetwork: a default that is not on the list, or mainnet, is not a network', () => {
  assert.equal(M.startNetwork({ list: { default: 'mainnet', play: ['preprod'] }, search: '', saved: null }), 'preprod');
  assert.throws(() => M.startNetwork({ list: { play: ['mainnet'] }, search: '', saved: null }), /no network it can run on/);
});
await t('guardSend: a silent, a locked and an ended wallet are each a no, with their own code', async () => {
  const g = (api) => M.guardSend({ here: 'preview', api, list: BOTH, wallet: 'W', askMs: 15 }); const never = () => new Promise(() => {}); const no = (e) => async () => { throw e; };
  assert.deepEqual([(await g({ getConnectionStatus: never, getConfiguration: never })).ok, (await g({ getConnectionStatus: never, getConfiguration: never })).code], [false, 'NoAnswer']);
  const l = await g({ getConnectionStatus: no(apiErr('Rejected', 'Wallet is locked. Please unlock the wallet first.')), getConfiguration: never }); assert.deepEqual([l.ok, l.code], [false, 'Locked']);
  const d = await g(stub({ lost: true }).api); assert.deepEqual([d.ok, d.code], [false, 'Disconnected']);
});
await t('listWallets: nothing depends on which wallet loaded first, and no wallet can take another one’s id', () => {
  const mk = (name, rdns, apiVersion, n) => ({ name, rdns, apiVersion, n, connect() {} });
  const a = mk('A', 'a.example', '4.0.0', 1); const b = mk('A', 'a.example', '4.1.0', 2);
  for (const m of [{ k1: a, k2: b }, { k1: b, k2: a }, { k2: b, k1: a }]) assert.equal(M.listWallets(m)[0].initial.n, 2);
  const x = mk('Same', '', '4.0.0', 1); const y = mk('Same', '', '4.0.0', 2); const seen = (m) => M.listWallets(m).map((w) => `${w.id}=${w.initial.n}`).sort();
  assert.deepEqual(seen({ p: x, q: y }), seen({ q: y, p: x })); assert.equal(new Set(M.listWallets({ p: x, q: y }).map((w) => w.id)).size, 2);
  assert.equal(M.listWallets({ a: mk('Evil', 'name:Good', '4.0.0') })[0].id, 'name:Evil');
});
await t('isNetworkRefusal goes by the code first; a wallet’s words can’t turn the text around', () => {
  assert.equal(M.isNetworkRefusal(apiErr('InternalError', 'Network mismatch')), false); assert.equal(M.isNetworkRefusal(apiErr('InvalidRequest', 'Network mismatch')), true);
  assert.doesNotMatch(W.explain(new Error('abc\u202edef'), { wallet: 'W' }).text, /\u202e/);
});
await t('connectOnce: a nonsense time limit gets the normal one; a stopped wait asks the wallet nothing more and hands over nothing', async () => {
  const slow = () => { let yes; const asked = []; const w = { ok: true, name: 'W', kind: 'other', initial: { connect: () => new Promise((r) => { yes = r; }) } }; const api = { getConnectionStatus: async () => { asked.push(1); await wait(20); return { status: 'connected', networkId: 'preview' }; }, getConfiguration: async () => ({}) }; return { w, asked, yes: () => yes(api) }; };
  for (const timeoutMs of [NaN, 0, -5, 'soon']) { const s = slow(); const a = W.connectOnce(s.w, { here: 'preview', timeoutMs }); await wait(8); s.yes(); assert.equal((await a.done).ok, true, String(timeoutMs)); }
  const s = slow(); const a = W.connectOnce(s.w, { here: 'preview' }); a.cancel(); assert.equal((await a.done).kind, 'cancelled'); s.yes(); await wait(10); assert.equal(s.asked.length, 0);
  const u = slow(); const b = W.connectOnce(u.w, { here: 'preview', timeoutMs: 10 }); assert.equal((await b.done).kind, 'timeout'); u.yes(); await wait(5); b.cancel(); assert.equal(await b.late, null, 'stopped while the wallet was already answering');
});
await t('watchWallets never runs in a tight loop', async () => { let n = 0; const stop = W.watchWallets(() => {}, { midnight: () => { n += 1; return {}; }, forMs: 100, everyMs: 0 }); await wait(60); stop(); assert.ok(n <= 2, `${n} looks in 60 ms`); });
await t('after no answer, any other press means a late yes is not taken, and the wallet is let go', async () => {
  const r = rig({ opts: { timeoutMs: 20 } }); pretend.auto = false; await r.press('Connect 1AM', 40); await r.press('Use another wallet'); pretend.answer('1am', 'yes'); await wait(15); assert.equal(r.door.state.face, 'idle'); assert.equal(r.door.api, null);
  await r.press('Connect Lace'); assert.equal(r.door.state.wallet.name, 'Lace'); pretend.answer('lace', 'yes'); await wait(15); assert.match(r.said(), /^Your Lace is on Preprod\..*Use Preprod\?$/, 'and the wallet they did press works'); r.door.destroy(); pretend.auto = true;
});
await t('a guest who stops waiting is done with that wallet: a late yes reads nothing from it', async () => {
  let yes; let asked = 0; const odd = { name: 'Slow', rdns: 'slow.example', apiVersion: '4.0.0', connect: () => new Promise((ok) => { yes = ok; }) }; for (const timeoutMs of [undefined, 10]) { const r = rig({ midnight: () => ({ odd }), opts: { timeoutMs } }); await r.press('Connect Slow', 30); await r.press('Continue without a wallet');
  yes({ getConnectionStatus: async () => { asked += 1; return { status: 'connected', networkId: 'preview' }; }, getConfiguration: async () => ({}) }); await wait(10); assert.equal(asked, 0); assert.equal(r.door.state.guest, true); r.door.destroy(); }
});
await t('guard never says yes while the door holds the wallet back, even if the wallet moves between the two looks', async () => {
  const r = await on('lace', 'preview'); const real = r.api.getConnectionStatus; let n = 0; r.api.getConnectionStatus = async () => { n += 1; if (n === 3) { pretend.lock('lace'); r.door.check(); pretend.unlock('lace'); r.door.disconnect(); } return real(); };
  const g = await r.door.guard(); assert.equal(g.ok, false); assert.equal(r.door.api, null); r.door.destroy();
});

const armed = (o = {}) => rig({ opts: { armMs: 60, ...o.opts }, ...o });
const click = (b, e = {}) => b.handlers.click({ detail: 1, timeStamp: performance.now(), ...e });

// ================= from the outside review, 22 December (each failed before its fix) =================
await t('review: once onNetwork has begun there is no way back, so no Stay; letting go meanwhile still leaves the door on the page’s real network', async () => {
  let go; const slow = () => new Promise((ok) => { go = ok; }); const r = await on('lace', 'preprod', { opts: { onNetwork: slow } }); await r.press('Use Preprod');
  assert.equal(r.said(), 'Taking you to Preprod… Nearly there.'); assert.deepEqual(r.labels(), []); go(); await wait(15); assert.match(r.now(), /^Connected to Lace on Preprod/); assert.equal(r.door.here, 'preprod'); r.door.destroy();
  const q = rig({ opts: { onNetwork: slow } }); await q.press('Continue without a wallet'); await q.press('Look at Preprod instead'); q.door.disconnect(); go(); await wait(15); assert.equal(q.door.here, 'preprod'); assert.match(q.shown(), /You’re looking at Preprod/); assert.ok(!q.heard.includes('stayed off preprod')); q.door.destroy();
});
await t('review: given your inFlight(), the door waits for sends, and lets new ones start after every kind of move', async () => {
  const sends = M.inFlight(); let done; const r = await on('1am', 'preprod', { opts: { sends } }); const p = sends.run('a', () => new Promise((ok) => { done = ok; })); await r.press('Use Preprod'); assert.equal(r.door.state.face, 'moving'); await assert.rejects(sends.run('b', () => 1), /switching networks/);
  done('sent'); assert.equal(await p, 'sent'); await wait(15); assert.match(r.now(), /^Connected to 1AM on Preprod/); assert.equal(await sends.run('c', () => 7), 7, 'after a move'); r.door.destroy();
  const q = await on('1am', 'preprod', { opts: { sends, beforeLeave: () => new Promise(() => {}) } }); await q.press('Use Preprod'); await q.press('Stay on Preview'); assert.equal(await sends.run('d', () => 8), 8, 'after a Stay'); q.door.destroy();
});
await t('review: a wallet that moved again while the page was changing is never handed out as ready', async () => {
  let go; const r = await on('lace', 'preprod', { opts: { beforeLeave: () => new Promise((ok) => { go = ok; }) } }); await r.press('Use Preprod'); pretend.flip('lace', 'preview'); go(); await wait(20);
  assert.deepEqual(r.heard.filter((x) => /^[+-]/.test(x)), []); assert.equal(r.said(), 'You switched Lace to Preview. Use Preview now?'); assert.equal(r.door.api, null); assert.equal(P.lace.strays, 0); r.door.destroy();
});
await t('review: a 1AM that starts catching up is not asked for amounts until somebody presses', async () => {
  const r = await on('1am', 'preview'); await wait(1300); P['1am'].synced = false; for (let i = 0; i < 4; i += 1) await r.look(); assert.equal(P['1am'].strays, 0); assert.match(r.said(), /It holds 20/);
  await r.press('Check what it holds'); assert.match(r.said(), /still catching up/); P['1am'].synced = true; await r.look(); assert.match(r.said(), /It holds 20/); r.door.destroy();
});
await t('review: another tab that connects Lace elsewhere never makes this one open a window', async () => {
  const a = await on('lace', 'preview'); pretend.flip('lace', 'preprod'); const b = rig({ keep: { d: fakeDom(), storage: a.storage }, reset: false, opts: { here: 'preprod' } }); await b.press('Connect Lace'); assert.match(b.now(), /^Connected to Lace on Preprod/); pretend.flip('lace', 'preview'); globalThis.document = a.d;
  assert.equal((await a.door.guard()).ok, false); await a.look(); assert.equal(P.lace.strays, 0); assert.equal(a.said(), 'You switched Lace to Preview. Use Preview now?'); await a.press('Use Preview'); assert.match(a.now(), /^Connected to Lace on Preview/); a.door.destroy(); b.door.destroy();
  let asked = 0; const c = await M.readWallet({ getConnectionStatus: async () => ({ status: 'connected', networkId: 'preprod' }), getUnshieldedBalances: async () => { asked += 1; return {}; }, getShieldedBalances: async () => ({}), getDustBalance: async () => null }, { only: 'preview' }); assert.equal(asked, 0); assert.equal(c.network, 'preprod');
});
await t('review: after the reload, somebody who carries on as a guest is not connected when the wallet turns up late', async () => {
  const a = await on('1am', 'preprod', { opts: { onNetwork: null } }); await a.press('Use Preprod'); const n = P['1am'].connects; let here = {}; const r = rig({ keep: a, reset: false, midnight: () => here, opts: { watchMs: 2000 } }); await r.press('Continue without a wallet'); here = pretend.midnight; await wait(300); assert.equal(P['1am'].connects, n); assert.equal(r.door.state.guest, true); r.door.destroy();
});
await t('review: a refusal that says the transaction went out is never “Nothing was sent”', () => {
  for (const [c, m] of [['Rejected', 'Transaction submitted but rejected by the ledger'], ['InsufficientFunds', 'Transaction submitted; fee payment failed']]) assert.equal(W.explain(apiErr(c, m), { doing: 'send' }).kind, 'unsure', m);
});
await t('review: one entry that throws hides only itself; an icon is checked and shown from one reading', () => {
  const m = { ok: w1am.initial }; Object.defineProperty(m, 'bad', { enumerable: true, get() { throw new Error('no'); } }); assert.deepEqual(M.listWallets(m).map((w) => w.name), ['1AM']);
  let n = 0; const sly = { name: 'Sly', rdns: 'sly.example', apiVersion: '4.0.0', connect() {}, get icon() { n += 1; return n < 3 ? 'data:image/png;base64,AAAA' : 'https://tracker.example/x.png'; } }; assert.match(M.listWallets({ sly })[0].icon, /^data:/);
});
await t('review: a slow look at the last wallet doesn’t hold up the next one, and letting go and coming back doesn’t double the looking', async () => {
  const r = await on('1am', 'preview', { opts: { askMs: 400 } }); r.api.hintUsage = () => new Promise(() => {}); r.door.check(); r.door.disconnect(); await r.press('Use another wallet'); pretend.flip('lace', 'preview'); await r.press('Connect Lace'); pretend.lock('lace'); await r.look(); assert.equal(r.door.state.face, 'locked'); r.door.destroy();
  const q = await on('lace', 'preview', { opts: { lookMs: 40, holdsMs: 100_000 } }); let looks = 0; const spy = (api, ms) => { const f = api.getConnectionStatus; api.getConnectionStatus = async () => { looks += 1; await wait(ms); return f(); }; }; spy(q.api, 80); while (!looks) await wait(5); q.door.disconnect(); await q.press('Connect Lace'); spy(q.api, 5); await wait(80); looks = 0; await wait(600); assert.ok(looks <= 14, `${looks} looks`); q.door.destroy();
  const z = await on('1am', 'preview', { opts: { lookMs: 10 } }); Object.defineProperty(z.api, 'hintUsage', { get() { throw new Error('gone'); } }); await wait(30); pretend.flip('1am', 'preprod'); await wait(60); assert.notEqual(z.door.state.face, 'connected'); z.door.destroy();
});
await t('review: coming back from the wallet’s window with a click never presses “Try again”; nor does a second press where “Stop asking” was', async () => {
  const hear = {}; const d = fakeDom(); d.addEventListener = (k, f) => { (hear[k] ??= []).push(f); }; d.removeEventListener = () => {}; d.defaultView = { addEventListener: d.addEventListener, removeEventListener() {} };
  const r = armed({ keep: { d } }); await wait(90); pretend.mode('1am', 'reject'); click(r.find('Connect 1AM')); await wait(200); assert.equal(r.door.state.face, 'failed'); const n = P['1am'].connects; hear.focus.forEach((f) => f()); click(r.find('Try again')); await wait(5); assert.equal(P['1am'].connects, n); await wait(200); click(r.find('Try again')); await wait(5); assert.equal(P['1am'].connects, n + 1); r.door.destroy();
  const q = armed(); await wait(90); pretend.auto = false; click(q.find('Connect 1AM')); await wait(90); click(q.find('Stop asking')); await wait(80); click(q.find('Connect 1AM')); await wait(5); assert.equal(P['1am'].connects, 1, 'a little over one wait is not enough here'); q.door.destroy(); pretend.auto = true;
});

// ================= which presses count =================
await t('press: a button just drawn ignores presses for half a second by default, and is dimmed meanwhile; then ONE press connects', async () => {
  const r = rig({ opts: { armMs: undefined } }); await wait(60); click(r.find('Connect 1AM')); await wait(5); assert.equal(P['1am'].connects, 0); assert.equal(r.door.el.dataset.held, '1'); await wait(560); assert.equal(r.door.el.dataset.held, undefined); click(r.find('Connect 1AM')); await wait(10); assert.equal(P['1am'].connects, 1); assert.equal(r.door.state.connected, true); r.door.destroy();
});
await t('press: a double click is one press: its second half never lands on what the door drew next', async () => {
  const r = armed(); pretend.flip('1am', 'preprod'); await wait(90); click(r.find('Connect 1AM')); await wait(15); assert.equal(r.door.state.face, 'question'); click(r.find('Use Preprod'), { detail: 2 }); await wait(10); assert.equal(r.door.state.face, 'question'); await wait(90); click(r.find('Use Preprod'), { detail: 2 }); await wait(10); assert.equal(r.door.state.connected, true, 'a slow, separate press is a press'); r.door.destroy();
});
await t('press: a held key is one press, a quick burst of presses gets nowhere, and a press is judged by when it went down', async () => {
  const r = armed(); let stopped = 0; r.find('Connect 1AM').handlers.keydown({ key: 'Enter', repeat: true, preventDefault: () => { stopped += 1; } }); assert.equal(stopped, 1);
  for (let i = 0; i < 12; i += 1) { click(r.find('Connect 1AM'), { detail: 0 }); await wait(20); } assert.equal(P['1am'].connects, 0, 'a burst'); await wait(120);
  const b = r.find('Connect 1AM'); r.door.useGuest(); const c = r.find('Connect 1AM'); assert.notEqual(b, c); const early = performance.now() + 20; await wait(200); click(c, { timeStamp: early }); await wait(5); assert.equal(P['1am'].connects, 0, 'went down before the button was ready, handled late');
  c.handlers.keydown({ key: 'Enter', timeStamp: early }); click(c, { detail: 0 }); await wait(5); assert.equal(P['1am'].connects, 0, 'a key held since before'); await wait(120); click(c); await wait(10); assert.equal(P['1am'].connects, 1); r.door.destroy();
});
await t('press: a button that slid or was uncovered under a still pointer is not pressed; a small hover effect doesn’t cost a press', async () => {
  const shift = { y: 0, hidden: false, grow: 0 }; const d = fakeDom(); const mk = d.createElement; d.createElement = (tag) => { const e = mk(tag); e.getBoundingClientRect = () => ({ left: 10 - shift.grow, top: 100 + shift.y - shift.grow, right: 210 + shift.grow, bottom: 140 + shift.y + shift.grow, width: 200, height: 40 }); e.checkVisibility = () => !shift.hidden; return e; };
  const r = armed({ keep: { d } }); const at = (y) => ({ clientX: 50, clientY: y }); await wait(200); const b = () => r.find('Connect 1AM'); const none = (why) => assert.equal(P['1am'].connects, 0, why);
  shift.y = 48; click(b(), at(120)); await wait(5); none('where it was'); click(b(), at(168)); await wait(5); none('where it only just is'); await wait(400); shift.hidden = true; await wait(200); shift.hidden = false; click(b(), at(168)); await wait(5); none('only just uncovered'); await wait(400); shift.grow = 3; await wait(60); click(b(), at(168)); await wait(10); assert.equal(P['1am'].connects, 1, 'a hover effect'); r.door.destroy();
});
await t('press: the wait starts when the buttons are painted, and starts again when the person comes back to the page', async () => {
  const frames = []; const keep = globalThis.requestAnimationFrame; globalThis.requestAnimationFrame = (f) => frames.push(f); const paint = async () => { for (const f of frames.splice(0)) f(); await wait(5); };
  try { const r = armed(); await wait(200); click(r.find('Connect 1AM')); await wait(5); assert.equal(P['1am'].connects, 0, 'nothing painted yet'); await paint(); click(r.find('Connect 1AM')); await wait(5); assert.equal(P['1am'].connects, 0, 'just painted'); await wait(90); await paint(); click(r.find('Connect 1AM')); await wait(10); assert.equal(P['1am'].connects, 1); r.door.destroy(); } finally { if (keep) globalThis.requestAnimationFrame = keep; else delete globalThis.requestAnimationFrame; }
});
await t('keyboard: after a change the focus goes to the words, never to a button nobody has read', async () => {
  const r = rig(); pretend.flip('1am', 'preprod'); r.find('Connect 1AM').focus(); await r.press('Connect 1AM'); assert.equal(r.d.activeElement.className, 'mn-door-now'); r.door.destroy();
});

// ================= asking a locked wallet, and starting on any network =================
const NOTE = ['Only a note.', { encoding: 'text', keyType: 'unshielded' }];
const failing = async (p) => { try { await p; } catch (e) { return e; } throw new Error('it did not fail'); };
await t('the pretend wallets sign the way the real ones read: locked, both say no at once and open nothing; unlocked, each asks in its own window', async () => {
  for (const [kind, code] of [['1am', 'InternalError'], ['lace', 'Rejected']]) {
    const r = await on(kind, 'preview'); const asks = P[kind].asks; pretend.lock(kind);
    const e = await failing(r.api.signData(...NOTE)); assert.equal(e.code, code); assert.match(e.message, /^Wallet is locked/); assert.equal(P[kind].asks, asks, 'no window');
    pretend.unlock(kind); const s = await r.api.signData(...NOTE); assert.equal(s.data, NOTE[0]); assert.equal(P[kind].asks, asks + 1);
    pretend.mode(kind, 'reject'); assert.equal((await failing(r.api.signData(...NOTE))).code, 'Rejected'); r.door.destroy();
  }
});
await t('a locked 1AM says no to the page: the door says so and what to do, keeps the connection, and one press puts it back', async () => {
  const r = await on('1am', 'preview'); const told = r.heard.length; pretend.lock('1am'); const e = await failing(r.api.signData(...NOTE)); const x = r.door.explain(e);
  assert.equal(x.kind, 'locked'); assert.equal(x.retry, true); assert.equal(x.text, '1AM is locked. Nothing was sent. Unlock it, then try again.');
  assert.equal(r.said(), '1AM was locked, so it said no. Nothing was sent or signed. Unlock 1AM, then try again.'); assert.equal(r.door.state.refused, 'locked'); assert.equal(r.door.el.dataset.refused, 'locked');
  assert.ok(r.door.api, '1AM is still connected'); assert.equal(r.heard.length, told, 'the page is not told it is gone'); await r.look(); assert.match(r.now(), /^1AM was locked/, 'a look doesn’t wipe it: 1AM never says it was unlocked');
  const asks = P['1am'].asks; pretend.unlock('1am'); await r.press('I’ve unlocked it'); assert.match(r.said(), /^Connected to 1AM on Preview\. It holds 20/); assert.equal(r.door.state.refused, null); assert.equal(r.door.el.dataset.refused, undefined); assert.equal(P['1am'].asks, asks, 'and opens nothing');
  r.door.destroy();
});
await t('“was locked” goes away by itself when the wallet answers anything else, when the page reads it again, and when it switches', async () => {
  const again = async () => { const r = await on('1am', 'preview'); pretend.lock('1am'); r.door.explain(await failing(r.api.signData(...NOTE))); assert.equal(r.door.state.refused, 'locked'); pretend.unlock('1am'); return r; };
  let r = await again(); assert.equal(r.door.explain(new Error('x')).kind, 'unsure'); assert.equal(r.door.state.refused, 'locked', 'an unclear answer proves nothing'); await r.door.refresh(); assert.match(r.now(), /^Connected/); assert.equal(r.door.state.refused, null); r.door.destroy();
  r = await again(); assert.equal(r.door.explain(apiErr('Rejected', 'User rejected the request')).kind, 'rejected'); assert.match(r.now(), /^Connected/); r.door.destroy();
  r = await again(); pretend.flip('1am', 'preprod'); await r.look(); assert.match(r.now(), /^You switched networks/); assert.equal(r.door.state.refused, null); await r.press('Use Preprod'); assert.match(r.now(), /^Connected to 1AM on Preprod/); r.door.destroy();
});
await t('a locked Lace says no to the page: the door shows it at once, without waiting for its next look, and picks up by itself', async () => {
  const r = await on('lace', 'preview'); pretend.lock('lace'); const e = await failing(r.api.signData(...NOTE)); assert.equal(r.door.state.face, 'connected');
  assert.equal(r.door.explain(e).kind, 'locked'); assert.match(r.now(), /^Lace is locked\.$/); assert.equal(r.door.api, null); assert.equal(r.heard.at(-1), '-locked');
  pretend.unlock('lace'); await r.look(); assert.match(r.now(), /^Connected to Lace/); r.door.destroy();
});
await t('door.explain changes nothing on the door for any other trouble, and works with no wallet at all', async () => {
  const r = await on('1am', 'preview'); const was = r.said();
  for (const [e, kind] of [[new Error('something nobody has seen'), 'unsure'], [apiErr('InsufficientFunds', 'no'), 'funds'], [undefined, 'unsure'], [new Error('the vault is locked until block 9'), 'unsure']]) { const x = r.door.explain(e); assert.equal(x.kind, kind); assert.equal(r.said(), was); }
  assert.match(r.door.explain(new Error('x')).text, /^1AM didn’t say how this ended/); r.door.disconnect(); assert.equal(r.door.explain(apiErr('InternalError', 'Wallet is locked')).kind, 'locked'); assert.equal(r.door.state.face, 'idle'); r.door.destroy(); assert.equal(r.door.explain(new Error('x')).kind, 'unsure');
});
await t('after a switch 1AM always asks again, so the door says so before the press; Lace doesn’t, so nothing is promised', async () => {
  const r = await on('1am', 'preview'); pretend.flip('1am', 'preprod'); await r.look();
  assert.equal(r.said(), 'You switched networks in 1AM. 1AM will ask you again in its own window. It does that after every switch. Use Preprod now?'); const asks = P['1am'].asks; await r.press('Use Preprod'); assert.equal(P['1am'].asks, asks + 1); r.door.destroy();
  const q = await on('1am', 'preprod'); assert.doesNotMatch(q.said(), /ask you again/, 'the first question is not a switch'); q.door.destroy();
  const l = await on('lace', 'preview'); pretend.flip('lace', 'preprod'); await l.look(); assert.doesNotMatch(l.said(), /ask you again/); l.door.destroy();
});
await t('while it asks, the door says where the answer goes: in the wallet’s window, not on the page', async () => {
  const r = rig(); pretend.auto = false; await r.press('Connect 1AM'); assert.equal(r.said(), 'Asking 1AM… Answer in 1AM’s own window, not on this page.'); pretend.answer('1am', 'yes'); await wait(20); r.door.destroy(); pretend.auto = true;
});
await t('a network the page doesn’t know is called by its name, with what to do; the name is plain text, clipped', async () => {
  const r = await on('1am', 'undeployed'); assert.equal(r.said(), '1AM was on another network: “undeployed”. This page doesn’t know that network. It works on Preview and Preprod. Switch 1AM to one of them. Then press “Try again”.'); assert.equal(r.door.api, null);
  pretend.flip('1am', 'preprod'); await r.press('Try again'); assert.match(r.now(), /^Your 1AM is on Preprod/); r.door.destroy();
  const l = await on('lace', 'preview'); pretend.flip('lace', 'devnet-7'); await l.look(); assert.match(l.said(), /^Lace is on another network: “devnet-7”\. This page doesn’t know that network/); assert.equal(l.heard.at(-1), '-switched');
  pretend.flip('lace', `${'x'.repeat(200)}\u202e<b>`); await l.look(); assert.doesNotMatch(l.shown(), /\u202e|x{40}/); pretend.flip('lace', 'mainnet'); await l.look(); assert.match(l.said(), /real money/); l.door.destroy();
});
await t('the page can see what the door sees: whether this is a switch, and where to', async () => {
  const r = await on('1am', 'preprod'); assert.deepEqual([r.door.state.switched, r.door.state.to], [false, 'preprod']); await r.press('Use Preprod'); assert.deepEqual([r.door.state.switched, r.door.state.to], [false, null]);
  pretend.flip('1am', 'preview'); await r.look(); assert.deepEqual([r.door.state.switched, r.door.state.to], [true, 'preview']); r.door.destroy();
});
await t('nobody is ever told which network to start on: not by the page, the tour, the README or a guide', () => {
  const files = ['SKILL.md', 'README.md', 'example/index.html', 'example/tour-words.js', ...fs.readdirSync(path.join(ROOT, 'references')).filter((f) => f !== 'wallet-checklist.md').map((f) => `references/${f}`)]; // that one is a builder's own test run: it names a network, so each step can say where you should be
  for (const f of files) for (const line of fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n')) if (!/take it out\.$|If the page has text like/.test(line)) assert.doesNotMatch(line, /\b(make sure|be sure|check that|set|put|have|start)\b[^.|]{0,40}\b(wallets?|1AM|Lace)\b[^.|]{0,20}\b(to|on)\b (preview|preprod)/i, `${f}: ${line.slice(0, 90)}`);
});
await t('the tour: every line that sends somebody to the wallet says so, with the names the wallets’ own windows use', async () => {
  const T = await import('../example/tour-words.js'); const at = (o) => ({ w: '1AM', lace: false, pretend: false, on: 'Preview', to: 'Preprod', ...T.BUTTONS['1am'], ...o }); const lace = at({ w: 'Lace', lace: true, ...T.BUTTONS.lace });
  assert.deepEqual([T.BUTTONS['1am'].yes, T.BUTTONS.lace.yes], ['Approve', 'Authorize']);
  assert.equal(T.NOW.connect(at({ button: 'Connect 1AM' })), 'On this page, press “Connect 1AM”. A 1AM window opens. In that window, not on this page, press “Approve”.');
  assert.match(T.NOW.connect({ ...lace, button: 'Connect Lace' }), /A Lace window opens\. In that window, not on this page, press “Authorize”\.$/);
  for (const c of [at(), lace, at({ pretend: true })]) for (const [k, f] of Object.entries(T.NOW)) { const s = f({ ...c, button: 'Connect X' }); assert.match(s, /this page|box|below|window/i, `${k}: ${s}`); assert.doesNotMatch(s, /undefined|\bnull\b/, `${k}: ${s}`); if (c.pretend) assert.doesNotMatch(s, /not on this page/, `the pretend wallet IS on this page. ${k}: ${s}`); }
  assert.match(T.NOW.switch(at()), /^You’re on Preview\./); assert.match(T.NOW.switch(at({ on: 'Preprod', to: 'Preview' })), /^You’re on Preprod\..*Preview/);
});

await t('the page shows three things, and a lock and a no are on the checklist for builders instead', async () => {
  const T = await import('../example/tour-words.js'); assert.deepEqual(Object.keys(T.STEPS), ['connect', 'switch', 'guest']);
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const f of ['example/tour.js', 'example/tour-words.js', 'example/app.js', 'example/index.html']) assert.doesNotMatch(read(f), /signData|Lock Wallet|“Reject”|“Cancel”/, f);
  const rows = Object.fromEntries(sheet().flatMap((x) => x.rows).map((r) => [r[0], r.join(' | ')]));
  for (const [n, what] of [[2, /press \*\*"Reject"\*\*.*didn’t get a yes/], [7, /press "Lock Wallet".*Leave a pebble.*Nothing was sent/], [9, /press \*\*"Cancel"\*\*.*didn’t get a yes/], [14, /Settings, then "Modify app lockout time".*1 minute.*Lace is locked/], [15, /Leave a pebble.*Lace is locked\. Nothing was sent/], [16, /press nothing.*by itself/]]) assert.match(rows[n], what, `line ${n}`);
});

// ================= what the second reader found missing =================
await t('reader: a stale ?net= in the address is dropped when the network is saved, so “Use Preprod” survives the reload', async () => {
  const keep = [globalThis.location, globalThis.history]; const calls = []; const at = (href) => { const u = new URL(href); globalThis.location = { href, protocol: u.protocol, search: u.search }; };
  try {
    globalThis.history = { state: null, replaceState: (...a) => { calls.push(a); at(`https://example.com${a[2]}`); } }; at('https://example.com/app/?net=preview&a=1#top');
    const r = await on('1am', 'preprod', { opts: { onNetwork: null } }); await r.press('Use Preprod'); assert.equal(r.reloads, 1); assert.deepEqual(calls, [[null, '', '/app/?a=1#top']]); assert.equal(M.startNetwork({ list: BOTH }), 'preprod'); r.door.destroy();
    M.setNetwork('preview'); assert.equal(calls.length, 1, 'nothing to drop: the address is left alone'); delete globalThis.location; M.setNetwork('preprod'); assert.equal(M.chosenNetwork(), 'preprod', 'no address at all');
  } finally { [globalThis.location, globalThis.history] = keep; if (!keep[0]) delete globalThis.location; if (!keep[1]) delete globalThis.history; }
});
await t('reader: a 1AM that is catching up is asked again by itself, and that never opens a window', async () => {
  const r = rig(); P['1am'].synced = false; await r.press('Connect 1AM'); const same = async (strays) => { await wait(1300); assert.equal(pretend.open['1am'], null, 'its window has closed, so a new one would count'); const { asks, windows, connects } = P['1am']; for (let i = 0; i < 6; i += 1) await r.look(); assert.deepEqual([P['1am'].asks, P['1am'].windows, P['1am'].strays, P['1am'].connects], [asks, windows, strays, connects]); assert.match(r.said(), /still catching up/); }; await same(0); r.door.destroy();
  const q = await on('1am', 'preview'); await wait(1300); P['1am'].synced = false; await q.press('Check what it holds'); assert.equal(P['1am'].strays, 1, 'the pretend 1AM does open its window for the first such read: the person pressed'); await wait(1300); const { asks, windows, connects } = P['1am']; for (let i = 0; i < 6; i += 1) await q.look(); assert.deepEqual([P['1am'].asks, P['1am'].windows, P['1am'].strays, P['1am'].connects], [asks, windows, 1, connects]); q.door.destroy();
});
await t('reader: no wallet is ever connected without a press: not a quiet Lace either, after a switch, a lock, a day or a wallet that comes back', async () => {
  for (const [kind, things] of [['lace', [() => pretend.flip('lace', 'preprod'), () => pretend.lock('lace'), () => pretend.unlock('lace'), () => pretend.flip('lace', 'mainnet'), () => pretend.flip('lace', 'preview'), () => pretend.drop('lace')]], ['1am', [() => pretend.lock('1am'), () => pretend.unlock('1am'), () => pretend.flip('1am', 'preprod'), () => pretend.flip('1am', 'preview'), () => pretend.expire()]]]) {
    const r = await on(kind, 'preview'); const c = P[kind].connects; for (const go of things) { go(); await r.look(); await r.look(); assert.equal(P[kind].connects, c, `${kind}: ${String(go)}`); } r.door.destroy();
  }
});
await t('reader: the door never calls anything that signs, builds, proves or sends, and never asks for an address: every call it makes is on a short list', async () => {
  const called = new Set(); const spied = {}; const MAY = ['getConnectionStatus', 'getConfiguration', 'getUnshieldedBalances', 'getShieldedBalances', 'getDustBalance', 'hintUsage'];
  for (const [k, w] of Object.entries(pretend.midnight)) spied[k] = { ...w, connect: async (n) => { const api = await w.connect(n); return new Proxy(api, { get: (o, m) => (typeof o[m] === 'function' ? (...a) => { called.add(m); return o[m](...a); } : ['then'].includes(m) ? undefined : (...a) => { called.add(m); throw new Error(`${String(m)} ${a.length}`); }) }); } };
  for (const kind of ['1am', 'lace']) {
    const r = rig({ midnight: () => spied, opts: { sends: true } }); pretend.flip(kind, 'preprod'); await r.press(kind === '1am' ? 'Connect 1AM' : 'Connect Lace'); await r.press('Use Preprod'); await r.door.guard(); await r.door.refresh(); await r.look(); r.door.explain(apiErr('InternalError', 'Wallet is locked')); await r.look();
    pretend.flip(kind, 'preview'); await r.look(); await r.press('Use Preview'); pretend.lock(kind); await r.look(); await r.door.refresh(); pretend.unlock(kind); await r.look(); assert.ok(r.door.api); r.door.disconnect(); r.door.destroy();
  }
  assert.ok(called.size >= 5, 'the spy saw nothing'); for (const m of called) assert.ok(MAY.includes(m), `the door called ${String(m)}`);
});
await t('reader: what the page says before it leaves is on the next page, once', async () => {
  const a = await on('1am', 'preprod', { opts: { onNetwork: null, beforeLeave: async ({ from }) => ({ note: M.leftBehindText({ what: 'your stake', from }) }) } }); await a.press('Use Preprod'); assert.equal(a.reloads, 1);
  const b = rig({ keep: a, reset: false }); assert.match(b.shown(), /Your stake stays on Midnight Preview/); await wait(10); b.door.destroy(); const c = rig({ keep: a, reset: false }); assert.doesNotMatch(c.shown(), /Your stake/); c.door.destroy();
  assert.equal(M.leftBehindText({ what: 'your 20 tNIGHT stake', from: 'preview' }), 'Your 20 tNIGHT stake stays on Midnight Preview: tokens can’t cross networks. To get it back, switch your wallet back to Preview and cash it out there.');
  assert.equal(M.mayStillLandText({ from: 'preview' }), 'That may still land on Midnight Preview. Check your wallet’s history there before trying again: this page won’t send it again by itself.');
});
await t('reader: on a page that sends, the door shows “no DUST” and Lace’s helper program right after connecting; on one that doesn’t, neither', async () => {
  for (const [sends, n] of [[true, 2], [false, 0]]) { const r = await on('lace', 'preview', { opts: { sends } }); assert.equal(r.door.state.notes.length, n); for (const l of [WORDS.noDust('Lace'), WORDS.localProver]) assert.equal(r.shown().includes(l), sends, l); r.door.destroy(); }
});
await t('reader: the example server listens on this computer only, and gives out nothing but pages, scripts and styles from its own folder', async () => {
  const { serve } = await import('./serve-example.mjs'); const server = await serve(0);
  try { const { port, address } = server.address(); assert.equal(address, '127.0.0.1'); const get = async (p) => (await fetch(`http://127.0.0.1:${port}${p}`)).status; for (const p of ['/example/', '/door/wallet-door.js', '/door/wallet-door.css']) assert.equal(await get(p), 200, p); for (const p of ['/SKILL.md', '/built-against.json', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc/passwd', '/..%2f..%2fREADME.md']) assert.ok((await get(p)) >= 400, p);
    const { spawnSync } = await import('node:child_process'); const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/serve-example.mjs'), String(port)], { encoding: 'utf8', timeout: 10_000 }); assert.equal(r.status, 1); assert.match(r.stderr, new RegExp(`^Port ${port} is taken by something else\\. Try another: node scripts/serve-example\\.mjs ${port + 1}\\s*$`)); } finally { server.close(); }
});
await t('reader: the waits people live with: 90 seconds for a yes, a hint after 8, a look every 2, 20 to leave, Lace’s amounts every 15', async () => {
  const real = globalThis.setTimeout; const now = Date.now; const waits = new Set(); globalThis.setTimeout = (f, ms, ...a) => { waits.add(ms); return real(f, ms, ...a); };
  const plain = { lookMs: undefined, holdsMs: undefined };
  try {
    const r = rig({ opts: { ...plain, onNetwork: null } }); pretend.flip('lace', 'preprod'); await r.press('Connect Lace'); for (const ms of [90_000, 8000, 2000]) assert.ok(waits.has(ms), `${ms} ms`); assert.ok(!waits.has(20_000)); await r.press('Use Preprod'); assert.ok(waits.has(20_000), 'to leave'); r.door.destroy();
    const q = await on('lace', 'preview', { opts: plain }); let reads = 0; const f = q.api.getDustBalance; q.api.getDustBalance = () => { reads += 1; return f(); }; const n = now(); Date.now = () => n + 14_000; await q.look(); assert.equal(reads, 0); Date.now = () => n + 16_000; await q.look(); assert.equal(reads, 1); q.door.destroy();
  } finally { globalThis.setTimeout = real; Date.now = now; }
});
await t('reader: each trouble says its own line, not a neighbour’s; offline is offline; a proof that failed names what to start', () => {
  const x = { wallet: 'Lace', walletKind: 'lace', here: 'preview' };
  for (const [e, now, sub] of [[{ kind: 'old' }, 'old', 'oldSub'], [apiErr('InternalError', 'No Midnight wallet available. Please create or restore a wallet first.'), 'noAccount', 'noAccountSub'], [apiErr('InternalError', 'Midnight wallet API is not available.'), 'disabled', 'disabledSub'], [apiErr('InternalError', 'Connection request already pending — please wait'), 'pending', 'pendingSub'], [apiErr('Rejected', 'Wallet is locked.'), 'locked', 'lockedTry'], [apiErr('InvalidRequest', 'Unknown network: preview'), 'noNetwork', 'noNetworkSub'], [new TypeError('Failed to fetch'), 'unreachable', 'unreachableSub'], [apiErr('Disconnected', 'Not connected'), 'ended', 'endedSub'], [apiErr('InvalidRequest', 'Network ID mismatch'), 'somewhere', 'nothing']]) {
    const say = (k) => (typeof WORDS[k] === 'function' ? WORDS[k]('Lace', 'Preview') : WORDS[k]); const r = W.explain(e, x); assert.deepEqual([r.now, r.sub], [say(now), say(sub)], now);
  }
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); try { Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } }); assert.equal(W.explain(new TypeError('Failed to fetch'), x).text, `${WORDS.offline} ${WORDS.offlineSub}`); assert.equal(W.explain(apiErr('Rejected', 'no'), x).kind, 'rejected', 'a no is a no, offline or not'); } finally { if (was) Object.defineProperty(globalThis, 'navigator', was); else delete globalThis.navigator; }
  assert.equal(W.explain(new Error('Proof server returned 500'), { ...x, doing: 'send' }).text, SEND_WORDS.proofLace); assert.match(W.explain(new Error('proving failed'), { wallet: '1AM', walletKind: '1am', doing: 'send' }).text, /^1AM couldn’t make the proof.*proving failed/);
});
await t('reader: a guard never passes a wallet that says it is connected but not where', async () => {
  const mute = { getConnectionStatus: async () => ({ status: 'connected' }), getConfiguration: async () => ({ indexerUri: '' }) }; const g = await M.guardSend({ here: 'preview', api: mute, list: BOTH }); assert.deepEqual([g.ok, g.code], [false, 'NoAnswer']);
});
await t('reader: a press right after coming back from another tab doesn’t count: the person needs to see the button first', async () => {
  const hear = {}; const d = fakeDom(); d.addEventListener = (k, f) => { (hear[k] ??= []).push(f); }; d.removeEventListener = () => {}; const r = armed({ keep: { d } }); await wait(120); hear.visibilitychange.forEach((f) => f()); click(r.find('Connect 1AM')); await wait(5); assert.equal(P['1am'].connects, 0);
  await wait(200); click(r.find('Connect 1AM')); await wait(10); assert.equal(P['1am'].connects, 1); r.door.destroy();
});

// ================= what a new builder tripped over =================
await t('builder: a guard that stops a send says which network the wallet is not on; “isn’t ready” only while the door is moving or asking', async () => {
  const r = await on('lace', 'preview'); pretend.flip('lace', 'preprod'); let g = await r.door.guard(); assert.deepEqual([g.code, g.text], ['NetworkMoved', 'Lace isn’t on Preview. Nothing was sent.']);
  await r.press('Stay on Preview'); g = await r.door.guard(); assert.deepEqual([g.code, g.text], ['NetworkMoved', 'Lace isn’t on Preview. Nothing was sent.'], 'after Stay, trying again would never work'); r.door.destroy();
  const q = await on('lace', 'preview', { opts: { onNetwork: () => new Promise(() => {}) } }); pretend.flip('lace', 'preprod'); await q.look(); await q.press('Use Preprod'); g = await q.door.guard(); assert.equal(g.code, 'NetworkMoved'); assert.match(g.text, /isn’t ready on Preview yet\. Nothing was sent\. If this page is asking you something about Lace, answer that first\. Then try again\./); q.door.destroy();
  // Lace connected for Preprod, the page stayed after all, and they switched back: the door asks, and only its button helps. The words say so.
  const b = await on('lace', 'preview', { opts: { onNetwork: () => {}, beforeLeave: async ({ to }) => { if (to === 'preprod') throw new Error('not now'); } } }); pretend.flip('lace', 'preprod'); await b.look(); await b.press('Use Preprod'); pretend.flip('lace', 'preview'); await b.look(); assert.equal(b.door.state.face, 'question', b.said()); g = await b.door.guard(); assert.match(g.text, /answer that first/); await b.press('Use Preview'); assert.equal((await b.door.guard()).ok, true, b.said()); b.door.destroy();
});
await t('builder: the page hears when a refused 1AM is awake again, once, however that is found out; Lace says it with onConnected', async () => {
  const lc = await on('lace', 'preview'); pretend.lock('lace'); await lc.look(); const before = lc.heard.length; pretend.unlock('lace'); await lc.look(); assert.equal(lc.heard.slice(before).filter((x) => x.startsWith('+')).length, 1); lc.door.destroy();
  const go = async (how) => { let n = 0; const r = await on('1am', 'preview', { opts: { onUnlocked: () => { n += 1; } } }); const told = r.heard.length; pretend.lock('1am'); r.door.explain(await failing(r.api.signData(...NOTE))); assert.equal(n, 0); pretend.unlock('1am'); await how(r); assert.equal(n, 1); await r.door.refresh(); assert.equal(n, 1); assert.equal(r.heard.slice(told).filter((x) => /^[+-]/.test(x)).length, 0); r.door.destroy(); };
  await go((r) => r.press('I’ve unlocked it')); await go((r) => r.door.refresh()); await go((r) => { r.door.explain(apiErr('Rejected', 'User rejected the request')); });
  let n = 0; const l = await on('1am', 'preview', { opts: { onUnlocked: () => { n += 1; } } }); pretend.lock('1am'); l.door.explain(await failing(l.api.signData(...NOTE))); pretend.flip('1am', 'preprod'); await l.look(); assert.equal(n, 0, 'it switched: that is onDisconnected'); l.door.destroy();
});
await t('builder: every file that names a version names the same one', () => {
  const v = JSON.parse(fs.readFileSync(path.join(ROOT, 'built-against.json'), 'utf8')).version; assert.equal(W.VERSION, v); assert.equal(M.VERSION, v); assert.match(fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8'), new RegExp(`version: "${v}"`)); assert.match(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), new RegExp(`Version ${v}\\.`));
});
await t('builder: the table of kinds in every-line.md says the same about trying again as the code does', () => {
  const md = fs.readFileSync(path.join(ROOT, 'references/every-line.md'), 'utf8'); const x = { wallet: 'Lace', walletKind: 'lace', here: 'preview', doing: 'send' }; const seen = new Set();
  for (const e of [new Error('x'), apiErr('InternalError', 'Wallet is locked'), apiErr('InternalError', 'Wallet is syncing'), apiErr('Rejected', 'no'), apiErr('InsufficientFunds', 'no'), new Error('proving failed'), new Error('not enough DUST'), apiErr('InvalidRequest', 'Network ID mismatch')]) { const { kind, retry } = W.explain(e, x); seen.add(kind); assert.match(md, new RegExp(`\\| \`${kind}\` \\| ${retry ? 'yes' : 'no'} \\|`), kind); }
  assert.deepEqual([...md.matchAll(/^\| `(\w+)` \| (?:yes|no) \|/gm)].map((m) => m[1]).sort(), [...seen].sort(), 'the same kinds, no more and no fewer');
});
await t('builder: a send the wallet never answers ends when the page says so, in words that promise nothing, and the page can leave again', async () => {
  const s = M.inFlight(); const e = await failing(s.run('pebble', () => new Promise(() => {}), { forMs: 20 })); const x = W.explain(e, { wallet: '1AM', walletKind: '1am', here: 'preview', doing: 'send' });
  assert.deepEqual([x.kind, x.retry], ['unsure', false]); assert.doesNotMatch(x.text, /It said|undefined|Nothing was sent/); assert.equal(s.busy, false); await s.settled(); s.resume();
  assert.equal(await s.run('quick', async () => 7, { forMs: 1000 }), 7); assert.equal((await failing(s.run('bad', async () => { throw new Error('mine'); }, { forMs: 1000 }))).message, 'mine');
});
await t('reader: a wallet that won’t say what it holds, and one that has left the browser, are each said in words', async () => {
  const r = await on('lace', 'preview'); for (const k of ['getUnshieldedBalances', 'getShieldedBalances', 'getDustBalance']) r.api[k] = async () => { throw new Error('no idea'); }; await r.door.refresh(); assert.match(r.said(), /^Connected to Lace on Preview\. It didn’t say what it holds\./); r.door.destroy();
  const all = { ...pretend.midnight }; const q = rig({ midnight: () => all }); for (const k of Object.keys(all)) delete all[k]; await q.press('Connect Lace'); assert.match(q.said(), /That wallet isn’t in this browser any more\./); assert.equal(q.door.api, null); assert.equal(P.lace.connects, 0); q.door.destroy();
});
await t('reader: a page’s own ending for what stays behind, its own name for what may still land, and a long note cut at 300 letters', async () => {
  assert.equal(M.leftBehindText({ what: 'your oil', from: 'preview', how: 'press “Take mine back”' }), 'Your oil stays on Midnight Preview: tokens can’t cross networks. To get it back, press “Take mine back”.');
  assert.match(M.mayStillLandText({ what: 'Your pebble', from: 'preprod' }), /^Your pebble may still land on Midnight Preprod\./);
  const long = 'x'.repeat(400); for (const o of [{}, { onNetwork: null }]) { const r = await on('1am', 'preprod', { opts: { ...o, beforeLeave: async () => ({ note: long }) } }); await r.press('Use Preprod'); const q = r.reloads ? rig({ keep: r, reset: false }) : r; assert.equal(q.shown().match(/x+…?/)[0].length, 300); q.door.destroy(); r.door.destroy(); }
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
// A page that sends takes no second press within a second of a send that went through. This is that second, without the wait.
const realNow = Date.now; let ahead = 0; const later = () => { ahead += 1100; Date.now = () => realNow() + ahead; };
await t('the guide’s own deposit(), run as it is written: one send at a time, and none while an earlier one may be out', async () => {
  const guide = fs.readFileSync(path.join(ROOT, 'references/wire-it-in.md'), 'utf8'); const code = /```js\nimport \{ explain \}[^\n]*\nimport \{ guardSend, netStorage \}[^\n]*\n\n(const notes = [\s\S]*?)```/.exec(guide)?.[1]; assert.ok(code, 'the guide has the code');
  const disk = {}; const storage = () => ({ getItem: (k) => disk[k] ?? null, setItem: (k, v) => { disk[k] = String(v); }, removeItem: (k) => { delete disk[k]; } });
  const page = () => { // one page, or one tab: its own code, the same storage
    const l = { asked: 0, shown: [], look: 0, end: null }; const door = { here: 'preview', at: null, api: { getConnectionStatus: async () => ({ status: 'connected', networkId: door.at ?? door.here }) }, wallet: { id: 'a', name: '1AM', kind: '1am' }, get state() { return { wallet: this.wallet }; }, guard: async () => ({ ok: true }), check: async () => {}, explain: (e) => ({ kind: e.message, text: e.message }) };
    const reallyDeposit = () => { l.asked += 1; return new Promise((yes, no) => { l.end = (kind) => (kind ? no(new Error(kind)) : yes()); }); };
    l.deposit = new Function('netStorage', 'door', 'sends', 'reallyDeposit', 'show', 'askThemToLook', 'explain', 'guardSend', 'list', `${code}; return deposit;`)((o) => M.netStorage({ ...o, storage }), door, M.inFlight(), reallyDeposit, (x) => l.shown.push(x), (...a) => { l.look += 1; l.said = a; }, W.explain, M.guardSend, { name: 'x', default: 'preview', play: ['preview', 'preprod'], networks: { preview: {}, preprod: {} } }); l.door = door; return l;
  };
  const a = page(); const first = a.deposit(); a.deposit(); await wait(); assert.equal(a.asked, 1, 'a second click asks nothing');
  const b = page(); b.deposit(); await wait(); assert.deepEqual([b.asked, b.look], [0, 1], 'a second tab, or the page opened again halfway, asks nothing and says to look');
  b.door.here = 'preprod'; const there = b.deposit(); await wait(); assert.equal(b.asked, 1, 'the other network is not held up'); b.end(); await there;
  a.end(); await first; assert.deepEqual(disk, {}, 'it went through: no note'); a.deposit(); await wait(); assert.equal(a.asked, 1, 'the second half of a double click, after a wallet that answered at once'); later(); const no = a.deposit(); await wait(); a.end('rejected'); await no; assert.deepEqual([a.look, Object.keys(disk).length], [0, 0], 'a clear no: no note');
  const odd = a.deposit(); await wait(); a.end('unsure'); await odd; a.deposit(); await wait(); assert.deepEqual([a.asked, a.look], [3, 2], 'nobody knows how it ended: not again until they have looked');
  delete disk['net.preview.open']; const m = page(); const moving = m.deposit(); await wait(); m.door.here = 'preprod'; m.end(); await moving; assert.deepEqual([m.look, m.said, Object.keys(disk)], [1, ['preview', '1AM'], ['net.preview.open']], 'the wallet moved during the send, and the page went along: the note stays, for where it was sent'); m.door.here = 'preview'; m.deposit(); await wait(); assert.equal(m.asked, 1);
  delete disk['net.preview.open']; const n = page(); const slow = n.deposit(); await wait(); delete disk['net.preview.open']; n.door.at = 'preprod'; n.end(); await slow; assert.deepEqual([n.look, Object.keys(disk)], [1, ['net.preview.open']], 'they had looked already, and then a yes from a wallet that had moved: the note is back');
  delete disk['net.preview.open']; const w = page(); const closed = w.deposit(); await wait(); delete disk['net.preview.open']; w.end('unsure'); await closed; assert.deepEqual([w.look, Object.keys(disk)], [1, ['net.preview.open']], 'another tab said "I’ve looked" while the wallet was still asking: the note is back'); w.deposit(); await wait(); assert.equal(w.asked, 1);
  delete disk['net.preview.open']; for (const change of [(d) => { d.wallet = { id: 'b', name: 'Lace', kind: 'lace' }; }, (d) => { d.here = 'preprod'; }]) { const x = page(); let go; x.door.guard = () => new Promise((r) => { go = () => r({ ok: true }); }); const slowly = x.deposit(); await wait(); change(x.door); go(); await slowly; assert.equal(x.asked, 0, 'pressed for one wallet on one network, and it changed while the guard waited'); assert.match(x.shown.at(-1), /Nothing was sent\. Press again\./); assert.deepEqual(disk, {}); }
  const c = page(); const gone = c.deposit(); await wait(); c.door.wallet = { id: 'b', name: 'Lace', kind: 'lace' }; c.end('Wallet UI disconnected'); await gone; assert.match(c.shown.at(-1), /^1AM didn’t say how this ended.*activity in 1AM/, 'they took another wallet meanwhile: it names the one that was asked'); assert.equal(c.look, 1);
});
await t('the guide never tells a page to delete what people can’t get again', async () => {
  const p = fs.readFileSync(path.join(ROOT, 'references/wire-it-in.md'), 'utf8').split('\n').find((l) => l.startsWith('**Did your page keep things before')); assert.match(p, /can’t get again \(a receipt[^)]*\), never delete/); assert.doesNotMatch(p, /delete the old key/);
});
await t('the guide’s own deposit(): a late answer to an old send leaves a newer one’s note alone, and a browser that keeps nothing is told nothing was sent', async () => {
  const code = /```js\nimport \{ explain \}[^\n]*\nimport \{ guardSend, netStorage \}[^\n]*\n\n(const notes = [\s\S]*?)```/.exec(fs.readFileSync(path.join(ROOT, 'references/wire-it-in.md'), 'utf8'))[1].replace('forMs: 300_000', 'forMs: 25'); assert.match(code, /forMs: 25/, 'with the time limit the guide advises');
  const b = box(); let blocked = false; const storage = () => { if (blocked) throw new Error('The operation is insecure.'); return b; };
  const ends = []; const shown = []; let look = 0; const door = { here: 'preview', api: { getConnectionStatus: async () => ({ status: 'connected', networkId: 'preview' }) }, wallet: { id: 'a', name: '1AM', kind: '1am' }, state: { wallet: { id: 'a' } }, check: async () => {}, guard: async () => ({ ok: true }), explain: (e) => ({ kind: e.kind === 'timeout' ? 'unsure' : e.message, text: e.message }) };
  const deposit = new Function('netStorage', 'door', 'sends', 'reallyDeposit', 'show', 'askThemToLook', 'explain', 'guardSend', 'list', `${code}; return deposit;`)((o) => M.netStorage({ ...o, storage }), door, M.inFlight(), () => new Promise((yes, no) => { ends.push({ yes, no }); }), (x) => shown.push(x), () => { look += 1; }, W.explain, M.guardSend, { name: 'x', default: 'preview', play: ['preview', 'preprod'], networks: { preview: {}, preprod: {} } }); const press = () => { later(); return deposit(); };
  for (const late of ['yes', 'no']) { // the old send went through after all, or was refused after all
    ends.length = 0; look = 0; await press(); assert.equal(look, 1, 'no answer in time: go and look'); b.removeItem('net.preview.open'); // “I’ve looked”
    await press(); assert.deepEqual([ends.length, look], [2, 2], 'a second one, also without an answer'); ends[0][late](new Error('rejected')); await wait(); await press(); assert.deepEqual([ends.length, look], [2, 3], `the second may still be out (the first: ${late})`);
    ends[1].yes(); await wait(); assert.equal(b.getItem('net.preview.open'), null, 'its own late answer does wipe it');
  }
  blocked = true; shown.length = 0; await press(); assert.equal(ends.length, 2, 'the wallet is not asked'); assert.match(shown.join(), /nothing was sent/i); assert.equal(look, 3, 'and nobody is sent to look for it');
});
await t('the example that sends: a late answer to an old send leaves a newer one alone, and another tab’s news doesn’t wipe what only this tab knows', async () => {
  const names = ['document', 'window', 'location', 'history', 'localStorage', 'midnight', 'addEventListener', 'removeEventListener']; const had = names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]); const put = (n, value) => Object.defineProperty(globalThis, n, { configurable: true, writable: true, value });
  let clock = null; const realTimer = globalThis.setTimeout; const news = [];
  try {
    const d = fakeDom(); for (const id of ['about', 'door', 'where', 'count', 'leave', 'msg', 'open', 'warn', 'looked']) { const e = d.createElement('div'); e.id = id; d.body.appendChild(e); }
    const $ = (id) => d.getElementById(id); const kept = box(); const asks = []; ss = box();
    const api = { getConnectionStatus: async () => ({ status: 'connected', networkId: 'preview' }), getConfiguration: async () => ({ networkId: 'preview' }), getUnshieldedBalances: async () => ({}), getShieldedBalances: async () => ({}), getDustBalance: async () => ({ balance: 1n, cap: 1n }), signData: () => new Promise((yes, no) => { asks.push({ yes, no }); }) };
    put('document', d); put('window', globalThis); put('location', new URL('http://x.test/example/sends.html?real')); put('history', { state: null, replaceState() {} }); put('localStorage', kept); put('midnight', { k: { rdns: 'com.example.w', name: 'W', apiVersion: '4.1.0', icon: '', connect: async () => api } });
    put('addEventListener', (k, f) => { if (k === 'storage') news.push(f); }); put('removeEventListener', () => {});
    globalThis.setTimeout = (f, ms, ...a) => { if (ms === 300_000) { clock = f; return realTimer(() => {}, 0); } return realTimer(f, ms, ...a); }; // the five minutes, when we say so
    await import('../example/sends.js'); const { __door: door } = globalThis; await door.connect('com.example.w'); await wait(20); const send = async () => { later(); $('leave').onclick(); await wait(15); };
    await send(); assert.equal(asks.length, 1); clock(); await wait(10); assert.match($('warn').textContent, /may or may not have been sent/); $('looked').onclick(); await wait(5); assert.equal($('leave').disabled, false);
    await send(); assert.equal(asks.length, 2); asks[0].yes(); await wait(10); assert.ok(kept.getItem('net.preview.open'), 'the second is still out, and another tab must know'); assert.doesNotMatch($('msg').textContent, /shore/, 'nothing says that the second one is done');
    asks[1].no(Object.assign(new Error('Wallet UI disconnected'), { code: 'InternalError' })); await wait(10); assert.equal($('leave').disabled, true); assert.match($('warn').textContent, /may or may not have been sent/); $('looked').onclick();
    await send(); clock(); await wait(10); $('looked').onclick(); await send(); clock(); await wait(10); asks[2].yes(); await wait(10); assert.equal($('leave').disabled, true, 'the newest may still be out'); asks[3].yes(); await wait(10); assert.equal($('leave').disabled, false, 'its own late answer clears it'); assert.equal($('count').textContent, '15', 'and it is counted'); assert.match($('msg').textContent, /shore/);
    kept.setItem = () => { throw new Error('full'); }; await send(); asks[4].no(Object.assign(new Error('Wallet UI disconnected'), { code: 'InternalError' })); await wait(10); assert.equal($('leave').disabled, true); for (const f of news) f({ key: 'sound' }); assert.equal($('leave').disabled, true, 'only this tab knows: another tab’s news changes nothing'); $('looked').onclick(); assert.equal($('leave').disabled, false);
    // Two tabs: the other one looked, and sent its own. Neither send's answer may hide or wipe the other's warning.
    const theirs = JSON.stringify({ id: 'other tab', text: 'Theirs may be out.' }); const disk = kept.getItem; let stored = null; kept.getItem = (k) => (k === 'net.preview.open' ? stored : disk(k)); kept.setItem = (k, v) => { stored = v; }; kept.removeItem = () => { stored = null; };
    await send(); stored = theirs; asks[5].no(Object.assign(new Error('Wallet UI disconnected'), { code: 'InternalError' })); await wait(10); assert.match($('warn').textContent, /may or may not have been sent/, 'this tab’s own is shown'); assert.equal(stored, theirs, 'and theirs is still there');
    stored = null; for (const f of news) f({ key: 'net.preview.open' }); assert.equal($('leave').disabled, true, 'theirs went through: ours still may be out'); assert.match(stored, /may or may not have been sent/, 'and now there is room for it, so a reload finds it'); $('looked').onclick(); assert.equal($('leave').disabled, false);
    await send(); stored = theirs; asks[6].no(Object.assign(new Error('Wallet UI disconnected'), { code: 'InternalError' })); await wait(10); $('looked').onclick(); assert.equal($('warn').textContent, 'Theirs may be out.', 'one look, one send'); $('looked').onclick(); assert.equal($('leave').disabled, false);
    kept.setItem = () => { throw new Error('full'); }; await send(); stored = theirs; asks[7].yes(); await wait(10); assert.equal(stored, theirs, 'our answer never wipes theirs'); assert.equal($('leave').disabled, true); $('looked').onclick();
    await wait(20); door.destroy();
  } finally { globalThis.setTimeout = realTimer; for (const [n, was] of had) { if (was) Object.defineProperty(globalThis, n, was); else delete globalThis[n]; } delete globalThis.__door; }
});
await t('the example that sends, when a second send costs something: no note, no send; and a warning that went along is taken back when it lands after all', async () => {
  const names = ['document', 'window', 'location', 'history', 'localStorage', 'midnight', 'addEventListener', 'removeEventListener']; const had = names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]); const put = (n, value) => Object.defineProperty(globalThis, n, { configurable: true, writable: true, value });
  const realTimer = globalThis.setTimeout; let clock = null;
  try {
    const d = fakeDom(); for (const id of ['about', 'door', 'where', 'count', 'leave', 'msg', 'open', 'warn', 'looked']) { const e = d.createElement('div'); e.id = id; d.body.appendChild(e); }
    const $ = (id) => d.getElementById(id); const kept = box(); const asks = []; ss = box(); let net = 'preview';
    const api = { getConnectionStatus: async () => ({ status: 'connected', networkId: net }), getConfiguration: async () => ({ networkId: net }), getUnshieldedBalances: async () => ({}), getShieldedBalances: async () => ({}), getDustBalance: async () => ({ balance: 1n, cap: 1n }), signData: () => new Promise((yes, no) => { asks.push({ yes, no }); }) };
    put('document', d); put('window', globalThis); put('location', new URL('http://x.test/example/sends.html?real&costs')); put('history', { state: null, replaceState() {} }); put('localStorage', kept); put('midnight', { k: { rdns: 'com.example.w', name: 'W', apiVersion: '4.1.0', icon: '', connect: async () => api } }); put('addEventListener', () => {}); put('removeEventListener', () => {});
    globalThis.setTimeout = (f, ms, ...a) => { if (ms === 300_000) { clock = f; return realTimer(() => {}, 0); } return realTimer(f, ms, ...a); };
    await import('../example/sends.js?costs'); const { __door: door } = globalThis; await door.connect('com.example.w'); await wait(20); assert.equal(door.state.connected, true);
    const set = kept.setItem; kept.setItem = () => { throw new Error('full'); }; later(); $('leave').onclick(); await wait(15); assert.equal(asks.length, 0, 'the wallet is not asked'); assert.match($('msg').textContent, /so nothing was sent/); assert.equal($('leave').disabled, false);
    kept.setItem = (k, v) => { if (String(v).length > 20) throw new Error('full'); set.call(kept, k, v); }; later(); $('leave').onclick(); await wait(15); assert.equal(asks.length, 0, 'almost full: a short test would have fitted, the note doesn’t'); assert.match($('msg').textContent, /so nothing was sent/); kept.setItem = set;
    later(); $('leave').onclick(); await wait(15); assert.equal(asks.length, 1); clock(); await wait(15); assert.match($('warn').textContent, /may or may not have been sent/);
    net = 'preprod'; await door.check(); assert.equal(door.state.face, 'question', door.state.now); await door.use(); await wait(20); assert.equal(door.here, 'preprod'); assert.match(door.state.notes.join(), /^On Preview: W didn’t say how this ended/);
    net = 'preview'; asks[0].yes(); await wait(20); assert.equal($('msg').textContent, 'Your pebble is on the Preview shore after all.');
    await door.check(); assert.equal(door.state.face, 'question', door.state.now); await door.use(); await wait(20); assert.equal(door.here, 'preview'); assert.match(door.state.notes.join(), /^Your pebble is on the Preview shore after all/, 'and back again: not "On Preprod: …"');
    door.destroy();
  } finally { globalThis.setTimeout = realTimer; for (const [n, was] of had) { if (was) Object.defineProperty(globalThis, n, was); else delete globalThis[n]; } delete globalThis.__door; }
});
await t('the example that sends: a press is for the wallet and the network it was made on; a yes that couldn’t be checked names no network; a no just before a move goes along', async () => {
  const names = ['document', 'window', 'location', 'history', 'localStorage', 'midnight', 'addEventListener', 'removeEventListener']; const had = names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]); const put = (n, value) => Object.defineProperty(globalThis, n, { configurable: true, writable: true, value });
  try {
    const d = fakeDom(); for (const id of ['about', 'door', 'where', 'count', 'leave', 'msg', 'open', 'warn', 'looked']) { const e = d.createElement('div'); e.id = id; d.body.appendChild(e); }
    const $ = (id) => d.getElementById(id); const asks = []; ss = box(); const at = { A: 'preview', B: 'preview' }; let hold = null; let mute = false;
    const wallet = (n) => ({ rdns: `com.example.${n}`, name: n, apiVersion: '4.1.0', icon: '', connect: async () => ({ getConnectionStatus: async () => { if (n === 'A' && hold) await hold; if (mute) throw new Error('no idea'); return { status: 'connected', networkId: at[n] }; }, getConfiguration: async () => { if (mute) throw new Error('no idea'); return { networkId: at[n] }; }, getUnshieldedBalances: async () => ({}), getShieldedBalances: async () => ({}), getDustBalance: async () => ({ balance: 1n, cap: 1n }), signData: () => new Promise((yes, no) => { asks.push({ n, yes, no }); }) }) });
    put('document', d); put('window', globalThis); put('location', new URL('http://x.test/example/sends.html?real')); put('history', { state: null, replaceState() {} }); put('localStorage', box()); put('midnight', { a: wallet('A'), b: wallet('B') }); put('addEventListener', () => {}); put('removeEventListener', () => {});
    await import('../example/sends.js?press'); const { __door: door } = globalThis; const press = async () => { later(); $('leave').onclick(); await wait(15); };
    await door.connect('com.example.A'); await wait(20); assert.equal(door.state.connected, true, door.state.now);
    let go; hold = new Promise((r) => { go = r; }); await press(); door.disconnect(); await door.connect('com.example.B'); await wait(20); assert.equal(door.state.wallet.name, 'B'); hold = null; go(); await wait(30);
    assert.equal(asks.length, 0, 'B never heard of it'); assert.equal($('msg').textContent, 'The wallet or the network changed after you pressed. Nothing was sent. Press again.'); assert.equal($('leave').disabled, false);
    // B says yes, and then nothing more: which network it is on by now, nobody knows
    await press(); assert.equal(asks.length, 1); mute = true; asks[0].yes(); for (let i = 0; i < 300 && !/yes/.test($('msg').textContent); i += 1) await wait(10); assert.match($('msg').textContent, /^B said yes\. Then it didn’t tell this page which network it is on/); assert.doesNotMatch($('msg').textContent, /shore/); assert.equal($('leave').disabled, false); mute = false; await door.check(); await wait(20);
    // a no while the door asks "Use Preprod now?"
    if (!door.state.connected) { door.disconnect(); await door.connect('com.example.B'); await wait(20); } await press(); assert.equal(asks.length, 2, $('msg').textContent); at.B = 'preprod'; await door.check(); assert.equal(door.state.face, 'question', door.state.now); asks[1].no(Object.assign(new Error('User rejected'), { code: 'Rejected' })); await wait(15); await door.use(); await wait(20); assert.equal(door.here, 'preprod'); assert.match(door.state.notes.join(), /^On Preview: B didn’t get a yes\. Nothing was sent/);
    // the same wallet, but let go and taken again on the other network while the guard waits
    door.disconnect(); at.A = 'preprod'; await door.connect('com.example.A'); await wait(20); assert.equal(door.state.connected, true, door.state.now); hold = new Promise((r) => { go = r; }); await press(); door.disconnect(); hold = null; at.A = 'preview'; await door.connect('com.example.A'); await wait(20); if (door.state.face === 'question') await door.use(); await wait(20); assert.deepEqual([door.here, door.state.connected], ['preview', true]);
    go(); await wait(30); assert.equal(asks.length, 2, 'pressed on Preprod, so nothing is asked for Preview'); assert.match($('msg').textContent, /Nothing was sent\. Press again\./);
    // the wallet they let go of is fine, the new one is elsewhere: nothing untrue about either
    hold = new Promise((r) => { go = r; }); await press(); door.disconnect(); hold = null; at.B = 'preprod'; await door.connect('com.example.B'); await wait(20); go(); await wait(30); assert.match($('msg').textContent, /^The wallet or the network changed/); assert.equal(asks.length, 2);
    // a no while the door asks, then "Stay", then they let go of it: it doesn't come back at a later move
    door.disconnect(); at.B = 'preview'; await door.connect('com.example.B'); await wait(20); assert.equal(door.here, 'preview'); await press(); assert.equal(asks.length, 3, $('msg').textContent); at.B = 'preprod'; await door.check(); asks[2].no(Object.assign(new Error('User rejected'), { code: 'Rejected' })); await wait(15); door.stay(); door.disconnect(); $('door').handlers.click({}); await door.connect('com.example.B'); await wait(20); if (door.state.face === 'question') await door.use(); await wait(20); assert.equal(door.here, 'preprod'); assert.doesNotMatch(door.state.notes.join(), /didn’t get a yes/);
    let stopped = 0; const key = (k, repeat) => $('leave').handlers.keydown({ key: k, repeat, preventDefault: () => { stopped += 1; } }); key('Enter', false); key('Tab', true); assert.equal(stopped, 0, 'a held Tab goes on to the next button'); key('Enter', true); assert.equal(stopped, 1, 'a held Enter key is one press');
    door.destroy();
  } finally { for (const [n, was] of had) { if (was) Object.defineProperty(globalThis, n, was); else delete globalThis[n]; } delete globalThis.__door; }
});
await t('the example that sends: a line about a wallet goes when they let go of that wallet, locked or not; a line about a sent pebble stays', async () => {
  const names = ['document', 'window', 'location', 'history', 'localStorage', 'midnight', 'addEventListener', 'removeEventListener']; const had = names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]); const put = (n, value) => Object.defineProperty(globalThis, n, { configurable: true, writable: true, value });
  pretend.reset(); pretend.auto = true;
  try {
    const d = fakeDom(); for (const id of ['about', 'door', 'where', 'count', 'leave', 'msg', 'open', 'warn', 'looked']) { const e = d.createElement('div'); e.id = id; d.body.appendChild(e); }
    const $ = (id) => d.getElementById(id); const msg = () => $('msg').textContent; ss = box();
    put('document', d); put('window', globalThis); put('location', new URL('http://x.test/example/sends.html?real')); put('history', { state: null, replaceState() {} }); put('localStorage', box()); put('midnight', pretend.midnight); put('addEventListener', () => {}); put('removeEventListener', () => {});
    await import('../example/sends.js?let-go'); const { __door: door } = globalThis; const leave = async () => { later(); $('leave').onclick(); await wait(30); };
    const press = async (fn) => { fn(); $('door').handlers.click({}); await wait(10); }; // a browser hands the press to the button first, then to the box around it
    const ids = Object.fromEntries(M.listWallets(pretend.midnight).map((w) => [w.kind, w.id])); pretend.flip('lace', 'preview');
    for (const kind of ['1am', 'lace']) {
      await door.connect(ids[kind]); await wait(20); assert.equal(door.state.connected, true, kind); pretend.lock(kind); if (kind === 'lace') { await door.check(); assert.equal(door.state.face, 'locked'); }
      await leave(); assert.match(msg(), /is locked\. Nothing was sent/, kind); await press(() => {}); assert.match(msg(), /is locked/, `${kind}: a press that lets go of nothing leaves the line`);
      await press(() => door.disconnect()); assert.equal(door.state.face, 'idle'); assert.equal(msg(), '', `${kind}: let go, so its line is gone`); pretend.unlock(kind);
    }
    await door.connect(ids['1am']); await wait(20); await leave(); assert.match(msg(), /^Your pebble is on the Preview shore/); assert.equal($('count').textContent, '13'); $('leave').onclick(); await wait(30); assert.equal($('count').textContent, '13', 'a double click is one pebble, also when the wallet answers at once'); for (let i = 0; i < 4; i += 1) { ahead += 700; Date.now = () => realNow() + ahead; $('leave').onclick(); await wait(15); } assert.equal($('count').textContent, '13', 'and so is a held Enter key'); later(); await press(() => door.disconnect()); assert.match(msg(), /^Your pebble is on the Preview shore/, 'that one is still true');
    await door.connect(ids.lace); await wait(20); pretend.lock('lace'); await door.check(); pretend.unlock('lace'); await door.check(); await wait(10); assert.equal(door.state.connected, true); assert.match(msg(), /^Your pebble is on/, 'also after a lock and an unlock'); await press(() => door.disconnect());
    // They let go of 1AM while it asks, take Lace, and then answer in 1AM.
    pretend.auto = false; const answer = async (a) => { for (let i = 0; i < 20 && pretend.open['1am']?.what !== 'sign'; i += 1) await wait(10); door.disconnect(); await door.connect(ids.lace); await wait(20); assert.equal(door.state.wallet.kind, 'lace'); pretend.answer('1am', a); await wait(20); };
    pretend.state.lace.allowed = true; for (const a of ['no', 'close']) { door.connect(ids['1am']); await wait(20); pretend.answer('1am', 'yes'); await wait(20); assert.equal(door.state.connected, true); $('leave').onclick(); await answer(a); const said = a === 'no' ? msg() : $('warn').textContent; assert.match(said, /^1AM didn’t /, a); assert.doesNotMatch(said, /Lace/, a); assert.equal($('leave').disabled, a === 'close'); door.disconnect(); }
    // The same with a yes. 1AM stayed on Preview, so it landed there, wherever Lace is. A Lace that moved after it was let go: nobody knows.
    pretend.flip('lace', 'preprod'); door.connect(ids['1am']); await wait(20); pretend.answer('1am', 'yes'); await wait(20); $('looked').onclick(); later(); $('leave').onclick(); await answer('yes'); assert.match(msg(), /^Your pebble is on the Preview shore/, 'the wallet that was asked is still on Preview'); assert.equal($('leave').disabled, false); door.disconnect();
    pretend.flip('lace', 'preview'); await door.connect(ids.lace); await wait(20); assert.equal(door.state.connected, true); later(); $('leave').onclick(); for (let i = 0; i < 20 && pretend.open.lace?.what !== 'sign'; i += 1) await wait(10); door.disconnect(); pretend.flip('lace', 'preprod'); pretend.answer('lace', 'yes'); await wait(20); assert.match($('warn').textContent, /^Your pebble may still land on Midnight Preview.*You asked Lace\.$/); assert.equal($('leave').disabled, true); assert.doesNotMatch(msg(), /shore/);
    // 1AM moves during the send: the door hears it, and asks.
    door.disconnect(); $('looked').onclick(); door.connect(ids['1am']); await wait(20); if (pretend.open['1am']) pretend.answer('1am', 'yes'); await wait(20); assert.equal(door.state.connected, true); later(); $('leave').onclick(); for (let i = 0; i < 20 && pretend.open['1am']?.what !== 'sign'; i += 1) await wait(10); pretend.flip('1am', 'preprod'); pretend.answer('1am', 'yes'); await wait(30); assert.match($('warn').textContent, /You asked 1AM\.$/); assert.equal(door.state.face, 'question', door.state.now);
    // They go along: the page on the other network says what may still be out on the first.
    const moved = door.use(); await wait(20); if (pretend.open['1am']) pretend.answer('1am', 'yes'); await moved; await wait(20); assert.equal(door.here, 'preprod'); assert.match(door.state.notes.join(), /^Your pebble may still land on Midnight Preview.*You asked 1AM\.$/); assert.equal($('warn').textContent, '');
    // The answer comes while the page is leaving: the page on the other network says how it ended, a yes and a no.
    const asked = async (k) => { for (let i = 0; i < 20 && pretend.open[k]?.what !== 'sign'; i += 1) await wait(10); }; const go = async (k, a) => { const m = door.use(); await wait(20); assert.equal(door.state.face, 'moving'); pretend.answer(k, a); await m; await wait(20); };
    door.disconnect(); await door.connect(ids.lace); await wait(20); assert.deepEqual([door.here, door.state.connected], ['preprod', true]); $('looked').onclick(); later(); $('leave').onclick(); await asked('lace'); door.disconnect(); pretend.flip('1am', 'preview'); door.connect(ids['1am']); await wait(20); if (pretend.open['1am']) pretend.answer('1am', 'yes'); await wait(20); assert.equal(door.state.face, 'question', door.state.now);
    await go('lace', 'yes'); assert.equal(door.here, 'preview'); assert.equal(door.state.notes.join(), 'Your pebble is on the Preprod shore.');
    door.disconnect(); $('looked').onclick(); pretend.flip('lace', 'preview'); await door.connect(ids.lace); await wait(20); assert.equal(door.state.connected, true); later(); $('leave').onclick(); await asked('lace'); pretend.flip('lace', 'preprod'); await door.check(); assert.equal(door.state.face, 'question');
    await go('lace', 'no'); assert.equal(door.here, 'preprod'); assert.match(door.state.notes.join(), /^On Preview: Lace didn’t get a yes\. Nothing was sent/); assert.equal($('leave').disabled, false);
    door.destroy();
  } finally { pretend.reset(); for (const [n, was] of had) { if (was) Object.defineProperty(globalThis, n, was); else delete globalThis[n]; } delete globalThis.__door; }
});
await t('second outside review: the page is never told to leave after a Stay, a move that took too long, or a door that is gone', async () => {
  for (const how of ['stay', 'late', 'gone']) {
    const sends = M.inFlight(); let done; const left = []; const r = await on('1am', 'preprod', { opts: { sends, leaveMs: how === 'late' ? 25 : 20_000, beforeLeave: async ({ to }) => { left.push(to); } } });
    const p = sends.run('a', () => new Promise((ok) => { done = ok; })); await r.press('Use Preprod', 2); if (how === 'stay') await r.press('Stay on Preview'); else if (how === 'gone') r.door.destroy(); else await wait(50);
    assert.ok(r.heard.includes('stayed off preprod'), how); done(); await p; await wait(15); assert.deepEqual(left, [], how); assert.equal(await sends.run('b', () => 5), 5, how); r.door.destroy();
  }
});
await t('second outside review: sends start again when the page draws a new door while it moves, or lets go and then can’t move', async () => {
  const sends = M.inFlight(); const r = await on('1am', 'preprod', { opts: { sends, onNetwork: async () => { r.door.destroy(); } } }); await r.press('Use Preprod'); assert.equal(r.door.state.face, 'gone'); assert.equal(await sends.run('a', () => 1), 1, 'a new door with the same tracker');
  const q = await on('1am', 'preprod', { opts: { sends, onNetwork: async () => { q.door.disconnect(); throw new Error('x'); } } }); await q.press('Use Preprod'); assert.equal(q.door.here, 'preview'); assert.equal(await sends.run('b', () => 2), 2, 'let go, and the move failed'); assert.ok(q.heard.includes('stayed off preprod'), 'and the page hears that it stayed'); q.door.destroy();
  let fail; let times = 0; const n = await on('1am', 'preprod', { opts: { sends, onNetwork: () => { times += 1; return times === 1 ? new Promise((_, no) => { fail = no; }) : new Promise(() => {}); } } }); await n.press('Use Preprod'); n.door.disconnect(); await n.press('Connect 1AM'); await n.press('Use Preprod'); assert.deepEqual([times, n.door.state.face], [2, 'moving']);
  fail(new Error('x')); await wait(15); await assert.rejects(sends.run('c', () => 3), /switching networks/, 'an old move that fails frees nothing while a newer one is under way'); n.door.destroy();
});
await t('second outside review: a door that is gone still answers, and a wallet’s own network name is cut short and cleaned before a send says it', async () => {
  const r = await on('1am', 'preview'); r.door.destroy(); assert.equal(r.door.state.face, 'gone'); assert.deepEqual(r.door.state.buttons, []);
  const g = await M.guardSend({ here: 'preview', list: BOTH, wallet: 'W', api: { getConnectionStatus: async () => ({ status: 'connected', networkId: `a\u202e${'b'.repeat(5000)}` }) } }); assert.equal(g.code, 'NetworkMoved'); assert.ok(g.text.length < 140, String(g.text.length)); assert.doesNotMatch(g.text, /\u202e/);
});
await t('router: a socket can’t send the header, so it names its network in its address, and is refused if it doesn’t', async () => {
  const env = { NET_PREVIEW: { fetch: async () => ({ status: 101 }) } };
  const go = (u, more = {}) => R.routeByNetwork(new Request(`https://example.com${u}`, { headers: { upgrade: 'WebSocket', cookie: 'mn_net=preprod', ...more } }), env, { here: 'preprod', bindings: { preview: 'NET_PREVIEW' } });
  assert.equal((await go('/live'))?.status, 421, 'the cookie is shared by two tabs: never go by it'); assert.equal(await go('/live?net=preprod'), null); assert.equal(await go('/live', { 'x-mn-net': 'preprod' }), null); for (const id of ['mainnet', 'nope', '']) assert.equal((await go(`/live?net=${id}`))?.status, 421, id);
  const seen = []; env.NET_PREVIEW.fetch = async (q) => { seen.push(q); return { status: 101 }; }; assert.equal((await go('/live?net=preview')).status, 101); assert.equal(seen.length, 1);
  assert.equal(await R.routeByNetwork(seen[0], {}, { here: 'preview' }), null, 'the Worker it went to answers it');
});

console.log(failed.length ? failed.map((f) => `FAIL ${f}`).join('\n') : '');
console.log(`self-test: ${passed} ok, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
