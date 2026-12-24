// midnight-wallet-door, the quiet half: which network a page is on, which wallets this browser has, which network a connected wallet
// is on, what it holds, and two helpers for a page that sends (guardSend, inFlight). Nothing here draws anything. wallet-door.js
// sits on top of it. One browser module, no dependencies.
//
// Facts it relies on (Midnight's wallet interface 4.1.0, @midnightntwrk/dapp-connector-api, read 2026-11-27): connect(networkId)
// names the network the page wants; getConnectionStatus() gives { status: 'connected', networkId } or { status: 'disconnected' };
// getConfiguration() gives { networkId, ... }; balances come as { tokenType: bigint } and DUST as { balance, cap }; errors carry a
// code: 'Disconnected' | 'Rejected' | 'PermissionRejected' | 'InvalidRequest' | 'InsufficientFunds' | 'InternalError'. A wallet
// tells a page nothing by itself: there are no events, so a page has to ask.

import { NETWORKS, labelOf, networkOfAddress, normalizeNetworkId } from './networks.js';

export { NETWORKS, labelOf, networkOfAddress, normalizeNetworkId };
export const VERSION = '0.5.1';
export const COOKIE = 'mn_net';
const NOTE_KEY = 'mn_net.note';
const ASK_MS = 8000;
/** The unshielded NIGHT token type: 32 zero bytes (ledger-v9 unshieldedToken().raw). */
export const NIGHT = '0'.repeat(64);

// ---------- your page's list ----------

/**
 * Your page's network list, as plain data:
 *   { name, default, play: [ids], read: [ids], liveUrl? , networks: { <id>: { label?, contracts, indexer, ... } } }
 * `play`: networks a player can use your dapp on. `read`: networks it shows but doesn't act on (a read-only view). A network in
 * neither list is "not here yet": the page says so and sends nothing.
 * Mainnet is off in this version, whatever the list says: a list that names it (copied, or edited in a hurry) still gets "not on
 * mainnet", so real money can't come in through a typo. Turning it on is a code change you make on purpose, after your own review.
 */
// Ids are compared trimmed and lower-cased everywhere, so 'Mainnet' or 'mainnet ' in a list is still mainnet, and still off.
const norm = (id) => normalizeNetworkId(id);
const off = (id) => NETWORKS[norm(id)]?.test !== true;
const has = (ids, id) => (ids ?? []).some((x) => norm(x) === norm(id));
export const playsOn = (list, id) => !!norm(id) && !off(id) && has(list?.play, id);
export const onList = (list, id) => !!norm(id) && !off(id) && (playsOn(list, id) || has(list?.read, id));
/** The ids on the list that count (trimmed, lower case), play first. */
export const listed = (list) => [...new Set([...(list?.play ?? []), ...(list?.read ?? [])].map(norm))].filter((id) => onList(list, id));
export const listNames = (list) => listed(list).map(labelOf);

/** "Preprod and Preview", "Preprod, Preview and Mainnet". */
export function andList(words) {
  const w = [...words];
  if (w.length <= 1) return w.join('');
  return `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`;
}

// ---------- which network this page load is for ----------

const doc = () => (typeof document === 'undefined' ? null : document);

/** The network this browser chose last (the cookie), or null. */
export function chosenNetwork() {
  const d = doc();
  if (!d) return null;
  let jar = '';
  try { jar = d.cookie ?? ''; } catch { return null; } // a sandboxed frame throws on document.cookie: no saved choice
  const m = /(?:^|;\s*)mn_net=([a-z0-9-]{1,32})(?:;|$)/.exec(jar);
  return m ? m[1] : null;
}

/**
 * Remember a network from now on: a year, this site only. A server can read the same cookie.
 * Also drops ?net= from the address bar: it outranks the saved choice in startNetwork(), so a stale one would send the reload
 * straight back to the old network (found by driving the example page in a browser).
 */
export function setNetwork(id) {
  const d = doc();
  if (!d) return;
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
  try { d.cookie = `${COOKIE}=${encodeURIComponent(id)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`; } catch { return; } // cookies can't be written here: callers check chosenNetwork() and say so
  try {
    const u = new URL(location.href);
    if (u.searchParams.has('net')) { u.searchParams.delete('net'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); }
  } catch { /* no address bar to tidy (a test, a worker): the cookie is set, that's the part that matters */ }
}

