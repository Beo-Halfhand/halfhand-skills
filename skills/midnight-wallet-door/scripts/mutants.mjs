#!/usr/bin/env node
// Proof that the self-test can fail. Each mutant below is one of this skill's safety rules switched off in a temporary copy of the
// folder; the self-test must then fail (a run that hangs counts as failing). A mutant that survives means a rule nobody is
// checking. Offline, no dependencies, Node 20+. The whole list takes about 20 minutes; run it in parts if you like.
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
  ['mainnet can be put on the list', 'scripts/net-follow.js', 'const off = (id) => NETWORKS[norm(id)]?.test !== true;', 'const off = () => false;'],
  ['a default that is not on the list is used', 'scripts/net-follow.js', 'if (onList(list, list?.default)) return norm(list.default);', 'if (list?.default) return norm(list.default);'],
  ['a network name anywhere in an error counts as the wallet’s network', 'scripts/net-follow.js', "const on = /\\bwallet is on ([a-z0-9-]{1,32})\\b/.exec(text);", "const on = /\\b(preview|preprod|mainnet)\\b/.exec(text);"],
  ['a status call may hang for ever', 'scripts/net-follow.js', 'return Promise.race([p, late]).finally(() => clearTimeout(t));', 'return p.finally(() => clearTimeout(t));'],
  ['a send is allowed on a network the page only shows', 'scripts/net-follow.js', "if (!playsOn(list, here)) return { ok: false, code: 'ReadOnly'", "if (false) return { ok: false, code: 'ReadOnly'"],
  ['a send is allowed when the wallet is on another network', 'scripts/net-follow.js', "if (r.status === 'connected' && r.networkId === here) return { ok: true };", "if (r.status === 'connected') return { ok: true };"],
  ['a send is allowed when the wallet gives no answer', 'scripts/net-follow.js', "return { ok: false, code: 'NoAnswer',", "return { ok: true, code: 'NoAnswer',"],
  ['a failed relink is tried again on every poll', 'scripts/net-follow.js', "else { lose(again?.error ?? Object.assign(new Error('the wallet ended the connection'), { code: 'Disconnected' })); return st; }", 'else { onLost(again?.error ?? null); return st; }'],
  ['relinks are not counted', 'scripts/net-follow.js', 'st.relinks += 1; // every attempt counts, whatever comes back', ''],
  ['the relink count starts again after a good read', 'scripts/net-follow.js', "        walletNet = r.networkId;\n      } else if (r.status === 'disconnected') {", "        walletNet = r.networkId; st.relinks = 0;\n      } else if (r.status === 'disconnected') {"],
  ['a wallet that went to an unlisted network is asked again', 'scripts/net-follow.js', "          halt(); onNotHere({ to: named, text });", "          onNotHere({ to: named, text }); return st;"],
  ['a failed move is retried on every poll for ever', 'scripts/net-follow.js', 'if (st.failedTo === d.to && st.failedMoves >= 3) return st;', ''],
  ['mainnet gets in under another spelling', 'scripts/net-follow.js', 'const off = (id) => NETWORKS[norm(id)]?.test !== true;', 'const off = (id) => NETWORKS[id]?.test === false;'],
  ['which entry of one rdns is used depends on injection order', 'scripts/net-follow.js', 'if (!had || better(entry, had)) byId.set(entry.id, entry);', 'byId.set(entry.id, entry);'],
  ['a send is allowed when the wallet says disconnected', 'scripts/net-follow.js', "if (r.status === 'disconnected') return { ok: false, code: 'Disconnected',", "if (r.status === 'disconnected') return { ok: true, code: 'Disconnected',"],
  ['the door reconnects without a press by default', 'scripts/wallet-door.js', 'followWallet = true, quietRelink = false,', 'followWallet = true, quietRelink = true,'],
  ['quiet reconnects are not capped', 'scripts/wallet-door.js', 'maxRelinks: 1, // with quietRelink', 'maxRelinks: null, // with quietRelink'],
  ['a quiet reconnect is adopted after the player stopped', 'scripts/wallet-door.js', "if (!current()) return { error: Object.assign(new Error('the page moved on'), { code: 'Stale' }) }; // never adopt it", ''],
  ['Stop using leaves the follower running', 'scripts/wallet-door.js', "    if (st.attempt) { st.attempt.cancel(); st.attempt = null; }\n    st.follower?.stop(); st.follower = null;\n    st.api = null; st.away = null; st.warnings = [];", "    if (st.attempt) { st.attempt.cancel(); st.attempt = null; }\n    st.follower = null;\n    st.api = null; st.away = null; st.warnings = [];"],
  ['a move does not wait for beforeLeave', 'scripts/wallet-door.js', '      const out = await leave({ from: here, to });\n      if (st.face', '      const out = null; leave({ from: here, to }).catch(() => {});\n      if (st.face'],
  ['beforeLeave may run for ever', 'scripts/wallet-door.js', "const leave = (m) => within(Promise.resolve().then(() => beforeLeave(m)), leaveMs,", "const leave = (m) => within(Promise.resolve().then(() => beforeLeave(m)), 2 ** 30,"],
  ['the moving face has no way out', 'scripts/wallet-door.js', ": button(`Stay on ${labelOf(here)}`, stay, 'mn-door-link'));", ": line(''));"],
  ['a destroyed door still moves the page', 'scripts/wallet-door.js', "      if (st.face === 'gone' || st.moveNo !== no || st.face !== 'moving') return false; // destroyed, or the player pressed Stay", ''],
  ['the api is handed out while the wallet is on another network', 'scripts/wallet-door.js', "const usable = () => (st.api && !st.away && st.face === 'connected' ? st.api : null);", 'const usable = () => st.api;'],
  ['a nonsense timeout fails at once', 'scripts/wallet-door.js', 'const timeoutMs = Number.isFinite(wantMs) && wantMs >= 1 ? Math.min(wantMs, 600_000) : CONNECT_MS;', 'const timeoutMs = wantMs;'],
  ['the page is not told when a move does not happen', 'scripts/wallet-door.js', "face(f.face, text, { wallet: st.wallet, fail: f.fail }); tell(onStayed, { to, reason }); return false; };", "face(f.face, text, { wallet: st.wallet, fail: f.fail }); return false; };"],
  ['a relink may wait for ever', 'scripts/net-follow.js', 'late = setTimeout(() => { ctl?.abort(); res(', 'late = setTimeout(() => { ctl?.abort(); (() => {})('],
  ['a stop() during a move is undone', 'scripts/net-follow.js', 'if (userStopped) { st.moving = false; return st; } // the page stopped following', 'if (false) { st.moving = false; return st; } // the page stopped following'],
  ['the page reloads though the browser did not keep the network choice', 'scripts/net-follow.js', "if (doc() && chosenNetwork() !== id) return false;", ''],
  ['wallets are listed in key order', 'scripts/net-follow.js', 'return [...byId.values()].sort((a, b) => Number(b.ok) - Number(a.ok) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));', 'return [...byId.values()];'],
  ['a wallet may give a remote icon', 'scripts/net-follow.js', "&& /^data:image\\/(png|jpeg|gif|webp|svg\\+xml)[;,]/i.test(w.icon)", ''],
  ['connect has no timeout', 'scripts/wallet-door.js', "timer = setTimeout(() => stop('timeout'), timeoutMs);", 'timer = null;'],
  ['Cancel does nothing', 'scripts/wallet-door.js', "cancel() { if (how === 'timeout') how = 'cancelled'; else stop?.('cancelled'); },", 'cancel() {},'],
  ['a wallet connected on another network is handed to the page', 'scripts/wallet-door.js', "if (r.status === 'connected' && r.networkId === here) return { ok: true, api, networkId: r.networkId };", "if (r.status === 'connected') return { ok: true, api, networkId: r.networkId };"],
  ['a second click starts a second connect', 'scripts/wallet-door.js', "if (st.face === 'waiting' || st.face === 'moving' || st.face === 'connected' || st.face === 'gone') return null; // one at a time", "if (st.face === 'gone') return null;"],
  ['a wallet too old is called anyway', 'scripts/wallet-door.js', "if (!w?.ok) return never(fail({ kind: 'old'", "if (false) return never(fail({ kind: 'old'"],
  ['the guest’s late wallet answer is used', 'scripts/wallet-door.js', "if (st.attemptNo !== no || st.face !== 'waiting') return null; // the player moved on (guest, forget, destroy)", ''],
  ['a locked Lace reads as "you said no"', 'scripts/wallet-door.js', "if (send ? /\\bwallet is locked\\b/.test(w) : /\\bis locked\\b|\\bunlock/.test(w)) return", 'if (false) return'],
  ['the door connects the remembered wallet on load', 'scripts/wallet-door.js', "  face('idle', note ? clip(note, 300) : '');\n", "  face('idle', note ? clip(note, 300) : '');\n  { const c = loadChoice(opts.storage); if (c) connect(c.id); else if (wallets()[0]) connect(wallets()[0].id); }\n"],
  ['the door moves the page while a wallet is deciding', 'scripts/wallet-door.js', "onPick: (id) => { if (st.face !== 'waiting' && st.face !== 'connected') go(id); }", 'onPick: (id) => { go(id); }'],
  ['a guest may send', 'scripts/wallet-door.js', "if (!st.api) return { ok: false, code: 'NoWallet',", "if (!st.api) return { ok: true, code: 'NoWallet',"],
  ['followWallet false is forgotten once a wallet is connected', 'scripts/wallet-door.js', 'here, list: followWallet ? list : {', 'here, list: true ? list : {'],
  ['stopping the wallet while the page is leaving does not tell the page', 'scripts/wallet-door.js', "    if (moving) tell(onStayed, { to: moving, reason: 'player' });", ''],
  ['after a move that failed the api is still handed out', 'scripts/wallet-door.js', "        st.away = to;\n        face('connected', `${app} couldn’t switch networks", "        face('connected', `${app} couldn’t switch networks"],
  ['Use another wallet does not tell the page', 'scripts/wallet-door.js', "button('Use another wallet', () => { disconnect(); face('picking', ''); }", "button('Use another wallet', () => { disconnect({ quiet: true }); face('picking', ''); }"],
  ['the page is told connected while the wallet is elsewhere', 'scripts/wallet-door.js', 'if (st.attemptNo !== no || st.told || !usable()) return null;', 'if (st.attemptNo !== no || st.told) return null;'],
  ['a second move may start during one', 'scripts/wallet-door.js', "if (!onList(list, to) || to === here || st.face === 'moving' || st.face === 'gone') return false;", "if (!onList(list, to) || to === here || st.face === 'gone') return false;"],
  ['a nonsense leaveMs is used as given', 'scripts/wallet-door.js', 'const leaveMs = Number.isFinite(opts.leaveMs) && opts.leaveMs >= 1 ? Math.min(opts.leaveMs, 600_000) : 20_000;', 'const leaveMs = opts.leaveMs ?? 20_000;'],
  ['a hidden tab still asks the wallet', 'scripts/net-follow.js', "const onFocus = () => { if (doc()?.visibilityState !== 'hidden') check(); };", 'const onFocus = () => { check(); };'],
  ['any poll time is accepted', 'scripts/net-follow.js', 'const pollMs = Number.isFinite(opts.pollMs) && opts.pollMs >= 250 ? opts.pollMs : POLL_MS;', 'const pollMs = opts.pollMs ?? POLL_MS;'],
  ['follow() waits for beforeLeave for ever', 'scripts/net-follow.js', 'const out = await (leaveMs === Infinity ? leaving :', 'const out = await (true ? leaving :'],
  ['a "moved" note is left though the page stayed', 'scripts/net-follow.js', '        if (left) takeNote(); // the page', '        // the page'],
  ['follow() speaks after stop()', 'scripts/net-follow.js', '        if (userStopped) return st; // stopped while the move was failing: nobody is listening any more\n', ''],
  ['follow() takes the page network as spelt', 'scripts/net-follow.js', "  const here = normalizeNetworkId(opts.here);\n  const pollMs", "  const here = opts.here;\n  const pollMs"],
  ['same-named wallets are numbered in injection order', 'scripts/net-follow.js', '.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))', ''],
  ['a held Enter key presses the next button too', 'scripts/wallet-door.js', 'if (press && e.repeat) e.preventDefault?.(); else if (press) down(e);', 'if (press && !e.repeat) down(e);'],
  ['the guard says ok while the api is held back', 'scripts/wallet-door.js', 'return g.ok && !usable() ? {', 'return false ? {'],
  ['the page hears disconnected without having heard connected', 'scripts/wallet-door.js', "if (wasTold) tell(onDisconnected, { reason: 'lost' });", "tell(onDisconnected, { reason: 'lost' });"],
  ['destroy during a move tells the page nothing', 'scripts/wallet-door.js', "    if (st.face === 'moving' && st.moveTo) tell(onStayed, { to: st.moveTo, reason: 'player' }); // the move is off: the page may live on\n", ''],
  ['Stay leaves the network choice on the other network', 'scripts/wallet-door.js', "    st.moveNo += 1;\n    unmove();\n", "    st.moveNo += 1;\n"],
  ['watchWallets may run in a tight loop', 'scripts/wallet-door.js', 'const everyMs = Number.isFinite(wantEvery) && wantEvery >= 50 ? wantEvery : 250;', 'const everyMs = wantEvery;'],
  ['a remembered wallet that needs an update gets a Connect button', 'scripts/wallet-door.js', "      if (w?.ok) {\n        body.appendChild(button(`Connect ${w.name}`", "      if (w) {\n        body.appendChild(button(`Connect ${w.name}`"],
  ['any error code counts as a network refusal', 'scripts/net-follow.js', "  if (code && code !== 'InvalidRequest') return false;\n", ''],
  ['a redraw that moves the buttons does not hold presses back', 'scripts/wallet-door.js', "    holdUntilPainted();\n    st.lastFace = st.face;", "    if (!sameFace) holdUntilPainted();\n    st.lastFace = st.face;"],
  ['presses are not held back unless the page asks', 'scripts/wallet-door.js', 'opts.armMs >= 0 ? Math.min(opts.armMs, 5000) : 500;', 'opts.armMs >= 0 ? Math.min(opts.armMs, 5000) : 0;'],
  ['an old follower still drives the door', 'scripts/wallet-door.js', "const current = () => st.attemptNo === mine && (st.face === 'connected'", "const current = () => (st.face === 'connected'"],
  ['after a redraw the keyboard lands on the first button', 'scripts/wallet-door.js', 'if (same) same.focus?.(); else (st.text ? status : el).focus?.();', '(all.find((b) => b.textContent === focusLabel) ?? all[0])?.focus?.();'],
  ['a wallet can be asked for mainnet or for no network', 'scripts/wallet-door.js', "if (!here || NETWORKS[here]?.test !== true) return never(", "if (false) return never("],
  ['a cancelled wait still reads the wallet', 'scripts/wallet-door.js', "    if (how === 'cancelled') return fail({ kind: 'cancelled' }); // the player walked away: the wallet is asked nothing more\n", ''],
  ['an rdns may spell another wallet’s id', 'scripts/net-follow.js', "const rdns = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(rawRdns) ? rawRdns : '';", 'const rdns = rawRdns;'],
  ['by default a follower may reconnect without limit', 'scripts/net-follow.js', 'const maxRelinks = limit(opts.maxRelinks, 3, 1, 1e6);', 'const maxRelinks = limit(opts.maxRelinks, Infinity, 1, 1e6);'],
  ['the page hears reconnected before connected', 'scripts/wallet-door.js', "if (st.told) tell(onReconnected, { api: r.api });", "tell(onReconnected, { api: r.api });"],
  ['open() works while a wallet is connected', 'scripts/wallet-door.js', "if (st.face === 'waiting' || st.face === 'moving' || st.face === 'connected' || st.face === 'gone') return;\n    dropLate();\n    face('picking', '');", "if (st.face === 'waiting' || st.face === 'moving' || st.face === 'gone') return;\n    dropLate();\n    face('picking', '');"],
  ['the guest button does not stop a pending connect', 'scripts/wallet-door.js', "    dropLate();\n    if (st.attempt) { st.attempt.cancel(); st.attempt = null; }\n    st.guest = true;", "    dropLate();\n    st.guest = true;"],
  ['after a timeout the door keeps listening to that wallet whatever is pressed', 'scripts/wallet-door.js', 'function dropLate() { st.late?.cancel(); st.late = null; }', 'function dropLate() {}'],
  ['a button just drawn can be pressed at once', 'scripts/wallet-door.js', 'const early = happened(e) < st.armedAt;', 'const early = false;'],
  ['the later clicks of a quick double click are presses', 'scripts/wallet-door.js', 'const multi = e?.detail > 1 && sinceLast < armMs;', 'const multi = false;'],
  ['a burst of presses can end on a button', 'scripts/wallet-door.js', "if (now - lastIgnoredAt < 300 && st.armedAt !== Infinity) { st.armedAt = Math.max(st.armedAt, now + armMs); showHeld(); }", ''],
  ['every ignored press starts the whole wait again', 'scripts/wallet-door.js', 'if (now - lastIgnoredAt < 300 && st.armedAt !== Infinity) {', 'if (st.armedAt !== Infinity) {'],
  ['a button that moved under the pointer can be pressed', 'scripts/wallet-door.js', 'if (early || multi || wasDownHeld || still === false) {', 'if (early || multi || wasDownHeld) {'],
  ['a button counts as still once it is where the pointer is', 'scripts/wallet-door.js', '    const h = [...(seen.get(b) ?? []), s0];', '    const h = [s0];\n    if (true) return x >= s0.l && x <= s0.r && y >= s0.t && y <= s0.b;'],
  ['a button that was hidden a moment ago can be pressed', 'scripts/wallet-door.js', 'every((s) => s.vis && x >= s.l &&', 'every((s) => x >= s.l &&'],
  ['a press that went down during the hold counts', 'scripts/wallet-door.js', 'downHeld.set(b, at < st.armedAt);', 'downHeld.set(b, false);'],
  ['a press is judged by when its handler ran', 'scripts/wallet-door.js', "const at = Math.min(clock(), Number.isFinite(e?.timeStamp) && e.timeStamp > 0 ? e.timeStamp : Infinity);", 'const at = clock();'],
  ['the hold starts before the new buttons are painted', 'scripts/wallet-door.js', '    st.armedAt = Infinity;\n    showHeld();\n    afterPaint(() => {', '    st.armedAt = clock() + armMs;\n    showHeld();\n    afterPaint(() => {'],
  ['buttons stay dead when animation frames never come', 'scripts/wallet-door.js', '    setTimeout(late, 400);\n  };', '  };'],
  ['the example calls a wallet itself', 'example/app.js', 'const door = walletDoor(', 'window.midnight?.x?.connect(here); const door = walletDoor('],
  ['the look from before a stall is not counted', 'scripts/wallet-door.js', 'return h.slice(from).every(', 'return h.slice(from + 1).every('],
  ['a covered button counts as in view', 'scripts/wallet-door.js', "if (top && top !== b && !(typeof b.contains === 'function' && b.contains(top))) vis = false;", ''],
  ['a door in a shadow root is hit-tested in the document', 'scripts/wallet-door.js', "const hit = root && typeof root.elementFromPoint === 'function' ? root : (b.ownerDocument ?? d);", 'const hit = d;'],
  ['the door’s own dimming starts the hold again', 'scripts/wallet-door.js', 'if (!own && last && (', 'if (last && ('],
  ['no hold on return from a hidden tab', 'scripts/wallet-door.js', "=== 'visible') holdUntilPainted(); };", "=== 'visible') void 0; };"],
  ['a key that went down during the hold is a press', 'scripts/wallet-door.js', 'e.preventDefault?.(); else if (press) down(e);', 'e.preventDefault?.();'],
  ['a late answer is handed over after a cancel', 'scripts/wallet-door.js', "(r.ok && how === 'timeout' ? r : null)", '(r.ok ? r : null)'],
  ['the keyboard stays on a same-worded button of another face', 'scripts/wallet-door.js', 'const same = sameFace ? all.find(', 'const same = true ? all.find('],
  ['the keyboard stays on a wallet’s button', 'scripts/wallet-door.js', 'b.textContent === focusLabel && !b.dataset.wallet)', 'b.textContent === focusLabel)'],
  ['destroy() leaves the door’s timer running', 'scripts/wallet-door.js', '    clearInterval(sampler);\n', ''],
  ['armMs has no cap', 'scripts/wallet-door.js', 'opts.armMs >= 0 ? Math.min(opts.armMs, 5000) : 500;', 'opts.armMs >= 0 ? opts.armMs : 500;'],
  ['one press calls a wallet', 'scripts/wallet-door.js', '      if (twice && !secondPress(b, twice.name, wentDown, now, ownDown)) return undefined;\n', ''],
  ["the second press needs no wait after the first", 'scripts/wallet-door.js', "if (!flooded && when - chosen.at >= armMs && when - other >= armMs) {", "if (!flooded && when - other >= armMs) {"],
  ['a press ignored for another reason does not start the wait again (choose, a double click’s tail, a third press connect)', 'scripts/wallet-door.js', '        waitAgain(ownDown, now);\n', ''],
  ['looks a late-handled press needs are thrown away (honest taps dropped)', 'scripts/wallet-door.js', 'Math.min(now, downSince.get(b) ?? Infinity) - KEEP_MS', 'Math.min(now, downSince.get(b) ?? Infinity)'],
  ["a key press is timed by its click, not by when the key went down", 'scripts/wallet-door.js', "const wentDown = Math.min(pointerDown, least(keys) ?? Infinity);", "const wentDown = pointerDown;"],
  ["a press that goes down off the buttons is not remembered", 'scripts/wallet-door.js', "    if (chosen && press && !madeUp(e)) heardDown(happened(e), e);\n", ""],
  ['any key going down is remembered as a press', 'scripts/wallet-door.js', "const press = !(e?.type === 'keydown' && (e.repeat || !(e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar')));", 'const press = true;'],
  ['only the tail of a double click starts the wait again, not a press ignored for its place', 'scripts/wallet-door.js', '        waitAgain(ownDown, now);\n', '        if (multi) waitAgain(ownDown, now);\n'],
  ['a press seen only as a mousedown is timed by when it came up', 'scripts/wallet-door.js', 'const at = happened(e); mouseDownAt = at;', 'const at = happened(e);'],
  ["a click is timed by its own kind of press, not by the earliest press still down", 'scripts/wallet-door.js', "const wentDown = Math.min(pointerDown, least(keys) ?? Infinity);", "const wentDown = byPointer ? pointerDown : Math.min(least(keys) ?? Infinity, happened(e));"],
  ["a press that never became a click stands for later ones for ever", 'scripts/wallet-door.js', "const drops = [...stale].map((x) => x[kind](id, e?.pointerType));\n    const t = setTimeout(() => { for (const f of drops) f(); }, 1000); t.unref?.();", "const drops = [...stale].map((x) => x[kind](id, e?.pointerType));"],
  ["a key’s down time is kept for a later click", 'scripts/wallet-door.js', "      } else if (keys.has(lastKey)) keys.delete(lastKey); else keys.clear();", "      }"],
  ['a chosen button may get shorter', 'scripts/wallet-door.js', 'if (r.height > 0) b.style.minHeight = `${Math.ceil(r.height)}px`;', ''],
  ['the height held for a choice is never let go', 'scripts/wallet-door.js', "b.style.minWidth = ''; b.style.minHeight = '';", "b.style.minWidth = '';"],
  ['a look counts before it has been drawn', 'scripts/wallet-door.js', 's.at = Infinity; undrawn.push(s);', 'undrawn.push(s);'],
  ['a frozen page is taken for one whose frames never come', 'scripts/wallet-door.js', 'if (free >= 3) { go(); return; }', 'if (free >= 0) { go(); return; }'],
  ['destroy() keeps listening for presses on the page', 'scripts/wallet-door.js', "    for (const k of ['pointerdown', 'mousedown', 'keydown']) { try { d.removeEventListener?.(k, anyDown, true); } catch { /* nothing was listening */ } }\n", ''],
  ['destroy() keeps listening for presses coming up on the page', 'scripts/wallet-door.js', "    for (const k of ['pointerup', 'pointercancel', 'keyup']) { try { d.removeEventListener?.(k, anyUp, true); } catch { /* nothing was listening */ } }\n", ''],
  ['the place rule looks back half the hold', 'scripts/wallet-door.js', 'if (h[i].at <= when - armMs) from = i;', 'if (h[i].at <= when - armMs / 2) from = i;'],
  ['a too-soon second press is not counted towards a burst', 'scripts/wallet-door.js', "    waitAgain(own, now); // every too-soon press starts the wait again: quick presses, however many, never connect\n    lastIgnoredAt = now;", "    waitAgain(own, now); // every too-soon press starts the wait again: quick presses, however many, never connect"],
  ['the door keeps only a fifth of a second of looks beyond the hold', 'scripts/wallet-door.js', 'const KEEP_MS = 2000;', 'const KEEP_MS = 200;'],
  ['a too-soon second press does not start the wait again (three quick presses connect)', 'scripts/wallet-door.js', '    waitAgain(own, now); // every too-soon press', '    // every too-soon press'],
  ['a chosen button stays chosen for ever', 'scripts/wallet-door.js', 'const timer = setTimeout(() => { if (chosen?.b === b) unchoose(); }, CHOSEN_MS);', 'const timer = setTimeout(() => {}, CHOSEN_MS);'],
  ['a chosen button that moved stays chosen', 'scripts/wallet-door.js', 'showHeld(); if (chosen?.b === b) unchoose(); }', 'showHeld(); }'],
  ['choosing a second wallet leaves the first chosen', 'scripts/wallet-door.js', '    unchoose();\n    const row', '    const row'],
  ["the second press is judged by when it came up, not when it went down", 'scripts/wallet-door.js', "const wentDown = Math.min(pointerDown, least(keys) ?? Infinity);", "const wentDown = happened(e);"],
  ["the place rule is measured from when the handler ran", 'scripts/wallet-door.js', "stoodStill(b, e.clientX, e.clientY, pointerDown)", "stoodStill(b, e.clientX, e.clientY, now)"],
  ["the place rule is measured from when the press came up, not when it went down", 'scripts/wallet-door.js', "stoodStill(b, e.clientX, e.clientY, pointerDown)", "stoodStill(b, e.clientX, e.clientY, happened(e))"],
  ['looks from before a held press went down are thrown away', 'scripts/wallet-door.js', 'Math.min(now, downSince.get(b) ?? Infinity) - KEEP_MS', 'now'],
  ["the wait for the second press starts before \"press again\" is painted", 'scripts/wallet-door.js', "const c = { b, at: Infinity, since: now,", "const c = { b, at: now, since: now,"],
  ['a choice older than its time still counts if its timer has not run', 'scripts/wallet-door.js', ' || now - chosen.since > CHOSEN_MS) {', ') {'],
  ["a key going down overwrites when the pointer went down", 'scripts/wallet-door.js', "if (e?.type === 'keydown') { lastKey = e.code || e.key; keys.set(lastKey, at); } else if", "if (e?.type === 'keydown') { lastKey = e.code || e.key; keys.set(lastKey, at); for (const id of ptrs.keys()) ptrs.set(id, at); } else if"],
  ['a chosen row may get shorter', 'scripts/wallet-door.js', "if (h > 0) b.style.minHeight = `${Math.ceil(h)}px`;", ''],
  ["a chosen button may shrink", 'scripts/wallet-door.js', "if (r.width > 0) b.style.minWidth = `${Math.ceil(r.width)}px`;", ""],
  ['destroy() leaves the choice’s timer running', 'scripts/wallet-door.js', 'clearTimeout(holdTimer); clearTimeout(chosen?.timer); chosen = null;', 'clearTimeout(holdTimer); chosen = null;'],
  ['a redraw does not clear the choice', 'scripts/wallet-door.js', "    unchoose(); // new buttons: nothing is chosen\n", ''],
  ['the door does not look again after changing a button’s words', 'scripts/wallet-door.js', "() => chosen === c);\n    relook();", '() => chosen === c);'],
  ['the place rule has two pixels of slack', 'scripts/wallet-door.js', 'x >= s.l && x <= s.r && y >= s.t && y <= s.b)', 'x >= s.l - 2 && x <= s.r + 2 && y >= s.t - 2 && y <= s.b + 2)'],
  ['a button that jumped is not dimmed', 'scripts/wallet-door.js', '{ dimUntil = now + armMs; showHeld(); if (chosen', '{ if (chosen'],
  ['destroy() keeps listening for the tab being shown', 'scripts/wallet-door.js', "try { d.removeEventListener?.('visibilitychange', onShown); }", 'try { void 0; }'],
  ['a wallet’s row in the picker connects at one press', 'scripts/wallet-door.js', "'mn-door-wallet', { name: w.name });", "'mn-door-wallet');"],
  ['the remembered wallet’s button connects at one press', 'scripts/wallet-door.js', "body.appendChild(button(`Connect ${w.name}`, () => connect(w.id), '', { name: w.name }));", 'body.appendChild(button(`Connect ${w.name}`, () => connect(w.id)));'],
  ['Try again connects at one press', 'scripts/wallet-door.js', "'Try again', () => connect(st.wallet.id), '', { name: st.wallet.name })", "'Try again', () => connect(st.wallet.id))"],
  ['"I switched it" connects at one press', 'scripts/wallet-door.js', ": try again`, () => connect(st.wallet.id), '', { name: st.wallet.name })", ': try again`, () => connect(st.wallet.id))'],
  ['a chosen wallet is not read out', 'scripts/wallet-door.js', 'said.textContent = `${name} is chosen. Press its button again to connect.`;', ''],
  // from the thirteenth outside review
  ["the press that connects need not wait after an earlier press elsewhere on the page", 'scripts/wallet-door.js', "if (!flooded && when - chosen.at >= armMs && when - other >= armMs) {", "if (!flooded && when - chosen.at >= armMs) {"],
  ["a flood of presses pushes an earlier press out of mind", 'scripts/wallet-door.js', "const flooded = chosen.lost >= when;", "const flooded = false;"],
  ["the presses the door stops keeping are not counted", 'scripts/wallet-door.js', "chosen.lost = Math.max(chosen.lost, chosen.downs.shift().t);", "chosen.downs.shift();"],
  ["a press’s own pointerdown counts as an earlier press", 'scripts/wallet-door.js', "chosen.downs.filter((x) => x.t < when || (x.t === when && x.b !== b))", "chosen.downs.filter((x) => x.t <= when)"],
  ["a press that went down later counts as an earlier press", 'scripts/wallet-door.js', "chosen.downs.filter((x) => x.t < when || (x.t === when && x.b !== b))", "chosen.downs"],
  ["a press elsewhere at the same moment is taken for the button’s own", 'scripts/wallet-door.js', "chosen.downs.filter((x) => x.t < when || (x.t === when && x.b !== b))", "chosen.downs.filter((x) => x.t < when)"],
  ["a press elsewhere a millisecond before is taken for the button’s own", 'scripts/wallet-door.js', "chosen.downs.filter((x) => x.t < when || (x.t === when && x.b !== b))", "chosen.downs.filter((x) => x.t < when - 1)"],
  ["a button does not claim the mousedown of its own press", 'scripts/wallet-door.js', "const mdown = (e) => { mine(e, b, happened(e)); if", "const mdown = (e) => { if"],
  ["a button does not claim its own pointerdown or key", 'scripts/wallet-door.js', "      mine(e, b, at);\n", ""],
  ["the window losing focus is not a press", 'scripts/wallet-door.js', "    if (chosen) heardDown(clock());\n", ""],
  ["a key held when the window lost focus stands for later presses for ever", 'scripts/wallet-door.js', "const drops = [...stale].map((x) => x.keys());\n    const t = setTimeout(() => { for (const f of drops) f(); }, 1000); t.unref?.();", "const drops = [...stale].map((x) => x.keys());"],
  ["a key held when the window lost focus is forgotten at once", 'scripts/wallet-door.js', "const drops = [...stale].map((x) => x.keys());\n    const t = setTimeout(() => { for (const f of drops) f(); }, 1000); t.unref?.();", "for (const f of [...stale].map((x) => x.keys())) f();"],
  ["destroy() keeps listening for the window losing focus", 'scripts/wallet-door.js', "    try { win.removeEventListener?.('blur', onBlur); } catch { /* nothing was listening */ }\n", ""],
  ["any key coming up lets go of every key held on a button", 'scripts/wallet-door.js', "k: (id) => { const k0 = keys.get(id); return () => { if (k0 !== undefined && keys.get(id) === k0) keys.delete(id); }; },", "k: () => { const was = new Map(keys); return () => { for (const [i, a] of was) if (keys.get(i) === a) keys.delete(i); }; },"],
  ["any pointer coming up lets go of the pointer held on a button", 'scripts/wallet-door.js', "p: (id, type) => { const d0 = ptrs.get(id),", "p: (id0, type) => { const id = [...ptrs.keys()][0]; const d0 = ptrs.get(id),"],
  ["a finger coming up lets go of the mouse button", 'scripts/wallet-door.js', "m0 = type === 'mouse' || type === undefined ? mouseDownAt : null;", "m0 = mouseDownAt;"],
  ["dropping an old pointer press also drops a newer one", 'scripts/wallet-door.js', "if (d0 !== undefined && ptrs.get(id) === d0) { ptrs.delete(id); since(); }", "if (ptrs.has(id)) { ptrs.delete(id); since(); }"],
  ["dropping an old key press also drops a newer one", 'scripts/wallet-door.js', "if (k0 !== undefined && keys.get(id) === k0) keys.delete(id);", "keys.delete(id);"],
  ["a keyboard click ends every key held on the button", 'scripts/wallet-door.js', "} else if (keys.has(lastKey)) keys.delete(lastKey); else keys.clear();", "} else keys.clear();"],
  ["a pointer’s click ends every pointer held on the button", 'scripts/wallet-door.js', "if (ptrs.has(e?.pointerId)) ptrs.delete(e.pointerId); else ptrs.clear();", "ptrs.clear();"],
  ["a finger’s click ends the mouse button’s press", 'scripts/wallet-door.js', "if (e?.pointerType !== 'touch' && e?.pointerType !== 'pen') mouseDownAt = null;", "mouseDownAt = null;"],
  ["the mousedown a browser makes up for a tap is taken for the mouse’s", 'scripts/wallet-door.js', "if (e?.button === 0 && !madeUp(e) && ![...ptrs.keys()].some((id) => soft.has(id))) {", "if (e?.button === 0 && !madeUp(e)) {"],
  ["any mouse button’s mousedown is taken for the left one’s", 'scripts/wallet-door.js', "if (e?.button === 0 && !madeUp(e) && ![...ptrs.keys()].some((id) => soft.has(id))) {", "if (!madeUp(e) && ![...ptrs.keys()].some((id) => soft.has(id))) {"],
  ["a right button going down is a press still down", 'scripts/wallet-door.js', "} else if (!(e?.pointerType === 'mouse' && e.button > 0)) {", "} else {"],
  ["a left press seen only as a mousedown during the hold counts", 'scripts/wallet-door.js', " if (at < st.armedAt) downHeld.set(b, true); } };", " } };"],
  ["a press the page stops before the button hears it is not timed by when it went down", 'scripts/wallet-door.js', "      if (b) recorders.get(b)[e.type]?.(e);\n", ""],
  ["a held key’s repeats are remembered as presses", 'scripts/wallet-door.js', "const press = !(e?.type === 'keydown' && (e.repeat || !(e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar')));", "const press = !(e?.type === 'keydown' && !(e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar'));"],
  ["a press elsewhere seen only as a mousedown is not heard", 'scripts/wallet-door.js', "for (const k of ['pointerdown', 'mousedown', 'keydown']) { try { d.addEventListener?.(k, anyDown, true); }", "for (const k of ['pointerdown', 'keydown']) { try { d.addEventListener?.(k, anyDown, true); }"],
  ["a key going down elsewhere on the page is not heard", 'scripts/wallet-door.js', "for (const k of ['pointerdown', 'mousedown', 'keydown']) { try { d.addEventListener?.(k, anyDown, true); }", "for (const k of ['pointerdown', 'mousedown']) { try { d.addEventListener?.(k, anyDown, true); }"],
  ["presses are heard on their way back up the page (a page that stops them hides them)", 'scripts/wallet-door.js', "try { d.addEventListener?.(k, anyDown, true); }", "try { d.addEventListener?.(k, anyDown, false); }"],
  ["presses coming up are heard on their way back up the page", 'scripts/wallet-door.js', "try { d.addEventListener?.(k, anyUp, true); }", "try { d.addEventListener?.(k, anyUp, false); }"],
  ["a press elsewhere is timed by when the page got round to it", 'scripts/wallet-door.js', "if (chosen && press && !madeUp(e)) heardDown(happened(e), e);", "if (chosen && press && !madeUp(e)) heardDown(clock(), e);"],
  ["a press that never became a click stands for a minute", 'scripts/wallet-door.js', "const drops = [...stale].map((x) => x[kind](id, e?.pointerType));\n    const t = setTimeout(() => { for (const f of drops) f(); }, 1000); t.unref?.();", "const drops = [...stale].map((x) => x[kind](id, e?.pointerType));\n    const t = setTimeout(() => { for (const f of drops) f(); }, 60000); t.unref?.();"],
  ["the pointer’s place is judged from the earliest key still down", 'scripts/wallet-door.js', "stoodStill(b, e.clientX, e.clientY, pointerDown)", "stoodStill(b, e.clientX, e.clientY, wentDown)"],
  ["a look equal to one not yet drawn counts at once", 'scripts/wallet-door.js', "if (!(last && last.at !== Infinity && last.l === s.l", "if (!(last && last.l === s.l"],
  ["a button just uncovered counts as drawn at once", 'scripts/wallet-door.js', "last.b === s.b && last.vis === s.vis)) {", "last.b === s.b)) {"],
  ["late timers count as a page free to draw", 'scripts/wallet-door.js', "setTimeout(() => late(clock() - asked < 90 ? free + 1 : 0), 40).unref?.();", "setTimeout(() => late(free + 1), 40).unref?.();"],
  ["a hidden tab is taken for painted", 'scripts/wallet-door.js', "      if (doc()?.visibilityState === 'hidden') { setTimeout(late, 400).unref?.(); return; } // a hidden tab draws nothing: wait, without asking for more frames\n", ""],
  ["a chosen button that moved 50 px stays chosen and undimmed", 'scripts/wallet-door.js', "(Math.abs((s.l + s.r) - (last.l + last.r)) > 12 || Math.abs((s.t + s.b) - (last.t + last.b)) > 12 || s.vis !== last.vis)", "(Math.abs((s.l + s.r) - (last.l + last.r)) > 120 || Math.abs((s.t + s.b) - (last.t + last.b)) > 120 || s.vis !== last.vis)"],
  ["with one wallet chosen, a press on another wallet’s button connects that one", 'scripts/wallet-door.js', "if (chosen?.b !== b || now - chosen.since > CHOSEN_MS) {", "if (!chosen || now - chosen.since > CHOSEN_MS) {"],
  ["an ignored press starts the wait again from when it came up (steady presses never connect)", "scripts/wallet-door.js", "chosen.at = Math.max(chosen.at, own, now - armMs / 2);", "chosen.at = Math.max(chosen.at, now);"],
  ["a press right behind a long, ignored one connects", "scripts/wallet-door.js", "chosen.at = Math.max(chosen.at, own, now - armMs / 2);", "chosen.at = Math.max(chosen.at, own);"],
  ["the wait runs from the earliest press still held on the button", "scripts/wallet-door.js", "      const ownDown = own === -Infinity ? now : own;", "      const ownDown = wentDown;"],
  ["a click with no press behind it does not start the wait again", "scripts/wallet-door.js", "const ownDown = own === -Infinity ? now : own;", "const ownDown = own;"],
  ["the mousedown made up for a finger that went down on an old button sticks to the new one", "scripts/wallet-door.js", "if (e?.button === 0 && !madeUp(e) &&", "if (e?.button === 0 &&"],
  ["the mousedown a browser makes up for a tap is heard as one more press", "scripts/wallet-door.js", "if (chosen && press && !madeUp(e)) heardDown", "if (chosen && press) heardDown"],
  ["every mousedown after a tap is taken for a made-up one", "scripts/wallet-door.js", "softAt = e.pointerType === 'touch' || e.pointerType === 'pen' ? Infinity : -Infinity;", "if (e.pointerType === 'touch' || e.pointerType === 'pen') softAt = Infinity;"],
  ["a pen’s made-up mousedown is taken for the mouse’s after a redraw", "scripts/wallet-door.js", "softAt = e.pointerType === 'touch' || e.pointerType === 'pen' ? Infinity : -Infinity;", "softAt = e.pointerType === 'touch' ? Infinity : -Infinity;"],
  ["a pen on the button is not treated like a finger", "scripts/wallet-door.js", "if (e?.pointerType === 'touch' || e?.pointerType === 'pen') soft.add(e.pointerId);", "if (e?.pointerType === 'touch') soft.add(e.pointerId);"],
  ["a chosen button gets a longer text and can grow", "scripts/wallet-door.js", "b.textContent = 'Press again';", "b.textContent = `Press again to connect ${name}`;"],
  ["a key let go elsewhere is never dropped", "scripts/wallet-door.js", "k: (id) => { const k0 = keys.get(id); return () => { if (k0 !== undefined && keys.get(id) === k0) keys.delete(id); }; },", "k: () => () => {},"],
  ["a press that comes up elsewhere is dropped at once", "scripts/wallet-door.js", "const drops = [...stale].map((x) => x[kind](id, e?.pointerType));\n    const t = setTimeout(() => { for (const f of drops) f(); }, 1000); t.unref?.();", "for (const f of [...stale].map((x) => x[kind](id, e?.pointerType))) f();"],
  ["a click is timed by the latest press still down, not the earliest", "scripts/wallet-door.js", "const wentDown = Math.min(pointerDown, least(keys) ?? Infinity);", "const wentDown = keys.size ? Math.max(pointerDown, ...keys.values()) : pointerDown;"],
  ["only the last sixteen presses are kept", "scripts/wallet-door.js", "if (chosen.downs.length > 64)", "if (chosen.downs.length > 16)"],
  ["an event’s time is read afresh each time", "scripts/wallet-door.js", "    if (known !== undefined) return known;\n", ""],
  ["a second request while 1AM still has one open is shown as raw wallet text", "scripts/wallet-door.js", "if (/already pending|already in progress|too many (pending|queued) /.test(w))", "if (false)"],
  ["1AM’s window closed at connect is not a “no”", "scripts/wallet-door.js", "if (/wallet ui disconnected/.test(w))", "if (false)"],
  ["a send that broke off is said not to have been sent", "scripts/wallet-door.js", "if (refused ? /broadcast|mempool|\\bnode\\b/.test(w) : further || !before) return unsure();", ""],
  ["a plain “no” to a by-hand connect asks which network", "scripts/net-follow.js", "return !named && isNetworkRefusal(error) ? { action: 'unknown' } : { action: 'error', error };", "return { action: 'unknown' };"],
  ["router: mainnet is routed to when a binding for it exists", "scripts/worker-router.js", "NETWORKS[id].test === true", "true"],
  ["router: a forwarded request may be forwarded again", "scripts/worker-router.js", "  if (request.headers.get(FORWARDED)) return page && page !== here ? REFUSED() : null; // already forwarded once: never a loop\n", ""],
  ["router: kept paths are forwarded", "scripts/worker-router.js", "  if (keep.some((re) => re.test(url.pathname))) return null;\n", ""],
  ["router: the cookie beats the page’s own network", "scripts/worker-router.js", "const want = page || cookieNetwork(request);", "const want = cookieNetwork(request) || page;"],
  ["router: a network not served here is answered by the front", "scripts/worker-router.js", "return page ? REFUSED() : null;", "return null;"],
  ["router: ?net= can send the browser to another site", "scripts/worker-router.js", "location: url.href,", "location: url.pathname + url.search,"],
  ["router: ?net= takes a network that isn’t served", "scripts/worker-router.js", "if ((id === here && known(id)) || bound(id)) {", "if (id) {"],
  ["router: ?net= answers a POST", "scripts/worker-router.js", " && request.method === 'GET') {", ") {"],
  ["router: another cookie whose name ends in mn_net counts", "scripts/worker-router.js", "/(?:^|;\\s*)mn_net=", "/mn_net="],
  ["a locked wallet that is still connected is not said to be locked", "scripts/net-follow.js", " out.locked = true;", " out.locked = false;"],
  ["a send that got further is said not to have been sent", "scripts/wallet-door.js", ": further || !before)", ": !before)"],
  ["an unknown error of a send is said not to have been sent", "scripts/wallet-door.js", ": further || !before)", ": further)"],
  ["a loose word decides before the wallet’s own code", "scripts/wallet-door.js", "if (refused ? /broadcast|mempool|\\bnode\\b/.test(w) : further", "if (further"],
  ["a vault that is locked reads as a locked wallet", "scripts/wallet-door.js", "/\\bwallet is locked\\b|\\bwallet is (still )?syncing", "/\\bis locked\\b|\\bwallet is (still )?syncing"],
  ["one lost message ends the connection", "scripts/net-follow.js", "Date.now() - st.dropped >= 1000)", "Date.now() - st.dropped >= 0)"],
  ["lost messages never end the connection", "scripts/net-follow.js", "if (st.dropped && Date.now()", "if (false && Date.now()"],
  ["lost messages are counted over a good answer", "scripts/net-follow.js", "if (!r.dropped) st.dropped = 0; else if", "if"],
  ["a repeated send still pending in 1AM is offered again", "scripts/wallet-door.js", "|proof generation failed|no midnight", "|proof generation failed|already pending|no midnight"],
  ["a send the node refused after the broadcast is said not to have been sent", "scripts/wallet-door.js", "refused ? /broadcast|mempool|\\bnode\\b/.test(w) :", "refused ? false :"],
  ["a wallet that was lost is taken for a guest", "scripts/wallet-door.js", "if (!st.api && st.wallet && st.face === 'failed' &&", "if (false &&"],
  ["a site off the wallet’s list is told the wrong reason", "scripts/wallet-door.js", "/unauthorized request origin|no account is connected/i.test(wordsOf(e)) ?", "false ?"],
  ["a wallet is asked for a network that isn’t a test network", "scripts/wallet-door.js", "NETWORKS[here]?.test !== true) return never", "NETWORKS[here]?.test === false) return never"],
  ["an unsure send offers a retry", "scripts/wallet-door.js", " It said: “${clip(words, 140)}”` : ''}`, false);", " It said: “${clip(words, 140)}”` : ''}`, true);"],
  ["a wallet object that throws keeps the wait open", "scripts/wallet-door.js", ".catch(() => fail(new Error('an answer this page can’t read')))", ""],
  ["an error whose words throw breaks the reader", "scripts/net-follow.js", "try { return String(v); } catch { /* it can't be read as text: try the next */ }", "return String(v);"],
  ["an error whose code throws breaks the reader", "scripts/net-follow.js", "export const field = (e, k) => { try { return e?.[k]; } catch { return undefined; } };", "export const field = (e, k) => e?.[k];"],
  ["a dead extension leaves the page saying connected", "scripts/net-follow.js", " || GONE.test(wordsOf(e));", ";"],
  ["a site taken off Lace’s list leaves the page saying connected", "scripts/net-follow.js", "|unauthorized request origin", ""],
  ["a dead extension is offered a Connect button", "scripts/wallet-door.js", "isExtensionGone(e) ? { kind: 'extension', retry: false }", "isExtensionGone(e) ? { kind: 'extension', retry: true }"],
  ["why the wallet is gone is not passed on", "scripts/net-follow.js", "lose(r.error ?? null)", "lose(null)"],
  ["a locked wallet that is connected is not told apart", "scripts/net-follow.js", "locked: true, silent: false }; // Lace", "locked: false, silent: false }; // Lace"],
  ["the guard says a locked wallet didn’t answer", "scripts/net-follow.js", "  if (r.locked) return { ok: false, code: 'Locked'", "  if (false) return { ok: false, code: 'Locked'"],
  ["a wallet that stops answering is never said", "scripts/net-follow.js", "if (r.locked || r.silent || st.unknowns >= 2)", "if (r.locked || st.unknowns >= 2)"],
  ["one odd answer is said to be silence", "scripts/net-follow.js", "st.unknowns >= 2)", "st.unknowns >= 1)"],
  ["odd answers are never said, however many", "scripts/net-follow.js", " || st.unknowns >= 2)", ")"],
  ["“is locked” stays after the wallet answers again", "scripts/wallet-door.js", "if (st.quiet) { st.quiet = false;", "if (false) { st.quiet = false;"],
  ["a warning stays after it stops being true", "scripts/wallet-door.js", "        reread(w, mine);\n", ""],
  ["balances are read on every tick with no warning up", "scripts/wallet-door.js", "!sends || !st.stale ||", "!sends ||"],
  ["balances are read again as fast as the ticks come", "scripts/wallet-door.js", " || Date.now() - st.readAt < rereadMs", ""],
  ["the page is told about warnings that did not change", "scripts/wallet-door.js", "    if (st.warnings.join('\\n') === before) return;\n", ""],
  ["the page is not told that a warning went", "scripts/wallet-door.js", "    if (st.told) tell(onContents,", "    if (false) tell(onContents,"],
  ["two wallets with one name look the same", "scripts/wallet-door.js", "w.kind === 'other' || twin ?", "w.kind === 'other' ?"],
  ["a wallet this module doesn’t know shows no id", "scripts/wallet-door.js", "w.kind === 'other' || twin ?", "twin ?"],
  ["same names in other letters are not seen as the same", "scripts/wallet-door.js", "w.name.normalize('NFKC').toLowerCase()", "w.name"],
  ["a wallet’s name may turn the text around", "scripts/net-follow.js", "replace(HIDDEN, ' ').replace(/\\s+/g, ' ').trim()", "trim()"],
  ["a wallet’s words may turn the text around", "scripts/wallet-door.js", "String(s ?? '').replace(HIDDEN, ' ')", "String(s ?? '')"],
  ["a network that isn’t a test network this module knows can be listed", "scripts/net-follow.js", "const off = (id) => NETWORKS[norm(id)]?.test !== true;", "const off = (id) => NETWORKS[norm(id)]?.test === false;"],
  ["router: ?net= wins on a kept path", "scripts/worker-router.js", "  if (keep.some((re) => re.test(url.pathname))) return null;\n  const page", "  const page"],
  ["router: a page’s own call with a net parameter is redirected", "scripts/worker-router.js", "asked !== null && !page &&", "asked !== null &&"],
  ["router: a forwarded request for another network is answered", "scripts/worker-router.js", "return page && page !== here ? REFUSED() : null;", "return null;"],
  ["router: another network’s answer is not marked", "scripts/worker-router.js", "return perNetwork(await to.fetch(fwd));", "return to.fetch(fwd);"],
  ["router: an answer already private loses its own rule", "scripts/worker-router.js", "if (!/\\b(private|no-store)\\b/i.test(out.headers.get('cache-control') ?? ''))", "if (true)"],
  ["router: a socket is wrapped", "scripts/worker-router.js", "  if (res.status === 101 || res.webSocket) return res;", "  if (false) return res;"],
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
