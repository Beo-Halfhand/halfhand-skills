// Pretend wallets for the example page and the self-test, so the door can be tried with no extension and no tokens. They act as
// the real wallets' own code reads (see references/wallets.md for what was read, where, and when). They are NOT a recording of
// either wallet. 1AM starts on Preview and Lace on Preprod. Loaded only with ?pretend in the address. Drive them from the buttons the page adds, or from the console:
//   __pretend.flip('1am', 'preprod')          the player switches that wallet's network
//   __pretend.mode('lace', 'locked')          how the next connect() goes:
//        'ok'       answers at once
//        'locked'   never answers until __pretend.unlock(kind): a locked wallet waits behind its own unlock window
//        'hang'     never answers at all: a blank window, or an extension that lost its background process
//        'reject'   the player says no
//        'closed'   the player closes the wallet's window without answering
//        'pending'  1AM still has an earlier request from this page open
//        'dead'     throws the browser's own "extension context invalidated"
//        'slow'     answers after 3 seconds
//   __pretend.lock('1am')                     locks a wallet that is connected already: 1AM stays connected and answers no reads,
//                                             Lace answers nothing at all. unlock(kind) ends it
//   __pretend.drop('lace')                    the player takes this site off the wallet's list
//   __pretend.expire('1am')                   1AM ends the session (24 hours old, or the account changed)

const err = (code, reason) => Object.assign(new Error(reason), { type: 'DAppConnectorAPIError', code, reason });
const HOLDINGS = { // what each pretend wallet holds on each network (STAR and SPECK)
  '1am': { preview: { night: 20_000_000n, dust: 1_300_000_000_000_000n, cap: 100_000_000_000_000_000n }, preprod: { night: 5_000_000n, dust: 400_000_000_000_000n, cap: 25_000_000_000_000_000n }, mainnet: { night: 0n, dust: 0n, cap: 0n } },
  lace: { preview: { night: 5_000_000_000n, dust: 0n, cap: 0n }, preprod: { night: 2_000_000_000n, dust: 0n, cap: 0n }, mainnet: { night: 0n, dust: 0n, cap: 0n } },
  other: { preview: { night: 1_000_000n, dust: 10_000_000_000_000n, cap: 5_000_000_000_000_000n }, preprod: { night: 0n, dust: 0n, cap: 0n }, mainnet: { night: 0n, dust: 0n, cap: 0n } },
};
const NIGHT = '0'.repeat(64);
const KEY = 'pretend-wallets'; // a real wallet outlives a page reload, so the pretend ones keep which network they are on
const g = globalThis;
const saved = (() => { try { return JSON.parse(g.sessionStorage.getItem(KEY)); } catch { return null; } })();
const mk = (net) => ({ net, session: 0, mode: 'ok', connects: 0, live: null, locked: false, dropped: 0, waiting: [] });
const state = { '1am': mk(saved?.['1am'] ?? 'preview'), lace: mk(saved?.lace ?? 'preprod'), other: mk(saved?.other ?? 'preview') };
const save = () => { try { g.sessionStorage.setItem(KEY, JSON.stringify({ '1am': state['1am'].net, lace: state.lace.net, other: state.other.net })); } catch { /* storage blocked: they start where they started */ } };
const ID = { '1am': ['com.midnight.1am', '1AM (pretend)', '4.0.0'], lace: ['io.lace.wallet', 'lace (pretend)', '4.1.0-canary.pretend'], other: ['example.wallet.pretend', 'Third wallet (pretend)', '4.1.0'] };