/**
 * The network this page load is for, before any wallet is connected: ?net=<id> in the address, then the saved choice, then the
 * list's default. Only a network on the list counts; anything else falls through, and a default that isn't on the list gives the
 * first listed network. Throws when the list names no usable network. `search` and `saved` are for tests.
 */
export function startNetwork({ list, search = typeof location !== 'undefined' ? location.search : '', saved = chosenNetwork() } = {}) {
  const asked = normalizeNetworkId(new URLSearchParams(search).get('net'));
  for (const id of [asked, saved]) if (onList(list, id)) return norm(id);
  if (onList(list, list?.default)) return norm(list.default); // a default that isn't on the list (mainnet, a typo) is not a network
  const first = listed(list)[0];
  if (!first) throw new Error('the page’s list names no network it can run on (Preview or Preprod; mainnet is off)');
  return first;
}

// ---------- wallets ----------

/** How a wallet is known, from its rdns. Unknown wallets are 'other': treat them like Lace for network changes (the safe guess: Lace gives the page less to go on). */
export function walletKind(rdns) {
  if (rdns === 'com.midnight.1am') return '1am';
  if (rdns === 'io.lace.wallet') return 'lace';
  return 'other';
}

/**
 * The wallets on window.midnight, one per wallet. Wallets install under keys you can't predict (Lace uses a fresh UUID each load),
 * and the order of the keys is whichever extension loaded first: go by rdns, never by key or position, and never take "the first".
 * A wallet may inject more than once (one entry per API version it speaks): for one rdns the entry this page can use wins, then
 * the newest, whatever order they were injected in. Wallets with no rdns are told apart by name. `ok` is false when
 * apiVersion isn't 4.x (prerelease tags count: Lace says "4.1.0-canary…").
 * name, rdns and icon are the wallet's own words, like a browser's user agent: show the name as text (never as HTML), and treat
 * rdns as a label, not as proof of which wallet it is. The icon is kept only when it is an inline image (a data: URL), so showing
 * it can't call out to anyone.
 * Returns [{ id, key, name, rdns, kind, apiVersion, ok, icon, initial }], usable ones first, then A to Z: no wallet is ranked first.
 */
/** Control characters, and the ones that show nothing or turn the text around: a wallet's words never get to use them. */
export const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
/** Lace calls itself "lace" in its own code: a name all in small letters gets its capital, any other is left as it is. */
const nameOf = (n) => (n && n === n.toLowerCase() ? n[0].toUpperCase() + n.slice(1) : n);
const verParts = (v) => String(v).split(/[.\-+]/).slice(0, 3).map((x) => Number.parseInt(x, 10) || 0);
function better(a, b) {
  if (a.ok !== b.ok) return a.ok;
  const [x, y] = [verParts(a.apiVersion), verParts(b.apiVersion)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i];
  return String(a.key) < String(b.key);
}
export function listWallets(midnight = typeof window !== 'undefined' ? window.midnight : null) {
  const byId = new Map();
  let keys = [];
  try { keys = Object.keys(midnight ?? {}).sort(); } catch { return []; } // by key, so nothing below depends on injection order
  for (const key of keys) {
    try {
      const w = midnight[key]; // read one by one: an entry that throws hides only itself
      if (!w || typeof w.connect !== 'function') continue;
      const name = nameOf(String(w.name ?? '').replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)) || 'Unnamed wallet';
      const rawRdns = typeof w.rdns === 'string' ? w.rdns.trim().slice(0, 80) : '';
      const rdns = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(rawRdns) ? rawRdns : ''; // reverse-DNS characters only, so an rdns can never spell another wallet's "name:" id
      const apiVersion = String(w.apiVersion ?? '').slice(0, 40);
      const pic = w.icon; // read once: what was checked is what is shown
      const icon = typeof pic === 'string' && /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i.test(pic) && pic.length < 200_000 ? pic : '';
      const entry = { id: rdns || `name:${name}`, key, name, rdns, kind: walletKind(rdns), apiVersion, ok: /^4\./.test(apiVersion), icon, initial: w };
      if (!rdns) { // no rdns to tell two wallets apart: same-named ones are listed separately, in key order
        let n = 1; const base = entry.id;
        while (byId.has(entry.id)) { n += 1; entry.id = `${base}#${n}`; }
        byId.set(entry.id, entry);
        continue;
      }
      // One rdns, several entries (a wallet may inject one per connector version): keep the one this page can use, then the
      // newest, then the lower key. The answer must not depend on which entry happened to be injected first.
      const had = byId.get(entry.id);
      if (!had || better(entry, had)) byId.set(entry.id, entry);
    } catch { /* an entry that throws when read is not a wallet we can use */ }
  }
  return [...byId.values()].sort((a, b) => Number(b.ok) - Number(a.ok) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ---------- reading the wallet ----------

// A wallet's error is whatever the wallet threw: reading it must never throw in turn, or a wait that should end would not.
export const field = (e, k) => { try { return e?.[k]; } catch { return undefined; } };
/** The connector's error code, or null. Never throws. */
export const codeOf = (e) => { const c = field(e, 'code'); return typeof c === 'string' ? c : null; };
/** An error in its own words. Never throws. */
export function wordsOf(e) {
  for (const v of [field(e, 'reason'), field(e, 'message'), e]) {
    if (v === undefined || v === null) continue;
    try { return String(v); } catch { /* it can't be read as text: try the next */ }
  }
  return '';
}
function within(p, ms) {
  let t;
  const late = new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error('no answer'), { noAnswer: true })), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(t));
}

