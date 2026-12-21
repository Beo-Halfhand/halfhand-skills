// midnight-wallet-door, the network half: the page follows the Midnight network the player's wallet is on (Preview, Preprod;
// mainnet is known but off). One browser module, no dependencies. Copy this file, networks.js and net.css next to your page's
// scripts. wallet-door.js (the picker and the connect that can't hang) sits on top of it.
//
// What it gives a dapp:
//   - startNetwork()      which network this page load is for: ?net=, then the saved choice, then your default
//   - listWallets()       the wallets on window.midnight, one per rdns, with the API version check
//   - follow()            keeps reading the wallet's network after connect, and moves the page when the wallet moves
//   - onConnect()         what to do about the wallet's network right after connect (or after a refused connect)
//   - readWallet()        what the wallet holds on that network, and contentsText() says it in plain words
//   - inFlight()          a tracker for sends, so a switch waits for them and nothing is sent across a switch
//   - badge(), notice()   the network label for the header, and plain-word messages
//
// Connector facts this relies on (DApp Connector API 4.1.0 typings, @midnightntwrk/dapp-connector-api, read 2026-11-27):
//   InitialAPI.connect(networkId) "hinting desired network id"; ConnectedAPI.getConnectionStatus() resolves
//   { status: 'connected', networkId } | { status: 'disconnected' }; getConfiguration() resolves { networkId, indexerUri, ... };
//   getUnshieldedBalances() and getShieldedBalances() resolve Record<tokenType, bigint>; getDustBalance() resolves { balance, cap };
//   errors are { type: 'DAppConnectorAPIError', code: 'Disconnected' | 'Rejected' | 'PermissionRejected' | 'InvalidRequest' |
//   'InsufficientFunds' | 'InternalError', reason }. There are no events of any kind: a page has to ask.

import { NETWORKS, labelOf, networkOfAddress, normalizeNetworkId } from './networks.js';

