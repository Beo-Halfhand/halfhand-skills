// Pretend wallets for the demo page and the tests: no extension, no tokens, nothing real. They act the way the real wallets' own
// code reads (1AM 6.4.37 and Lace 2.5.3; references/wallets.md says what was read and when). They are not a recording of either.
//
// What the first version of this file got wrong, and why 191 checks missed what a person saw in a few minutes: it answered
// connect() straight away and never opened a window. The real 1AM opens its window FIRST and compares networks inside it, so
// a wrong network means a window with nothing to approve. This version counts windows, and says which of them were empty.
//
// 1AM starts on Preview and Lace on Preprod. What you change, `auto` too, stays for the tab, also after a reload; __pretend.reset() starts over.
// Drive them from the demo page's own buttons, or from the console:
//   __pretend.flip('1am', 'preprod')   the person switches that wallet's network; any other name is one the page doesn't know
//   __pretend.lock('lace')             it locks; __pretend.unlock('lace')
//   __pretend.drop('lace')             the person takes this site off the wallet's list
//   __pretend.expire('1am')            the connection is a day old;  __pretend.account('1am')  another account was picked
//   __pretend.mode('1am', 'reject')    how it answers the next connect: 'ok' | 'reject' | 'closed' (window closed, no answer) |
//                                      'hang' (never answers) | 'dead' (the extension restarted) | 'slow' (3 seconds)
//   __pretend.auto = false             windows now wait for __pretend.answer(kind, 'yes' | 'no' | 'close')
//   __pretend.state['1am']             connects, asks (times something showed in its window), windows (new ones opened),
//                                      empty (windows with nothing to approve), strays (windows no connect asked for)

const err = (code, reason) => Object.assign(new Error(reason), { type: 'DAppConnectorAPIError', code, reason });
const NIGHT = '0'.repeat(64);
const D = 1_000_000_000_000_000n; // one DUST
const HOLDINGS = {
  '1am': { preview: [20_000_000n, 13n * D / 10n, 100n * D], preprod: [5_000_000n, 4n * D / 10n, 25n * D], mainnet: [0n, 0n, 0n] },
  lace: { preview: [5_000_000_000n, 0n, 0n], preprod: [2_000_000_000n, 0n, 0n], mainnet: [0n, 0n, 0n] },
};
const icon = (body) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${body}</svg>`)}`;
const FACE = {
  '1am': { rdns: 'com.midnight.1am', name: '1AM', apiVersion: '4.0.0', icon: icon('<rect width="32" height="32" rx="8" fill="#1b2350"/><path d="M21 21.5A9 9 0 1 1 15 6.6a7.2 7.2 0 0 0 6 14.9z" fill="#f3e9c6"/>') },
  lace: { rdns: 'io.lace.wallet', name: 'lace', apiVersion: '4.1.0-canary.pretend', icon: icon('<rect width="32" height="32" rx="8" fill="#fff"/><g fill="none" stroke="#7c4dff" stroke-width="2.6"><circle cx="12" cy="13" r="5"/><circle cx="20" cy="13" r="5"/><circle cx="16" cy="20" r="5"/></g>') }, // it really calls itself "lace"
};

const g = globalThis;
const KEY = 'pretend-wallets'; // a real wallet outlives a page reload, so these do too
const fresh = (net) => ({ net, locked: false, mode: 'ok', synced: true, account: 1, session: null, reason: null, allowed: false, bound: null, accounts: 1, blockedUntil: 0, connects: 0, asks: 0, windows: 0, empty: 0, strays: 0 });
const kept = (() => { try { return JSON.parse(g.sessionStorage.getItem(KEY)); } catch { return null; } })();
const state = { '1am': { ...fresh('preview'), ...kept?.['1am'] }, lace: { ...fresh('preprod'), ...kept?.lace } };
const save = () => { try { g.sessionStorage.setItem(KEY, JSON.stringify({ ...state, auto: pretend.auto })); } catch { /* storage blocked: they start fresh */ } };
const open = { '1am': null, lace: null }; // the wallet's own window: { what, resolve }
const unlocks = { '1am': [], lace: [] };
const listeners = new Set();
const changed = () => { save(); for (const f of listeners) f(); };

