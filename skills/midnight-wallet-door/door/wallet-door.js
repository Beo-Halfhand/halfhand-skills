// midnight-wallet-door: one Connect button that reads the wallet, says where it is, and notices when that changes.
// Copy this folder (door/) next to your page's scripts. Browser modules, no dependencies, nothing loaded from anywhere else.
//
//   walletDoor(host, opts)   the whole thing, drawn into `host`
//   connectOnce(w, opts)     one connect() that always ends: connected, no, wrong network, no answer in time, or stopped
//   explain(error, ctx)      a wallet's error in plain words
//   loadChoice/saveChoice/clearChoice, watchWallets
//
// The rules it holds to:
//   1. One place always says what is true: not connected, asking, connected (which wallet, which network, what it holds), locked,
//      or on another network. No network is lit until a wallet is connected on it.
//   2. It never asks for a network first. It asks the wallet, then the person: "Your 1AM is on Preprod. Use Preprod?"
//   3. A wallet is asked only when the person has just pressed a button for that wallet. One press, never by accident
//      (press-guard.js). After that press the door may ask the wallet a second time, for the network the wallet turned out to
//      be on, and once more after a reload that the person's own "Use Preprod" caused. Nothing else ever opens a wallet.
//   4. While connected it looks every two seconds, and at once when the person comes back to the page.
//   5. Every wait has an end and a way out. A guest is never asked about a wallet.
//   6. A wallet's words are shown as text, never as HTML.

import { NETWORKS, andList, HIDDEN, chosenNetwork, codeOf, field, guardSend, holdsText, isExtensionGone, isNetworkRefusal, isSessionLost, labelOf, leaveNote, listWallets, listed, moveTo, networkOfError, normalizeNetworkId, onList, readWallet, readWalletNetwork, setNetwork, takeNote, wordsOf } from './wallet-net.js';
import { SEND_WORDS, WORDS } from './door-words.js';
import { pressGuard } from './press-guard.js';

export { NETWORKS, WORDS, SEND_WORDS };
export const VERSION = '0.5.1';
export const CHOICE_KEY = 'mn_wallet';
const RESUME_KEY = 'mn_wallet.resume'; // this tab only: "finish connecting after the reload I asked for"
const RESUME_MS = 30_000;
const CONNECT_MS = 90_000; // a person has to find the window, unlock, read and approve
const HINT_MS = 8_000;
const ASK_MS = 8_000;
const LOOK_MS = 2_000; // 1AM allows a page 200 requests in 10 seconds (references/wallets.md); a look at it is two of them, reading what it holds is three more
const HOLDS_MS = 15_000;