export { NETWORKS, labelOf, networkOfAddress, normalizeNetworkId };
export const VERSION = '0.3.0';
export const COOKIE = 'mn_net';
const NOTE_KEY = 'mn_net.note';
const POLL_MS = 4000;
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
const verParts = (v) => String(v).split(/[.\-+]/).slice(0, 3).map((x) => Number.parseInt(x, 10) || 0);
function better(a, b) {
  if (a.ok !== b.ok) return a.ok;
  const [x, y] = [verParts(a.apiVersion), verParts(b.apiVersion)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i];
  return String(a.key) < String(b.key);
}
export function listWallets(midnight = typeof window !== 'undefined' ? window.midnight : null) {
  const byId = new Map();
  let entries = [];
  try { entries = Object.entries(midnight ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)); } catch { return []; } // by key, so nothing below depends on injection order
  for (const [key, w] of entries) {
    try {
      if (!w || typeof w.connect !== 'function') continue;
      const name = String(w.name ?? '').replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Unnamed wallet';
      const rawRdns = typeof w.rdns === 'string' ? w.rdns.trim().slice(0, 80) : '';
      const rdns = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(rawRdns) ? rawRdns : ''; // reverse-DNS characters only, so an rdns can never spell another wallet's "name:" id
      const apiVersion = String(w.apiVersion ?? '').slice(0, 40);
      const icon = typeof w.icon === 'string' && /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i.test(w.icon) && w.icon.length < 200_000 ? w.icon : '';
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
 * gives null: never act on a guess. Lace says only "Network ID mismatch": null, and the page asks the player (askWhichNetwork).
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
 * `shielded` is how many shielded token types have a balance above zero.
 */
export async function readWallet(api, { askMs = ASK_MS } = {}) {
  const net = await readWalletNetwork(api, { askMs });
  const out = { network: net.status === 'connected' ? net.networkId : null, night: null, dust: null, shielded: null, failed: [], locked: false };
  if (net.status !== 'connected') { out.failed.push('network'); out.locked = !!net.locked; return out; }
  const ask = (name, fn) => within(Promise.resolve().then(fn), askMs).catch((e) => { out.failed.push(name); if (isLocked(e)) out.locked = true; return null; }); // 1AM stays connected while it is locked, and answers no reads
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

/**
 * The plain sentence for readWallet()'s answer. `wallet` is the wallet's kind ('1am', 'lace', 'other') and `name` how to call it.
 * Says which network the money is on, in a test network's own unit (tNIGHT), and what a missing DUST balance means. It says the
 * same for every wallet: `wallet` is kept for callers that pass it.
 */
export function contentsText(c, { kind = 'other', name = 'Your wallet' } = {}) {
  if (!c?.network) return `${name} didn’t say which network it is on, so nothing is shown. Open it and try again.`;
  const test = NETWORKS[c.network]?.test !== false;
  const unit = test ? 'tNIGHT' : 'NIGHT';
  const parts = [];
  if (c.night !== null) parts.push(c.night === 0n ? `no ${unit}` : `${fmtNight(c.night)} ${unit}`);
  if (c.dust) parts.push(c.dust.balance === 0n ? 'no DUST' : `${fmtDust(c.dust.balance)} DUST${c.dust.cap > 0n ? ` (it can build up to ${fmtDust(c.dust.cap)} DUST)` : ''}`);
  if (c.shielded !== null) parts.push(c.shielded === 0 ? 'no shielded tokens' : `${c.shielded} shielded token type${c.shielded === 1 ? '' : 's'}`);
  const held = parts.length ? andList(parts) : 'nothing it would tell us';
  let s = `On Midnight ${labelOf(c.network)}, ${name} holds ${held}.`;
  if (c.failed.length) s += ` It didn’t answer for ${andList(c.failed)}.`;
  if (c.dust && c.dust.balance === 0n) s += ` With no DUST it can’t pay a fee right now.`;
  s += ` ${test ? 'These are test tokens' : 'This is real money'}, and tokens don’t cross networks.`;
  return s;
}

// ---------- what to do ----------

/**
 * Given the page's network and the wallet's: { action: 'stay' } | { action: 'move', to } | { action: 'not-here', to, text }.
 * 'not-here' covers a network your dapp isn't on yet (and mainnet, unless you put it on the list).
 */
export function decide({ here, walletNet, list, wallet = 'Your wallet' }) {
  const to = normalizeNetworkId(walletNet);
  if (!to || to === here) return { action: 'stay' };
  if (onList(list, to)) return { action: 'move', to };
  return { action: 'not-here', to, text: notHereText({ to, list, wallet }) };
}

// ---------- plain words ----------

export function notHereText({ to, list, wallet = 'Your wallet' }) {
  const app = list?.name ?? 'This dapp';
  const where = andList(listNames(list));
  const one = where.includes(' and ') ? 'one of those' : where;
  if (to === 'mainnet') return `${wallet} is on Midnight mainnet. ${app} doesn’t run on mainnet: it runs on the test networks ${where}, with test tokens only. Switch ${wallet} to ${one} to use it. Nothing was sent.`;
  return `${wallet} is on Midnight ${labelOf(to)}. ${app} isn’t on ${labelOf(to)} yet: it runs on ${where}. Switch ${wallet} to ${one} to use it. Nothing was sent.`;
}
export const movingText = ({ to, list, wallet = 'Your wallet' }) => `${wallet} is on Midnight ${labelOf(to)}. Taking ${list?.name ?? 'the page'} to ${labelOf(to)}…`;
export const finishingText = ({ from }) => `Finishing what you started on ${labelOf(from)} first. Don’t close this page.`;
export const readOnlyText = ({ here, list }) => {
  const play = (list?.play ?? []).map(labelOf);
  return `${list?.name ?? 'This dapp'} shows Midnight ${labelOf(here)} here, but you can’t act on it${play.length ? `: use ${andList(play)}` : ''}${list?.liveUrl ? `, or go to ${list.liveUrl}` : ''}. Your wallet can still connect and show its balance.`;
};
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
 *   follow({ beforeLeave: () => sends.settled() })
 */
export function inFlight() {
  const open = new Set();
  let leave = false;
  return {
    async run(label, fn) {
      if (leave) throw Object.assign(new Error('The page is switching networks: nothing new is sent.'), { leaving: true });
      const p = Promise.resolve().then(fn);
      const entry = { label, p };
      open.add(entry);
      try { return await p; } finally { open.delete(entry); }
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
  if (!playsOn(list, here)) return { ok: false, code: 'ReadOnly', text: `${list?.name ?? 'This dapp'} only shows Midnight ${labelOf(here)} here: you can’t send on it from this page. Nothing was sent.` };
  const r = await readWalletNetwork(api, { askMs });
  if (r.status === 'connected' && r.networkId === here) return { ok: true };
  if (r.status === 'connected') return { ok: false, code: 'NetworkMoved', text: `${wallet} is on Midnight ${labelOf(r.networkId)}, but this page is on ${labelOf(here)}. Nothing was sent.` };
  if (r.status === 'disconnected') return { ok: false, code: 'Disconnected', text: `${wallet} has disconnected from this page. Connect again. Nothing was sent.` };
  if (r.locked) return { ok: false, code: 'Locked', text: `${wallet} is locked. Unlock it, then try again. Nothing was sent.` };
  return { ok: false, code: 'NoAnswer', text: `${wallet} didn’t answer, so the page can’t be sure which network it is on. Nothing was sent.` };
}

// ---------- following the wallet ----------

/**
 * Keeps reading the wallet's network while the page is connected. Calls back; your page decides what each means.
 *   here         the network this page is ('preview', 'preprod')
 *   list         your list (above)
 *   getApi       () => the connected API now (you may reconnect and hold a new one)
 *   relink       async ({ signal }) => ({ api } | { error }): ONE fresh connect(here), used when the wallet says disconnected (1AM
 *                does, after every network change). Optional; without it a disconnect stops the follower and calls onLost(null).
 *   maxRelinks   relink attempts over the follower's whole life before giving up: onLost code 'RelinkCap'. 3; Infinity or null:
 *                no cap. Every attempt counts, whatever it returns, and the count never resets: each one is a connect() the
 *                player didn't press for.
 *   relinkMs     how long one relink may take (then code 'Timeout', and `signal` is aborted). 30 s; Infinity or null: no limit.
 *   wallet       () => the wallet's name, for the words
 *   beforeLeave  async ({ from, to }) => void | { note }: finish or settle what's in flight on `from`. Its note is shown after the
 *                reload. If it throws, the switch stops and onError is told: the page stays on `from` and following carries on.
 *                The same move is tried at most three times; after that the follower waits for the wallet to go elsewhere.
 *   onMove       ({ from, to, text, finishing }) once a move starts, onNotHere ({ to, text }), onBack () (the wallet came back to
 *                `here` after a not-here or after a move that didn't happen), onError (e)
 *   onQuiet      ({ locked }): the wallet is connected as far as this page knows, but it is locked, or it stopped answering. Asked
 *                again every tick; nothing is acted on. onAnswer () after each answer that says it is on `here`
 *   onLost       (error|null): the wallet is gone and the follower has STOPPED (no more reads, no more connects). Called when the
 *                wallet ends the connection and there is no relink, or the relink is refused without naming another network (the
 *                player said no, a locked wallet, an expired session, a refusal naming this same network), times out, or hits
 *                maxRelinks. Show a Connect button. Without this stop a page would call connect() every few seconds for ever,
 *                and every call can open a wallet window.
 *   reload       () => void, default location.reload()
 *   pollMs       default 4000, never under 250. 1AM allows 200 requests per 10 s: stay far under it
 *   leaveMs      how long beforeLeave may take before the move is called off (onError). 20 s; Infinity or null: no limit
 * Returns { check(), stop(), get state() }. stop() is final: nothing the follower does afterwards undoes it.
 */
export function follow(opts) {
  const { list, getApi, relink = null, wallet = () => 'Your wallet', beforeLeave = async () => {}, onMove = () => {}, onNotHere = () => {}, onBack = () => {}, onQuiet = () => {}, onAnswer = () => {}, onLost = () => {}, onError = () => {}, askMs = ASK_MS } = opts;
  const here = normalizeNetworkId(opts.here);
  const pollMs = Number.isFinite(opts.pollMs) && opts.pollMs >= 250 ? opts.pollMs : POLL_MS; // never a tight loop on a wallet, whatever was passed
  // "no limit" is Infinity or null; anything else that isn't a sensible number falls back to the default
  const limit = (v, dflt, min, max) => (v === null || v === Infinity ? Infinity : Number.isFinite(v) && v >= min ? Math.min(v, max) : dflt);
  const maxRelinks = limit(opts.maxRelinks, 3, 1, 1e6);
  const relinkMs = limit(opts.relinkMs, 30000, 1, 2 ** 31 - 1);
  const leaveMs = limit(opts.leaveMs, 20000, 1, 2 ** 31 - 1);
  const reload = opts.reload ?? (() => location.reload());
  // st.stopped: no more reads (stopped by the page, given up, or moving away). userStopped: the page called stop(); nothing restarts it.
  const st = { last: here, moving: false, notHere: null, stopped: false, checks: 0, relinks: 0, unknowns: 0, dropped: 0, failedTo: null, failedMoves: 0 };
  let userStopped = false;
  let timer = null;
  let busy = null;

  const onFocus = () => { if (doc()?.visibilityState !== 'hidden') check(); }; // a tab going out of sight asks the wallet nothing
  const unlisten = () => { if (typeof window !== 'undefined' && window.removeEventListener) { window.removeEventListener('focus', onFocus); doc()?.removeEventListener?.('visibilitychange', onFocus); } };
  const halt = () => { st.stopped = true; clearTimeout(timer); timer = null; unlisten(); };
  const lose = (e) => { halt(); onLost(e); };

  async function check() {
    if (st.stopped || st.moving) return st;
    if (busy) return busy; // one read at a time; a focus and a tick together are one check
    busy = (async () => {
      st.checks += 1;
      let r = await readWalletNetwork(getApi(), { askMs });
      if (st.stopped || st.moving) return st;
      let walletNet = null;
      // Two lost messages a second or more apart (two checks can come together, on a focus) are not bad luck any more.
      if (!r.dropped) st.dropped = 0; else if (!st.dropped) st.dropped = Date.now();
      if (st.dropped && Date.now() - st.dropped >= 1000) r = { status: 'disconnected', error: r.dropped };
      st.unknowns = r.status === 'unknown' ? st.unknowns + 1 : 0;
      if (r.status === 'connected') {
        walletNet = r.networkId;
      } else if (r.status === 'disconnected') {
        // 1AM ends the session when the player flips networks ("Network changed", code Disconnected), so the only way to learn the
        // new network is a fresh connect() for this one: it either works (still here) or is refused naming where the wallet is.
        // (1AM also ends sessions after 24 h and on an account change: the same single relink handles those, or stops.)
        if (!relink) { lose(r.error ?? null); return st; }
        if (st.relinks >= maxRelinks) { lose(Object.assign(new Error('the wallet keeps ending the connection'), { code: 'RelinkCap' })); return st; }
        st.relinks += 1; // every attempt counts, whatever comes back
        const ctl = typeof AbortController === 'function' ? new AbortController() : null;
        let late = null;
        const out = Promise.resolve().then(() => relink({ signal: ctl?.signal })).catch((error) => ({ error }));
        const timeUp = relinkMs === Infinity ? null : new Promise((res) => {
          late = setTimeout(() => { ctl?.abort(); res({ error: Object.assign(new Error('the wallet did not answer'), { code: 'Timeout' }) }); }, relinkMs);
        });
        const again = await (timeUp ? Promise.race([out, timeUp]) : out).finally(() => clearTimeout(late));
        if (st.stopped || st.moving) return st;
        if (again?.api) return st; // linked again on this network; the page holds the new api (getApi)
        const named = again?.error ? networkOfError(again.error) : null;
        if (named && named !== here && !onList(list, named)) {
          // It said where it went, and the page isn't there. The session is over and asking again can't change that: say so, stop.
          const text = notHereText({ to: named, list, wallet: wallet() });
          st.last = named; st.notHere = named;
          halt(); onNotHere({ to: named, text });
          onLost(Object.assign(new Error(text), { code: 'NotHere', to: named, text }));
          return st;
        }
        if (named && named !== here) walletNet = named; // refused, naming where the wallet is: decide below
        else { lose(again?.error ?? Object.assign(new Error('the wallet ended the connection'), { code: 'Disconnected' })); return st; }
      } else { // a slow or odd answer: ask again next tick, never act on a guess. But don't let the page go on saying all is well
        if (r.locked || r.silent || st.unknowns >= 2) onQuiet({ locked: !!r.locked });
        return st;
      }
      const d = decide({ here, walletNet, list, wallet: wallet() });
      st.last = walletNet;
      if (d.action === 'stay') {
        const wasAway = st.notHere || st.failedTo; // back from a network the page isn't on, or from a move that didn't happen
        st.failedTo = null; st.failedMoves = 0; st.notHere = null;
        if (wasAway) onBack();
        onAnswer();
        return st;
      }
      if (d.action === 'not-here') {
        if (st.notHere !== d.to) { st.notHere = d.to; onNotHere({ to: d.to, text: d.text }); }
        return st;
      }
      if (st.failedTo === d.to && st.failedMoves >= 3) return st; // this move failed three times: wait for the wallet to go elsewhere
      st.moving = true;
      let left = false;
      try {
        onMove({ from: here, to: d.to, text: movingText({ to: d.to, list, wallet: wallet() }), finishing: finishingText({ from: here }) });
        let lateLeave = null;
        const leaving = Promise.resolve().then(() => beforeLeave({ from: here, to: d.to }));
        const out = await (leaveMs === Infinity ? leaving : Promise.race([leaving, new Promise((_, no) => { lateLeave = setTimeout(() => no(new Error(`what was started on ${labelOf(here)} hasn’t finished after ${Math.round(leaveMs / 1000)} seconds`)), leaveMs); })])).finally(() => clearTimeout(lateLeave));
        if (userStopped) { st.moving = false; return st; } // the page stopped following while the move was finishing: no reload
        if (out?.note) { leaveNote(out.note); left = true; }
        setNetwork(d.to);
        // A browser that refuses cookies would reload onto the same network, with no word why (and maybe again and again).
        if (doc() && chosenNetwork() !== d.to) throw new Error(`this browser didn’t keep the network choice (cookies are off), so the page stays on ${labelOf(here)}`);
        halt();
        reload();
      } catch (e) {
        st.moving = false;
        if (left) takeNote(); // the page isn't going anywhere: don't leave a "moved" note for the next load
        if (userStopped) return st; // stopped while the move was failing: nobody is listening any more
        st.failedMoves = st.failedTo === d.to ? st.failedMoves + 1 : 1; st.failedTo = d.to;
        if (!userStopped && st.stopped) { st.stopped = false; listen(); } // stay here and keep following; a stop() during the move stays a stop
        if (!userStopped) tick();
        onError(e);
      }
      return st;
    })().finally(() => { busy = null; });
    return busy;
  }

  const hidden = () => doc()?.visibilityState === 'hidden';
  function tick() {
    clearTimeout(timer);
    if (st.stopped) return;
    timer = setTimeout(async () => { try { if (!hidden()) await check(); } catch (e) { onError(e); } tick(); }, pollMs);
  }
  function listen() { if (typeof window !== 'undefined' && window.addEventListener) { window.addEventListener('focus', onFocus); doc()?.addEventListener?.('visibilitychange', onFocus); } }
  listen();
  tick();
  return {
    check,
    stop() { userStopped = true; halt(); },
    get state() { return { ...st, userStopped }; },
  };
}

/**
 * Right after connect, before anything else reads the wallet: what to do about its network. A wallet that refused connect() for a
 * network reason passes `error` instead (its words may name the network it is on).
 *   → { action: 'stay' } | { action: 'move', to } | { action: 'not-here', to, text } | { action: 'unknown' } | { action: 'error', error }
 * 'unknown' on a refusal means Lace's unnamed "Network ID mismatch": call askWhichNetwork(). 'error' means the refusal was not
 * about the network (the player said no, the wallet is locked, …): show it (explain() in wallet-door.js), don't ask about networks.
 */
export async function onConnect({ here, list, api, error, wallet = 'Your wallet' }) {
  if (error) {
    const named = networkOfError(error);
    if (named && named !== here) return decide({ here, walletNet: named, list, wallet });
    return !named && isNetworkRefusal(error) ? { action: 'unknown' } : { action: 'error', error }; // "you're on X" while refusing X: moving can't fix that
  }
  const r = await readWalletNetwork(api);
  if (r.status !== 'connected') return { action: 'unknown' };
  return decide({ here, walletNet: r.networkId, list, wallet });
}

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

// ---------- the badge and the notice ----------

const STYLE_ID = 'mn-net-style';
let cssHref = (() => { try { return new URL('./net.css', import.meta.url).href; } catch { return './net.css'; } })(); // beside this file
/** The stylesheet is a file (a strict CSP refuses inline <style>). setCss() before the first badge or notice to say where it is. */
export function setCss(href) { cssHref = href; }
function style() {
  const d = doc();
  if (!d || d.getElementById(STYLE_ID)) return;
  const l = d.createElement('link');
  l.id = STYLE_ID;
  l.rel = 'stylesheet';
  l.href = cssHref;
  d.head.appendChild(l);
}

/**
 * The network badge: "● Preview" (and "read-only" when this network is only shown here). With `pick` and no wallet connected,
 * a tap opens a small menu of your other networks; with a wallet connected the badge only says which network, since the
 * wallet decides. Returns { el, setWalletBound(bool) }.
 */
export function badge(host, { here, list, pick = true } = {}) {
  const d = doc();
  if (!d || !host) return null;
  style();
  const net = NETWORKS[here];
  const el = d.createElement('span');
  el.className = 'mn-net-badge';
  el.style.setProperty('--mn-net', net?.color ?? '#888');
  el.setAttribute('role', 'status');
  el.textContent = net?.label ?? labelOf(here);
  if (!playsOn(list, here) && onList(list, here)) {
    const ro = d.createElement('span'); ro.className = 'mn-net-ro'; ro.textContent = '· read-only'; el.appendChild(ro);
  }
  let walletBound = false;
  const others = () => listed(list).filter((id) => id !== here);
  const title = () => (walletBound ? `Midnight ${labelOf(here)}. This page follows your wallet: switch networks in your wallet to change it.` : `Midnight ${labelOf(here)}.${others().length && pick ? ' Tap to see this page on another network.' : ''}`);
  const sync = () => {
    el.title = title();
    if (pick && !walletBound && others().length) { el.dataset.pick = '1'; el.tabIndex = 0; } else { delete el.dataset.pick; el.removeAttribute('tabindex'); }
  };
  let menu = null;
  const close = () => { menu?.remove(); menu = null; };
  const open = () => {
    if (!el.dataset.pick) return;
    if (menu) { close(); return; }
    menu = d.createElement('div');
    menu.className = 'mn-net-menu';
    const p = d.createElement('p'); p.textContent = 'Show this page on:'; menu.appendChild(p);
    for (const id of others()) {
      const b = d.createElement('button'); b.type = 'button';
      b.textContent = `Midnight ${labelOf(id)}${playsOn(list, id) ? '' : ' (read-only)'}`;
      b.onclick = () => moveTo(id);
      menu.appendChild(b);
    }
    const n = d.createElement('p'); n.textContent = 'Once a wallet connects, the page follows the wallet’s network.'; menu.appendChild(n);
    el.after(menu);
  };
  el.addEventListener('click', open);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } if (e.key === 'Escape') close(); });
  sync();
  host.appendChild(el);
  return { el, setWalletBound(v) { walletBound = !!v; close(); sync(); } };
}

/**
 * When a wallet refused this network without naming its own (Lace 2.5.2: "Network ID mismatch"): plain words and one button per
 * other network. Asking the wallet network by network would open a Lace window each time, so the player says.
 */
export function askWhichNetwork({ here, list, wallet = 'Your wallet' }) {
  const others = listed(list).filter((id) => id !== here);
  const app = list?.name ?? 'This dapp';
  const text = `${wallet} isn’t on Midnight ${labelOf(here)}, and didn’t say which network it is on. Nothing was sent.${others.length ? ` ${app} is also on ${andList(others.map(labelOf))}: pick the one ${wallet} is on.` : ` ${app} runs only on ${labelOf(here)} here: switch ${wallet} to ${labelOf(here)}.`}`;
  return notice(text, { here, choices: others.map((id) => ({ label: `${wallet} is on ${labelOf(id)}`, onClick: () => moveTo(id) })) });
}

/** A plain notice at the top of the page. Returns a close function. One at a time: a new one replaces the old. */
export function notice(text, { here, closable = true, choices = [] } = {}) {
  const d = doc();
  if (!d) return () => {};
  style();
  d.querySelector('.mn-net-notice')?.remove();
  const box = d.createElement('div');
  box.className = 'mn-net-notice';
  box.setAttribute('role', 'alert');
  box.style.setProperty('--mn-net', NETWORKS[here]?.color ?? '#888');
  const t = d.createElement('div'); t.textContent = text; box.appendChild(t);
  if (choices.length) {
    const row = d.createElement('div'); row.className = 'mn-net-choices';
    for (const c of choices) { const b = d.createElement('button'); b.type = 'button'; b.textContent = c.label; b.onclick = c.onClick; row.appendChild(b); }
    box.appendChild(row);
  }
  const close = () => box.remove();
  if (closable) { const x = d.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.textContent = '×'; x.onclick = close; box.appendChild(x); }
  d.body.appendChild(box);
  return close;
}

// ================= the network chips : title-screen line and in-game tag =================
// "BUILT ON midnight · <place>" then one chip per network: Preview and Preprod (the networks on your list) are tappable while no
// wallet is connected, the page's network is lit, and a network not on your list (mainnet) is greyed and untappable with "· later".
// Once a wallet is connected the chips follow it.
const CHIP_ORDER = ['preview', 'preprod', 'mainnet'];
const TAG_SHORT = { preview: 'PV', preprod: 'PP', mainnet: 'MN' };

/** What the chips show. Pure. walletNet: the connected wallet's network, if one is connected. */
export function chipModel({ here, list, walletNet = null } = {}) {
  const bound = !!walletNet;
  const lit = bound && playsOn(list, walletNet) ? walletNet : here;
  return CHIP_ORDER.map((id) => {
    const plays = playsOn(list, id), reads = !plays && onList(list, id), later = !plays && !reads;
    return {
      id, label: labelOf(id), lit: id === lit, later, readOnly: reads, tappable: !bound && !later && id !== lit,
      title: later ? `Midnight ${labelOf(id)}: not yet. This page runs on ${andList(listed(list).filter((x) => playsOn(list, x)).map(labelOf))}.`
        : bound ? `Midnight ${labelOf(id)}. This page follows your wallet: switch networks in your wallet to change it.`
        : id === lit ? `You're on Midnight ${labelOf(id)}.` : `Use Midnight ${labelOf(id)}${reads ? ' (read-only)' : ''}.`,
    };
  });
}

/** The title-screen line. opts: { here, list, place, logoSrc, onPick(id) }. Returns { el, setWallet(networkId | null) }. */
export function chips(host, { here, list, place = '', logoSrc = '', onPick = (id) => moveTo(id) } = {}) {
  const d = doc();
  if (!d || !host) return null;
  style();
  const el = d.createElement('div'); el.className = 'mn-net-line';
  if (logoSrc || place) {
    const b = d.createElement('span'); b.className = 'mn-net-built';
    const t = d.createElement('span'); t.className = 'mn-net-built-on'; t.textContent = 'Built on'; b.appendChild(t);
    if (logoSrc) { const i = d.createElement('img'); i.src = logoSrc; i.alt = 'Midnight'; i.className = 'mn-net-logo'; b.appendChild(i); }
    else { const m = d.createElement('span'); m.className = 'mn-net-word'; m.textContent = 'Midnight'; b.appendChild(m); } // no mark given: the word
    if (place) { const dot = d.createElement('span'); dot.className = 'mn-net-dot'; dot.textContent = '·'; b.appendChild(dot); const p = d.createElement('span'); p.className = 'mn-net-place'; p.textContent = place; b.appendChild(p); }
    el.appendChild(b);
  }
  let row = null, walletNet = null;
  const render = () => {
    row?.remove();
    row = d.createElement('span'); row.className = 'mn-net-chips'; row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Midnight network');
    for (const m of chipModel({ here, list, walletNet })) {
      const c = d.createElement('button'); c.type = 'button'; c.className = 'mn-net-chip';
      c.dataset.net = m.id; c.style.setProperty('--mn-net', NETWORKS[m.id]?.color ?? '#888');
      if (m.lit) { c.dataset.lit = '1'; c.setAttribute('aria-current', 'true'); }
      if (m.later) c.dataset.later = '1';
      c.textContent = m.later ? `${m.label} · later` : m.readOnly ? `${m.label} · read-only` : m.label;
      c.title = m.title; c.disabled = !m.tappable;
      if (m.tappable) c.addEventListener('click', () => onPick(m.id));
      row.appendChild(c);
    }
    el.dataset.wallet = walletNet ? '1' : '';
    el.appendChild(row);
  };
  render();
  host.appendChild(el);
  return { el, setWallet(net) { walletNet = net || null; render(); } };
}

/** The small in-game tag: "● Preview" in the network's colour (two letters on phones). Returns the element. */
export function hudTag(host, { here } = {}) {
  const d = doc();
  if (!d || !host) return null;
  style();
  const el = d.createElement('span'); el.className = 'mn-net-tag'; el.dataset.net = here;
  el.style.setProperty('--mn-net', NETWORKS[here]?.color ?? '#888'); el.title = `Midnight ${labelOf(here)}`;
  const long = d.createElement('span'); long.className = 'mn-net-tag-long'; long.textContent = labelOf(here); el.appendChild(long);
  const short = d.createElement('span'); short.className = 'mn-net-tag-short'; short.textContent = TAG_SHORT[here] ?? labelOf(here).slice(0, 2).toUpperCase(); el.appendChild(short);
  host.appendChild(el);
  return el;
}