const ASKS = ['approve', 'sign']; // the person has to answer these
/** Something shows in the wallet's own window. Resolves 'yes' | 'no' | 'close'. */
function show(kind, what) {
  const s = state[kind];
  s.asks += 1;
  if (!open[kind]) s.windows += 1;
  if (what === 'empty') { s.empty += 1; open[kind] = { what, resolve: () => {} }; closeSoon(kind); changed(); return Promise.resolve('yes'); }
  return new Promise((resolve) => {
    open[kind] = { what, resolve };
    if (pretend.auto) { open[kind] = { what: 'home', resolve: () => {} }; closeSoon(kind); resolve('yes'); }
    changed();
  });
}
const closing = {};
function closeSoon(kind) { // left open after an answer, as the real one is; a person closes it a moment later
  clearTimeout(closing[kind]);
  closing[kind] = setTimeout(() => { if (open[kind] && !ASKS.includes(open[kind].what)) { open[kind] = null; changed(); } }, 1200);
  closing[kind].unref?.();
}
const whenUnlocked = (kind) => (state[kind].locked ? new Promise((ok) => { unlocks[kind].push(ok); }) : Promise.resolve());
const hold = (kind) => { const [night, dust, cap] = HOLDINGS[kind][state[kind].net] ?? [0n, 0n, 0n]; return { night, dust, cap }; };
const config = (kind) => ({ networkId: state[kind].net, indexerUri: `https://indexer.${state[kind].net}.invalid/graphql`, indexerWsUri: '', substrateNodeUri: '', ...(kind === 'lace' ? { proverServerUri: 'http://localhost:6300' } : {}) });

async function trouble(kind) { // what can go wrong before a wallet gets as far as asking
  const m = state[kind].mode;
  if (m === 'dead') throw new Error('Extension context invalidated.');
  if (m === 'hang') { show(kind, 'approve'); await new Promise(() => {}); }
  if (m === 'slow') await new Promise((r) => { setTimeout(r, pretend.slowMs); });
}
async function approval(kind, what = 'approve') {
  const m = state[kind].mode;
  const a = m === 'reject' ? (await show(kind, 'home'), 'no') : m === 'closed' ? (await show(kind, 'home'), 'close') : await show(kind, what);
  if (open[kind]) { open[kind] = a === 'close' ? null : { what: 'home', resolve: () => {} }; if (a !== 'close') closeSoon(kind); }
  changed();
  return a;
}

/** signData, once the wallet is unlocked: it shows the words and asks. Nothing is really signed here. */
async function sign(kind, data) {
  const a = await approval(kind, 'sign');
  if (a === 'close') throw err(kind === 'lace' ? 'Rejected' : 'InternalError', kind === 'lace' ? 'User denied the request' : 'Wallet UI disconnected');
  if (a !== 'yes') throw err('Rejected', kind === 'lace' ? 'User denied the request' : 'User rejected the request');
  return { data, signature: 'pretend', verifyingKey: 'pretend' };
}

// ---------- 1AM ----------
const one = state['1am'];
/** 1AM's own check, run by every call: a connection made on another network or account is thrown away, and only the first caller hears why. */
function check1am() {
  const s = one.session;
  const why = !s ? null : s.net !== one.net ? 'Network changed — please reconnect' : s.account !== one.account ? 'Wallet account changed — please reconnect' : s.old ? 'Connection expired — please reconnect' : '';
  if (why === '') return;
  one.session = null; save();
  throw err('Disconnected', why ?? 'Not connected to wallet');
}
const api1am = () => {
  const born = one.connects; let read = false;
  const balances = async (f) => {
    check1am();
    if (!one.synced) {
      if (one.locked) throw err('InternalError', 'Wallet is locked — open 1AM to unlock it');
      if (!read) { read = true; if (!open['1am']) one.strays += 1; show('1am', 'home'); }
      throw err('InternalError', 'Wallet is syncing — open 1AM and wait for sync to finish');
    }
    return f(hold('1am')); // answered from what 1AM remembers, even while it is locked
  };
  return {
    born,
    async getConnectionStatus() { try { check1am(); } catch { return { status: 'disconnected' }; } return { status: 'connected', networkId: one.net }; },
    async getConfiguration() { check1am(); return config('1am'); },
    getUnshieldedBalances: () => balances((h) => (h.night ? { [NIGHT]: h.night } : {})),
    getShieldedBalances: () => balances(() => ({})),
    getDustBalance: () => balances((h) => ({ balance: h.dust, cap: h.cap })),
    async signData(data) { check1am(); if (one.locked) throw err('InternalError', 'Wallet is locked — open 1AM to unlock it'); return sign('1am', data); }, // locked: no at once, no window
    async hintUsage() { check1am(); },
  };
};
async function connect1am(networkId) {
  one.connects += 1;
  if (one.mode === 'dead') await trouble('1am');
  try { check1am(); save(); return api1am(); } catch { /* no live connection: it has to ask */ }
  await trouble('1am');
  if (Date.now() < one.blockedUntil) throw err('Rejected', 'Connection was denied — all requests from this origin are blocked');
  if (open['1am']?.what === 'approve') throw err('InternalError', 'Connection request already pending — please wait');
  if (one.locked) { show('1am', 'unlock'); await whenUnlocked('1am'); }
  if (networkId && networkId !== one.net) { // its window is open by now, and has nothing in it to approve
    show('1am', 'empty');
    throw err('InvalidRequest', `Network mismatch. Wallet is on ${one.net}, requested ${networkId}. Switch networks in 1AM and try again.`);
  }
  const a = await approval('1am');
  if (a === 'close') throw err('InternalError', 'Wallet UI disconnected');
  if (a !== 'yes') { one.blockedUntil = Date.now() + pretend.blockMs; save(); throw err('Rejected', 'User rejected the connection'); }
  one.session = { net: one.net, account: one.account, old: false };
  save();
  return api1am();
}