/**
 * Is this error "the session is over"? 1AM says code Disconnected. Lace never uses that code: it says InternalError "No account is
 * connected for this dApp", "Unauthorized request origin…" once the site is off its list, or its extension channel dies ("Remote API
 * … was shutdown"). A dead extension of any wallet gives the browser's own words, with no code. Code first, words second.
 */
export function isSessionLost(e) {
  if (!e) return false;
  if (codeOf(e) === 'Disconnected') return true;
  return /no account is connected|please reconnect|not connected to wallet|connection expired|network changed|unauthorized request origin/.test(wordsOf(e).toLowerCase()) || GONE.test(wordsOf(e));
}
const GONE = /extension context invalidated|remote api\b.*\bwas shutdown/i; // for good
const DROPPED = /receiving end does not exist|message port closed/i; // one message got lost: over only if the next one is too
/** Did the wallet's extension stop, update or restart under this page? Mostly only a reload of the page brings it back. */
export const isExtensionGone = (e) => { const t = wordsOf(e); return GONE.test(t) || DROPPED.test(t); };
const isLocked = (e) => /\bis locked\b/i.test(wordsOf(e));

/**
 * What network a connected wallet is on now: { status: 'connected', networkId } | { status: 'disconnected', error? } |
 * { status: 'unknown', error, locked, silent }: `locked` when the wallet said so, `silent` when it gave no answer in time. getConnectionStatus() first (made for this), getConfiguration().networkId if it can't say.
 * 'unknown' means a slow or odd answer: ask again, never act on it.
 */
export async function readWalletNetwork(api, { askMs = ASK_MS } = {}) {
  if (!api) return { status: 'disconnected' };
  try {
    const s = await within(Promise.resolve().then(() => api.getConnectionStatus()), askMs);
    if (s?.status === 'disconnected') return { status: 'disconnected' };
    const id = normalizeNetworkId(s?.networkId);
    if (s?.status === 'connected' && id) return { status: 'connected', networkId: id, via: 'status' };
  } catch (e) {
    if (isSessionLost(e)) return { status: 'disconnected', error: e };
    if (isLocked(e)) return { status: 'unknown', error: wordsOf(e), locked: true, silent: false }; // Lace, locked while connected
  }
  try {
    const c = await within(Promise.resolve().then(() => api.getConfiguration()), askMs);
    const id = normalizeNetworkId(c?.networkId);
    if (id) return { status: 'connected', networkId: id, via: 'configuration' };
    return { status: 'unknown', error: 'the wallet named no network', locked: false, silent: false };
  } catch (e) {
    if (isSessionLost(e)) return { status: 'disconnected', error: e };
    return { status: 'unknown', error: wordsOf(e), locked: isLocked(e), silent: field(e, 'noAnswer') === true, dropped: DROPPED.test(wordsOf(e)) ? e : null };
  }
}