const doc = () => (typeof document === 'undefined' ? null : document);
const clip = (s, n) => { const t = String(s ?? '').replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const within = (p, ms, onLate) => { let t; return Promise.race([p, new Promise((res, rej) => { t = setTimeout(() => { try { res(onLate()); } catch (e) { rej(e); } }, ms); })]).finally(() => clearTimeout(t)); };

// ---------- the choice, remembered ----------

const store = (storage) => { try { return storage ?? globalThis.localStorage ?? null; } catch { return null; } };

/** The wallet this browser used here last: { id, name, net } or null. Public labels only: an id, a name, a test network. */
export function loadChoice(storage) {
  try {
    const v = JSON.parse(store(storage)?.getItem(CHOICE_KEY) ?? 'null');
    if (!v || typeof v.id !== 'string' || v.id.length > 120) return null;
    const net = normalizeNetworkId(v.net);
    return { id: v.id, name: clip(v.name ?? 'Wallet', 40), net: NETWORKS[net]?.test === true ? net : null };
  } catch { return null; }
}
export function saveChoice(w, storage) {
  try { store(storage)?.setItem(CHOICE_KEY, JSON.stringify({ id: w.id, name: w.name, ...(w.net ? { net: w.net } : {}) })); } catch { /* storage off: this visit only */ }
}
export function clearChoice(storage) {
  try { store(storage)?.removeItem(CHOICE_KEY); } catch { /* nothing to forget */ }
}

/**
 * Extensions add themselves to window.midnight when they are ready, which can be after your script runs. Looks again every
 * `everyMs` for `forMs` (a minute at most), and calls onChange(list) whenever the set of wallets changes. Returns a stop function. It ends on its own.
 */
export function watchWallets(onChange, { midnight = () => (typeof window !== 'undefined' ? window.midnight : null), forMs: wantFor = 3000, everyMs: wantEvery = 250 } = {}) {
  const forMs = Number.isFinite(wantFor) && wantFor >= 0 ? Math.min(wantFor, 60_000) : 3000; // a minute at most
  const everyMs = Number.isFinite(wantEvery) && wantEvery >= 50 ? wantEvery : 250;
  const look = () => { try { return listWallets(midnight()); } catch { return []; } };
  const sig = (l) => l.map((w) => `${w.id}@${w.apiVersion}`).join('|');
  let last = sig(look());
  let left = Math.ceil(forMs / everyMs);
  let timer = null;
  const tick = () => {
    if (left-- <= 0) { timer = null; return; }
    timer = setTimeout(() => {
      const l = look();
      if (sig(l) !== last) { last = sig(l); try { onChange(l); } catch { /* the listener's own */ } }
      tick();
    }, everyMs);
  };
  tick();
  return () => { clearTimeout(timer); timer = null; left = 0; };
}

// ---------- plain words ----------

/**
 * A wallet's error as { kind, now, sub, text, retry }. `kind` is for your code; `now` and `sub` are for the person, `text` is both.
 * `retry` says whether pressing Try again can help. ctx: { wallet (its name), walletKind ('1am' | 'lace' | 'other'), here, doing
 * ('connect' | 'send'), words (your own, over WORDS) }.
 * Matched on the connector's code first; the words differ per wallet and version, so they only refine the answer.
 * With doing: 'send' it says "Nothing was sent" only for errors that can't come after the transaction went out. Everything else
 * is 'unsure', with retry false: a send that broke off may still have gone through, and must never be offered again.
 */
export function explain(error, { wallet = 'Your wallet', walletKind = 'other', here = null, doing = 'connect', words: own = {} } = {}) {
  const T = { ...WORDS, ...own };
  const code = codeOf(error);
  const kind = field(error, 'kind'); // this page's own: 'timeout', 'cancelled', 'old'
  const said = clip(wordsOf(error), 140);
  const w = wordsOf(error).toLowerCase();
  const net = here ? labelOf(here) : 'this network';
  const out = (k, now, sub = '', retry = true) => ({ kind: k, now, sub, text: [now, sub].filter(Boolean).join(' '), retry });

  if (doing === 'send') {
    const S = SEND_WORDS;
    const unsure = () => out('unsure', S.unsure(wallet, said), '', false);
    const refused = code === 'Rejected' || code === 'PermissionRejected' || code === 'InsufficientFunds';
    // One loose word is not enough: a circuit may be called "unlock", and a sent transaction may mention DUST.
    const further = kind === 'cancelled' || kind === 'timeout' || /\bsent\b|submi|broadcast|finali[sz]|confirm|\bin (a )?block|included|mempool|failfallible|failentirely|watch/.test(w);
    const before = isNetworkRefusal(error) || /\bwallet is locked\b|\bwallet is (still )?syncing\b|not enough dust|insufficient dust|no dust|could not balance dust|proof server|failed to prove|proving failed|proof generation failed/.test(w);
    if (refused ? /broadcast|mempool|\bnode\b|\bledger\b|submitted|\bwas sent\b/.test(w.replace(/\b(not|never) (submitted|sent)/g, '')) : further || !before) return unsure();
    if (isNetworkRefusal(error)) return out('network', S.network(wallet, net), '', false);
    if (/\bwallet is locked\b/.test(w)) return out('locked', S.locked(wallet));
    if (/\bwallet is (still )?syncing\b/.test(w)) return out('syncing', S.syncing(wallet));
    if (code === 'Rejected' || code === 'PermissionRejected') return out('rejected', S.rejected(wallet));
    if (code === 'InsufficientFunds') return out('funds', S.funds(wallet, net), '', false);
    if (/proof|prov(e|ing)/.test(w)) return out('proof', walletKind === 'lace' ? S.proofLace : S.proof(wallet, said), '', false);
    return out('dust', S.dust(wallet, net), '', false);
  }
  if (kind === 'cancelled') return out('cancelled', T.notConnected, T.stopped);
  if (kind === 'timeout') return out('timeout', T.timeout(wallet), T.timeoutSub(wallet));
  if (kind === 'old') return out('old', T.old(wallet), T.oldSub(wallet), false);
  if (isNetworkRefusal(error)) return out('network', T.somewhere(wallet), T.nothing);
  // Lace says a locked wallet with the code for "no": the words decide before the code does.
  if (/\bis locked\b|\bunlock/.test(w)) return out('locked', T.locked(wallet), T.lockedTry(wallet));
  if (/create or restore a wallet|no midnight wallet available/.test(w)) return out('no-account', T.noAccount(wallet), T.noAccountSub(wallet));
  if (/already pending|already in progress|too many (pending|queued) /.test(w)) return out('pending', T.pending(wallet), T.pendingSub(wallet));
  if (/connector functionality may be disabled|wallet api is not available/.test(w)) return out('disabled', T.disabled(wallet), T.disabledSub(wallet), false);
  if (/requests from this origin are blocked/.test(w)) return out('blocked', T.blocked(wallet), T.blockedSub); // 1AM, for a few seconds after a no
  if (code === 'Rejected' || code === 'PermissionRejected' || /wallet ui disconnected/.test(w)) return out('rejected', T.rejected(wallet), T.rejectedSub);
  if (isExtensionGone(error)) return out('extension', T.extension(wallet), T.extensionSub, false);
  if (/unknown network|invalid network id|unsupported network/.test(w)) return out('network-unknown', T.noNetwork(wallet, net), T.noNetworkSub(wallet), false);
  if (code === 'Disconnected' || isSessionLost(error)) return out('lost', T.ended(wallet), T.endedSub);
  const offline = (() => { try { return globalThis.navigator?.onLine === false; } catch { return false; } })();
  if (offline) return out('unreachable', T.offline, T.offlineSub);
  if (/failed to fetch|networkerror|network error|timed? ?out|unreachable|econn|not synced|\bsyncing\b|indexer|websocket|\brpc\b|bad gateway|service unavailable/.test(w)) return out('unreachable', T.unreachable(wallet), T.unreachableSub);
  return out('other', T.other(wallet), T.otherSub(said));
}

/**
 * What to say before the first send: no DUST to pay a fee with, or a Lace that makes proofs on this computer. An empty list means
 * nothing. `contents` is readWallet()'s answer, `config` the wallet's getConfiguration() (or null).
 */
export function walletWarnings(contents, config, { walletKind = 'other', wallet = 'Your wallet', sends = true, words = {} } = {}) {
  const T = { ...WORDS, ...words };
  const lines = [];
  if (!sends) return lines;
  if (contents?.dust && contents.dust.balance === 0n) lines.push(T.noDust(wallet));
  if (walletKind === 'lace') {
    let local = false;
    try { local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(String(config?.proverServerUri ?? '')).hostname); } catch { /* no prover named */ }
    if (local) lines.push(T.localProver);
  }
  return lines;
}

// ---------- one connect that always ends ----------

/**
 * One connect(here) on wallet `w` (an entry from listWallets). Call it from the click that chose the wallet: the wallet's own
 * connect() is called before this function returns, while the browser still counts the click.
 * Returns { done, cancel(), late }:
 *   done   a promise that ALWAYS resolves, never rejects and never hangs:
 *            { ok: true, api, networkId }
 *            { ok: false, kind, text, retry, error, walletNet }
 *          kinds: 'timeout' | 'cancelled' | 'network' (wallet on another network; walletNet names it, or null when the wallet
 *          didn't say) | 'rejected' | 'locked' | 'extension' | 'old' | 'unreachable' | 'no-answer' | 'lost' | 'other' …
 *   cancel() the player stopped waiting. The wallet may still show its window: nothing this page can do closes it.
 *   late   after a 'timeout' only: resolves to { ok: true, api, networkId } if the wallet answers after all (the player found the
 *          window and approved), else null. After a cancel it is always null: a cancelled connect is never used.
 * A connected wallet that then reports another network counts as 'network', and its api is dropped: nothing is done with it.
 */