function make(kind) {
  const s = state[kind];
  const one = kind === '1am';
  const hold = () => HOLDINGS[kind][s.net];
  const link = (networkId) => {
    // 1AM with a session still alive for this site answers at once, for the network it is on, whatever network was asked for
    if (networkId !== s.net && !(one && s.live === s.net)) {
      // 1AM checks the network before it asks for approval and names its own; Lace says only "Network ID mismatch"
      throw err('InvalidRequest', one ? `Network mismatch. Wallet is on ${s.net}, requested ${networkId}. Switch networks in 1AM and try again.` : 'Network ID mismatch');
    }
    const mine = s.session += 1; // a new connect() is a new session
    s.live = s.net;
    const boundTo = s.net;
    let ended = false; // 1AM: once the network or account changes the session is gone for good, even if the wallet flips back
    const lost = () => { if (one && (mine !== s.session || boundTo !== s.net)) ended = true; return ended; };
    const born = s.dropped;
    const guard = () => {
      if (!one && born !== s.dropped) throw err('InvalidRequest', 'Unauthorized request origin');
      if (!one && s.locked) throw err('Rejected', 'Wallet is locked. Please unlock the wallet first.');
      if (lost()) throw err('Disconnected', 'Network changed - please reconnect');
    };
    const read = () => { guard(); if (s.locked) throw err('InternalError', 'Wallet is locked — open 1AM to unlock it'); };
    return {
      async getConnectionStatus() { if (!one) guard(); return lost() ? { status: 'disconnected' } : { status: 'connected', networkId: s.net }; },
      async getConfiguration() { guard(); return { networkId: s.net, indexerUri: `https://indexer.${s.net}.invalid/graphql`, indexerWsUri: '', substrateNodeUri: '', ...(kind === 'lace' ? { proverServerUri: 'http://localhost:6300' } : {}) }; },
      async getUnshieldedBalances() { read(); return hold().night ? { [NIGHT]: hold().night } : {}; },
      async getShieldedBalances() { read(); return {}; },
      async getDustBalance() { read(); return { balance: hold().dust, cap: hold().cap }; },
      async hintUsage() {},
    };
  };
  return {
    rdns: ID[kind][0],
    name: ID[kind][1],
    icon: '',
    apiVersion: ID[kind][2],
    connect(networkId) {
      s.connects += 1;
      const mode = s.mode;
      if (mode === 'dead') return Promise.reject(new Error('Extension context invalidated.'));
      if (mode === 'reject') return Promise.reject(err('Rejected', one ? 'User rejected the connection' : 'Access to wallet api denied'));
      if (mode === 'closed') return Promise.reject(one ? err('InternalError', 'Wallet UI disconnected') : err('Rejected', 'Access to wallet api denied'));
      if (mode === 'pending') return Promise.reject(err('InternalError', 'Connection request already pending — please wait'));
      if (mode === 'hang') return new Promise(() => {});
      if (mode === 'locked') return new Promise((ok, no) => { s.waiting.push(() => { try { ok(link(networkId)); } catch (e) { no(e); } }); });
      if (mode === 'slow') return new Promise((ok, no) => { setTimeout(() => { try { ok(link(networkId)); } catch (e) { no(e); } }, 3000); });
      return new Promise((ok, no) => { try { ok(link(networkId)); } catch (e) { no(e); } });
    },
  };
}

g.window ??= g;
g.window.midnight ??= {};
// The order here is on purpose: the keys say nothing about which wallet is which, and the first one is not "the" wallet.
g.window.midnight[g.crypto.randomUUID()] = make('lace'); // Lace installs under a fresh UUID every load
g.window.midnight['1am'] = make('1am');
if (new URLSearchParams(g.location?.search ?? '').has('third')) g.window.midnight['pretend-third'] = make('other');
g.window.__pretend = {
  state,
  flip(kind, net) { if (state[kind].net !== net) state[kind].live = null; state[kind].net = net; save(); },
  mode(kind, mode) { state[kind].mode = mode; },
  lock(kind) { state[kind].locked = true; },
  drop(kind) { if (kind === '1am') this.expire(kind); else state[kind].dropped += 1; },
  unlock(kind) { state[kind].locked = false; state[kind].mode = 'ok'; for (const f of state[kind].waiting.splice(0)) f(); },
  expire(kind) { state[kind].session += 1; state[kind].live = null; },
  reset() { for (const k of Object.keys(state)) Object.assign(state[k], mk(k === 'lace' ? 'preprod' : 'preview')); },
  make,
};
