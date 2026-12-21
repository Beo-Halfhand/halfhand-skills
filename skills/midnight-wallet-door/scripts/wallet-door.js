// midnight-wallet-door, the wallet half: a wallet picker, a connect that can't hang, plain words for what went wrong, and a
// "carry on without a wallet" button that comes first and works until a wallet is connected. One browser module, no dependencies. It sits on net-follow.js (the
// network half): copy wallet-door.js, wallet-door.css, net-follow.js, networks.js and net.css next to your page's scripts.
//
// What it gives a dapp:
//   - walletDoor(host, opts)  the whole front door as one component: network chips, the guest button, the picker, the waiting
//                             line with Cancel, the error with Try again, the connected line, and the network follower
//   - connectOnce(w, opts)    one connect() that always ends: connected, refused, wrong network, timed out or cancelled
//   - explain(error, ctx)     a wallet's error as one plain sentence and what to do next
//   - walletWarnings(...)     what to tell the player before the first send (no DUST, Lace and DUST, Lace and its proof server)
//   - loadChoice/saveChoice/clearChoice, watchWallets
//
// The rules it holds to:
//   1. Never pick a wallet for the player. window.midnight's first key is whichever extension loaded first.
//   2. Never call connect() unless the player just pressed a button for that wallet. (One opt-in exception: quietRelink, below.)
//   3. Every wait has an end and a Cancel. A wallet that is locked, hidden behind the page, or has lost its extension process
//      never answers connect() at all.
//   4. One wait at a time. A second click while the door is waiting does nothing. (A request the player cancelled may still sit
//      in the wallet: no page can take it back.)
//   5. A wallet's words are shown as text, never as HTML, and never trusted for more than a sentence.
//   6. A page that works without a wallet keeps working without one.

import { NETWORKS, andList, normalizeNetworkId, chosenNetwork, setNetwork, chips, contentsText, follow, guardSend, HIDDEN, codeOf, field, isExtensionGone, isNetworkRefusal, isSessionLost, labelOf, leaveNote, listWallets, listed, moveTo, networkOfError, notHereText, onList, readWallet, readWalletNetwork, setCss as setNetCss, takeNote, wordsOf } from './net-follow.js';

export const VERSION = '0.3.0';
export const CHOICE_KEY = 'mn_wallet';
const CONNECT_MS = 90_000; // a person has to find the window, unlock, read and approve
const HINT_MS = 8_000;
const ASK_MS = 8_000;