/**
 * The wallet's network, when its refusal of connect() names it in 1AM's form: InvalidRequest "Network mismatch. Wallet is on <x>,
 * requested <y>. Switch networks in 1AM and try again." Only "wallet is on <x>" counts. Any other text that happens to hold a
 * network's name ("Unknown network: preview", "No account is connected for preprod") is not the wallet saying where it is, so it
 * gives null: never act on a guess. Lace says only "Network ID mismatch": null, and the door tries the other network on the page's list.
 * A caller must treat a named network equal to its own as no answer.
 */
export function networkOfError(e) {
  const text = wordsOf(e).toLowerCase();
  const on = /\bwallet is on ([a-z0-9-]{1,32})\b/.exec(text);
  return on ? normalizeNetworkId(on[1]) : null;
}
/** Is this a refusal about the network (either wallet's words)? Code first: both wallets use InvalidRequest for it. */
export function isNetworkRefusal(e) {
  const code = field(e, 'code');
  if (code && code !== 'InvalidRequest') return false;
  return /network id mismatch|network mismatch|\bwallet is on [a-z0-9-]+/i.test(wordsOf(e));
}

// ---------- what the wallet holds ----------

const STAR = 10n ** 6n; // 1 NIGHT = 10^6 STAR
const SPECK = 10n ** 15n; // 1 DUST = 10^15 SPECK
function units(n, unit, places) {
  const whole = n / unit;
  const frac = (n % unit).toString().padStart(String(unit).length - 1, '0').slice(0, places).replace(/0+$/, '');
  return `${whole.toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}
export const fmtNight = (star) => units(BigInt(star), STAR, 6);
export const fmtDust = (speck) => units(BigInt(speck), SPECK, 4);

/**
 * What the wallet holds on the network it is on now. Each read stands alone: one that fails is named, the others still show.
 * → { network, night: bigint|null, dust: { balance, cap }|null, shielded: number|null, failed: [names] }
 * `network` is the wallet's own answer (getConnectionStatus), never the page's: the point is to say where the money is.
 * With `only`, nothing is asked for unless the wallet is on that network.
 * `shielded` is how many shielded token types have a balance above zero.
 */
export async function readWallet(api, { askMs = ASK_MS, only = null } = {}) {
  const net = await readWalletNetwork(api, { askMs });
  const out = { network: net.status === 'connected' ? net.networkId : null, night: null, dust: null, shielded: null, failed: [], locked: false, syncing: false };
  if (net.status !== 'connected') { out.failed.push('network'); out.locked = !!net.locked; return out; }
  if (only && net.networkId !== only) return out; // Lace opens a window if it is asked for another network's account
  const ask = (name, fn) => within(Promise.resolve().then(fn), askMs).catch((e) => { out.failed.push(name); if (isLocked(e)) out.locked = true; if (/\bsyncing\b/i.test(wordsOf(e))) out.syncing = true; return null; }); // 1AM stays connected while it is locked; one that is locked and still catching up refuses these
  const [unshielded, shielded, dust] = await Promise.all([
    ask('NIGHT', () => api.getUnshieldedBalances()),
    ask('shielded tokens', () => api.getShieldedBalances()),
    ask('DUST', () => api.getDustBalance()),
  ]);
  if (unshielded) out.night = BigInt(unshielded[NIGHT] ?? 0);
  if (shielded) out.shielded = Object.values(shielded).filter((v) => BigInt(v) > 0n).length;
  if (dust) out.dust = { balance: BigInt(dust.balance ?? 0), cap: BigInt(dust.cap ?? 0) };
  return out;
}

/** What a readWallet() answer holds, in a few words: "5 tNIGHT and 0.4 DUST". Null when the wallet told us nothing. */
export function holdsText(c) {
  if (!c?.network) return null;
  const parts = [];
  const unit = NETWORKS[c.network]?.test !== false ? 'tNIGHT' : 'NIGHT'; // a test network's own unit
  if (c.night !== null) parts.push(c.night === 0n ? `no ${unit}` : `${fmtNight(c.night)} ${unit}`);
  if (c.dust) parts.push(c.dust.balance === 0n ? 'no DUST' : `${fmtDust(c.dust.balance)} DUST`);
  if (c.shielded) parts.push(`${c.shielded} kind${c.shielded === 1 ? '' : 's'} of private token`);
  return parts.length ? andList(parts) : null;
}

// ---------- plain words ----------

/**
 * What to tell a player about money or a place they left on the old network (a stake, a seat, a deposit, an open order).
 * It stays where it is: nothing on Midnight moves between networks. `what` names it ("your 20 tNIGHT stake"), `how` says how to get it back.
 */
export const leftBehindText = ({ what, from, how }) =>
  `${what[0].toUpperCase()}${what.slice(1)} stays on Midnight ${labelOf(from)}: tokens can’t cross networks. To get it back, ${how ?? `switch your wallet back to ${labelOf(from)} and cash it out there`}.`;

/** For a send that was running when the wallet changed network: where it may have landed, and that the page won't send it again. */
export const mayStillLandText = ({ what = 'That', from }) => `${what} may still land on Midnight ${labelOf(from)}. Check your wallet’s history there before trying again: this page won’t send it again by itself.`;

/** A line to show once on the next page, after the reload (what stayed behind on the old network, say). */
export function leaveNote(text) {
  try { sessionStorage.setItem(NOTE_KEY, String(text)); } catch { /* storage blocked: the note is lost, nothing else */ }
}
export function takeNote() {
  try { const t = sessionStorage.getItem(NOTE_KEY); sessionStorage.removeItem(NOTE_KEY); return t; } catch { return null; }
}

// ---------- browser storage, per network ----------

/**
 * The key your page keeps `key` under on network `here`. If one address serves every network, the browser's storage is shared
 * between them, and anything a network's server issued (a player token, a seat, a session, a claim) means nothing on another network.
 * (A first run of the pattern read one network's player token on another and the save failed with "That player token is not
 * valid.") So each network keeps its own copy. The home network (where the page was before it ran on more than one) keeps the bare
 * key, so its players keep what they have. `shared` names keys that belong to the browser, not a network (sound, the wallet
 * chosen, the terms read); a name ending in * is a prefix.
 */
export function netKey(key, { here, home, shared = [] } = {}) {
  const k = String(key);
  if (!here || here === home || k.startsWith('net.')) return k;
  if (shared.some((s) => (s.endsWith('*') ? k.startsWith(s.slice(0, -1)) : s === k))) return k;
  return `net.${here}.${k}`;
}
/** Is `stored` (a key as it sits in storage) one of network `here`'s? The bare name back, or null. For code that walks every key. */
export function ownKey(stored, { here, home, shared = [] } = {}) {
  const s = String(stored);
  if (here && here !== home && s.startsWith(`net.${here}.`)) return s.slice(`net.${here}.`.length);
  if (s.startsWith('net.')) return null; // another network's
  return netKey(s, { here, home, shared }) === s ? s : null; // a bare key: the home network's, or a shared one
}
/**
 * localStorage as one network sees it: getItem, setItem and removeItem take your own key names and keep them under netKey().
 * Throws whatever localStorage throws (storage blocked), so a caller's own try/catch still works. `storage` is for tests.
 */
export function netStorage({ here, home, shared = [], storage = () => globalThis.localStorage } = {}) {
  const opts = { here, home, shared };
  const key = (k) => netKey(k, opts);
  return Object.freeze({
    here,
    key,
    ownKey: (s) => ownKey(s, opts),
    getItem: (k) => storage().getItem(key(k)),
    setItem: (k, v) => storage().setItem(key(k), v),
    removeItem: (k) => storage().removeItem(key(k)),
    /** This network's keys (bare names), for code that walks them all. */
    keys: () => Object.keys(storage()).map((s) => ownKey(s, opts)).filter((k) => k !== null),
  });
}

// ---------- sends ----------

/**
 * A tracker for what's in flight on this network. Wrap every send in run(); the switch waits for them (settled()) and a send never
 * starts while the page is leaving (leaving()). A send that is running when the wallet moves can still land on the old network:
 * say so, and never send it again for the player.
 *   const sends = inFlight();
 *   await sends.run('buy in', () => deposit(...));       // throws Error('leaving') if a switch has begun
 *   await sends.run('buy in', fn, { forMs: 300_000 });   // and stop waiting after 5 minutes: it may still go out, explain() says so
 *   walletDoor(host, { …, sends })                       // the door waits for them, and lets new ones start after a move
 */
export function inFlight() {
  const open = new Set();
  let leave = false;
  return {
    async run(label, fn, { forMs = null } = {}) {
      if (leave) throw Object.assign(new Error('The page is switching networks: nothing new is sent.'), { leaving: true });
      const p = Promise.resolve().then(fn);
      const entry = { label, p };
      open.add(entry);
      let timer; const late = forMs ? new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error(''), { kind: 'timeout' })), forMs); }) : null;
      try { return await (late ? Promise.race([p, late]) : p); } finally { clearTimeout(timer); open.delete(entry); }
    },
    get labels() { return [...open].map((e) => e.label); },
    get busy() { return open.size > 0; },
    /** Stop new sends, then wait for the running ones. Their errors are theirs: this only waits. */
    async settled() { leave = true; await Promise.allSettled([...open].map((e) => e.p)); },
    leaving: () => leave,
    /** The switch was stopped (beforeLeave threw): sends may start again. */
    resume() { leave = false; },
  };
}

/**
 * Right before a send: may this page send on `here`, and is the wallet still there? → { ok: true } | { ok: false, code, text }.
 * Call it before every balance and every submit, with your list. Lace keeps the session after a flip and quietly signs for the
 * new network; 1AM would refuse with Disconnected. This is the check that stops a Preview transaction being built for a Preprod
 * contract. It also refuses a network your page only shows (`read`) and anything not on your list. Codes: 'ReadOnly',
 * 'NetworkMoved' (the wallet is elsewhere), 'Disconnected', 'Locked', 'NoAnswer' (slow or odd: never send on a guess).
 */
export async function guardSend({ here: hereAsGiven, api, list, wallet = 'Your wallet', askMs = ASK_MS }) {
  const here = normalizeNetworkId(hereAsGiven);
  if (!list) throw new TypeError('guardSend needs your list, so it can refuse a network the page only shows');
  if (!playsOn(list, here)) return { ok: false, code: 'ReadOnly', text: `${list?.name ?? 'This page'} only shows ${labelOf(here)}: nothing can be sent there from here. Nothing was sent.` };
  const r = await readWalletNetwork(api, { askMs });
  if (r.status === 'connected' && r.networkId === here) return { ok: true };
  if (r.status === 'connected') return { ok: false, code: 'NetworkMoved', text: `${wallet} is on ${labelOf(String(r.networkId).replace(HIDDEN, ' ').trim().slice(0, 40))}, and this page is on ${labelOf(here)}. Nothing was sent.` };
  if (r.status === 'disconnected') return { ok: false, code: 'Disconnected', text: `${wallet} is no longer connected. Nothing was sent. Connect again.` };
  if (r.locked) return { ok: false, code: 'Locked', text: `${wallet} is locked. Unlock it, then try again. Nothing was sent.` };
  return { ok: false, code: 'NoAnswer', text: `${wallet} didn’t answer, so this page can’t be sure where it is. Nothing was sent.` };
}

// ---------- moving the page ----------

/**
 * Move now: save the choice and reload (no wallet asked). For a link or a picker when no wallet is connected.
 * Returns false, and does not reload, when the browser didn't keep the choice (cookies off): the reload would land on the same
 * network again with no word why.
 */
export function moveTo(id, { reload } = {}) {
  setNetwork(id);
  if (doc() && chosenNetwork() !== id) return false;
  (reload ?? (() => location.reload()))();
  return true;
}