export function connectOnce(w, { here: hereAsGiven, timeoutMs: wantMs = CONNECT_MS, askMs = ASK_MS, words } = {}) {
  const here = normalizeNetworkId(hereAsGiven);
  const timeoutMs = Number.isFinite(wantMs) && wantMs >= 1 ? Math.min(wantMs, 600_000) : CONNECT_MS; // 10 minutes at most; nonsense gets the default
  const ctx = { wallet: w?.name ?? 'Your wallet', walletKind: w?.kind ?? 'other', here, words };
  const fail = (error, extra = {}) => ({ ok: false, ...explain(error, ctx), error, walletNet: null, ...extra });
  const never = (r) => ({ done: Promise.resolve(r), cancel() {}, late: Promise.resolve(null) });
  if (!w?.ok) return never(fail({ kind: 'old', apiVersion: w?.apiVersion }));
  // No wallet is asked for "whatever network you're on", and none is asked for mainnet: this module is for the test networks.
  if (!here || NETWORKS[here]?.test !== true) return never({ ...fail(new Error('this page named no test network')), kind: 'no-network', retry: false });
  let how = null; // 'timeout' | 'cancelled' once this page stopped waiting
  let call;
  try { call = Promise.resolve(w.initial.connect(here)); } catch (e) { call = Promise.reject(e); }

  const flow = call.then(async (api) => {
    if (how === 'cancelled') return fail({ kind: 'cancelled' }); // the player walked away: the wallet is asked nothing more
    if (!api || typeof api.getConnectionStatus !== 'function') return fail(new Error('the wallet returned nothing to talk to'));
    let r = await readWalletNetwork(api, { askMs });
    if (r.status === 'disconnected') { // seen for a moment right after a good connect: ask once more before believing it
      await new Promise((res) => { setTimeout(res, 400); });
      r = await readWalletNetwork(api, { askMs });
    }
    if (r.status === 'connected' && r.networkId === here) return { ok: true, api, networkId: r.networkId };
    if (r.status === 'connected') {
      const error = Object.assign(new Error(`Network mismatch. Wallet is on ${r.networkId}, requested ${here}.`), { code: 'InvalidRequest' });
      return fail(error, { walletNet: r.networkId });
    }
    if (r.status === 'disconnected') return fail(Object.assign(new Error('connected, then disconnected'), { code: 'Disconnected' }));
    return r.locked ? fail(new Error('Wallet is locked')) : { ...fail({ kind: 'timeout' }), kind: 'no-answer' }; // it said yes, but not where it is: never used
  }, (error) => {
    const named = isNetworkRefusal(error) ? networkOfError(error) : null;
    return fail(error, { walletNet: named && named !== here ? named : null });
  }).catch(() => fail(new Error('an answer this page can’t read'))); // a wallet object or error that throws when it is looked at: the wait still ends

  let timer = null;
  let stop = null;
  const gaveUp = new Promise((res) => {
    stop = (kind) => { if (!how) { how = kind; res(fail({ kind, ms: timeoutMs })); } };
    timer = setTimeout(() => stop('timeout'), timeoutMs);
  });
  const done = Promise.race([flow, gaveUp]).finally(() => clearTimeout(timer));
  const late = done.then((first) => (first.kind === 'timeout' ? flow.then((r) => (r.ok && how === 'timeout' ? r : null)) : null));
  return {
    done,
    late,
    /** Stop waiting. After a timeout it also gives up on a late answer. */
    cancel() { if (how === 'timeout') how = 'cancelled'; else stop?.('cancelled'); },
  };
}

// ---------- the door ----------

let cssHref = (() => { try { return new URL('./wallet-door.css', import.meta.url).href; } catch { return './wallet-door.css'; } })(); // beside this file
/** The stylesheet is a file (a strict page policy refuses inline styles). Say where it is if a bundler moved it. Null: you load your own. */
export function setCss(href) { cssHref = href; }
function style() {
  const d = doc();
  if (!d || !cssHref || d.getElementById('mn-door-style')) return;
  const l = d.createElement('link');
  l.id = 'mn-door-style'; l.rel = 'stylesheet'; l.href = cssHref;
  d.head.appendChild(l);
}

/**
 * Draws the door into `host` and returns a controller. No wallet is asked anything until the person presses a wallet's button.
 *
 * opts:
 *   list, here      your network list, and this page's network now (startNetwork({ list }))
 *   onConnected({ api, wallet: { id, name, kind }, networkId })   the wallet is ready to use on the page's network. Called again
 *                   each time it becomes ready: after an unlock, or on the new network after a switch
 *   onDisconnected({ reason })   it stopped being ready: 'switched' | 'locked' | 'quiet' | 'ended' | 'player'. Always the other
 *                   half of an onConnected; the page keeps working without a wallet
 *   onUnlocked()    a 1AM that said no because it was locked is awake again (Lace says that with onConnected): take down your line
 *   onHoldings({ contents, text, warnings })   what it holds, right after onConnected and whenever that changes
 *   onGuest()       the person carries on without a wallet. Leave it out only if your page can do nothing without one
 *   onNetwork({ from, to })   move the page to another network yourself, without a reload. Leave it out and the door saves the
 *                   choice, reloads the page, and finishes connecting there. May be async; the door waits for it, so make sure it ends
 *   beforeLeave({ from, to })   finish what is in flight before the page changes network. May return { note } to show after.
 *                   It gets leaveMs (20 s); if it throws or runs out of time the page stays. onStayed({ to }) says so
 *   sends           your inFlight(): the door waits for running sends before it changes network, and lets new ones start after.
 *                   true (default): only warn about DUST and proofs. false: a page that only reads or signs in
 *   look            'glass' (default) our finished look, or 'bare' to take your page's own colors (see wallet-door.css)
 *   words           your own lines over WORDS (door-words.js)
 *   storage, midnight, reload, armMs, timeoutMs, hintMs, askMs, lookMs, holdsMs, leaveMs, watchMs   for tests and unusual pages.
 *                   armMs 0 turns the press guard off: never ship that
 * Returns { el, state, api, wallet, here, connect(id), cancel(), use(), stay(), useGuest(), disconnect(), forget(), guard(),
 * explain(e), check(), refresh(), destroy() }. After your page has sent something, refresh() reads what the wallet holds again.
 *   explain(e)   a failed send in plain words, for your page. If the wallet said no because it is locked, the door shows it too
 *   api     the connected wallet, or null whenever it isn't ready on the page's network. Read it at the moment of each call
 */