const doc = () => (typeof document === 'undefined' ? null : document);
const clip = (s, n) => { const t = String(s ?? '').replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// ---------- the choice, remembered ----------

const store = (storage) => { try { return storage ?? globalThis.localStorage ?? null; } catch { return null; } };

/** The wallet this browser used here last: { id, name } or null. Public labels only: an rdns and a name. */
export function loadChoice(storage) {
  try {
    const d = JSON.parse(store(storage)?.getItem(CHOICE_KEY) ?? 'null');
    return d && typeof d.id === 'string' && d.id.length <= 120 ? { id: d.id, name: clip(d.name ?? 'Wallet', 40) } : null;
  } catch { return null; }
}
export function saveChoice(w, storage) {
  try { store(storage)?.setItem(CHOICE_KEY, JSON.stringify({ id: w.id, name: w.name })); } catch { /* storage off: this visit only */ }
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
 * A wallet's error as { kind, text, retry }. `kind` is for your code, `text` is for the player, `retry` says whether pressing
 * Try again can help without the player doing something first.
 * ctx: { wallet (its name), walletKind ('1am' | 'lace' | 'other'), here (the page's network), doing ('connect' | 'send') }
 * Matched on the connector's error code first (DAppConnectorAPIError: Rejected, PermissionRejected, InvalidRequest, Disconnected,
 * InsufficientFunds, InternalError). The words differ per wallet and change between versions, so they only refine the answer,
 * and anything this doesn't know is shown in the wallet's own words, clipped.
 * With doing: 'send' it says "Nothing was sent" only for errors that can't come after the transaction went out: the player said no,
 * a locked wallet, too little to pay with, a proof that failed. Everything else is 'unsure', with retry false.
 */
export function explain(error, { wallet = 'Your wallet', walletKind = 'other', here = null, doing = 'connect' } = {}) {
  const code = codeOf(error);
  const kind = field(error, 'kind'); // this page's own: 'timeout', 'cancelled', 'old'
  const words = wordsOf(error);
  const w = words.toLowerCase();
  const net = here ? `Midnight ${labelOf(here)}` : 'this network';
  const nothing = doing === 'send' ? 'Nothing was sent.' : 'Nothing was connected.';
  const out = (kind, text, retry = true) => ({ kind, text, retry });
  const send = doing === 'send';
  // A send that broke off may still have gone out: say so, and never offer to do it again.
  const unsure = () => out('unsure', `${wallet} didn’t say how this ended, so this page can’t tell whether it was sent. Look at the activity in ${wallet} before you try again.${words ? ` It said: “${clip(words, 140)}”` : ''}`, false);
  const secs = (ms) => { const n = Math.max(1, Math.round(ms / 1000)); return `${n} second${n === 1 ? '' : 's'}`; };

  if (send) {
    // Sure to come before the transaction went out: the wallet's own code for it, or its own whole phrase with no word of a send
    // that got further. One loose word is not enough: a circuit may be called "unlock", and a sent transaction may mention DUST.
    const refused = code === 'Rejected' || code === 'PermissionRejected' || code === 'InsufficientFunds';
    // (1AM's "a similar request is already pending" is not on the list: it says that for a minute after a send that went through.)
    const further = kind === 'cancelled' || kind === 'timeout' || /\bsent\b|submi|broadcast|finali[sz]|confirm|\bin (a )?block|included|mempool|failfallible|failentirely|watch/.test(w);
    const before = isNetworkRefusal(error) || /\bwallet is locked\b|\bwallet is (still )?syncing\b|not enough dust|insufficient dust|no dust|could not balance dust|proof server|failed to prove|proving failed|proof generation failed|no midnight wallet available|connector functionality may be disabled|unknown network|unsupported network|invalid network id/.test(w);
    if (refused ? /broadcast|mempool|\bnode\b/.test(w) : further || !before) return unsure();
  }
  if (kind === 'cancelled') return out('cancelled', `You stopped waiting for ${wallet}. ${nothing}`);
  if (kind === 'timeout') return out('timeout', `${wallet} didn’t answer in ${secs(error.ms ?? CONNECT_MS)}, so this page stopped waiting. ${nothing} Open ${wallet} from the browser’s toolbar, unlock it if it asks, then try again.`);
  if (kind === 'old') return out('old', `This page needs a newer ${wallet}: it speaks version ${clip(error.apiVersion || 'unknown', 20)} of the Midnight connector, and this page needs version 4. Update ${wallet}, then reload this page.`, false);
  if (isNetworkRefusal(error)) {
    const theirs = networkOfError(error);
    return out('network', theirs && theirs !== here
      ? `${wallet} is on Midnight ${labelOf(theirs)}, and this page is on ${labelOf(here)}. ${nothing}`
      : `${wallet} isn’t on ${net}, and didn’t say which network it is on. ${nothing}`, false);
  }
  // Lace answers a call on a locked wallet with code Rejected and "Wallet is locked…": the words decide before the code does.
  if (send ? /\bwallet is locked\b/.test(w) : /\bis locked\b|\bunlock/.test(w)) return out('locked', `${wallet} is locked. ${nothing} Open it from the browser’s toolbar, unlock it, then try again.`);
  if (/create or restore a wallet|no midnight wallet available/.test(w)) return out('no-account', `${wallet} has no Midnight wallet set up yet. ${nothing} Create or restore one in ${wallet}, then try again.`, false);
  // 1AM: a second request while its window for the first is still open; and its window closed with no answer.
  if (/already pending|already in progress|too many (pending|queued) /.test(w)) return out('pending', `${wallet} is still waiting for an answer to an earlier request. ${nothing} Open ${wallet} from the browser’s toolbar and answer it there, then try again.`);
  if (/wallet ui disconnected/.test(w)) return out('rejected', `${wallet} didn’t give this page permission: the request was declined, or its window was closed. ${nothing}`);
  if (/connector functionality may be disabled|wallet api is not available/.test(w)) return out('disabled', `${wallet} has its dapp connection for Midnight turned off. ${nothing} Turn it on in ${wallet}’s settings, then reload this page.`, false);
  if (code === 'Rejected' || code === 'PermissionRejected') return out('rejected', `${wallet} didn’t give this page permission: the request was declined, or its window was closed. ${nothing}`);
  if (code === 'InsufficientFunds') return out('funds', `${wallet} doesn’t hold enough on ${net} for this. ${nothing} A fee is paid in DUST, which a wallet builds up from the NIGHT it holds; test NIGHT comes from the network’s faucet.`, false);
  if (isExtensionGone(error)) {
    return out('extension', `${wallet}’s extension stopped answering this page. That happens when the extension updates or restarts while the page is open. Reload this page, then try again.`, false);
  }
  if (/proof server|proof generation|prover|proving|\bprove\b/.test(w)) {
    return out('proof', walletKind === 'lace'
      ? `Lace couldn’t make the proof this needs. ${nothing} Unless you changed it, Lace sends proofs to a proof server on your own computer, and that has to be running. Start it, or pick another proof generator in Lace’s Midnight settings, then try again.`
      : `${wallet} couldn’t make the proof this needs. ${nothing} It said: “${clip(words, 140)}”`, false);
  }
  if (/\bdust\b/.test(w)) return out('dust', `${wallet} has no DUST to pay the fee on ${net}. ${nothing} DUST builds up over time from the NIGHT a wallet holds, once the wallet has registered that NIGHT for it.`, false);
  if (/unknown network|invalid network id|unsupported network/.test(w)) return out('network-unknown', `${wallet} doesn’t offer ${net}. It may be an older version, or have that network turned off in its settings. ${nothing}`, false);
  if (code === 'Disconnected' || isSessionLost(error)) return out('lost', `${wallet} ended its connection to this page. It does that when its network or account changes, and after a day. Connect again.`);
  const offline = (() => { try { return globalThis.navigator?.onLine === false; } catch { return false; } })();
  if (offline) return out('unreachable', `This computer looks offline, so ${wallet} can’t reach ${net}. ${nothing} Check the connection, then try again.`);
  if (/failed to fetch|networkerror|network error|timed? ?out|unreachable|econn|not synced|\bsyncing\b|indexer|websocket|\brpc\b|bad gateway|service unavailable/.test(w)) {
    return out('unreachable', `${wallet} couldn’t reach ${net}. ${nothing} The network’s own services may be down or restarting, or the wallet may still be syncing. Wait a minute, then try again.`);
  }
  return out('other', `${wallet} couldn’t connect. ${nothing} It said: “${clip(words || 'nothing', 140)}”`);
}

/**
 * What to tell the player right after connect, before they try to send anything. Lines of plain text; an empty list means
 * nothing to say. `contents` is readWallet()'s answer, `config` is the wallet's getConfiguration() (or null).
 *   no DUST               the wallet can't pay a fee right now
 *   Lace with no DUST     Lace may not be able to make DUST from test NIGHT at all (see references/wallets.md: re-check it)
 *   Lace + a local prover Lace proves through a proof server; a page whose sends need proofs should say so before the first one
 */
export function walletWarnings(contents, config, { walletKind = 'other', wallet = 'Your wallet', sends = true } = {}) {
  const lines = [];
  if (!sends) return lines;
  if (contents?.dust && contents.dust.balance === 0n) {
    lines.push(`${wallet} has no DUST on Midnight ${labelOf(contents.network)}, so it can’t pay a fee yet. DUST builds up from the NIGHT a wallet holds.`);
  }
  if (contents?.locked) lines.push(`${wallet} is locked, so this page can’t read it. Unlock ${wallet} before you send anything.`);
  else if (contents?.failed?.length) lines.push(`${wallet} didn’t answer for ${andList(contents.failed)}, so this page can’t tell whether it can pay a fee.`);
  if (walletKind === 'lace') {
    let local = false;
    try { local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(String(config?.proverServerUri ?? '')).hostname); } catch { /* no prover named */ }
    if (local) lines.push('Lace is set to make proofs through a proof server on your own computer. If a send stops at the proof, start that proof server, or pick another proof generator in Lace’s Midnight settings.');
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
export function connectOnce(w, { here: hereAsGiven, timeoutMs: wantMs = CONNECT_MS, askMs = ASK_MS } = {}) {
  const here = normalizeNetworkId(hereAsGiven);
  const timeoutMs = Number.isFinite(wantMs) && wantMs >= 1 ? Math.min(wantMs, 600_000) : CONNECT_MS; // 10 minutes at most; nonsense gets the default
  const ctx = { wallet: w?.name ?? 'Your wallet', walletKind: w?.kind ?? 'other', here };
  const fail = (error, extra = {}) => ({ ok: false, ...explain(error, ctx), error, walletNet: null, ...extra });
  const never = (r) => ({ done: Promise.resolve(r), cancel() {}, late: Promise.resolve(null) });
  if (!w?.ok) return never(fail({ kind: 'old', apiVersion: w?.apiVersion }));
  // No wallet is asked for "whatever network you're on", and none is asked for mainnet: this module is for the test networks.
  if (!here || NETWORKS[here]?.test !== true) return never({ ok: false, kind: 'no-network', retry: false, error: null, walletNet: null, text: `This page didn’t name a test network to connect on, so ${ctx.wallet} wasn’t asked. Nothing was connected.` });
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
    return { ok: false, kind: 'no-answer', retry: true, error: null, walletNet: null, text: `${ctx.wallet} connected but didn’t say which network it is on, so this page won’t use it. Try again.` };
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
/**
 * The stylesheets are files (a strict CSP refuses inline <style>). By default each is looked for beside its own module. If you
 * serve them somewhere else, or a bundler moved the modules, say where before the first door.
 */
export function setCss({ door, net } = {}) { if (door) cssHref = door; if (net) setNetCss(net); }
function style() {
  const d = doc();
  if (!d || d.getElementById('mn-door-style')) return;
  const l = d.createElement('link');
  l.id = 'mn-door-style'; l.rel = 'stylesheet'; l.href = cssHref;
  d.head.appendChild(l);
}

/**
 * The front door. Draws into `host` and returns a controller. Nothing here runs a connect() until the player presses a wallet's
 * button, and the guest button is always the first thing on it.
 *
 * opts:
 *   list, here        your network list and this page load's network (startNetwork({ list }))
 *   onGuest()         the player carries on without a wallet. Leave it out only if the page truly can't do anything without one
 *   onConnected({ api, wallet: { id, name, kind }, networkId, contents, contentsText, warnings })
 *                     called once per connection, after the wallet's balances were read (at once for a healthy wallet, up to
 *                     24 seconds for one that doesn't answer). May be async: a rejection is shown

 *   onContents({ contents, contentsText, warnings })  what the wallet holds was read again while a warning was up (locked, no DUST),
 *                     and the warnings changed. Update the line you show. Only called after onConnected
 *   onDisconnected({ reason })   the wallet is gone: 'lost' (it ended the session) or 'player' (they stopped using it, or chose
 *                     another). Only called after onConnected was
 *   onReconnected({ api })       only with quietRelink: the door linked again after the wallet ended a session. Never called
 *                     before onConnected
 *   beforeLeave({ from, to })    finish what is in flight before the page moves to another network. May return { note }. It gets
 *                     leaveMs (20 s) to finish; after that the page stays and says so. It can run more than once
 *   onStayed({ to, reason })     a move to `to` did not happen: reason is 'before-leave' (it threw or ran out of time), 'cookies',
 *                     or 'player' (they pressed Stay, stopped using the wallet while the page was leaving, or you called destroy()). If beforeLeave stopped your sends (inFlight().settled()), start them again here (resume())
 *   guestLabel        'Continue without a wallet'      walletLabel   'Connect a wallet'
 *   place, logoSrc    for the network line: "Built on Midnight · <place>"; chips: false leaves the network line out
 *   sends             true when this page sends transactions (then the door warns about DUST and proofs); false for sign-in only
 *   followWallet      true: the page moves to the wallet's network when it is on your list. false: the wallet never moves the
 *                     page (a guest's tap on a network chip still does); it
 *                     says which network to switch the wallet to, and hands out no api while the wallet is elsewhere
 *   quietRelink       false. 1AM ends its session whenever its network changes, and tells the page nothing more. With false the
 *                     door then says so and waits for a press. With true the door makes ONE connect() without a press, to learn
 *                     where the wallet went, at most once for each time the player pressed Connect. That one call can make the
 *                     wallet show a window nobody asked for, which is why it is off unless you turn it on
 *   rereadMs          how often at most the balances are read again while a warning is up (10 s)
 *   timeoutMs, hintMs how long one connect may wait (90 s) and when the "don't see the window?" hint shows (8 s)
 *   armMs             500. After any redraw no press counts until the new buttons are painted and this long has passed, and a
 *                     pointer press counts only if the point pressed has been inside that same visible button for this long
 *                     (a button that slid, scrolled or was uncovered under a still pointer is not pressed). A press is judged
 *                     by when it happened, not when the page got round to it; the later clicks of a quick double or triple
 *                     click never count. A double click, or a second Enter,
 *                     lands on whatever the door drew where the first press was: without the pause it could press a wallet's
 *                     button for the player. A button that calls a wallet takes two presses, the second at least this long
 *                     after the page drew "press again" and after every earlier press the door heard anywhere on the page,
 *                     the window losing focus among them (the first only chooses it). Tests that press at once pass 0, which turns every one
 *                     of these rules off, the two presses too: never ship 0
 *   chosenMs          8000. How long a wallet's button stays chosen after its first press (1 to 60 seconds)
 *   storage, midnight, reload, watchMs, pollMs, askMs, relinkMs, leaveMs   for tests and unusual pages
 * Returns { el, state, wallet, api, open(), connect(id), cancel(), useGuest(), disconnect(), forget(), guard(), check(), destroy() }.
 *   state   { face, guest, connected, wallet, text, warnings, failKind, away }. face is 'idle' | 'picking' | 'waiting' | 'failed' |
 *           'asking' | 'connected' | 'moving' | 'gone'. away is the network the connected wallet went to, when the page isn't there
 *   api     the connected API, or null. Null too while the wallet is on a network this page isn't on. Read it at the moment of
 *           each call, never keep a copy
 */
export function walletDoor(host, opts = {}) {
  const d = doc();
  if (!d || !host) return null;
  const { list, onGuest = null, onConnected = () => {}, onDisconnected = () => {}, onReconnected = () => {}, onContents = () => {}, onStayed = () => {}, beforeLeave = async () => {},
    guestLabel = 'Continue without a wallet', walletLabel = 'Connect a wallet', sends = true, followWallet = true, quietRelink = false,
    timeoutMs = CONNECT_MS, hintMs = HINT_MS, rereadMs = 10_000 } = opts;
  const armMs = Number.isFinite(opts.armMs) && opts.armMs >= 0 ? Math.min(opts.armMs, 5000) : 500;
  const clock = () => { try { return globalThis.performance.now(); } catch { return Date.now(); } }; // a clock that never runs backwards
  const here = normalizeNetworkId(opts.here);
  if (!onList(list, here)) throw new Error('walletDoor needs `here` to be a network on your list: use startNetwork({ list })');
  const leaveMs = Number.isFinite(opts.leaveMs) && opts.leaveMs >= 1 ? Math.min(opts.leaveMs, 600_000) : 20_000; // nonsense gets the default
  const midnight = opts.midnight ?? (() => (typeof window !== 'undefined' ? window.midnight : null));
  const wallets = () => { try { return listWallets(midnight()); } catch { return []; } }; // a page whose wallet list can't be read still has a guest door
  const app = list?.name ?? 'This page';
  style();

  // st.face: 'idle' | 'picking' | 'waiting' | 'failed' | 'asking' | 'connected' | 'moving' | 'gone'
  const st = { face: 'idle', guest: false, wallet: null, api: null, attempt: null, attemptNo: 0, moveNo: 0, moveBy: null, moveTo: null, cookieBefore: undefined, armedAt: 0, lastFace: null, late: null, told: false, untold: null, away: null, text: '', hint: false, fail: null, warnings: [], notHere: null, follower: null, hintTimer: null };

  const el = d.createElement('section'); el.className = 'mn-door'; el.setAttribute('aria-label', 'Wallet'); el.tabIndex = -1;
  const netLine = opts.chips === false ? null : chips(el, { here, list, place: opts.place ?? '', logoSrc: opts.logoSrc ?? '', onPick: (id) => { if (st.face !== 'waiting' && st.face !== 'connected') go(id); } });
  const guestRow = d.createElement('div'); guestRow.className = 'mn-door-guest'; el.appendChild(guestRow);
  const status = d.createElement('p'); status.className = 'mn-door-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.tabIndex = -1; el.appendChild(status);
  const body = d.createElement('div'); body.className = 'mn-door-body'; el.appendChild(body);
  const said = d.createElement('span'); said.className = 'mn-door-said'; said.setAttribute('role', 'status'); said.setAttribute('aria-live', 'polite'); el.appendChild(said); // read out, not shown: showing it would move the buttons
  host.appendChild(el);

  // ---- when a press counts ----
  // A press counts only when the player can have meant this button. Two rules, both needed:
  //   time    after any redraw no press counts until the new buttons are painted and armMs has passed (the buttons are dimmed
  //           meanwhile). A press is judged by when it happened (event.timeStamp), not by when this page got round to it.
  //   place   a pointer press counts only if the point pressed has been inside this same visible button for the last armMs,
  //           as far as the door saw: it looks every 50 ms, and across a gap (a stalled page) the last look before it counts.
  //           A button that slid, scrolled or was uncovered under a still pointer fails that, whatever moved it; a button
  //           with a small hover or press effect passes, because the point stays inside it. Both rules are judged by when
  //           the press happened.
  //   twice   a button that calls a wallet takes two presses. The first, if it counts by the rules above, only chooses the
  //           button ("Press again"). The second connects, if it counts too, is on that same button, and went
  //           down at least armMs after "press again" was drawn and after every earlier press heard on the page. So one
  //           stray press never calls a wallet, whatever put the button under it.
  //           A chosen button goes back to plain after CHOSEN_MS, on any redraw, and when it is seen to move or be covered.
  // Also: the later clicks of a quick multi-click never count, a pointer or key that went down while presses were held doesn't
  // count, and an ignored press in a burst starts the wait again. A press that fails does nothing: the player presses again.
  const SAMPLE_MS = 50;
  const CHOSEN_MS = Number.isFinite(opts.chosenMs) && opts.chosenMs >= 1000 ? Math.min(opts.chosenMs, 60_000) : 8000; // how long a wallet's button stays chosen, waiting for its second press
  const KEEP_MS = 2000; // looks kept beyond the window, for presses handled late (see sample)
  const downSince = new WeakMap(); // button → when a pointer went down on it and has not yet clicked
  const downHeld = new WeakMap(); // button → its pointer or key went down while presses were held back
  const seen = new WeakMap();     // button → where it has been, and whether it could be seen: [{ at, l, t, r, b, vis }], newest last
  const buttonsNow = () => [...guestRow.children, ...body.children].flatMap((c) => [c, ...(c.children ? [...c.children] : [])]).filter((c) => (c.tagName ?? c.tag ?? '').toLowerCase() === 'button');
  const look = (b) => {
    let r = null;
    try { r = b.getBoundingClientRect(); } catch { return null; } // not a browser (a test page): there is no place to judge
    if (!r || !Number.isFinite(r.left)) return null;
    let vis = r.width > 0 && r.height > 0;
    try { if (vis && typeof b.checkVisibility === 'function') vis = b.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true }); } catch { /* an older browser: size is what we have */ }
    try { // covered by something else (an overlay, a dialog)? Asked of the button's own root: a door inside a shadow root is hit-tested there (the document would only ever name the shadow host)
      const root = typeof b.getRootNode === 'function' ? b.getRootNode() : null;
      const hit = root && typeof root.elementFromPoint === 'function' ? root : (b.ownerDocument ?? d);
      const top = vis ? hit.elementFromPoint?.((r.left + r.right) / 2, (r.top + r.bottom) / 2) : null;
      if (top && top !== b && !(typeof b.contains === 'function' && b.contains(top))) vis = false;
    } catch { /* no hit testing here */ }
    const s = { at: clock(), l: r.left, t: r.top, r: r.right, b: r.bottom, vis };
    // This is what the page is laid out as, not yet what is on the screen. Unless it is what the last look saw (and that
    // one has been drawn), it counts from when the next frame has been drawn: a stalled page draws nothing.
    const h = seen.get(b); const last = h?.[h.length - 1];
    if (!(last && last.at !== Infinity && last.l === s.l && last.t === s.t && last.r === s.r && last.b === s.b && last.vis === s.vis)) {
      s.at = Infinity; undrawn.push(s);
      if (!stamping) { stamping = true; afterPaint(() => { stamping = false; const t = clock(); for (const u of undrawn.splice(0)) u.at = t; }); }
    }
    return s;
  };
  const undrawn = []; let stamping = false;
  let dimUntil = 0;
  let ownChange = 0; // looks to take without dimming: the door just switched its own data-held, and a page's style for it may move or hide buttons
  function sample() {
    if (st.face === 'gone' || armMs === 0) return;
    const now = clock();
    const own = ownChange > 0; if (own) ownChange -= 1;
    for (const b of buttonsNow()) {
      const s = look(b);
      if (!s) continue;
      const h = seen.get(b) ?? [];
      const last = h[h.length - 1];
      // a button that jumped is dimmed for the wait it now needs, so a press that does nothing has a visible reason
      if (!own && last && (Math.abs((s.l + s.r) - (last.l + last.r)) > 12 || Math.abs((s.t + s.b) - (last.t + last.b)) > 12 || s.vis !== last.vis)) { dimUntil = now + armMs; showHeld(); if (chosen?.b === b) unchoose(); }
      h.push(s);
      // keep one look from before the window: where the button was when it opened. A press can be held: the window then opens
      // armMs before it went down (looked after for 30 s; a longer hold is not a press)
      // A press is judged at the time it happened, and this may run between that time and its handler (a busy page, a
      // touch): two seconds of looks are kept beyond the window, or that look is gone and an honest press does nothing
      const open = Math.max(Math.min(now, downSince.get(b) ?? Infinity) - KEEP_MS, now - 30_000) - armMs;
      while (h.length > 2 && h[1].at <= open) h.shift();
      seen.set(b, h);
    }
  }
  /** Has the point (x, y) been inside this visible button for the armMs before the press (at `when`), and since? null: no place to judge (not a browser). */
  function stoodStill(b, x, y, when) {
    const s0 = look(b);
    if (!s0) return null;
    const h = [...(seen.get(b) ?? []), s0];
    // Judge from the newest look taken at or before the start of the window, however old it is. A page that stalled took no
    // looks meanwhile: the last one from before the stall then stands for the whole gap, so a button that moved or was
    // uncovered while nobody was looking is not pressed. The window is measured back from when the press happened, not from
    // when this handler ran: a page that stalls after a move must not have the stall counted as time the button stood still.
    let from = -1;
    for (let i = 0; i < h.length; i += 1) if (h[i].at <= when - armMs) from = i;
    if (from < 0) return false; // it hasn't been watched for that long yet
    return h.slice(from).every((s) => s.vis && x >= s.l && x <= s.r && y >= s.t && y <= s.b);
  }
  const afterPaint = (fn, wanted = () => true) => { // once the browser has drawn; a page whose frames never come still gets its buttons
    let done = false;
    const go = () => { if (!done) { done = true; fn(); } };
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf !== 'function') { setTimeout(go, 0); return; }
    try { raf(() => setTimeout(go, 0)); } catch { /* fall through to the timer */ }
    // No frame after 400 ms is "frames never come here" only if the page was free to draw one: three short timers in a
    // row must run on time first. A page that is frozen (long tasks back to back) has drawn nothing, and is not taken for painted.
    const late = (free = 0) => {
      if (done || !wanted()) return;
      if (doc()?.visibilityState === 'hidden') { setTimeout(late, 400).unref?.(); return; } // a hidden tab draws nothing: wait, without asking for more frames
      if (free >= 3) { go(); return; }
      const asked = clock();
      setTimeout(() => late(clock() - asked < 90 ? free + 1 : 0), 40).unref?.();
    };
    setTimeout(late, 400);
  };
  let holdNo = 0;
  let holdTimer = null;
  let sampler = null;
  let lastClickAt = -Infinity;
  let lastIgnoredAt = -Infinity;
  function showHeld() {
    clearTimeout(holdTimer);
    if (st.face === 'gone') return;
    const until = Math.max(st.armedAt, dimUntil);
    const on = clock() < until;
    if ((el.dataset.held === '1') !== on) ownChange = 2; // what this switch does to the buttons is the door's doing, not a move to dim for
    if (!on) { delete el.dataset.held; return; }
    el.dataset.held = '1'; // the stylesheet dims held buttons
    if (until !== Infinity) holdTimer = setTimeout(showHeld, Math.max(0, until - clock()) + 15);
  }
  /** After a redraw: no press counts until the new buttons have been painted, and then for armMs more. */
  function holdUntilPainted() {
    if (armMs === 0) { st.armedAt = 0; return; }
    const n = holdNo += 1;
    st.armedAt = Infinity;
    showHeld();
    afterPaint(() => {
      if (n !== holdNo || st.face === 'gone') return;
      st.armedAt = clock() + armMs;
      sample();
      showHeld();
    }, () => n === holdNo && st.face !== 'gone');
  }
  const onShown = () => { if (st.face !== 'gone' && doc()?.visibilityState === 'visible') holdUntilPainted(); }; // back from a hidden tab: the player needs to see it first
  if (armMs > 0) {
    sampler = setInterval(() => { if (doc()?.visibilityState !== 'hidden') sample(); }, SAMPLE_MS);
    sampler.unref?.();
    try { d.addEventListener?.('visibilitychange', onShown); } catch { /* no events here */ }
  }

  // ---- two presses to call a wallet ----
  let chosen = null; // { b, at, since, undo, timer, downs, lost }: the wallet button pressed once, waiting for its second press
  function unchoose() {
    if (!chosen) return;
    const c = chosen; chosen = null;
    clearTimeout(c.timer);
    try { c.undo(); } catch { /* the button is gone */ }
    said.textContent = '';
    relook();
  }
  /** The door changed a button's words itself: look at once, so that change is not taken for the page moving the buttons. */
  function relook() {
    if (armMs === 0) return;
    for (const b of buttonsNow()) { const s = look(b); if (s) { const h = seen.get(b) ?? []; h.push(s); seen.set(b, h); } }
  }
  function choose(b, name, now) {
    unchoose();
    const row = b.dataset.wallet !== undefined; // a wallet's row in the picker keeps its name, and says it in its note
    let undo;
    if (row) {
      let note = [...b.children].find((c) => c.className === 'mn-door-note');
      const made = !note; const was = note?.textContent ?? '';
      if (made) { note = d.createElement('span'); note.className = 'mn-door-note'; b.appendChild(note); }
      try { const h = b.getBoundingClientRect().height; if (h > 0) b.style.minHeight = `${Math.ceil(h)}px`; } catch { /* no boxes here */ } // a row with a long note doesn't get shorter and pull the rows below up
      note.textContent = 'press again to connect';
      undo = () => { if (made) note.remove(); else note.textContent = was; try { b.style.minHeight = ''; } catch { /* no styles here */ } delete b.dataset.chosen; };
    } else {
      const was = b.textContent;
      try { const r = b.getBoundingClientRect(); if (r.width > 0) b.style.minWidth = `${Math.ceil(r.width)}px`; if (r.height > 0) b.style.minHeight = `${Math.ceil(r.height)}px`; } catch { /* no boxes here */ } // the button doesn't shrink away from the pointer, in either direction
      b.textContent = 'Press again'; // short on purpose: a longer text wraps on a narrow page, and the button grows over the one below it
      undo = () => { b.textContent = was; try { b.style.minWidth = ''; b.style.minHeight = ''; } catch { /* no styles here */ } delete b.dataset.chosen; };
    }
    b.dataset.chosen = '1'; // the stylesheet marks it
    said.textContent = `${name} is chosen. Press its button again to connect.`; // for a screen reader: the button's own words changed under it
    const timer = setTimeout(() => { if (chosen?.b === b) unchoose(); }, CHOSEN_MS); timer.unref?.();
    const c = { b, at: Infinity, since: now, undo, timer, downs: [], lost: -Infinity }; // at: when "press again" was painted; nothing counts as a second press before that. downs: when each press heard since went down
    chosen = c;
    afterPaint(() => { if (chosen === c) c.at = clock(); }, () => chosen === c);
    relook();
  }
  /**
   * An ignored press starts the wait for the second press again: from when that press itself went down (`own`), so someone
   * pressing steadily, a little slower than armMs, gets through; but never from more than half of armMs before it came up, so
   * a press right behind a long one doesn't. `own` is never the time of another press still held on the button: that can lie
   * far back, and quick presses would connect.
   */
  function waitAgain(own, now) { if (chosen) chosen.at = Math.max(chosen.at, own, now - armMs / 2); }
  /** A press that counts, on a button that calls a wallet: true only for the second one. `when` is when it went down, or the earliest press still down with it; `own` is when it went down itself. */
  function secondPress(b, name, when, now, own) {
    if (chosen?.b !== b || now - chosen.since > CHOSEN_MS) { choose(b, name, now); return false; }
    // ... and armMs after every OTHER press heard going down before it, anywhere on the page. A press heard at the very moment
    // this one went down is another press too, unless it is this button's own (its pointerdown, its mousedown, its key).
    // More presses than are kept, since this one went down: nobody can say what came before it, so it doesn't count.
    const other = Math.max(-Infinity, ...chosen.downs.filter((x) => x.t < when || (x.t === when && x.b !== b)).map((x) => x.t));
    const flooded = chosen.lost >= when;
    if (!flooded && when - chosen.at >= armMs && when - other >= armMs) { const c = chosen; chosen = null; clearTimeout(c.timer); said.textContent = ''; return true; }
    waitAgain(own, now); // every too-soon press starts the wait again: quick presses, however many, never connect
    lastIgnoredAt = now;
    return false;
  }

  // While a wallet is chosen, every press heard going down is remembered, wherever on the page it lands and whether or not it
  // ever becomes a click on a door button (a held press, a middle click, a press dragged off, a click on the door's own text):
  // the press that connects must come armMs after all of them. Heard on the document. A press inside an iframe is not heard
  // there; the window losing focus is, and counts.
  // When an event happened: its own time, never later than now. Read once for each event, so that everything the door writes
  // down about one press carries one time, on a browser whose clock is coarse too.
  const times = new WeakMap();
  const happened = (e) => {
    const known = e && typeof e === 'object' ? times.get(e) : undefined;
    if (known !== undefined) return known;
    const at = Math.min(clock(), Number.isFinite(e?.timeStamp) && e.timeStamp > 0 ? e.timeStamp : Infinity);
    if (e && typeof e === 'object') times.set(e, at);
    return at;
  };
  // After a finger or a pen, a browser makes up a mousedown, at or after the moment the finger comes up. It is no press: the
  // finger's own pointerdown was. A real mouse press sends its own pointerdown first (but for a second mouse button while one
  // is held). Known from the page's events, not the button's: the finger may have gone down on a button since redrawn.
  let softAt = -Infinity; // when a finger or pen last went down or came up, while no other pointer has gone down since
  const madeUp = (e) => e?.type === 'mousedown' && happened(e) - softAt < 1000;
  const recorders = new WeakMap(); // button → what to do when a press goes down on it
  const entries = new WeakMap(); // event → what was written down for it
  const heardDown = (at, e = null) => { // a press went down while a wallet is chosen
    const x = { t: at, b: null }; // b: the door button it went down on, once that button has heard it
    if (e && typeof e === 'object') entries.set(e, x);
    chosen.downs.push(x);
    if (chosen.downs.length > 64) chosen.lost = Math.max(chosen.lost, chosen.downs.shift().t);
  };
  const mine = (e, b, at) => { const x = e && typeof e === 'object' ? entries.get(e) : null; if (x) { x.b = b; x.t = at; } }; // a button heard that press go down on it, at `at`
  const anyDown = (e) => {
    if (armMs === 0 || st.face === 'gone') return;
    const press = !(e?.type === 'keydown' && (e.repeat || !(e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar')));
    if (e?.type === 'pointerdown') softAt = e.pointerType === 'touch' || e.pointerType === 'pen' ? Infinity : -Infinity; // Infinity: still down
    if (chosen && press && !madeUp(e)) heardDown(happened(e), e);
    try { // told here as well as on the button: a page listener that stops the event on its way down can't hide a press, or a held key's repeats, from the door
      const b = (e?.composedPath?.() ?? []).find((n) => n && typeof n === 'object' && recorders.has(n));
      if (b) recorders.get(b)[e.type]?.(e);
    } catch { /* no path here */ }
  };
  // A press that went down on a button and never became a click there (dragged off, the key let go elsewhere) is dropped a
  // second after it comes up, so it can't stand as "the press still down" for a later one. A newer press is left alone.
  const stale = new Set(); // one { p, k, keys } per button: each returns a function that drops that button's pointer press, one key, or every key
  const anyUp = (e) => {
    const kind = e?.type === 'keyup' ? 'k' : 'p';
    const id = kind === 'k' ? (e?.code || e?.key) : e?.pointerId;
    if (kind === 'k') lastKey = id;
    else if (softAt === Infinity && (e?.pointerType === 'touch' || e?.pointerType === 'pen')) softAt = happened(e);
    const drops = [...stale].map((x) => x[kind](id, e?.pointerType));
    const t = setTimeout(() => { for (const f of drops) f(); }, 1000); t.unref?.();
  };
  let lastKey = null; // the key that last went down or came up: the one a keyboard click belongs to
  // The window lost focus. A press inside an iframe does that, and so does a press on another window: it is a press like any
  // other. A key held at that moment may come up where this page never hears it, so it is treated as one that came up.
  const onBlur = () => {
    const drops = [...stale].map((x) => x.keys());
    const t = setTimeout(() => { for (const f of drops) f(); }, 1000); t.unref?.();
    if (chosen) heardDown(clock());
  };
  const win = d.defaultView ?? globalThis;
  if (armMs > 0) {
    for (const k of ['pointerdown', 'mousedown', 'keydown']) { try { d.addEventListener?.(k, anyDown, true); } catch { /* no events here */ } }
    for (const k of ['pointerup', 'pointercancel', 'keyup']) { try { d.addEventListener?.(k, anyUp, true); } catch { /* no events here */ } }
    try { win.addEventListener?.('blur', onBlur); } catch { /* no events here */ }
  }

  /** `twice`: { name } for a button that calls a wallet (see "twice" above). */
  const button = (label, onClick, cls = '', twice = null) => {
    const b = d.createElement('button'); b.type = 'button'; b.className = `mn-door-btn${cls ? ` ${cls}` : ''}`; b.textContent = label;
    const ptrs = new Map(); // pointerId → when that pointer went down on this button, until it clicks or comes up
    const keys = new Map(); // key → when it went down on this button, until it clicks or comes up
    const soft = new Set(); // the pointers among those that are fingers or pens
    let mouseDownAt = null; // the left button's own mousedown: with another button already held, a browser fires no pointerdown
    const least = (m) => (m.size ? Math.min(...m.values()) : null);
    const since = () => { const v = Math.min(least(ptrs) ?? Infinity, mouseDownAt ?? Infinity); if (v === Infinity) downSince.delete(b); else downSince.set(b, v); };
    stale.add({
      p: (id, type) => { const d0 = ptrs.get(id), m0 = type === 'mouse' || type === undefined ? mouseDownAt : null; return () => { if (d0 !== undefined && ptrs.get(id) === d0) { ptrs.delete(id); since(); } if (m0 !== null && mouseDownAt === m0) mouseDownAt = null; }; },
      k: (id) => { const k0 = keys.get(id); return () => { if (k0 !== undefined && keys.get(id) === k0) keys.delete(id); }; },
      keys: () => { const was = new Map(keys); return () => { for (const [id, at] of was) if (keys.get(id) === at) keys.delete(id); }; },
    });
    const down = (e) => {
      const at = happened(e);
      mine(e, b, at);
      if (e?.type === 'keydown') { lastKey = e.code || e.key; keys.set(lastKey, at); } else if (!(e?.pointerType === 'mouse' && e.button > 0)) { ptrs.set(e?.pointerId, at); if (e?.pointerType === 'touch' || e?.pointerType === 'pen') soft.add(e.pointerId); else soft.delete(e?.pointerId); since(); }
      downHeld.set(b, at < st.armedAt);
    };
    // The left button's own mousedown. Not the one a browser makes up for a finger or a pen that is down on this button: that
    // press is already known by its pointer, and no mouse click would ever come to end it.
    const mdown = (e) => { mine(e, b, happened(e)); if (e?.button === 0 && !madeUp(e) && ![...ptrs.keys()].some((id) => soft.has(id))) { const at = happened(e); mouseDownAt = at; if (!downSince.has(b)) downSince.set(b, at); if (at < st.armedAt) downHeld.set(b, true); } };
    const kdown = (e) => {
      const press = e?.key === 'Enter' || e?.key === ' ' || e?.key === 'Spacebar';
      if (press && e.repeat) e.preventDefault?.(); else if (press) down(e);
    };
    recorders.set(b, { pointerdown: down, mousedown: mdown, keydown: kdown });
    b.addEventListener('pointerdown', down);
    b.addEventListener('mousedown', mdown);
    b.addEventListener('click', (e) => {
      if (armMs === 0) return onClick(e); // tests only: every rule off
      const now = clock();
      const wasDownHeld = downHeld.get(b) === true; downHeld.delete(b);
      const byPointer = e?.detail >= 1 && Number.isFinite(e?.clientX);
      // A click is timed by the earliest press still down on this button, pointer or key. A browser can click the button the
      // mouse is holding when Space comes up, or the other way round: the click's own kind says nothing about what was held.
      const pointerDown = Math.min(least(ptrs) ?? Infinity, mouseDownAt ?? Infinity, happened(e)); // for the place rule: where the pointer was
      const wentDown = Math.min(pointerDown, least(keys) ?? Infinity);
      // This press's own time: the newest record of it. A click with no press behind it (a screen reader's, a script's) is its own.
      const own = byPointer
        ? Math.max(ptrs.get(e?.pointerId) ?? -Infinity, e?.pointerType !== 'touch' && e?.pointerType !== 'pen' ? mouseDownAt ?? -Infinity : -Infinity)
        : keys.get(lastKey) ?? -Infinity;
      const ownDown = own === -Infinity ? now : own;
      // only the press that made this click is over: another pointer or key still down on this button stays "still down"
      if (byPointer) {
        if (ptrs.has(e?.pointerId)) ptrs.delete(e.pointerId); else ptrs.clear();
        if (e?.pointerType !== 'touch' && e?.pointerType !== 'pen') mouseDownAt = null; // a finger's click leaves a mouse button that is down alone
        since();
      } else if (keys.has(lastKey)) keys.delete(lastKey); else keys.clear();
      const sinceLast = now - lastClickAt; lastClickAt = now;
      const early = happened(e) < st.armedAt;
      const multi = e?.detail > 1 && sinceLast < armMs; // the tail of a quick double or triple click (a slow, separate press is a press)
      const pointer = e?.detail >= 1 && Number.isFinite(e?.clientX) && Number.isFinite(e?.clientY); // keyboard and assistive presses carry no point
      const still = pointer && !early ? stoodStill(b, e.clientX, e.clientY, pointerDown) : null;
      if (early || multi || wasDownHeld || still === false) {
        // In a burst, each ignored press starts the wait again, so the burst can't end on a button. A lone early press doesn't:
        // someone pressing steadily, a little too fast, still gets through.
        if (now - lastIgnoredAt < 300 && st.armedAt !== Infinity) { st.armedAt = Math.max(st.armedAt, now + armMs); showHeld(); }
        lastIgnoredAt = now;
        // A press ignored for any reason (the tail of a double click, a button that moved) is still a press: with a wallet
        // chosen it starts the wait for the second press again, like one that came too soon.
        waitAgain(ownDown, now);
        return undefined;
      }
      if (twice && !secondPress(b, twice.name, wentDown, now, ownDown)) return undefined;
      return onClick(e);
    });
    // A held key is one press. Browsers repeat Enter and Space while a key is down, and every redraw puts the keyboard on the
    // next face: without this, holding Enter on Cancel walks on into connecting a wallet nobody chose.
    b.addEventListener('keydown', kdown);
    return b;
  };
  const line = (text, cls = 'mn-door-line') => { const p = d.createElement('p'); p.className = cls; p.textContent = text; return p; };
  const empty = (node) => { for (const c of [...node.children]) c.remove(); };
  const find = (id) => wallets().find((w) => w.id === id) ?? null;
  const tell = (fn, arg) => { try { const r = fn(arg); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* the page's own */ } };
  /** A promise with a time limit; the timer never outlives it. */
  const within = (p, ms, onLate) => { let t; return Promise.race([p, new Promise((res, rej) => { t = setTimeout(() => { try { res(onLate()); } catch (e) { rej(e); } }, ms); })]).finally(() => clearTimeout(t)); };
  /** The page's beforeLeave, with an end. */
  const leave = (m) => within(Promise.resolve().then(() => beforeLeave(m)), leaveMs, () => { throw new Error(`what you started on ${labelOf(m.from)} hasn’t finished after ${Math.round(leaveMs / 1000)} seconds`); });

  function render() {
    if (st.face === 'gone') return;
    // Every redraw rebuilds the buttons. If the keyboard was on one of them, it is put back afterwards (see the end).
    const active = d.activeElement;
    const holds = (node) => !!active && typeof node.contains === 'function' && node.contains(active);
    const hadFocus = holds(guestRow) || holds(body) || active === status || active === el; // a network chip keeps its own focus
    const focusLabel = hadFocus ? active.textContent : null;
    const sameFace = st.lastFace === st.face;
    el.dataset.face = st.face;
    unchoose(); // new buttons: nothing is chosen
    stale.clear(); // the old buttons are gone, and their presses with them
    empty(guestRow); empty(body);
    status.textContent = st.text;
    const busy = st.face === 'waiting' || st.face === 'moving';
    if (onGuest && st.face !== 'connected' && st.face !== 'moving') {
      // Always first, always pressable: pressing it while a wallet is being waited for stops that wait.
      guestRow.appendChild(st.guest && st.face === 'idle' ? line('You’re carrying on without a wallet.', 'mn-door-line mn-door-quiet') : button(guestLabel, useGuest, 'mn-door-primary'));
    }
    if (st.face === 'idle') {
      const last = loadChoice(opts.storage);
      const w = last ? find(last.id) : null;
      if (w?.ok) {
        body.appendChild(button(`Connect ${w.name}`, () => connect(w.id), '', { name: w.name }));
        body.appendChild(button('Use another wallet', pickAnother, 'mn-door-link'));
      } else body.appendChild(button(walletLabel, pickAnother));
    } else if (st.face === 'picking') {
      const all = wallets();
      const last = loadChoice(opts.storage);
      if (!all.length) {
        body.appendChild(line(`No Midnight wallet was found in this browser.${onGuest ? ' You can carry on without one.' : ''} To use one, install a Midnight wallet extension (1AM and Lace are two), then press Look again.`));
      } else {
        body.appendChild(line('Choose the wallet to use here. This page asks nothing of a wallet until you press its button.'));
        const ul = d.createElement('div'); ul.className = 'mn-door-list'; ul.setAttribute('role', 'group'); ul.setAttribute('aria-label', 'Midnight wallets in this browser');
        const plain = (w) => w.name.normalize('NFKC').toLowerCase();
        for (const w of all) {
          // The name is whatever the wallet calls itself. One this module doesn't know, or two with one name, also show their id.
          const twin = all.some((x) => x !== w && plain(x) === plain(w));
          const id = w.kind === 'other' || twin ? (w.rdns || 'gives no id') : '';
          const b = button('', () => connect(w.id), 'mn-door-wallet', { name: w.name });
          if (w.icon) { const i = d.createElement('img'); i.className = 'mn-door-icon'; i.alt = ''; i.src = w.icon; b.appendChild(i); }
          const n = d.createElement('span'); n.className = 'mn-door-name'; n.textContent = w.name; b.appendChild(n);
          const note = [id, !w.ok ? `needs an update (connector ${clip(w.apiVersion || 'unknown', 20)}, this page needs 4)` : last?.id === w.id ? 'used here last time' : ''].filter(Boolean).join(' · ');
          if (note) { const s = d.createElement('span'); s.className = 'mn-door-note'; s.textContent = note; b.appendChild(s); }
          b.dataset.wallet = w.id;
          b.disabled = !w.ok;
          ul.appendChild(b);
        }
        body.appendChild(ul);
        if (last && !all.some((w) => w.id === last.id)) body.appendChild(line(`${last.name}, used here last time, isn’t in this browser now.`, 'mn-door-line mn-door-quiet'));
      }
      body.appendChild(button('Look again', pickAnother, 'mn-door-link'));
      body.appendChild(button('Close', () => face('idle', ''), 'mn-door-link'));
    } else if (st.face === 'waiting') {
      if (st.hint) body.appendChild(line(`Don’t see ${st.wallet.name}’s window? Click its icon in the browser’s toolbar. The window may be behind this one, or ${st.wallet.name} may be asking you to unlock it.`, 'mn-door-line mn-door-quiet'));
      body.appendChild(button('Cancel', cancel));
    } else if (st.face === 'failed') {
      if (st.wallet && st.fail?.retry !== false) body.appendChild(button(st.fail?.kind === 'lost' ? `Connect ${st.wallet.name}` : 'Try again', () => connect(st.wallet.id), '', { name: st.wallet.name }));
      body.appendChild(button('Choose another wallet', pickAnother, 'mn-door-link'));
    } else if (st.face === 'asking') {
      for (const id of listed(list).filter((x) => x !== here)) body.appendChild(button(`${st.wallet.name} is on ${labelOf(id)}`, () => go(id, `${app} moved to Midnight ${labelOf(id)}, where you said ${st.wallet.name} is. Press Connect ${st.wallet.name} to carry on.`)));
      body.appendChild(button(`I switched it to ${labelOf(here)}: try again`, () => connect(st.wallet.id), '', { name: st.wallet.name }));
      body.appendChild(button('Choose another wallet', pickAnother, 'mn-door-link'));
    } else if (st.face === 'connected') {
      if (st.notHere) body.appendChild(line(st.notHere, 'mn-door-line mn-door-alert'));
      for (const t of st.warnings) body.appendChild(line(t, 'mn-door-line mn-door-warn'));
      body.appendChild(button('Use another wallet', () => { disconnect(); face('picking', ''); }, 'mn-door-link'));
      body.appendChild(button(`Stop using ${st.wallet.name}`, () => disconnect(), 'mn-door-link'));
    } else if (st.face === 'moving') {
      // Never a face with no way out: the page's own beforeLeave is running, and it may be slow.
      body.appendChild(st.moveBy === 'wallet'
        ? button(`Stop using ${st.wallet?.name ?? 'the wallet'} and stay on ${labelOf(here)}`, () => disconnect(), 'mn-door-link')
        : button(`Stay on ${labelOf(here)}`, stay, 'mn-door-link'));
    }
    el.setAttribute('aria-busy', String(busy));
    const all = [...guestRow.children, ...body.children].flatMap((c) => [c, ...(c.children ? [...c.children] : [])]).filter((c) => (c.tagName ?? c.tag ?? '').toLowerCase() === 'button' && !c.disabled);
    if (hadFocus) {
      // The same button, if the face is the same and it is still here (Cancel, when the hint appears), and never a wallet's
      // button. Otherwise the status line: not a button the player hasn't looked at yet, so a second Enter can't press it.
      const same = sameFace ? all.find((b) => b.textContent === focusLabel && !b.dataset.wallet) : null;
      if (same) same.focus?.(); else (st.text ? status : el).focus?.(); // an empty status line isn't drawn: the door itself then
    }
    // Every redraw holds presses back again: a late wallet joining the list, a hint or a warning appearing, all move buttons
    // under a pointer that was aiming at something else.
    holdUntilPainted();
    st.lastFace = st.face;
  }
  function face(f, text, extra = {}) {
    if (st.face === 'gone') return;
    clearTimeout(st.hintTimer); st.hintTimer = null;
    Object.assign(st, { face: f, text, hint: false, fail: null, moveBy: null, moveTo: null }, extra);
    render();
  }

  /** Go to another network: from a chip, from "my wallet is on X", or because the wallet named it. Finishes in-flight work first. */
  async function go(to, why = '') {
    if (!onList(list, to) || to === here || st.face === 'moving' || st.face === 'gone') return false;
    // Where to come back to if the move doesn't happen. Never 'waiting': by now no connect is being waited for.
    const back = st.face === 'waiting' ? { face: 'failed', fail: { kind: 'stayed', retry: true } } : { face: st.face, fail: st.fail };
    const no = st.moveNo += 1;
    dropLate();
    st.attemptNo += 1; // a press: a late answer from an earlier wait is no longer wanted
    const stayed = (text, reason, f = back) => { face(f.face, text, { wallet: st.wallet, fail: f.fail }); tell(onStayed, { to, reason }); return false; };
    st.backFromMove = (text) => stayed(text, 'player');
    face('moving', `Taking ${app} to Midnight ${labelOf(to)}…`, { wallet: st.wallet, moveBy: 'page', moveTo: to });
    st.cookieBefore = chosenNetwork();
    try {
      const out = await leave({ from: here, to });
      if (st.face === 'gone' || st.moveNo !== no || st.face !== 'moving') return false; // destroyed, or the player pressed Stay
      const note = [why, out?.note].filter(Boolean).join(' ');
      if (note) leaveNote(note);
      st.follower?.stop();
      if (moveTo(to, { reload: opts.reload })) return true;
      takeNote();
      return stayed(`This browser didn’t keep the network choice (cookies are off for this site), so ${app} stays on ${labelOf(here)}.`, 'cookies', { face: 'failed', fail: { kind: 'cookies', retry: false } });
    } catch (e) {
      if (st.face === 'gone' || st.moveNo !== no || st.face !== 'moving') return false;
      return stayed(`${app} couldn’t leave ${labelOf(here)} yet: ${clip(wordsOf(e), 140)}.`, 'before-leave');
    }
  }
  /** A move was called off after the network choice may already have been saved (a reload that didn't happen): put it back. */
  function unmove() {
    try {
      // only if this move is what saved the other network: a choice another tab made is not ours to undo
      if (st.moveTo && st.cookieBefore !== undefined && st.cookieBefore !== st.moveTo && chosenNetwork() === st.moveTo) { setNetwork(st.cookieBefore ?? here); takeNote(); }
    } catch { /* cookies can't be read or written here: nothing was saved, nothing to undo */ }
    st.cookieBefore = undefined;
  }

  /** The player pressed Stay while the page was getting ready to move. */
  function stay() {
    if (st.face !== 'moving' || st.moveBy !== 'page') return;
    st.moveNo += 1;
    unmove();
    st.backFromMove?.(`${app} stays on Midnight ${labelOf(here)}.`);
  }

  /** A wallet that timed out may still answer. Any press after that means the player moved on: stop listening to it. */
  function dropLate() { st.late?.cancel(); st.late = null; }

  /** Internal: show the picker, from any face that isn't busy. */
  function pickAnother() {
    if (st.face === 'waiting' || st.face === 'moving' || st.face === 'connected' || st.face === 'gone') return;
    dropLate();
    face('picking', '');
  }
  /** Open the picker, for a guest who now wants a wallet. Does nothing while a wallet is connected or being waited for. */
  const open = pickAnother;

  function useGuest() {
    if (st.face === 'moving' || st.face === 'connected' || st.face === 'gone') return;
    st.attemptNo += 1; // whatever a wallet says from here on is for a wait that is over
    dropLate();
    if (st.attempt) { st.attempt.cancel(); st.attempt = null; }
    st.guest = true;
    face('idle', '');
    tell(onGuest);
  }

  function cancel() {
    if (st.face !== 'waiting') return;
    if (st.attempt) { st.attempt.cancel(); return; } // its done promise resolves 'cancelled', and connect() below shows it
    face('picking', ''); // nothing is being waited for after all: never leave a Cancel that does nothing
  }

  /** Connect wallet `id` (an id from listWallets). Only ever called from a click on that wallet's button. */
  async function connect(id) {
    if (st.face === 'waiting' || st.face === 'moving' || st.face === 'connected' || st.face === 'gone') return null; // one at a time
    const w = find(id);
    if (!w) { dropLate(); face('picking', 'That wallet isn’t in this browser any more. Choose one that is.'); return null; }
    dropLate();
    saveChoice(w, opts.storage); // the player's choice, remembered whether or not this try works
    const no = st.attemptNo += 1;
    const attempt = connectOnce(w, { here, timeoutMs }); // calls the wallet's connect() now, inside the click
    face('waiting', `Waiting for ${w.name}. Approve the request in its window.`, { wallet: w, attempt });
    st.hintTimer = setTimeout(() => { if (st.attemptNo === no && st.face === 'waiting') { st.hint = true; render(); } }, hintMs);
    const r = await attempt.done;
    if (st.attemptNo !== no || st.face !== 'waiting') return null; // the player moved on (guest, forget, destroy)
    st.attempt = null;
    if (r.ok) return arrive(w, r, no);
    if (r.kind === 'timeout') {
      st.late = attempt;
      attempt.late.then((lateOk) => { // they found the window after all, and haven't pressed anything else since
        if (lateOk && st.attemptNo === no && st.face === 'failed' && st.fail === r) arrive(w, lateOk, no);
      });
    }
    if (r.kind === 'network') return wrongNetwork(w, r);
    face(r.kind === 'cancelled' ? 'picking' : 'failed', r.text, { wallet: w, fail: r });
    return null;
  }

  function wrongNetwork(w, r) {
    const to = r.walletNet;
    if (to && onList(list, to)) {
      if (followWallet) { go(to, `${app} moved to Midnight ${labelOf(to)}, where ${w.name} is. Press Connect ${w.name} to carry on.`); return null; }
      face('failed', `${w.name} is on Midnight ${labelOf(to)}, and this page is on ${labelOf(here)}. Switch ${w.name} to ${labelOf(here)}, then try again. Nothing was connected.`, { wallet: w, fail: { ...r, retry: true } });
    } else if (to) {
      face('failed', notHereText({ to, list, wallet: w.name }).replace(/Nothing was sent\.$/, 'Nothing was connected.'), { wallet: w, fail: { ...r, retry: true } });
    } else {
      const others = listed(list).filter((x) => x !== here);
      face(others.length && followWallet ? 'asking' : 'failed', others.length && followWallet
        ? `${w.name} isn’t on Midnight ${labelOf(here)}, and didn’t say which network it is on. Nothing was connected. ${app} is also on ${andList(others.map(labelOf))}: say where ${w.name} is, or switch it to ${labelOf(here)}.`
        : `${w.name} isn’t on Midnight ${labelOf(here)}, and didn’t say which network it is on. Nothing was connected. Switch ${w.name} to ${labelOf(here)}, then try again.`, { wallet: w, fail: { ...r, retry: true } });
    }
    return null;
  }

  /** Keep what the wallet holds, and the warnings that follow from it. `stale` says a warning may stop being true by itself. */
  function took(w, contents) {
    st.warnings = walletWarnings(contents, st.config, { walletKind: w.kind, wallet: w.name, sends });
    st.readAt = Date.now();
    st.stale = !contents || contents.locked || contents.failed.length > 0 || contents.dust?.balance === 0n;
  }

  /** A warning is up (locked, no DUST, a read that failed): look again now and then, so it goes when it stops being true. */
  async function reread(w, no) {
    if (!sends || !st.stale || st.rereading || !usable() || Date.now() - st.readAt < rereadMs) return;
    st.rereading = true;
    const contents = await readWallet(st.api, { askMs: ASK_MS }).catch(() => null);
    st.rereading = false;
    if (st.attemptNo !== no || !usable() || !contents) return;
    const before = st.warnings.join('\n');
    took(w, contents);
    if (st.warnings.join('\n') === before) return;
    render();
    if (st.told) tell(onContents, { contents, contentsText: contentsText(contents, { kind: w.kind, name: w.name }), warnings: [...st.warnings] });
  }

  async function arrive(w, r, no) {
    st.stale = false; st.config = null; st.quiet = false;
    st.api = r.api; st.away = null; st.told = false; st.untold = null;
    netLine?.setWallet(r.networkId);
    face('connected', `Connected: ${w.name} on Midnight ${labelOf(r.networkId)}.`, { wallet: w, warnings: [], notHere: null });
    startFollowing(w, no);
    let contents = null;
    if (sends) {
      const api = r.api;
      const [c, config] = await Promise.all([
        readWallet(api, { askMs: ASK_MS }).catch(() => null),
        within(Promise.resolve().then(() => api.getConfiguration()), ASK_MS, () => null).catch(() => null),
      ]);
      if (st.attemptNo !== no) return null; // the player stopped or chose again while we were reading: the page is told nothing
      contents = c;
      if (st.face !== 'connected' && st.face !== 'moving') return null; // the session ended while we were reading
      st.config = config; took(w, contents);
      if (st.face === 'connected') render();
    }
    // The page is told once, and only while the wallet is usable here. If the wallet went elsewhere, or a move began, while the
    // balances were read, the telling waits until the door is back on a plain connected face (onBack, or a move that failed).
    const oops = (e) => { if (st.attemptNo === no && st.face === 'connected') { st.text = `${st.text} (${app} hit an error after connecting: ${clip(wordsOf(e), 100)})`; render(); } };
    const tellConnected = () => {
      if (st.attemptNo !== no || st.told || !usable()) return null;
      st.told = true; st.untold = null;
      // The api the page gets is the one the door holds now: a quiet relink may have replaced the first one meanwhile.
      const info = { api: usable(), wallet: { id: w.id, name: w.name, kind: w.kind }, networkId: r.networkId, contents, warnings: [...st.warnings], contentsText: contents ? contentsText(contents, { kind: w.kind, name: w.name }) : null };
      try { const out = onConnected(info); if (out && typeof out.catch === 'function') out.catch(oops); } catch (e) { oops(e); }
      return info;
    };
    st.untold = tellConnected;
    return tellConnected();
  }

  function startFollowing(w, mine) {
    st.follower?.stop();
    const current = () => st.attemptNo === mine && (st.face === 'connected' || (st.face === 'moving' && st.moveBy === 'wallet'));
    const playsHere = (list?.play ?? []).some((x) => normalizeNetworkId(x) === here);
    const connectedText = () => `Connected: ${w.name} on Midnight ${labelOf(here)}.`;
    st.follower = follow({
      // followWallet: false means the page never moves: to the follower, this page's network is the only one there is
      here, list: followWallet ? list : { ...list, play: playsHere ? [here] : [], read: playsHere ? [] : [here], default: here }, wallet: () => w.name, getApi: () => st.api,
      reload: opts.reload, pollMs: opts.pollMs, askMs: opts.askMs, relinkMs: opts.relinkMs ?? 30_000, leaveMs: null, // the door's own leave() below has the limit
      maxRelinks: 1, // with quietRelink: one connect() nobody pressed for, per press of Connect, ever
      relink: !quietRelink ? null : async ({ signal } = {}) => {
        const a = connectOnce(w, { here, timeoutMs: 600_000 }); // follow() ends it after relinkMs (30 s) through the signal
        signal?.addEventListener?.('abort', () => a.cancel());
        const r = await a.done;
        if (!current()) return { error: Object.assign(new Error('the page moved on'), { code: 'Stale' }) }; // never adopt it
        if (r.ok) { st.api = r.api; if (st.told) tell(onReconnected, { api: r.api }); return { api: r.api }; } // a page not yet told "connected" gets the new api with that
        return { error: r.error ?? Object.assign(new Error(r.text), { code: r.kind }) };
      },
      beforeLeave: async (m) => { const out = await leave(m); return { note: [`${app} moved to Midnight ${labelOf(m.to)}, where ${w.name} is. Press Connect ${w.name} to carry on.`, out?.note].filter(Boolean).join(' ') }; },
      onMove: ({ to, text }) => { if (current()) { face('moving', text, { wallet: w, warnings: st.warnings, moveBy: 'wallet', moveTo: to }); st.cookieBefore = chosenNetwork(); } },
      onNotHere: ({ to, text }) => { if (current()) { st.away = to; st.notHere = onList(list, to) ? `${w.name} is on Midnight ${labelOf(to)}, and this page stays on ${labelOf(here)}. Switch ${w.name} back to ${labelOf(here)} to carry on here. Nothing was sent.` : text; st.text = `${w.name} is on Midnight ${labelOf(to)} now. Nothing can be sent from this page until it is back on ${labelOf(here)}.`; render(); } },
      onQuiet: ({ locked }) => {
        if (!current() || st.face !== 'connected' || st.away) return;
        const text = locked ? `${w.name} is locked, so this page can’t tell which network it is on. Unlock ${w.name} to carry on.` : `${w.name} isn’t answering right now, so this page can’t tell whether it is still connected. If this stays, reload the page.`;
        if (st.quiet && st.text === text) return;
        st.quiet = true; st.text = text; render();
      },
      onAnswer: () => {
        if (!current()) return;
        if (st.quiet) { st.quiet = false; st.text = connectedText(); render(); }
        reread(w, mine);
      },
      onBack: () => { if (current()) { st.quiet = false; st.away = null; st.notHere = null; st.text = connectedText(); render(); st.untold?.(); } },
      onLost: (e) => {
        if (!current()) return;
        const wasTold = st.told;
        st.api = null; st.away = null; st.follower = null; st.told = false; st.untold = null; netLine?.setWallet(null);
        const why = e?.code === 'NotHere' ? (onList(list, e.to) ? `${w.name} is on Midnight ${labelOf(e.to)}, and this page stays on ${labelOf(here)}. Switch ${w.name} to ${labelOf(here)}, then press Connect ${w.name}.` : e.text)
          : isExtensionGone(e) ? explain(e, { wallet: w.name, walletKind: w.kind, here }).text
          : /unauthorized request origin|no account is connected/i.test(wordsOf(e)) ? `${w.name} no longer lists this page as connected. Press Connect ${w.name} to carry on.`
          : e?.code === 'RelinkCap' ? `${w.name} ended its connection to this page again. Press Connect ${w.name} to carry on.`
          : e?.code === 'Timeout' || e?.kind === 'timeout' ? `${w.name} disconnected and didn’t answer when asked again. Press Connect ${w.name} when you’re ready.`
          : `${w.name} ended its connection to this page. It does that when its network or account changes, and after a day. Press Connect ${w.name} to carry on.`;
        face('failed', why, { wallet: w, fail: isExtensionGone(e) ? { kind: 'extension', retry: false } : { kind: 'lost', retry: true } });
        if (wasTold) tell(onDisconnected, { reason: 'lost' });
      },
      onError: (e) => {
        if (!current()) return;
        // The wallet is on another network and the page couldn't follow it there: nothing is handed out until it is back.
        const to = st.follower?.state.failedTo ?? st.moveTo ?? null;
        st.away = to;
        face('connected', `${app} couldn’t switch networks: ${clip(wordsOf(e), 140)}. ${w.name} is on Midnight ${labelOf(to)}; nothing can be sent from this page until it is back on ${labelOf(here)}.`, { wallet: w, warnings: st.warnings, notHere: st.notHere });
        tell(onStayed, { to, reason: /cookies are off/.test(wordsOf(e)) ? 'cookies' : 'before-leave' });
      },
    });
  }

  /**
   * Stop using the wallet on this page, or stop waiting for it. The connector has no disconnect call, so the wallet still lists
   * this site as allowed: the player removes that in the wallet's own list of connected sites.
   */
  function disconnect({ quiet = false } = {}) {
    if (st.face === 'gone') return;
    const had = st.api || st.face === 'connected' || st.moveBy === 'wallet' ? st.wallet : null;
    const wasTold = st.told;
    const moving = st.face === 'moving' ? st.moveTo : null;
    st.attemptNo += 1; st.told = false; st.untold = null;
    dropLate();
    if (st.attempt) { st.attempt.cancel(); st.attempt = null; }
    st.follower?.stop(); st.follower = null;
    st.api = null; st.away = null; st.warnings = []; st.notHere = null;
    netLine?.setWallet(null);
    if (quiet) return;
    if (st.face === 'moving') unmove();
    if (st.face === 'moving' && st.moveBy === 'page') st.moveNo += 1; // a page move under way is called off too
    face('idle', had ? `This page stopped using ${had.name}. To take away its permission, use ${had.name}’s own list of connected sites.` : '');
    if (moving) tell(onStayed, { to: moving, reason: 'player' }); // a move was under way and is off: the page may have stopped its sends for it
    if (had && wasTold) tell(onDisconnected, { reason: 'player' }); // a page that was never told "connected" isn't told "disconnected"
  }

  /** Start fresh: stop using or waiting for the wallet, and forget which one was chosen here. Always ends on the first face. */
  function forget() { if (st.face === 'gone') return; clearChoice(opts.storage); disconnect(); st.wallet = null; face('idle', ''); }

  /**
   * Right before a send: { ok } or { ok: false, code, text }. Guests get code 'NoWallet', and 'Disconnected' once a wallet ended its connection (leave the door as it is: it says why). Same answer shape as net-follow guardSend.
   * If the wallet was elsewhere at the last look, this looks again first, so it can take as long as that look does, and if the
   * wallet turns out to be on another network of yours it starts the move there (your beforeLeave runs) and answers not ok.
   */
  async function guard() {
    if (!st.api && st.wallet && st.face === 'failed' && (st.fail?.kind === 'lost' || st.fail?.kind === 'extension')) return { ok: false, code: 'Disconnected', text: `${st.wallet.name} is no longer connected to this page. Nothing was sent.` }; // the door already says why, and has the button for it
    if (!st.api) return { ok: false, code: 'NoWallet', text: `Connect a wallet to do this. Nothing was sent.` };
    if (!usable()) await st.follower?.check(); // the wallet was elsewhere at the last look: look again before answering
    const g = await guardSend({ here, api: st.api, list, wallet: st.wallet?.name });
    // ok only when door.api is there to send with: never a yes while the door still holds the api back
    return g.ok && !usable() ? { ok: false, code: 'NetworkMoved', text: `${st.wallet?.name ?? 'Your wallet'} isn’t ready on Midnight ${labelOf(here)} yet. Nothing was sent. Try again in a moment.` } : g;
  }

  function destroy() {
    if (st.face === 'gone') return;
    if (st.face === 'moving' && st.moveTo) tell(onStayed, { to: st.moveTo, reason: 'player' }); // the move is off: the page may live on
    st.attemptNo += 1; st.moveNo += 1;
    st.attempt?.cancel(); st.attempt = null; dropLate();
    st.follower?.stop(); st.follower = null;
    clearTimeout(st.hintTimer); clearTimeout(holdTimer); clearTimeout(chosen?.timer); chosen = null;
    clearInterval(sampler);
    try { d.removeEventListener?.('visibilitychange', onShown); } catch { /* nothing was listening */ }
    for (const k of ['pointerdown', 'mousedown', 'keydown']) { try { d.removeEventListener?.(k, anyDown, true); } catch { /* nothing was listening */ } }
    for (const k of ['pointerup', 'pointercancel', 'keyup']) { try { d.removeEventListener?.(k, anyUp, true); } catch { /* nothing was listening */ } }
    try { win.removeEventListener?.('blur', onBlur); } catch { /* nothing was listening */ }
    stale.clear();
    stopWatch();
    st.api = null;
    st.face = 'gone';
    el.remove();
  }

  // Extensions can finish loading after this script: look again for a few seconds, and redraw only the faces that list wallets.
  const stopWatch = watchWallets(() => { if (st.face === 'idle' || st.face === 'picking') render(); }, { midnight, forMs: opts.watchMs ?? 3000 });

  const note = takeNote(); // what the last network move left to say, shown once
  face('idle', note ? clip(note, 300) : '');

  const usable = () => (st.api && !st.away && st.face === 'connected' ? st.api : null);
  return {
    el,
    get state() { return { face: st.face, guest: st.guest, connected: !!usable(), wallet: st.wallet ? { id: st.wallet.id, name: st.wallet.name, kind: st.wallet.kind } : null, text: st.text, warnings: [...st.warnings], failKind: st.fail?.kind ?? null, away: st.away }; },
    /** The connected API, or null: also null while the wallet is on a network this page isn't on, and while the page is moving. */
    get api() { return usable(); },
    get wallet() { return st.wallet && usable() ? { id: st.wallet.id, name: st.wallet.name, kind: st.wallet.kind } : null; },
    /** Ask the wallet's network now (the follower's own check), e.g. when the player comes back to a screen that shows a balance. */
    check: () => st.follower?.check() ?? Promise.resolve(null),
    open, connect, cancel, useGuest, disconnect: () => disconnect(), forget, guard, destroy,
  };
}

export { NETWORKS };
