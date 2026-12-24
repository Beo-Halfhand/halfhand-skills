#!/usr/bin/env node
// Proof that the self-test can fail. Each mutant below is one of this skill's safety rules switched off in a temporary copy of the
// folder; the self-test must then fail (a run that hangs counts as failing). A mutant that survives means a rule nobody is
// checking. Offline, no dependencies, Node 20+. The whole list takes a few minutes; run it in parts if you like.
//   node scripts/mutants.mjs                      prints one line per mutant and a count; exit 0 only if every mutant was caught
//   node scripts/mutants.mjs hold                 only the mutants whose description contains "hold"
//   node scripts/mutants.mjs --from 41 --count 40 only that part of the list
//   node scripts/mutants.mjs --jobs 1             one mutant at a time (default 3)
//   node scripts/mutants.mjs --check              runs no test: says which mutants no longer match the code (run it after every change to the scripts)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MUTANTS = [
  // [what is switched off, file, text to find (once), replacement]
  ["mainnet can be put on the list", "door/wallet-net.js", "const off = (id) => NETWORKS[norm(id)]?.test !== true;", "const off = () => false;"],
  ["a default that is not on the list is used", "door/wallet-net.js", "if (onList(list, list?.default)) return norm(list.default);", "if (list?.default) return norm(list.default);"],
  ["a network name anywhere in an error counts as the wallet’s network", "door/wallet-net.js", "const on = /\\bwallet is on ([a-z0-9-]{1,32})\\b/.exec(text);", "const on = /\\b(preview|preprod|mainnet)\\b/.exec(text);"],
  ["a status call may hang for ever", "door/wallet-net.js", "return Promise.race([p, late]).finally(() => clearTimeout(t));", "return p.finally(() => clearTimeout(t));"],
  ["a send is allowed on a network the page only shows", "door/wallet-net.js", "if (!playsOn(list, here)) return { ok: false, code: 'ReadOnly'", "if (false) return { ok: false, code: 'ReadOnly'"],
  ["a send is allowed when the wallet is on another network", "door/wallet-net.js", "if (r.status === 'connected' && r.networkId === here) return { ok: true };", "if (r.status === 'connected') return { ok: true };"],
  ["a send is allowed when the wallet gives no answer", "door/wallet-net.js", "return { ok: false, code: 'NoAnswer',", "return { ok: true, code: 'NoAnswer',"],
  ["mainnet gets in under another spelling", "door/wallet-net.js", "const off = (id) => NETWORKS[norm(id)]?.test !== true;", "const off = (id) => NETWORKS[id]?.test === false;"],
  ["which entry of one rdns is used depends on injection order", "door/wallet-net.js", "if (!had || better(entry, had)) byId.set(entry.id, entry);", "byId.set(entry.id, entry);"],
  ["a send is allowed when the wallet says disconnected", "door/wallet-net.js", "if (r.status === 'disconnected') return { ok: false, code: 'Disconnected',", "if (r.status === 'disconnected') return { ok: true, code: 'Disconnected',"],
  ["a nonsense timeout fails at once", "door/wallet-door.js", "const timeoutMs = Number.isFinite(wantMs) && wantMs >= 1 ? Math.min(wantMs, 600_000) : CONNECT_MS;", "const timeoutMs = wantMs;"],
  ["the page reloads though the browser did not keep the network choice", "door/wallet-net.js", "if (doc() && chosenNetwork() !== id) return false;", ""],
  ["wallets are listed in key order", "door/wallet-net.js", "return [...byId.values()].sort((a, b) => Number(b.ok) - Number(a.ok) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));", "return [...byId.values()];"],
  ["a wallet may give a remote icon", "door/wallet-net.js", "&& /^data:image\\/(png|jpeg|gif|webp|svg\\+xml)[;,]/i.test(pic)", ""],
  ["connect has no timeout", "door/wallet-door.js", "timer = setTimeout(() => stop('timeout'), timeoutMs);", "timer = null;"],
  ["Cancel does nothing", "door/wallet-door.js", "cancel() { if (how === 'timeout') how = 'cancelled'; else stop?.('cancelled'); },", "cancel() {},"],
  ["a wallet connected on another network is handed to the page", "door/wallet-door.js", "if (r.status === 'connected' && r.networkId === here) return { ok: true, api, networkId: r.networkId };", "if (r.status === 'connected') return { ok: true, api, networkId: r.networkId };"],
  ["a wallet too old is called anyway", "door/wallet-door.js", "if (!w?.ok) return never(fail({ kind: 'old'", "if (false) return never(fail({ kind: 'old'"],
  ["same-named wallets are numbered in injection order", "door/wallet-net.js", "Object.keys(midnight ?? {}).sort()", "Object.keys(midnight ?? {})"],
  ["the guard says ok while the api is held back", "door/wallet-door.js", "return g.ok && !usable() ? {", "return false ? {"],
  ["watchWallets may run in a tight loop", "door/wallet-door.js", "const everyMs = Number.isFinite(wantEvery) && wantEvery >= 50 ? wantEvery : 250;", "const everyMs = wantEvery;"],
  ["any error code counts as a network refusal", "door/wallet-net.js", "  if (code && code !== 'InvalidRequest') return false;\n", ""],
  ["a wallet can be asked for mainnet or for no network", "door/wallet-door.js", "if (!here || NETWORKS[here]?.test !== true) return never(", "if (false) return never("],
  ["a cancelled wait still reads the wallet", "door/wallet-door.js", "    if (how === 'cancelled') return fail({ kind: 'cancelled' }); // the player walked away: the wallet is asked nothing more\n", ""],
  ["an rdns may spell another wallet’s id", "door/wallet-net.js", "const rdns = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(rawRdns) ? rawRdns : '';", "const rdns = rawRdns;"],
  ["after a timeout the door keeps listening to that wallet whatever is pressed", "door/wallet-door.js", "function dropLate() { st.late?.cancel(); st.late = null; }", "function dropLate() {}"],
  ["a late answer is handed over after a cancel", "door/wallet-door.js", "(r.ok && how === 'timeout' ? r : null)", "(r.ok ? r : null)"],
  ["a second request while 1AM still has one open is shown as raw wallet text", "door/wallet-door.js", "if (/already pending|already in progress|too many (pending|queued) /.test(w))", "if (false)"],
  ["a send that broke off is said not to have been sent", "door/wallet-door.js", "if (refused ? /broadcast|mempool|\\bnode\\b|\\bledger\\b|submitted|\\bwas sent\\b/.test(w.replace(/\\b(not|never) (submitted|sent)/g, '')) : further || !before) return unsure();", ""],
  ["router: mainnet is routed to when a binding for it exists", "scripts/worker-router.js", "NETWORKS[id].test === true", "true"],
  ["router: a forwarded request may be forwarded again", "scripts/worker-router.js", "  if (request.headers.get(FORWARDED)) return page && page !== here ? REFUSED() : null; // already forwarded once: never a loop\n", ""],
  ["router: kept paths are forwarded", "scripts/worker-router.js", "  if (keep.some((re) => re.test(url.pathname))) return null;\n", ""],
  ["router: the cookie beats the page’s own network", "scripts/worker-router.js", "const want = page || cookieNetwork(request);", "const want = cookieNetwork(request) || page;"],
  ["router: a network not served here is answered by the front", "scripts/worker-router.js", "return page ? REFUSED() : null;", "return null;"],
  ["router: ?net= can send the browser to another site", "scripts/worker-router.js", "location: url.href,", "location: url.pathname + url.search,"],
  ["router: ?net= takes a network that isn’t served", "scripts/worker-router.js", "if ((id === here && known(id)) || bound(id)) {", "if (id) {"],
  ["router: ?net= answers a POST", "scripts/worker-router.js", " && request.method === 'GET') {", ") {"],
  ["router: another cookie whose name ends in mn_net counts", "scripts/worker-router.js", "/(?:^|;\\s*)mn_net=", "/mn_net="],
  ["a locked wallet that is still connected is not said to be locked", "door/wallet-net.js", " out.locked = true;", " out.locked = false;"],
  ["a send that got further is said not to have been sent", "door/wallet-door.js", ": further || !before)", ": !before)"],
  ["an unknown error of a send is said not to have been sent", "door/wallet-door.js", ": further || !before)", ": further)"],
  ["a loose word decides before the wallet’s own code", "door/wallet-door.js", "if (refused ? /broadcast|mempool|\\bnode\\b|\\bledger\\b|submitted|\\bwas sent\\b/.test(w.replace(/\\b(not|never) (submitted|sent)/g, '')) : further", "if (further"],
  ["a vault that is locked reads as a locked wallet", "door/wallet-door.js", "/\\bwallet is locked\\b|\\bwallet is (still )?syncing", "/\\bis locked\\b|\\bwallet is (still )?syncing"],
  ["a send the node refused after the broadcast is said not to have been sent", "door/wallet-door.js", "refused ? /broadcast|mempool|\\bnode\\b|\\bledger\\b|submitted|\\bwas sent\\b/.test(w.replace(/\\b(not|never) (submitted|sent)/g, '')) :", "refused ? false :"],
  ["a wallet is asked for a network that isn’t a test network", "door/wallet-door.js", "NETWORKS[here]?.test !== true) return never", "NETWORKS[here]?.test === false) return never"],
  ["a wallet object that throws keeps the wait open", "door/wallet-door.js", ".catch(() => fail(new Error('an answer this page can’t read')))", ""],
  ["an error whose words throw breaks the reader", "door/wallet-net.js", "try { return String(v); } catch { /* it can't be read as text: try the next */ }", "return String(v);"],
  ["an error whose code throws breaks the reader", "door/wallet-net.js", "export const field = (e, k) => { try { return e?.[k]; } catch { return undefined; } };", "export const field = (e, k) => e?.[k];"],
  ["a dead extension leaves the page saying connected", "door/wallet-net.js", " || GONE.test(wordsOf(e));", ";"],
  ["a site taken off Lace’s list leaves the page saying connected", "door/wallet-net.js", "|unauthorized request origin", ""],
  ["a locked wallet that is connected is not told apart", "door/wallet-net.js", "locked: true, silent: false }; // Lace", "locked: false, silent: false }; // Lace"],
  ["the guard says a locked wallet didn’t answer", "door/wallet-net.js", "  if (r.locked) return { ok: false, code: 'Locked'", "  if (false) return { ok: false, code: 'Locked'"],
  ["a wallet’s name may turn the text around", "door/wallet-net.js", "replace(HIDDEN, ' ').replace(/\\s+/g, ' ').trim()", "trim()"],
  ["a wallet’s words may turn the text around", "door/wallet-door.js", "String(s ?? '').replace(HIDDEN, ' ')", "String(s ?? '')"],
  ["a network that isn’t a test network this module knows can be listed", "door/wallet-net.js", "const off = (id) => NETWORKS[norm(id)]?.test !== true;", "const off = (id) => NETWORKS[norm(id)]?.test === false;"],
  ["router: ?net= wins on a kept path", "scripts/worker-router.js", "  if (keep.some((re) => re.test(url.pathname))) return null;\n  const socket", "  const socket"],
  ["router: a page’s own call with a net parameter is redirected", "scripts/worker-router.js", "asked !== null && !page &&", "asked !== null &&"],
  ["router: a forwarded request for another network is answered", "scripts/worker-router.js", "return page && page !== here ? REFUSED() : null;", "return null;"],
  ["router: another network’s answer is not marked", "scripts/worker-router.js", "return perNetwork(await to.fetch(fwd));", "return to.fetch(fwd);"],
  ["router: an answer already private loses its own rule", "scripts/worker-router.js", "if (!/\\b(private|no-store)\\b/i.test(out.headers.get('cache-control') ?? ''))", "if (true)"],
  ["router: a socket is wrapped", "scripts/worker-router.js", "  if (res.status === 101 || res.webSocket) return res;", "  if (false) return res;"],
  ["a network is lit before anything is connected", "door/wallet-door.js", "const net = face === 'connected' ? here : face === 'question' ? st.to : null;", "const net = here;"],
  ["a refused network ends the press instead of trying where the wallet is", "door/wallet-door.js", "      net = next;\n", "      return { ...r, attempt };\n"],
  ["an unnamed refusal is not followed by the other network", "door/wallet-door.js", "r.walletNet ? r.walletNet : nets().find((id) => !tried.includes(id));", "r.walletNet;"],
  ["the page moves to the wallet’s network without asking", "door/wallet-door.js", "    set('question', { to: st.net }, reason);\n  }", "    move(st.net, true);\n  }"],
  ["the wallet is handed out before the person said \"use it\"", "door/wallet-door.js", "const usable = () => (st.api && st.face === 'connected' ? st.api : null);", "const usable = () => st.api;"],
  ["nothing looks at the wallet after connect", "door/wallet-door.js", "  function startLooking() { stopLooking();", "  function startLooking() { stopLooking(); return;"],
  ["coming back to the page does not look", "door/wallet-door.js", "win.addEventListener?.('focus', focused);", "win.addEventListener?.('focus', () => {});"],
  ["a hidden page keeps asking", "door/wallet-door.js", "const back = () => { if (doc()?.visibilityState !== 'hidden') check(); };", "const back = () => { check(); };"],
  ["1AM’s reason for hanging up is lost", "door/wallet-door.js", "    if (w.kind === '1am') {\n", "    if (false) {\n"],
  ["after 1AM hangs up the door asks it again by itself", "door/wallet-door.js", "set('question', { to: others[0], switched: true }, 'switched'); return; }", "set('question', { to: others[0], switched: true }, 'switched'); use(); return; }"],
  ["Stay is not remembered", "door/wallet-door.js", "if (st.stay === st.net) { set('away', {}, reason); return; }", ""],
  ["Stay outlives the next switch", "door/wallet-door.js", "warnings: [], blind: false, switched: true, stay: null, byHoldings: false", "warnings: [], blind: false, switched: true, byHoldings: false"],
  ["Lace is asked for the other network’s account", "door/wallet-door.js", "if (!alive() || st.reading === st.api || st.bound !== st.net) return;", "if (!alive() || st.reading === st.api) return;"],
  ["a wallet back on the page’s network with another account counts as ready", "door/wallet-door.js", "if (st.net === here && st.bound === here) {", "if (st.net === here) {"],
  ["a locked wallet is still handed out", "door/wallet-door.js", "if (st.face !== 'locked') set('locked', {}, 'locked'); return; }", "return; }"],
  ["a 1AM that says it is locked is shown as connected", "door/wallet-door.js", "if (c.locked) { st.byHoldings = true;", "if (false) { st.byHoldings = true;"],
  ["unlocking is not noticed", "door/wallet-door.js", "if (st.face === 'locked' || st.face === 'quiet') place();", ""],
  ["one missed answer is called silence", "door/wallet-door.js", "if (st.misses >= 2 && st.face !== 'quiet')", "if (st.face !== 'quiet')"],
  ["two looks close together count as two misses", "door/wallet-door.js", "if (Date.now() - st.missedAt < Math.min(1000, lookMs / 2)) return;", ""],
  ["one lost message ends the connection", "door/wallet-door.js", "if (r.dropped && st.dropped) {", "if (r.dropped) {"],
  ["a guest’s wait for a wallet is not stopped", "door/wallet-door.js", "    st.run += 1; dropLate(); st.finishing = null; waitingFor = null;\n    st.attempt?.cancel(); st.attempt = null;\n    hangUp(); st.w = null; st.guest = true;", "    st.finishing = null; waitingFor = null;\n    hangUp(); st.w = null; st.guest = true;"],
  ["the page is not told when the wallet stops being ready", "door/wallet-door.js", "if (st.told && !usable()) { st.told = false; render(); tell(onDisconnected, { reason }); return; }", ""],
  ["the page is told connected again and again", "door/wallet-door.js", "      st.told = true;\n", ""],
  ["after the reload the connection is not finished", "door/wallet-door.js", "  const resume = takeResume();", "  const resume = null;"],
  ["finishing after a reload can happen twice", "door/wallet-door.js", "sessionStorage.removeItem(RESUME_KEY); // once, whatever it says", "// once, whatever it says"],
  ["an old promise to finish is kept for ever", "door/wallet-door.js", "&& Date.now() - v.at < RESUME_MS && v.net === here ? v : null;", "&& v.net === here ? v : null;"],
  ["finishing happens on whatever network the page is on", "door/wallet-door.js", "&& Date.now() - v.at < RESUME_MS && v.net === here ? v : null;", "&& Date.now() - v.at < RESUME_MS ? v : null;"],
  ["every load connects the wallet used last", "door/wallet-door.js", "  waitingFor = resume?.id ?? null;", "  waitingFor = resume?.id ?? loadChoice(storage)?.id ?? null;"],
  ["a move does not wait for the page to finish", "door/wallet-door.js", "return beforeLeave({ from: here, to }); }), leaveMs,", "beforeLeave({ from: here, to })?.catch?.(() => {}); }), leaveMs,"],
  ["leaving may take for ever", "door/wallet-door.js", "return beforeLeave({ from: here, to }); }), leaveMs,", "return beforeLeave({ from: here, to }); }), 2 ** 30,"],
  ["a move that was called off happens anyway", "door/wallet-door.js", "    if (!mine()) return false;\n    const note", "    const note"],
  ["Stay leaves the other network saved", "door/wallet-door.js", "if (m.cookie !== undefined && m.cookie !== m.to && chosenNetwork() === m.to) setNetwork(m.cookie ?? here); // a reload that never came", ""],
  ["the page is not told a move is off", "door/wallet-door.js", "    if (alive()) { st.stay = st.net !== here ? st.net : null; place(); check(); } else set('idle');\n    stayed(m);", "    if (alive()) { st.stay = st.net !== here ? st.net : null; place(); } else set('idle');"],
  ["destroy keeps the page’s listeners", "door/wallet-door.js", "win.removeEventListener?.('focus', focused);", ""],
  ["a wallet with an unknown id hides it", "door/wallet-door.js", "x.kind === 'other' || all.some", "all.some"],
  ["an old wallet can be pressed", "door/wallet-door.js", "if (a.off) b.disabled = true;", ""],
  ["no wallet is announced before one had time to turn up", "door/wallet-door.js", "if (!all.length && st.looked) {", "if (!all.length) {"],
  ["mainnet is not called real money", "door/wallet-door.js", "st.net === 'mainnet' ? T.mainnetSub(name, where) : (!st.net", "(!st.net"],
  ["the remembered network is not used, so 1AM opens an empty window", "door/wallet-door.js", "last?.id === w.id ? last.net : null, here].find", "here].find"],
  ["Lace stays \"lace\"", "door/wallet-net.js", "n[0].toUpperCase() + n.slice(1) : n);", "n : n);"],
  ["a wallet catching up shows no reason", "door/wallet-door.js", "if (st.blind) return T.syncing(st.w.name);", ""],
  ["the guard does not look again before a send", "door/wallet-door.js", "    await check();\n    if (!usable()) return st.face === 'locked'", "    if (!usable()) return st.face === 'locked'"],
  ["the focus lands on a button nobody has read", "door/wallet-door.js", "if (same && face === 'connected') same.focus?.(); else top.focus?.();", "(same ?? acts.children[0] ?? top).focus?.();"],
  ["an error in the page after connecting is lost", "door/wallet-door.js", "if (r && typeof r.catch === 'function') r.catch(trouble); }", "if (r && typeof r.catch === 'function') r.catch(() => {}); }"],
  ["press: a button just drawn can be pressed", "door/press-guard.js", "if (went < armedAt || (pointer", "if ((pointer"],
  ["press: a button that slid under the pointer can be pressed", "door/press-guard.js", "|| (pointer && stoodStill(b, e.clientX, e.clientY, went) === false)) {", ") {"],
  ["press: a button just uncovered can be pressed", "door/press-guard.js", ".every((s) => s.vis && x >= s.l", ".every((s) => x >= s.l"],
  ["press: a held key presses again and again", "door/press-guard.js", "if (e.repeat) e.preventDefault?.(); else mark('key', e);", "mark('key', e);"],
  ["press: a press is judged when the page gets round to it", "door/press-guard.js", "const went = Math.min(happened(e), ...downs.values());", "const went = now;"],
  ["press: a burst of presses gets through", "door/press-guard.js", "if (now - lastIgnoredAt < 300 && armedAt !== Infinity) {", "if (false) {"],
  ["press: the wait starts before the buttons are painted", "door/press-guard.js", "    armedAt = Infinity;\n", "    armedAt = clock() + armMs;\n"],
  ["press: held buttons are not dimmed", "door/press-guard.js", "el.dataset.held = '1'; // the stylesheet dims held buttons", ""],
  ["press: the guard is off by default", "door/wallet-door.js", "num(opts.armMs, 0, 5000, 500)", "num(opts.armMs, 0, 5000, 0)"],
  ["Stay is offered while the page is already changing", "door/wallet-door.js", "      m.loading = true; render();", "      render();"],
  ["a door whose wallet was let go during a move forgets where the page is", "door/wallet-door.js", "if (!mine()) { if (alive()) { place(); check(); } else render(); return true; }", "if (!mine()) return true;"],
  ["sends stay stopped after a move", "door/wallet-door.js", "here = to; flight?.resume();", "here = to;"],
  ["sends stay stopped after a Stay", "door/wallet-door.js", "const stayed = (m) => { flight?.resume();", "const stayed = (m) => {"],
  ["a move does not wait for running sends", "door/wallet-door.js", "await flight?.settled(); ", ""],
  ["nobody looks at the wallet after a move", "door/wallet-door.js", "      if (alive()) await lookOnce(true);", "      if (false) await lookOnce(true);"],
  ["1AM is asked for its amounts on a timer", "door/wallet-door.js", "if ((w.kind !== '1am' || st.blind) && Date.now()", "if (Date.now()"],
  ["another tab’s Lace connection is not noticed", "door/wallet-door.js", "      if (w.kind === 'lace') { const c", "      if (false) { const c"],
  ["amounts are asked for on whatever network the wallet is on", "door/wallet-net.js", "  if (only && net.networkId !== only) return out;", ""],
  ["a guest is connected when the wallet turns up late", "door/wallet-door.js", "st.finishing = null; waitingFor = null;\n    st.attempt?.cancel(); st.attempt = null;\n    hangUp(); st.w = null; st.guest = true;", "st.finishing = null;\n    st.attempt?.cancel(); st.attempt = null;\n    hangUp(); st.w = null; st.guest = true;"],
  ["one entry that throws hides every wallet", "door/wallet-net.js", "      const w = midnight[key];", "      const w = Object.fromEntries(Object.entries(midnight))[key];"],
  ["a slow look at one wallet holds up the next", "door/wallet-door.js", "if (looking === api) { lookAgain = true; return; }", "if (looking) { lookAgain = true; return; }"],
  ["the page is told to leave after a Stay", "door/wallet-door.js", "if (!mine()) return undefined; ", ""],
  ["sends stay stopped after a let go and a failed move", "door/wallet-door.js", " else if (st.face !== 'moving') stayed(m); return false; }", " return false; }"],
  ["an old move that fails starts sends again in the middle of a newer one", "door/wallet-door.js", " else if (st.face !== 'moving') stayed(m);", " else stayed(m);"],
  ["sends stay stopped when the door is taken away halfway", "door/wallet-door.js", "if (m.loading) flight?.resume(); else stayed(m);", "if (!m.loading) stayed(m);"],
  ["a door that is gone can’t be asked anything", "door/wallet-door.js", "acts: [], foot: [] }", "acts: [] }"],
  ["a wallet’s network name goes into a sentence as it is", "door/wallet-net.js", "labelOf(String(r.networkId).replace(HIDDEN, ' ').trim().slice(0, 40))", "labelOf(r.networkId)"],
  ["example: any answer wipes the note", "example/sends.js", "if (stored(net)?.id === id) storeOn(net)", "storeOn(net)"],
  ["example: a warning gives way to another tab’s", "example/sends.js", "{ only[net] = note; return false; } // another", "{ return false; } // another"],
  ["example: a late answer talks over a newer send", "example/sends.js", "      if (newest()) {                      // a late", "      {                      // a late"],
  ["example: a note the browser didn’t keep is lost", "example/sends.js", "catch { only[net] = note; return false; }", "catch { return false; }"],
  ["example: a wallet’s line outlives the wallet", "example/sends.js", "if (door.state.face === 'idle') { if (about) show(''); result = null; }", ""],
  ["example: a locked wallet’s line is not known as one", "example/sends.js", "show(g.text, g.code); return;", "show(g.text); return;"],
  ["example: letting go hides a pebble that was sent", "example/sends.js", "{ if (about) show(''); result = null; }", "{ show(''); result = null; }"],
  ["example: any press on the door hides the line", "example/sends.js", "if (door.state.face === 'idle') { if (about)", "{ if (about)"],
  ["example: an old no comes back after they let go", "example/sends.js", "if (about) show(''); result = null; }", "if (about) show(''); }"],
  ["example: the wrong wallet is named for an old send", "example/sends.js", "const other = asked && door.state.wallet?.id !== asked.id;", "const other = false;"],
  ["example: a yes after the five minutes isn’t counted", "example/sends.js", "      load(showing); door.refresh();       // your", "      // your"],
  ["example: connecting wipes the line about a sent pebble", "example/sends.js", "onConnected: () => { if (about) show(''); }", "onConnected: () => { show(''); }"],
  ["guide: the wrong wallet is named for an old send", "references/wire-it-in.md", "const other = asked && door.state.wallet?.id !== asked.id;", "const other = false;"],
  ["guide: receipts from before are deleted", "references/wire-it-in.md", "(a receipt, a key to a deposit), never delete:", "(a receipt, a key to a deposit), delete too:"],
  ["guide: a wallet that moved during the send counts as landed", "references/wire-it-in.md", "if (['NetworkMoved', 'Disconnected'].includes(after.code)) {", "if (false) {"],
  ["example: a double click sends twice when the wallet is quick", "example/sends.js", "if (Date.now() - landed < 1000) {", "if (false) {"],
  ["example: a held key sends again after a second", "example/sends.js", "{ landed = Date.now(); return; }", "return;"],
  ["guide: a double click sends twice when the wallet is quick", "references/wire-it-in.md", "if (Date.now() - landed < 1000) {", "if (false) {"],
  ["example: after a send it asks the wallet the door has now", "example/sends.js", "await guardSend({ here: from, api, list, wallet: asked.name })", "await door.guard()"],
  ["guide: after a send it asks about the network the page is on now", "references/wire-it-in.md", "guardSend({ here: from, api,", "guardSend({ here: door.here, api,"],
  ["example: the page hears first that 1AM moved, so the door can't ask", "example/sends.js", "await door.check(); ", ""],
  ["example: the other network hears nothing of an open send", "example/sends.js", "const last = note ? { net: from, text: note.text } : result;", "const last = result;"],
  ["example: a yes while the page is leaving is wiped unread", "example/sends.js", "result = text ? { net: from, text } : null;", "result = null;"],
  ["example: a no while the page is leaving is wiped unread", "example/sends.js", "if (['moving', 'question', 'asking'].includes(door.state.face)) result = { net: from, text: said.text };", ""],
  ["example: a no just before the page leaves is wiped unread", "example/sends.js", "['moving', 'question', 'asking'].includes(door.state.face)", "door.state.face === 'moving'"],
  ["example: what went along doesn't say on which network it was", "example/sends.js", "last.text.includes(labelOf(last.net)) ? ''", "true ? ''"],
  ["example: a line from one network is said to be about another", "example/sends.js", "result = text ? { net: from, text }", "result = text ? { net: showing, text }"],
  ["example: a warning that went along is never taken back", "example/sends.js", "if (note) taken = note.id;", ""],
  ["example: with costs, it sends without a note", "example/sends.js", "if (!keep(from, maybe) && costs)", "if (!keep(from, maybe) && false)"],
  ["example: a press for one wallet is asked of another", "example/sends.js", "if (door.here !== from || door.state.wallet?.id !== who)", "if (false)"],
  ["example: a press for one network is sent on another", "example/sends.js", "if (door.here !== from || door.state", "if (door.state"],
  ["guide: a press for one wallet is asked of another", "references/wire-it-in.md", "if (door.here !== from || door.state.wallet?.id !== who)", "if (door.here !== from)"],
  ["guide: a press for one network is sent on another", "references/wire-it-in.md", "if (door.here !== from || door.state", "if (door.state"],
  ["guide: another tab wiped the note, and nobody writes it again", "references/wire-it-in.md", "{ keep(); askThemToLook(from, asked?.name); }", "{ askThemToLook(from, asked?.name); }"],
  ["example: it names a network it couldn't check", "example/sends.js", "moved ? '' : after.ok ?", "moved ? '' : true ?"],
  ["example: a warning only this tab knows is never written down", "example/sends.js", "for (const net of Object.keys(only)) keep(net, only[net]);", ""],
  ["example: a held Enter key presses again", "example/sends.js", "if (e.repeat && e.key === 'Enter') e.preventDefault();", ""],
  ["example: a held Tab gets stuck on the button", "example/sends.js", "if (e.repeat && e.key === 'Enter')", "if (e.repeat)"],
  ["guide: a late yes from a wallet that moved leaves no note", "references/wire-it-in.md", "        keep(); return askThemToLook(from, asked.name);", "        return askThemToLook(from, asked.name);"],
  ["guide: any answer wipes the note", "references/wire-it-in.md", "if (notes(from).getItem('open') === id) notes(from)", "notes(from)"],
  ["guide: the note is never written", "references/wire-it-in.md", "      notes(from).setItem('open', id); ", "      "],
  ["guide: a browser that keeps nothing gets a fright", "references/wire-it-in.md", "catch { return show('Your browser doesn’t let this page keep a note, so nothing was sent.'); }", "finally { /* */ }"],
  ["router: a socket goes by the shared cookie", "scripts/worker-router.js", "  if (socket && !page) return REFUSED();", "  if (false) return REFUSED();"],
  ["router: a socket’s own network is not read", "scripts/worker-router.js", "(socket && url.searchParams.get('net'))", "''"],
  ["letting go and coming back doubles the looking", "door/wallet-door.js", "if (looks === mine) next();", "if (alive()) next();"],
  ["the click that comes back to the page presses Try again", "door/wallet-door.js", "if (st.face === 'failed') guard.hold(); back();", "back();"],
  ["the few seconds after a no look like a dead button", "door/wallet-door.js", "  if (/requests from this origin are blocked/.test(w)) return", "  if (false) return"],
  ["Look again says nothing", "door/wallet-door.js", "st.sub = wallets().length ? '' : T.stillNone;", "st.sub = '';"],
  ["press: Connect counts at once where Stop asking was", "door/wallet-door.js", "st.sub === T.stopped ? 2 : 1", "st.sub === T.stopped ? 1 : 1"],
  ["a locked 1AM that said no looks like nothing happened", "door/wallet-door.js", "{ st.refused = 'locked'; render(); }", "{ render(); }"],
  ["a locked Lace that said no waits for the next look", "door/wallet-door.js", "{ st.byHoldings = false; set('locked', {}, 'locked'); } else if (out.kind === 'locked')", "{} else if (out.kind === 'locked')"],
  ["a locked 1AM is called disconnected", "door/wallet-door.js", "if (out.kind === 'locked' && st.w.kind === 'lace') {", "if (out.kind === 'locked') {"],
  ["“was locked” stays after the page reads the wallet again", "door/wallet-door.js", "function refresh() { awake(); return", "function refresh() { return"],
  ["“was locked” is still there after a switch and back", "door/wallet-door.js", "st.sub = ''; st.refused = null; }", "st.sub = ''; }"],
  ["an unclear error is taken for “unlocked”", "door/wallet-door.js", "else if (out.kind !== 'unsure') awake();", "else awake();"],
  ["“I’ve unlocked it” does nothing", "door/wallet-door.js", "act(T.btnUnlocked, awake, 'main');", "act(T.btnUnlocked, () => {}, 'main');"],
  ["nobody is told that 1AM asks again after a switch", "door/wallet-door.js", "v.sub = !known && w.kind === '1am' ? T.askedAgain(name) :", "v.sub ="],
  ["asking again is promised when it won’t happen", "door/wallet-door.js", "v.sub = !known && w.kind === '1am' ? T.askedAgain(name)", "v.sub = w.kind === '1am' ? T.askedAgain(name)"],
  ["an unknown network’s name goes on the page uncut", "door/wallet-door.js", "`“${clip(id, 30)}”`", "`“${id}”`"],
  ["a network the page doesn’t know gets no explanation", "door/wallet-door.js", "(!st.net || NETWORKS[st.net] ? T.notHereSub : T.unknownSub)(name, where)", "T.notHereSub(name, where)"],
  ["the page can’t tell a switch from a first question", "door/wallet-door.js", "switched: st.face === 'question' && st.switched,", "switched: st.face === 'question',"],
  ["door.explain guesses the wallet", "door/wallet-door.js", "explain(e, { wallet: st.w?.name, walletKind: st.w?.kind, here, doing: 'send'", "explain(e, { here, doing: 'send'"],
  ["a stale ?net= in the address wins over the choice just made", "door/wallet-net.js", "if (u.searchParams.has('net')) {", "if (false) {"],
  ["a switched Lace is connected without a press", "door/wallet-door.js", "    set('question', { to: st.net }, reason);\n  }", "    set('question', { to: st.net }, reason);\n    if (st.switched && st.w.kind === 'lace') st.w.initial.connect(st.net).catch(() => {});\n  }"],
  ["the door asks for a signature", "door/wallet-door.js", "    st.guest = false;\n    Object.assign(st, { api: r.api,", "    st.guest = false; r.api.signData?.('hello', {}).catch(() => {});\n    Object.assign(st, { api: r.api,"],
  ["the note about what stayed behind is shown for ever", "door/wallet-net.js", "const t = sessionStorage.getItem(NOTE_KEY); sessionStorage.removeItem(NOTE_KEY); return t;", "return sessionStorage.getItem(NOTE_KEY);"],
  ["a page that sends hears nothing about DUST", "door/wallet-door.js", "{ walletKind: w.kind, wallet: w.name, sends, words: opts.words }", "{ walletKind: w.kind, wallet: w.name, sends: false, words: opts.words }"],
  ["a yes is waited for an hour", "door/wallet-door.js", "const CONNECT_MS = 90_000;", "const CONNECT_MS = 3_600_000;"],
  ["the wallet is looked at once a minute", "door/wallet-door.js", "const LOOK_MS = 2_000;", "const LOOK_MS = 60_000;"],
  ["Lace’s amounts are asked for every two seconds", "door/wallet-door.js", "const HOLDS_MS = 15_000;", "const HOLDS_MS = 2_000;"],
  ["leaving waits ten minutes", "door/wallet-door.js", "num(opts.leaveMs, 1, 600_000, 20_000)", "num(opts.leaveMs, 1, 600_000, 600_000)"],
  ["offline is called the wallet’s fault", "door/wallet-door.js", "  if (offline) return", "  if (false) return"],
  ["Lace’s missing proof server isn’t named", "door/wallet-door.js", "walletKind === 'lace' ? S.proofLace : S.proof(wallet, said)", "S.proof(wallet, said)"],
  ["press: a button counts at once after coming back from another tab", "door/press-guard.js", "if (doc()?.visibilityState === 'visible') hold(); };", "};"],
  ["the page never hears that 1AM is unlocked", "door/wallet-door.js", "st.refused = null; render(); tell(onUnlocked); }", "st.refused = null; render(); }"],
  ["somebody who stayed is told to try again in a moment", "door/wallet-door.js", "(st.net !== here && st.face !== 'moving' ? SEND_WORDS.network : SEND_WORDS.notReady)", "SEND_WORDS.notReady"],
  ["a send nobody answers holds the page for ever", "door/wallet-net.js", "await (late ? Promise.race([p, late]) : p)", "await p"],
  ["a 1AM that is catching up is connected again by itself", "door/wallet-door.js", "      if ((w.kind !== '1am' || st.blind) &&", "      if (st.blind) w.initial.connect(st.net).catch(() => {});\n      if ((w.kind !== '1am' || st.blind) &&"],
  ["a page’s note is as long as it likes", "door/wallet-door.js", "const note = clip(out?.note ?? '', 300);", "const note = clip(out?.note ?? '', 9000);"],
];
if (process.argv[2] === '--check') { // are any entries out of date? Reads only: no test is run
  const names = new Set(); const bad = [];
  for (const [what, file, find] of MUTANTS) {
    if (names.has(what)) bad.push(`${what}: two mutants have this name`);
    names.add(what);
    const n = fs.readFileSync(path.join(ROOT, file), 'utf8').split(find).length - 1;
    if (n !== 1) bad.push(`${what}: the text to change is in ${file} ${n} times, not once (the mutant is out of date)`);
  }
  console.log(bad.length ? bad.join('\n') : `mutants: all ${MUTANTS.length} match the code`);
  process.exit(bad.length ? 1 : 0);
}
// Each mutant gets its own copy of the folder. The self-test mostly waits on timers, so its PARTS run side by side and stop at
// the first failure, and JOBS mutants run at a time. The unchanged code runs first and last, in the same way: if it fails, the
// computer was too busy for the timings, and no "caught" from this run counts.
const PARTS = 6;
const opt = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : Number(process.argv[i + 1]); };
const JOBS = Math.max(1, Math.min(6, opt('--jobs', 3)));
const at = Math.max(1, opt('--from', 1)), many = opt('--count', Infinity);
const word = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !/^--(jobs|from|count)$/.test(all[i - 1] ?? ''))[0];
const LIST = (word ? MUTANTS.filter((m) => m[0].includes(word)) : MUTANTS).slice(at - 1, at - 1 + many);
if (!LIST.length) { console.error('mutants: nothing matches'); process.exit(2); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wallet-door-mutants-'));
const running = new Set();
const cleanUp = () => { for (const c of running) c.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanUp(); process.exit(130); });
/** Runs the self-test in `dir`: null if every part passed, else why it failed. */
async function run(dir) {
  const mine = new Set(); let why = null;
  await Promise.all(Array.from({ length: PARTS }, (_, i) => new Promise((ok) => {
    const c = spawn(process.execPath, [path.join(dir, 'scripts/self-test.mjs'), '--bail', '--shard', `${i}/${PARTS}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    mine.add(c); running.add(c);
    let out = ''; const add = (x) => { if (out.length < 20_000) out += x; }; c.stdout.on('data', add); c.stderr.on('data', add);
    const late = setTimeout(() => { why ??= 'timed out: the self-test hung'; c.kill('SIGKILL'); }, 120_000);
    c.on('close', (code) => {
      clearTimeout(late); mine.delete(c); running.delete(c);
      if (code !== 0 && !c.stopped) { why ??= /^FAIL (.*)/m.exec(out)?.[1] ?? /^\w*Error.*$/m.exec(out)?.[0] ?? `exit ${code}`; }
      if (why) for (const x of mine) { x.stopped = true; x.kill('SIGKILL'); }
      ok();
    });
  })));
  return why;
}
let n = 0, caught = 0;
const problems = [];
const copy = () => { const dir = path.join(tmp, String(n += 1)); fs.cpSync(ROOT, dir, { recursive: true }); return dir; };
const control = async (when) => { const why = await run(copy()); if (why) problems.push(`the unchanged code failed ${when} (${why}): this run proves nothing`); else console.log(`control   the unchanged code passes (${when})`); return !why; };
try {
  if (await control('before')) {
    const queue = [...LIST];
    await Promise.all(Array.from({ length: JOBS }, async () => {
      for (let m = queue.shift(); m; m = queue.shift()) {
        const [what, file, find, put] = m;
        const dir = copy(); const p = path.join(dir, file);
        const src = fs.readFileSync(p, 'utf8');
        if (src.split(find).length !== 2) { problems.push(`${what}: the text to change is not in ${file} exactly once (the mutant is out of date)`); continue; }
        fs.writeFileSync(p, src.replace(find, () => put));
        const why = await run(dir);
        fs.rmSync(dir, { recursive: true, force: true });
        if (why) { caught += 1; console.log(`caught    ${what}  [${why.slice(0, 110)}]`); } else { problems.push(`${what}: the self-test still passed`); console.log(`SURVIVED  ${what}`); }
      }
    }));
    await control('after');
  }
} finally { cleanUp(); }
if (problems.length) console.log(`\n${problems.join('\n')}`);
console.log(`mutants: ${caught} of ${LIST.length} caught`);
process.exit(problems.length ? 1 : 0);