// ---------- Lace ----------
const lace = state.lace;
function checkLace() {
  if (lace.locked) throw err('Rejected', 'Wallet is locked. Please unlock the wallet first.');
  if (!lace.allowed) throw err('InvalidRequest', 'Unauthorized request origin');
}
const laceBalances = async (f) => {
  checkLace();
  if (lace.bound !== lace.net) { lace.strays += 1; show('lace', 'unlock'); throw err('InternalError', 'Wallet is unavailable'); } // the account it lent this site is the other network's
  return f(hold('lace'));
};
async function connectLace(networkId) {
  lace.connects += 1;
  await trouble('lace');
  if (!lace.allowed || lace.accounts > 1) { // it opens its window only when it has something to ask
    if ((await approval('lace')) !== 'yes') throw err('Rejected', 'Access to wallet api denied');
    lace.allowed = true;
  }
  lace.bound = lace.net; save();
  if (networkId !== lace.net) throw err('InvalidRequest', ['preview', 'preprod', 'mainnet'].includes(networkId) ? 'Network ID mismatch' : `Invalid network ID: ${networkId}`);
  if (lace.locked) { show('lace', 'unlock'); await whenUnlocked('lace'); }
  return {
    async getConnectionStatus() { checkLace(); return { status: 'connected', networkId: lace.net }; },
    async getConfiguration() { checkLace(); return config('lace'); },
    getUnshieldedBalances: () => laceBalances((h) => (h.night ? { [NIGHT]: h.night } : {})),
    getShieldedBalances: () => laceBalances(() => ({})),
    getDustBalance: () => laceBalances((h) => ({ balance: h.dust, cap: h.cap })),
    async signData(data) { checkLace(); return sign('lace', data); },
    async hintUsage() { throw new Error('Method not implemented.'); },
  };
}

const midnight = {};
midnight[g.crypto?.randomUUID?.() ?? `k${Math.random().toString(16).slice(2)}`] = { ...FACE.lace, connect: connectLace }; // Lace installs under a fresh key every load
midnight['1am'] = { ...FACE['1am'], connect: connect1am };
const pretend = {
  state, midnight, open, auto: kept?.auto ?? true, slowMs: 3000, blockMs: 3000,
  onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  answer(kind, a) { const w = open[kind]; if (!w) return; open[kind] = a === 'close' ? null : { what: 'home', resolve: () => {} }; if (a !== 'close') closeSoon(kind); w.resolve(a); changed(); },
  flip(kind, net) { state[kind].net = net; changed(); },
  mode(kind, m) { state[kind].mode = m; changed(); },
  lock(kind) { state[kind].locked = true; changed(); },
  unlock(kind) { state[kind].locked = false; if (open[kind]?.what === 'unlock') { open[kind] = { what: 'home', resolve: () => {} }; closeSoon(kind); } for (const f of unlocks[kind].splice(0)) f(); changed(); },
  drop(kind) { if (kind === '1am') one.session = null; else { lace.allowed = false; lace.bound = null; } changed(); },
  expire() { if (one.session) one.session.old = true; changed(); },
  account(kind) { state[kind].account += 1; changed(); },
  reset() { Object.assign(one, fresh('preview')); Object.assign(lace, fresh('preprod')); open['1am'] = null; open.lace = null; changed(); },
};
export { pretend };
g.window ??= g;
g.window.__pretend = pretend;
g.window.midnight ??= midnight; // a page with a real wallet keeps it: the demo hands the door the pretend ones itself