export function walletDoor(host, opts = {}) {
  const d = doc();
  if (!d || !host) return null;
  const { list, onConnected = () => {}, onDisconnected = () => {}, onHoldings = () => {}, onUnlocked = () => {}, onGuest = null, onNetwork = null, beforeLeave = async () => {}, onStayed = () => {}, sends = true, storage } = opts;
  const flight = typeof sends?.settled === 'function' ? sends : null; // the page's inFlight(): stopped before a move, started again after it
  const stayed = (m) => { flight?.resume(); tell(onStayed, { to: m.to }); };
  const T = { ...WORDS, ...opts.words };
  const num = (v, least, most, normal) => (Number.isFinite(v) && v >= least ? Math.min(v, most) : normal); // nonsense gets the normal value
  const armMs = num(opts.armMs, 0, 5000, 500);
  const timeoutMs = num(opts.timeoutMs, 1, 600_000, CONNECT_MS);
  const hintMs = num(opts.hintMs, 1, 60_000, HINT_MS);
  const askMs = num(opts.askMs, 1, 60_000, ASK_MS);
  const lookMs = num(opts.lookMs, 5, 60_000, LOOK_MS);
  const holdsMs = num(opts.holdsMs, 0, 600_000, HOLDS_MS);
  const leaveMs = num(opts.leaveMs, 1, 600_000, 20_000);
  let here = normalizeNetworkId(opts.here);
  if (!onList(list, here)) throw new Error('walletDoor needs `here` to be a network on your list: use startNetwork({ list })');
  const midnight = opts.midnight ?? (() => (typeof window !== 'undefined' ? window.midnight : null));
  const wallets = () => { try { return listWallets(midnight()); } catch { return []; } };
  const find = (id) => wallets().find((w) => w.id === id) ?? null;
  const nets = () => listed(list);
  const N = (id) => (NETWORKS[id] ? labelOf(id) : `“${clip(id, 30)}”`); // a name this page doesn't know is the wallet's word: quoted and short
  const tell = (fn, arg) => { try { const r = fn(arg); if (r && typeof r.catch === 'function') r.catch(trouble); } catch (e) { trouble(e); } };
  style();

  // face: idle | asking | connected | question | away | elsewhere | locked | quiet | ended | failed | moving | gone
  //   question   the wallet is on a network this page also runs on: use it?     away   the person said stay
  //   elsewhere  the wallet is on a network this page doesn't run on            ended  the wallet hung up
  const st = {
    face: 'idle', sub: '', guest: false, all: false, looked: false, notes: [],
    w: null, api: null, net: null, bound: null, run: 0, attempt: null, late: null, hint: false, hintTimer: null, finishing: null,
    to: null, switched: false, stay: null, tip: null, fail: null, misses: 0, missedAt: 0, dropped: false, holds: null, config: null, warnings: [], readAt: 0, reading: null, blind: false, byHoldings: false, refused: null,
    told: false, move: null, trouble: '',
  };

  const el = d.createElement('section'); el.className = 'mn-door'; el.setAttribute('aria-label', 'Wallet'); el.tabIndex = -1;
  el.dataset.look = opts.look === 'bare' ? 'bare' : 'glass';
  const mk = (tag, cls, parent) => { const n = d.createElement(tag); n.className = cls; parent.appendChild(n); return n; };
  const top = mk('div', 'mn-door-now', el); top.setAttribute('role', 'status'); top.setAttribute('aria-live', 'polite'); top.setAttribute('aria-atomic', 'true'); top.tabIndex = -1;
  const mark = mk('span', 'mn-door-mark', top); mark.setAttribute('aria-hidden', 'true');
  const talk = mk('div', 'mn-door-talk', top);
  const head = mk('p', 'mn-door-head', talk); const sub = mk('p', 'mn-door-sub', talk); const ask = mk('p', 'mn-door-ask', talk);
  const notes = mk('div', 'mn-door-notes', el);
  const acts = mk('div', 'mn-door-acts', el);
  const foot = mk('div', 'mn-door-foot', el);
  host.appendChild(el);
  const guard = pressGuard(el, () => [...acts.children, ...foot.children].filter((c) => (c.tagName ?? c.tag ?? '').toLowerCase() === 'button'), { armMs });

  const usable = () => (st.api && st.face === 'connected' ? st.api : null);
  const alive = () => !!st.api; // it still answers us, wherever it is

  // ---- what each face says and offers ----
  // A view is plain data, { now, sub, ask, notes, acts, foot }, so every line and button on the page comes from one place.
  function view() {
    const w = st.w; const name = w?.name ?? '';
    const v = { now: '', sub: '', ask: '', notes: [...st.notes], acts: [], foot: [], wallet: null };
    const act = (label, go, kind = '', extra = {}) => v.acts.push({ label, go, kind, ...extra });
    const link = (label, go, extra = {}) => v.foot.push({ label, go, kind: 'link', ...extra });
    const guest = () => { if (onGuest && !st.guest) act(T.btnGuest, useGuest, 'quiet'); };
    const again = () => act(T.btnConnect(name), () => connect(w.id), 'main', { icon: w.icon });
    const other = () => { if (wallets().length > 1) link(T.btnOther, showAll); };
    const stop = () => link(T.btnStopUsing(name), () => disconnect());
    switch (st.face) {
      case 'idle': {
        const all = wallets(); const last = loadChoice(storage); const mine = last && all.find((x) => x.id === last.id && x.ok);
        v.now = T.notConnected;
        v.sub = st.sub || (st.guest ? T.guestNow : mine ? T.usedBefore(mine.name) : '');
        const plain = (x) => x.name.normalize('NFKC').toLowerCase();
        const one = (x, kind) => {
          // The name is whatever the wallet calls itself. One this door doesn't know, or two with one name, also show their id.
          const note = [x.kind === 'other' || all.some((y) => y !== x && plain(y) === plain(x)) ? x.rdns || x.id : '', x.ok ? '' : T.needsUpdate].filter(Boolean).join(', ');
          act(T.btnConnect(x.name), () => connect(x.id), kind, { icon: x.icon, note, off: !x.ok, id: x.id });
        };
        if (mine && !st.all) { one(mine, 'main'); if (all.length > 1) link(T.btnOther, showAll); } else for (const x of all) one(x, 'main');
        if (!all.length && st.looked) { if (!st.guest) v.sub = st.sub || T.noWallet; act(T.btnLook, () => { st.sub = wallets().length ? '' : T.stillNone; render(true); }, ''); }
        guest();
        if (st.guest && nets().length > 1) { v.foot.unshift({ text: T.guestNet(N(here)) }); for (const id of nets()) if (id !== here) link(T.btnGuestNet(N(id)), () => move(id)); }
        break;
      }
      case 'asking':
        if (st.finishing) { v.now = T.finishing(name, N(st.finishing)); v.sub = T.finishingSub(name); } else { v.now = T.asking(name); v.sub = T.askingSub(name); }
        if (st.hint) v.sub = T.hint(name);
        act(T.btnStop, cancel);
        guest();
        break;
      case 'connected':
        if (st.refused) { v.now = T.wasLocked(name); v.sub = T.wasLockedSub(name); act(T.btnUnlocked, awake, 'main'); } else { v.now = T.connected(name, N(here)); v.sub = holdsLine(); }
        v.notes.push(...st.warnings);
        if (st.tip) v.ask = T.switchTip(name, N(st.tip));
        if (nets().length > 1) { v.foot.push({ text: T.netLabel, cls: 'mn-door-netlabel' }); for (const id of nets()) v.foot.push({ label: N(id), kind: 'net', net: id, on: id === here, go: () => { st.tip = id === here ? null : id; render(); } }); }
        if (w.kind === '1am' && st.holds) link(T.btnRefresh, refresh);
        stop();
        break;
      case 'question': {
        const known = alive();
        v.now = !st.switched ? T.first(name, N(st.to)) : known ? T.switched(name, N(st.to)) : T.switchedUnnamed(name);
        v.sub = !known && w.kind === '1am' ? T.askedAgain(name) : known && st.bound === st.net ? holdsLine() : '';
        v.ask = st.switched ? T.switchedAsk(N(st.to)) : T.firstAsk(N(st.to));
        act(T.btnUse(N(st.to)), use, 'main', { net: st.to });
        act(st.to === here ? T.btnNotNow : T.btnStay(N(here)), stay);
        break;
      }
      case 'away':
        v.now = T.away(name, N(st.net)); v.sub = st.sub || T.awaySub(N(here));
        act(T.btnUse(N(st.net)), use, '', { net: st.net });
        stop();
        break;
      case 'elsewhere': {
        const where = andList(nets().map(N));
        v.now = !st.net ? T.somewhere(name) : alive() ? T.notHere(name, N(st.net)) : T.wasThere(name, N(st.net));
        v.sub = st.net === 'mainnet' ? T.mainnetSub(name, where) : (!st.net || NETWORKS[st.net] ? T.notHereSub : T.unknownSub)(name, where);
        if (alive()) stop(); else { v.sub += ` ${T.thenAgain}`; act(T.btnAgain, () => connect(w.id), 'main'); other(); guest(); }
        break;
      }
      case 'locked': v.now = T.locked(name); v.sub = T.lockedSub; stop(); break;
      case 'quiet': v.now = T.quiet(name); v.sub = T.quietSub; stop(); break;
      case 'ended': v.now = st.fail.now; v.sub = st.fail.sub; if (st.fail.retry !== false) again(); other(); guest(); break;
      case 'failed':
        v.now = st.fail.now; v.sub = st.fail.sub;
        if (st.fail.retry !== false) act(T.btnAgain, () => connect(w.id), 'main');
        other(); guest();
        break;
      case 'moving': v.now = T.moving(N(st.move.to)); v.sub = st.move.loading ? T.movingNow : T.movingSub; if (!st.move.loading) act(T.btnStay(N(here)), stayHere); break;
      default:
    }
    if (st.trouble) v.notes.push(T.pageTrouble(st.trouble));
    v.wallet = w && !['idle'].includes(st.face) ? w : null;
    return v;
  }
  function holdsLine() {
    if (st.blind) return T.syncing(st.w.name);
    if (!st.holds) return T.reading;
    const what = holdsText(st.holds);
    return what ? T.holds(what) : T.cantSee;
  }

  // ---- drawing ----
  let drawn = ''; // the buttons on the page now: only a change of buttons rebuilds them and starts the press guard's wait again
  let turned = '';
  const put = (n, text) => { if (n.textContent !== text) n.textContent = text; n.hidden = !text; };
  const line = (text, cls) => { const p = d.createElement('p'); p.className = cls; p.textContent = text; return p; };
  const empty = (n) => { for (const c of [...n.children]) c.remove(); };
  function render(force = false) {
    if (st.face === 'gone') return;
    const v = view();
    const face = st.face;
    el.dataset.face = face;
    // `net` is there only when it is true: a wallet is connected on it, or is asking about it. Nothing lights up before that.
    const net = face === 'connected' ? here : face === 'question' ? st.to : null;
    if (net) el.dataset.net = net; else delete el.dataset.net;
    if (face === 'question' && here !== net) el.dataset.from = here; else delete el.dataset.from; // so a look can show the change
    if (st.refused) el.dataset.refused = st.refused; else delete el.dataset.refused;
    if (st.w) el.dataset.wallet = st.w.kind; else delete el.dataset.wallet;
    el.setAttribute('aria-busy', String(face === 'asking' || face === 'moving'));
    const turn = `${face}|${net}|${v.wallet?.id ?? ''}`;
    if (turn !== turned) { // a new mark element starts its small movement again
      turned = turn; empty(mark);
      const m = d.createElement('span'); m.className = 'mn-door-face'; mark.appendChild(m);
      if (v.wallet?.icon) { const i = d.createElement('img'); i.alt = ''; i.src = v.wallet.icon; m.appendChild(i); }
    }
    put(head, v.now); put(sub, v.sub); put(ask, v.ask);
    const wantNotes = v.notes.join('\n');
    if ([...notes.children].map((c) => c.textContent).join('\n') !== wantNotes) { empty(notes); for (const t of v.notes) notes.appendChild(line(t, 'mn-door-note')); }
    const sig = JSON.stringify([face, v.acts.map((a) => [a.label, a.note, a.off, a.id, a.kind]), v.foot.map((a) => [a.label, a.text, a.on])]);
    if (sig === drawn && !force) return;
    drawn = sig;
    const focused = d.activeElement; const inside = !!focused && typeof el.contains === 'function' && el.contains(focused);
    const was = inside ? focused.textContent : null;
    empty(acts); empty(foot);
    const button = (a) => {
      const b = d.createElement('button'); b.type = 'button';
      b.className = `mn-door-btn${a.kind ? ` mn-door-${a.kind}` : ''}`;
      if (a.icon) { const i = d.createElement('img'); i.className = 'mn-door-icon'; i.alt = ''; i.src = a.icon; b.appendChild(i); }
      const s = d.createElement('span'); s.className = 'mn-door-label'; s.textContent = a.label; b.appendChild(s);
      if (a.note) { const s2 = d.createElement('span'); s2.className = 'mn-door-small'; s2.textContent = a.note; b.appendChild(s2); }
      if (a.off) b.disabled = true;
      if (a.net) b.dataset.net = a.net;
      if (a.id) b.dataset.id = a.id;
      if (a.kind === 'net') b.setAttribute('aria-pressed', String(!!a.on));
      return guard.wire(b, a.go);
    };
    for (const a of v.acts) acts.appendChild(button(a));
    for (const a of v.foot) foot.appendChild(a.text ? line(a.text, a.cls ?? 'mn-door-look') : button(a));
    if (inside) { // the keyboard was on a button that is gone: put it on the words, never on a button nobody has read yet
      const same = face !== 'idle' ? [...acts.children, ...foot.children].find((b) => b.textContent === was && !b.dataset?.id) : null;
      if (same && face === 'connected') same.focus?.(); else top.focus?.();
    }
    guard.hold(face === 'failed' || st.sub === T.stopped ? 2 : 1); // a wallet's button now stands where "Stop asking" was a moment ago
  }
  /** The page is told "connected" exactly when the wallet becomes ready, and "disconnected" exactly when it stops. */
  function set(face, more = {}, reason = 'ended') {
    if (st.face === 'gone') return;
    clearTimeout(st.hintTimer);
    if (st.face !== face) { st.hint = false; st.tip = null; st.sub = ''; st.refused = null; }
    Object.assign(st, { face }, more);
    if (st.told && !usable()) { st.told = false; render(); tell(onDisconnected, { reason }); return; }
    render();
    if (!st.told && usable()) {
      st.told = true;
      tell(onConnected, { api: st.api, wallet: { id: st.w.id, name: st.w.name, kind: st.w.kind }, networkId: here });
      if (st.told && st.holds) tellHoldings();
    }
  }
  function trouble(e) { if (st.face === 'gone') return; st.trouble = clip(wordsOf(e), 100); render(); }
  const tellHoldings = () => tell(onHoldings, { contents: st.holds, text: holdsText(st.holds), warnings: [...st.warnings] });

  // ---- asking a wallet ----

  let waitingFor = null; // after a reload they asked for: finish connecting as soon as this wallet is there
  function dropLate() { st.late?.cancel(); st.late = null; }
  function showAll() { if (['asking', 'moving', 'gone'].includes(st.face)) return; dropLate(); waitingFor = null; st.run += 1; hangUp(); st.all = true; set('idle', { sub: '' }, 'player'); }
  /** Let go of the wallet, without a word to it: there is no call for that. */
  function hangUp() { st.api = null; st.net = null; st.bound = null; st.holds = null; st.config = null; st.warnings = []; st.blind = false; st.trouble = ''; stopLooking(); }

  /**
   * One press, one connection, whatever network the wallet is on. The wallet is asked for the network it was on last time (or the
   * page's). If it says it is on another one and that is on your list, it is asked again for that one: 1AM names it, and its window
   * is still open, so its approval simply appears there; Lace doesn't say, so the other network on your list is tried.
   */
  async function reach(w, first, run) {
    const tried = [];
    let net = first;
    for (;;) {
      const attempt = connectOnce(w, { here: net, timeoutMs, askMs, words: opts.words });
      st.attempt = attempt;
      const r = await attempt.done;
      if (st.run !== run) return null;
      if (r.ok || r.kind !== 'network') return { ...r, attempt, asked: net };
      tried.push(net);
      const next = r.walletNet ? r.walletNet : nets().find((id) => !tried.includes(id));
      if (!next || !onList(list, next) || tried.length >= 4 || tried.filter((x) => x === next).length > 1) return { ...r, attempt };
      net = next;
    }
  }

  /** Connect wallet `id`. Only ever called from a press on that wallet's button, or to finish what such a press began. */
  async function connect(id, { first = null, wanted = null, finishing = null } = {}) {
    if (['asking', 'moving', 'connected', 'gone'].includes(st.face)) return null; // one at a time
    dropLate(); waitingFor = null;
    const w = find(id);
    if (!w) { st.run += 1; hangUp(); set('idle', { sub: T.walletGone, w: null, all: true }); return null; }
    const last = loadChoice(storage);
    const guess = [first, last?.id === w.id ? last.net : null, here].find((x) => onList(list, x));
    const run = st.run += 1;
    hangUp();
    saveChoice({ ...w, net: last?.id === w.id ? last.net : null }, storage); // the person's choice, remembered whether or not this works
    const going = reach(w, guess, run); // calls the wallet now, inside the press
    set('asking', { w, all: false, fail: null, notes: finishing ? st.notes : [], finishing, stay: null, misses: 0 });
    st.hintTimer = setTimeout(() => { if (st.run === run && st.face === 'asking') { st.hint = true; render(); } }, hintMs);
    const r = await going;
    if (!r || st.run !== run || st.face !== 'asking') return null; // the person moved on
    st.attempt = null; st.finishing = null;
    if (r.ok) return arrive(w, r, run, wanted);
    if (r.kind === 'timeout') { // they may still find the window: a yes counts until they press something else
      st.late = r.attempt;
      r.attempt.late.then((ok) => { if (ok && st.run === run && st.face === 'failed') arrive(w, ok, run, wanted); });
    }
    if (r.kind === 'cancelled') set('idle', { sub: T.stopped });
    else if (r.kind === 'network') set('elsewhere', { net: r.walletNet });
    else set('failed', { fail: r });
    return null;
  }

  function arrive(w, r, run, wanted) {
    st.late = null;
    st.guest = false;
    Object.assign(st, { api: r.api, net: r.networkId, bound: r.networkId, switched: false, stay: null, misses: 0, holds: null });
    saveChoice({ ...w, net: r.networkId }, storage);
    startLooking();
    if (wanted === r.networkId && wanted !== here) move(wanted, true); else place();
    readHoldings(run);
    return null;
  }

  /** Where are we, now that the wallet is on st.net? The one place that decides between ready, asking, staying, and not here. */
  function place(reason = 'switched') {
    if (st.net === here && st.bound === here) { set('connected', { stay: null, switched: false }, reason); return; }
    // Lace lends a page one network's account. Back on the page's network after a detour, it needs asking again, quietly.
    if (!onList(list, st.net)) { set('elsewhere', {}, reason); return; }
    if (st.stay === st.net) { set('away', {}, reason); return; }
    set('question', { to: st.net }, reason);
  }

  // ---- what it holds ----

  async function readHoldings(run) {
    if (!alive() || st.reading === st.api || st.bound !== st.net) return; // Lace opens its window if it is asked for another network's account
    st.reading = st.api; st.readAt = Date.now();
    const api = st.api; const w = st.w; const net = st.net;
    const c = await readWallet(api, { askMs, only: net }).catch(() => null);
    const config = sends && c && !st.config ? await within(Promise.resolve().then(() => api.getConfiguration()), askMs, () => null).catch(() => null) : st.config;
    if (st.reading === api) st.reading = null;
    if (st.run !== run || st.api !== api || st.net !== net) return;
    if (!c || c.network !== net) return; // it moved, locked or hung up meanwhile: the next look says which
    st.config = config;
    if (c.locked) { st.byHoldings = true; if (['connected', 'question', 'away', 'locked'].includes(st.face)) set('locked', {}, 'locked'); return; }
    st.blind = c.syncing;
    const before = holdsText(st.holds); const had = st.warnings.join('\n');
    st.holds = c;
    st.warnings = walletWarnings(c, config, { walletKind: w.kind, wallet: w.name, sends, words: opts.words });
    if (st.face === 'locked' && st.byHoldings) { st.byHoldings = false; place(); return; } // it answers again: unlocked
    render();
    if (st.told && (before !== holdsText(c) || had !== st.warnings.join('\n'))) tellHoldings();
  }

  /** It answered, or the person says it is unlocked. */
  function awake() { if (!st.refused) return; st.refused = null; render(); tell(onUnlocked); }
  /** Read what it holds again: from a press, or after your page sent something. */
  function refresh() { awake(); return usable() ? readHoldings(st.run) : Promise.resolve(); }

  // ---- looking at the wallet ----

  let lookTimer = null; let looks = 0; let looking = null; let lookAgain = false;
  function startLooking() { stopLooking(); const mine = looks; const next = () => { lookTimer = setTimeout(async () => { if (doc()?.visibilityState !== 'hidden') await check(); if (looks === mine) next(); }, lookMs); lookTimer.unref?.(); }; next(); }
  function stopLooking() { clearTimeout(lookTimer); looks += 1; }
  async function check() {
    if (!alive() || st.face === 'moving' || st.face === 'gone') return;
    const { api } = st;
    if (looking === api) { lookAgain = true; return; } // one look at a time for each connection: a slow one doesn't hold up the next wallet
    looking = api;
    try { do { lookAgain = false; await lookOnce(); } while (lookAgain && st.api === api); } finally { if (looking === api) looking = null; }
  }
  async function lookOnce(moving = false) {
    const { api, run, w } = st;
    let why = null;
    // 1AM says why it hung up only to the first call after it happened, and getConnectionStatus() swallows the reason. This one asks
    // for nothing, opens nothing, and carries it.
    if (w.kind === '1am') {
      try { if (typeof api.hintUsage === 'function') await within(Promise.resolve().then(() => api.hintUsage([])), askMs, () => null); } catch (e) { if (isSessionLost(e)) why = e; }
    }
    const r = why ? { status: 'disconnected', error: why } : await readWalletNetwork(api, { askMs });
    if (st.run !== run || st.api !== api || (st.face === 'moving' && !moving) || st.face === 'gone') return;
    if (r.status === 'connected') {
      if (w.kind === 'lace') { const c = loadChoice(storage); if (c?.id === w.id && c.net && c.net !== st.bound) { st.bound = c.net; if (r.networkId === st.net) { Object.assign(st, { holds: null, warnings: [], switched: true, stay: null }); place(); return; } } } // another tab may have connected Lace since: it lends a site one network's account at a time
      st.misses = 0; st.missedAt = 0; st.dropped = false;
      if (r.networkId !== st.net) { Object.assign(st, { net: r.networkId, holds: null, warnings: [], blind: false, switched: true, stay: null, byHoldings: false }); place(); if (st.net === st.bound) readHoldings(run); return; }
      if (st.face === 'locked' && st.byHoldings) { await readHoldings(run); return; }
      if (st.face === 'locked' || st.face === 'quiet') place();
      // 1AM may open its window when it is asked for amounts while it is catching up, so it is not asked again unless somebody
      // presses. Once it has said it is catching up, asking again opens nothing.
      if ((w.kind !== '1am' || st.blind) && Date.now() - st.readAt >= holdsMs) await readHoldings(run);
      return;
    }
    if (r.status === 'disconnected') { ended(r.error); return; }
    if (r.locked) { st.misses = 0; st.byHoldings = false; if (st.face !== 'locked') set('locked', {}, 'locked'); return; }
    if (Date.now() - st.missedAt < Math.min(1000, lookMs / 2)) return; // two looks close together are one piece of bad luck
    st.missedAt = Date.now();
    if (r.dropped && st.dropped) { ended(r.dropped); return; } // one lost message is nothing, two in a row is a restarted extension
    st.dropped = !!r.dropped;
    st.misses += 1;
    if (st.misses >= 2 && st.face !== 'quiet') set('quiet', {}, 'quiet');
  }

  /** The wallet hung up. Say why, and offer the one thing to do next. Nothing is asked of the wallet until they press. */
  function ended(e) {
    const w = st.w; const from = st.net; const said = wordsOf(e).toLowerCase();
    st.run += 1;
    const ctx = { wallet: w.name, walletKind: w.kind, words: opts.words };
    hangUp();
    const others = nets().filter((id) => id !== from);
    if (/network changed/.test(said) && others.length === 1) { set('question', { to: others[0], switched: true }, 'switched'); return; } // it won't say where it went. With two networks there is one place to offer; if that is wrong, pressing finds out
    const fail = isExtensionGone(e) ? explain(e, ctx)
      : { kind: 'lost', retry: true, ...(/account changed/.test(said) ? { now: T.account(w.name), sub: T.accountSub }
        : /network changed/.test(said) ? { now: T.switchedUnnamed(w.name), sub: T.endedSub }
          : /expired/.test(said) ? { now: T.ended(w.name), sub: T.expiredSub }
            : /unauthorized request origin/.test(said) ? { now: T.removed(w.name), sub: T.endedSub }
              : { now: T.ended(w.name), sub: T.endedSub }) };
    set('ended', { fail }, 'ended');
  }

  // ---- changing the page's network ----

  /** "Use Preprod". */
  function use() {
    const to = st.face === 'question' ? st.to : st.face === 'away' ? st.net : null;
    if (!to) return null;
    if (alive() && st.bound === to) return move(to);
    return connect(st.w.id, { first: to, wanted: to }); // it hung up, or lent us another network's account: ask it once more
  }
  /** "Stay on Preview": not asked again until the wallet changes again. */
  function stay() {
    if (st.face !== 'question') return;
    if (st.to === here) { disconnect(); return; }
    if (alive()) { st.stay = st.net; place('switched'); return; }
    set('idle', { sub: T.stayed(st.w.name, N(here)) });
  }

  async function move(to, arriving = false) {
    if (!onList(list, to) || to === here || st.face === 'moving' || st.face === 'gone' || (st.face === 'asking' && !arriving)) return false;
    dropLate();
    const m = { to, from: here, back: st.face }; const run = st.run;
    const mine = () => st.move === m && st.face === 'moving' && st.run === run;
    set('moving', { move: m, notes: [] }, 'switched');
    let out;
    try { out = await within(Promise.resolve().then(async () => { await flight?.settled(); if (!mine()) return undefined; return beforeLeave({ from: here, to }); }), leaveMs, () => { throw new Error(T.notFinished(N(here))); }); } catch (e) {
      if (mine()) goBack(m, T.leaveFailed(N(here), clip(wordsOf(e), 140)));
      return false;
    }
    if (!mine()) return false;
    const note = clip(out?.note ?? '', 300);
    if (onNetwork) {
      m.loading = true; render(); // the page is changing now: no way back from here, so no Stay button
      try { await onNetwork({ from: here, to }); } catch (e) { if (mine()) goBack(m, T.leaveFailed(N(here), clip(wordsOf(e), 140))); else if (st.face !== 'moving') stayed(m); return false; }
      if (st.face === 'gone') return false;
      setNetwork(to); here = to; flight?.resume();
      if (!mine()) { if (alive()) { place(); check(); } else render(); return true; } // they let go of the wallet meanwhile: the page has moved all the same
      st.notes = note ? [note] : [];
      if (alive()) await lookOnce(true); // nobody looked while the page was busy, and the wallet may have moved again
      if (mine()) { if (alive()) place(); else set('idle'); }
      if (st.move === m) st.move = null;
      return true;
    }
    if (note) leaveNote(note);
    m.cookie = chosenNetwork();
    if (alive()) keepResume({ id: st.w.id, net: to });
    if (moveTo(to, { reload: opts.reload })) return true;
    takeNote(); takeResume();
    goBack(m, T.cookiesOff(N(here)));
    return false;
  }
  function goBack(m, words) {
    st.move = null; st.notes = words ? [words] : [];
    if (m.cookie !== undefined && m.cookie !== m.to && chosenNetwork() === m.to) setNetwork(m.cookie ?? here); // a reload that never came
    takeResume();
    if (alive()) { st.stay = st.net !== here ? st.net : null; place(); check(); } else set('idle');
    stayed(m);
  }
  function stayHere() { if (st.face === 'moving' && !st.move.loading) { const m = st.move; takeNote(); goBack(m, ''); } }

  function keepResume(v) { try { sessionStorage.setItem(RESUME_KEY, JSON.stringify({ ...v, at: Date.now() })); } catch { /* they press Connect once more */ } }
  function takeResume() {
    try {
      const v = JSON.parse(sessionStorage.getItem(RESUME_KEY)); sessionStorage.removeItem(RESUME_KEY); // once, whatever it says
      return v && typeof v.id === 'string' && Date.now() - v.at >= 0 && Date.now() - v.at < RESUME_MS && v.net === here ? v : null;
    } catch { return null; }
  }

  // ---- the rest of what a person can press ----

  function cancel() {
    if (st.face !== 'asking') return;
    st.run += 1; st.finishing = null;
    st.attempt?.cancel(); st.attempt = null;
    set('idle', { sub: T.stopped });
  }
  function useGuest() {
    if (['moving', 'connected', 'gone'].includes(st.face)) return;
    st.run += 1; dropLate(); st.finishing = null; waitingFor = null;
    st.attempt?.cancel(); st.attempt = null;
    hangUp(); st.w = null; st.guest = true;
    set('idle', { sub: '', all: false }, 'player');
    if (onGuest) tell(onGuest);
  }
  function disconnect() {
    if (st.face === 'gone') return;
    const had = st.api ? st.w : null; const m = st.face === 'moving' ? st.move : null;
    st.run += 1; dropLate(); st.finishing = null; st.move = null; waitingFor = null;
    st.attempt?.cancel(); st.attempt = null;
    if (m) { takeNote(); takeResume(); if (m.cookie !== undefined && m.cookie !== m.to && chosenNetwork() === m.to) setNetwork(m.cookie ?? here); }
    hangUp(); st.notes = [];
    set('idle', { sub: had ? T.stoppedUsing(had.name) : '', all: false }, 'player');
    if (m && !m.loading) stayed(m);
  }
  function forget() { if (st.face === 'gone') return; clearChoice(storage); disconnect(); st.w = null; st.guest = false; set('idle', { sub: '' }); }

  /** Right before a send: { ok } or { ok: false, code, text }. Looks at the wallet again first. */
  async function guardNow() {
    const w = st.w?.name;
    if (!alive()) return st.face === 'ended' || (st.face === 'question' && w) ? { ok: false, code: 'Disconnected', text: SEND_WORDS.ended(w) } : { ok: false, code: 'NoWallet', text: SEND_WORDS.noWallet };
    await check();
    if (!usable()) return st.face === 'locked' ? { ok: false, code: 'Locked', text: SEND_WORDS.locked(w) } : alive() ? { ok: false, code: 'NetworkMoved', text: (st.net !== here && st.face !== 'moving' ? SEND_WORDS.network : SEND_WORDS.notReady)(w, N(here)) } : { ok: false, code: 'Disconnected', text: SEND_WORDS.ended(w) };
    const g = await guardSend({ here, api: st.api, list, wallet: w, askMs });
    return g.ok && !usable() ? { ok: false, code: 'NetworkMoved', text: SEND_WORDS.notReady(w, N(here)) } : g;
  }

  /**
   * A call your page made to the wallet failed: the same words as explain(e, { doing: 'send' }), with this wallet and network filled in.
   * A page can't see a 1AM lock or unlock, so the door says what happened ("was locked, so it said no") until the person says it is
   * unlocked or the wallet answers something else. Lace does say, so there the door shows "locked" and picks up again by itself.
   */
  function explainSend(e) {
    const out = explain(e, { wallet: st.w?.name, walletKind: st.w?.kind, here, doing: 'send', words: opts.words });
    if (!usable()) return out;
    if (out.kind === 'locked' && st.w.kind === 'lace') { st.byHoldings = false; set('locked', {}, 'locked'); } else if (out.kind === 'locked') { st.refused = 'locked'; render(); } else if (out.kind !== 'unsure') awake();
    return out;
  }

  const back = () => { if (doc()?.visibilityState !== 'hidden') check(); };
  // Said no in the wallet, then clicked the page to come back to it: that click must not land on "Try again".
  const focused = () => { if (st.face === 'failed') guard.hold(); back(); };
  const win = d.defaultView ?? globalThis;
  try { d.addEventListener?.('visibilitychange', back); win.addEventListener?.('focus', focused); win.addEventListener?.('pageshow', back); } catch { /* no events here: the timer looks */ }

  function destroy() {
    if (st.face === 'gone') return;
    const told = st.told; const m = st.face === 'moving' ? st.move : null;
    st.run += 1; dropLate(); st.attempt?.cancel(); st.attempt = null; st.told = false; st.move = null;
    clearTimeout(st.hintTimer); clearTimeout(lookedTimer); stopLooking(); stopWatch(); guard.destroy();
    try { d.removeEventListener?.('visibilitychange', back); win.removeEventListener?.('focus', focused); win.removeEventListener?.('pageshow', back); } catch { /* nothing was listening */ }
    st.api = null; st.face = 'gone'; el.remove();
    if (m && m.cookie === undefined) { if (m.loading) flight?.resume(); else stayed(m); } // once the reload is asked for, the page is on its way
    if (told) tell(onDisconnected, { reason: 'player' });
  }

  // Extensions can add themselves after this script ran: look again for a few seconds.
  const resume = takeResume();
  const watchMs = num(opts.watchMs, 0, 60_000, 3000);
  waitingFor = resume?.id ?? null;
  const finish = () => { if (!waitingFor || st.face !== 'idle' || !find(waitingFor)?.ok) return; const id = waitingFor; waitingFor = null; connect(id, { first: here, wanted: here, finishing: here }); };
  const stopWatch = watchWallets(() => { finish(); if (st.face === 'idle') render(); }, { midnight, forMs: watchMs });
  const lookedTimer = setTimeout(() => { st.looked = true; if (st.face === 'idle') render(); }, Math.min(1000, watchMs)); // don't say "no wallet" before one had a chance to turn up
  lookedTimer.unref?.();
  const note = takeNote();
  if (note) st.notes = [clip(note, 300)];
  render();
  finish();

  return {
    el,
    get here() { return here; },
    get state() { const v = st.face === 'gone' ? { now: '', sub: '', ask: '', notes: [], acts: [], foot: [] } : view(); return { face: st.face, guest: st.guest, connected: !!usable(), here, walletNet: alive() ? st.net : null, wasOn: alive() ? null : st.net, to: st.face === 'question' ? st.to : null, switched: st.face === 'question' && st.switched, refused: st.refused, wallet: st.w ? { id: st.w.id, name: st.w.name, kind: st.w.kind } : null, now: v.now, sub: v.sub, ask: v.ask, notes: v.notes, buttons: [...v.acts, ...v.foot].filter((a) => a.label).map((a) => a.label), failKind: st.fail?.kind ?? null }; },
    get api() { return usable(); },
    get wallet() { return usable() ? { id: st.w.id, name: st.w.name, kind: st.w.kind } : null; },
    connect: (id) => connect(id), cancel, use, stay, useGuest, disconnect, forget, guard: guardNow, explain: explainSend, check, refresh, destroy,
    set look(v) { el.dataset.look = v === 'bare' ? 'bare' : 'glass'; },
  };
}
