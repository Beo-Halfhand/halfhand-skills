// The tour: five steps, one on screen at a time. It watches the door, starts from whatever network the wallet is on, and ticks off
// what it can see for itself. It asks the person only about what a page can't see (whether a wallet's window opened).
import { WORDS } from '../door/door-words.js';
import { NETWORKS, labelOf, listWallets, wordsOf } from '../door/wallet-net.js';
import { ASK, BUTTONS, IN_WALLET, NOTE, NOTES, NOW, SAW, STEPS, UI } from './tour-words.js';

const ORDER = ['connect', 'switch', 'lock', 'no', 'guest'];
const KEY = 'wallet-door-tour-2';
const flip = (net) => (net === 'preview' ? 'preprod' : 'preview');
const netName = (id) => (NETWORKS[id] ? labelOf(id) : id ? `“${String(id).replace(/[^\w.-]/g, '').slice(0, 30)}”, a network this page doesn’t know` : '');

export function startTour(host, { door, pretend = null }) {
  const kept = (() => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } })();
  const fresh = (wallet = null, before = []) => ({ at: 0, wallet, before, steps: {}, felt: '', versions: {} });
  let run = kept && Number.isInteger(kept.at) ? kept : fresh();
  let mem = {}; // what this step has seen so far; gone after a reload, which only means doing the last press again
  let api = null; // step 3 asks a LOCKED wallet, and door.api is empty then. A real page reads door.api at each call and keeps nothing
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(run)); } catch { /* this visit only */ } };
  const step = () => ORDER[run.at];
  const rec = (id = step()) => (run.steps[id] ??= { saw: [], answers: {}, done: false });
  const name = () => run.wallet?.name ?? 'your wallet';
  const isLace = () => run.wallet?.kind === 'lace';

  // ---- what the page can see ----
  const tick = (text) => { const r = rec(); if (r.saw.includes(text)) return; r.saw.push(text); save(); draw(); };
  const finish = () => { const r = rec(); if (!r.done) { r.done = true; mem.note = null; save(); draw(); } };
  function look() {
    if (run.at >= ORDER.length) return;
    const s = door.state;
    if (s.wallet && s.walletNet && !run.wallet) { run.wallet = { name: s.wallet.name, kind: s.wallet.kind }; save(); draw(); }
    const w = s.wallet?.name ?? name();
    const holds = /^It holds (.+)\.$/.exec(s.sub)?.[1];
    const id = step(); const r = rec();
    if (id === 'connect') {
      if (s.face === 'question') { tick(SAW.on(labelOf(s.walletNet), w)); mem.asked = s.walletNet; }
      if (s.connected) {
        tick(SAW.on(labelOf(s.here), w));
        if (mem.asked === s.here) tick(SAW.asked(labelOf(s.here)));
        if (holds) { tick(SAW.holds(holds)); finish(); }
      } else if (s.face === 'away' && mem.asked) { tick(SAW.stayed); finish(); }
    } else if (id === 'switch') {
      // r.on: where the wallet was last known to be. r.legs: switches seen through to the end. Both outlive a reload.
      const known = NETWORKS[s.walletNet]?.test ? s.walletNet : null;
      if (r.on === undefined && known && s.face !== 'question') { r.on = known; r.legs = 0; save(); }
      if (r.on !== undefined && !r.moving && ((s.face === 'question' && s.switched) || (known && known !== r.on))) {
        r.moving = true; r.hungUp = !s.walletNet; r.on = known ?? s.to; save(); // 1AM hangs up and names nothing: s.to is the door's best guess
        tick(r.legs ? SAW.noticedBack : SAW.noticed);
      }
      if (r.moving && (s.connected || s.face === 'away' || s.face === 'idle')) {
        const back = r.legs > 0;
        r.moving = false; r.legs += 1; if (known) r.on = known; save();
        if (s.connected) { if (r.hungUp) tick(SAW.askedAgain(w)); tick((back ? SAW.movedBack : SAW.moved)(labelOf(s.here))); } else tick(SAW.stayed);
        if (r.legs >= 2) finish(); else draw();
      } else if (!r.moving && known && s.face !== 'question') r.on = known;
    } else if (id === 'lock') {
      if (s.face === 'locked') tick(SAW.lockSeen(w));
      if (r.refused && isLace() && s.connected) { tick(SAW.unlocked); finish(); }
    } else if (id === 'no') {
      if (s.failKind === 'rejected' && s.face === 'failed') { mem.yes = false; tick(SAW.no); finish(); }
      if (!s.walletNet) mem.apart = true;
      else if (mem.apart && s.connected) { mem.apart = false; if (!r.done) { mem.yes = true; draw(); } }
    } else if (id === 'guest') {
      if (s.guest) { tick(SAW.guest); mem.guest ??= Date.now(); if (Date.now() - mem.guest > 2500 && !s.wallet) { tick(SAW.quiet); finish(); } }
    }
    const say = nowText(); if (mem.say !== say) { mem.say = say; draw(); }
  }

  // ---- step 3: ask the wallet for something while it is locked ----
  async function askNote() {
    const r = rec(); const n = { waiting: true }; mem.note = n; draw();
    const mine = () => mem.note === n && step() === 'lock';
    const slow = setTimeout(() => { if (mine()) { n.slow = true; draw(); } }, 3000);
    let kind = 'signed'; let said = '';
    try {
      if (typeof api?.signData !== 'function') kind = 'cant'; else await api.signData(NOTE, { encoding: 'text', keyType: 'unshielded' }); // the answer is thrown away
    } catch (e) { kind = door.explain(e).kind; said = wordsOf(e).replace(/\s+/g, ' ').trim().slice(0, 120); }
    clearTimeout(slow);
    if (!mine()) return;
    n.waiting = false; n.slow = false;
    if (r.refused) { // it said no while it was locked, and is unlocked by now
      if (kind === 'signed' || kind === 'rejected') { tick(SAW.awake(name())); finish(); return; }
      n.say = kind === 'locked' ? 'stillLocked' : 'other';
    } else if (kind === 'locked') {
      r.refused = true; save(); tick(SAW.refused(name())); if (!isLace()) tick(SAW.silent(name()));
    } else n.say = kind === 'rejected' ? 'notLocked' : kind === 'signed' ? null : kind === 'cant' ? 'cant' : 'other';
    if (kind === 'signed') n.signed = true; // the person says whether it was locked: a page can't see that in 1AM
    n.said = said; draw(); look();
  }

  // ---- the words for this step ----
  const doorButton = () => door.el.querySelector('.mn-door-acts .mn-door-btn:enabled .mn-door-label')?.textContent ?? '';
  function facts(more = {}) {
    const s = door.state; const at = s.walletNet ?? null;
    return { w: name(), lace: isLace(), pretend: !!pretend, on: netName(at ?? s.here), to: labelOf(flip(at ?? s.here)), button: doorButton(), back: false, ...BUTTONS[run.wallet?.kind ?? 'other'], ...more };
  }
  /** Which line of NOW is right at this moment, and what goes in it. */
  function now() {
    const s = door.state; const id = step(); const r = rec(); const c = facts();
    const wasOn = mem.now ?? ['start', c];
    if (s.wallet) Object.assign(c, { w: s.wallet.name, lace: s.wallet.kind === 'lace' }, BUTTONS[s.wallet.kind] ?? {});
    if (r.done && id !== 'guest') return wasOn;
    if (id === 'guest') { const stop = s.buttons.find((x) => /^Stop /.test(x)); return !r.done && !s.buttons.includes(WORDS.btnGuest) && stop ? ['letGo', { ...c, button: stop }] : ['guest', c]; }
    if (s.face === 'moving' || s.face === 'quiet') return wasOn; // the door has its own words for these
    if (s.face === 'asking') return [id === 'no' ? 'answerNo' : 'answer', c];
    if (s.face === 'elsewhere') return ['elsewhere', { ...c, on: netName(s.walletNet ?? s.wasOn), button: s.walletNet ? '' : c.button }];
    if (id === 'connect') {
      if ([WORDS.noWallet, WORDS.stillNone].includes(s.sub)) return ['noWallet', c];
      if (s.face === 'question') return ['pick', c];
      if (s.connected) return wasOn;
      return run.wallet || s.face === 'failed' ? ['connect', c] : ['start', c];
    }
    if (id === 'lock') {
      if (mem.note?.waiting) return [r.refused ? 'answerDont' : 'asked', c];
      if (r.refused) return [isLace() ? (s.connected || s.face === 'locked' ? 'unlockWatch' : 'first') : api ? 'unlockAsk' : 'first', c];
      if (s.face === 'question') return ['pick', c];
      if (!api && !s.connected) return ['first', c];
      return [mem.note?.say === 'notLocked' ? 'lockAgain' : 'lock', c];
    }
    if (s.face === 'locked') return ['unlock', c];
    if (id === 'switch') {
      if (s.face === 'question') return [r.moving || s.switched ? 'come' : 'pick', c];
      if (s.connected || s.face === 'away') return ['switch', { ...c, back: r.legs > 0 }];
      return ['first', c];
    }
    if (s.walletNet && !(s.face === 'question' && s.switched)) return [isLace() ? 'takeOff' : 'switchFirst', c]; // it knows this page, so it would not ask
    return ['sayNo', c];
  }
  const nowText = () => { if (run.at >= ORDER.length) return ''; mem.now = now(); return NOW[mem.now[0]](mem.now[1]); };
  /** What only the person can answer: [text, [[label, what it does] …]]. */
  function question() {
    const id = step(); const r = rec(); const w = name(); const n = mem.note;
    const keep = (key) => [[UI.yes, true], [UI.no, false]].map(([t, v]) => [t, () => { r.answers[key] = v; save(); draw(); }]);
    if (id === 'connect' && !pretend && r.done && r.answers.opened === undefined) return [ASK.opened(w), keep('opened')];
    if (id === 'switch' && !pretend && r.done && r.answers.noPress === undefined) return [ASK.noPress(w), keep('noPress')];
    if (id !== 'lock' || r.done) return null;
    if (n?.signed && !r.finding) return [ASK.wasLocked(w), [[UI.yes, () => { r.finding = true; tick(SAW.finding(w)); }], [UI.no, () => { mem.note = { say: 'notLocked' }; draw(); }]]];
    if (n?.slow && !n.say && !r.refused) return [NOTES.slow(facts()), [[UI.password, () => { n.slow = false; r.refused = true; tick(SAW.wantsPassword(w)); }], [UI.signature, () => { n.say = 'signOpen'; draw(); }]]];
    return null;
  }

  // ---- drawing ----
  const mk = (tag, cls, text, kids = []) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; n.append(...kids); return n; };
  const btn = (text, fn, cls = '') => { const b = mk('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
  const icon = () => { const kind = door.state.wallet?.kind ?? run.wallet?.kind; return listWallets(pretend?.midnight ?? window.midnight).find((x) => x.kind === kind)?.icon; };
  let drawnStep = null;
  function draw() {
    if (run.at >= ORDER.length) { drawEnd(); return; }
    const id = step(); const s = STEPS[id]; const r = rec(); const text = nowText(); const key = mem.now[0];
    const had = host.contains(document.activeElement) ? document.activeElement.textContent : null;
    const h = mk('h2', '', s.title); h.tabIndex = -1;
    const box = mk('div', 'step', '', [mk('p', 'count', `${UI.of(run.at + 1, ORDER.length)}${id === 'switch' && !r.done ? `, ${UI.leg((r.legs ?? 0) + 1).toLowerCase()}` : ''}`), h, mk('p', 'life', s.life)]);
    if (!r.done && !r.finding) {
      const line = mk('p', 'now', '', [mk('span', '', text)]);
      const pic = IN_WALLET.includes(key) && icon(); if (pic) { const i = mk('img'); i.alt = ''; i.src = pic; line.prepend(i); }
      box.append(line);
    }
    const c = facts({ said: mem.note?.said });
    const say = r.finding ? 'finding' : mem.yes ? 'saidYes' : id === 'lock' ? mem.note?.say : null;
    if (say && !r.done) { const p = mk('p', r.finding ? 'finding' : 'where', NOTES[say](c)); p.setAttribute('role', 'status'); box.append(p); }
    if (key === 'noWallet') box.append(mk('div', 'go', '', [btn(UI.practice, () => { location.href = '?pretend#tour'; }, 'primary')]));
    else if (!r.done && !r.finding && key !== 'come') box.append(mk('p', 'see', s.see(c)));
    if (id === 'lock' && !r.done && !r.finding && ['lock', 'lockAgain', 'unlockAsk', 'asked', 'answerDont'].includes(key)) {
      const b = btn(UI.sign(name()), askNote, 'primary'); b.disabled = !!mem.note?.waiting; box.append(mk('div', 'go', '', [b]));
    }
    const live = mk('ul', 'saw'); live.setAttribute('aria-live', 'polite');
    for (const t of r.saw) live.append(mk('li', r.finding && t === SAW.finding(name()) ? 'bad' : '', t));
    box.append(live);
    if (!r.done && !r.saw.length && id !== 'lock') box.append(mk('p', 'watching', UI.waiting));
    const q = question();
    if (q) box.append(mk('div', 'ask', '', [mk('p', '', q[0]), ...q[1].map(([t, fn]) => btn(t, fn))]));
    const last = run.at === ORDER.length - 1;
    if (r.finding) box.append(copier());
    box.append(mk('div', 'go', '', [r.done ? btn(last ? UI.finish : UI.next, next, 'primary') : btn(UI.skip, next, 'plain')]));
    host.replaceChildren(box);
    if (drawnStep !== null && drawnStep !== id) h.focus(); else if (had) [...host.querySelectorAll('button')].find((b) => b.textContent === had)?.focus();
    drawnStep = id;
  }
  function next() { rec().done ||= false; run.at += 1; mem = {}; save(); draw(); look(); }

  function text() {
    const lines = ['Wallet door tour', `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC${pretend ? ', pretend wallets' : ''}`];
    const yn = (v) => (v ? 'yes' : 'no');
    for (const one of [...run.before, run]) {
      lines.push('', one.wallet?.name ?? 'No wallet');
      ORDER.forEach((id, i) => {
        const r = one.steps[id];
        lines.push(`${i + 1}. ${STEPS[id].title}: ${r?.done ? 'done' : r?.finding ? 'STOPPED' : 'skipped'}`);
        for (const t of r?.saw ?? []) lines.push(`   - ${t}`);
        if (r?.answers.opened !== undefined) lines.push(`   - ${UI.openedLine(yn(r.answers.opened))}`);
        if (r?.answers.noPress !== undefined) lines.push(`   - ${UI.noPressLine(yn(r.answers.noPress))}`);
      });
    }
    const v = Object.entries(run.versions).filter(([, x]) => x);
    lines.push('', ...v.map(([k, x]) => `${k}: ${x}`), `${UI.browser}: ${navigator.userAgent}`);
    if (run.felt) lines.push('', `Stopped to think: ${run.felt}`);
    return lines.join('\n');
  }
  function copier(...more) {
    const said = mk('p', 'watching'); said.setAttribute('role', 'status');
    const out = mk('textarea', 'out'); out.readOnly = true; out.hidden = true; out.rows = 10; out.setAttribute('aria-label', UI.copy);
    const copy = btn(UI.copy, async () => {
      const t = text(); out.value = t;
      try { await navigator.clipboard.writeText(t); said.textContent = UI.copied; } catch { out.hidden = false; out.select(); said.textContent = UI.byHand; }
    }, 'primary');
    return mk('div', '', '', [mk('div', 'go', '', [copy, ...more]), said, out]);
  }
  function drawEnd() {
    drawnStep = 'end';
    const h = mk('h2', '', UI.done); h.tabIndex = -1;
    const box = mk('div', 'step end', '', [h, mk('p', 'life', UI.doneSub)]);
    const list = mk('ol', 'results');
    for (const id of ORDER) { const r = run.steps[id]; list.append(mk('li', r?.done ? 'ok' : 'skipped', '', [mk('strong', '', STEPS[id].title), mk('span', '', r?.saw.length ? r.saw.join(' ') : UI.skipped)])); }
    box.append(list);
    const all = listWallets(pretend?.midnight ?? window.midnight).map((x) => x.name);
    const names = [...new Set([...run.before.map((b) => b.wallet?.name), run.wallet?.name].filter(Boolean))];
    if (!pretend && names.length) {
      const d = mk('details', 'versions', '', [mk('summary', '', UI.versions), mk('p', '', UI.versionsWhy), mk('p', '', UI.versionsHow)]);
      for (const n of names) { const i = mk('input'); i.value = run.versions[n] ?? ''; i.oninput = () => { run.versions[n] = i.value.slice(0, 40); save(); }; d.append(mk('label', '', UI.versionOf(n), [i])); }
      box.append(d);
    }
    const felt = mk('textarea'); felt.rows = 2; felt.value = run.felt; felt.oninput = () => { run.felt = felt.value.slice(0, 600); save(); };
    box.append(mk('label', 'felt', UI.felt, [felt]));
    const again = (before) => () => { run = fresh(null, before); mem = {}; api = null; save(); door.forget(); draw(); };
    const left = all.find((n) => !names.includes(n));
    if (left && names.length) box.append(mk('p', 'life', UI.stop(left)));
    box.append(copier(...(left && names.length ? [btn(UI.again(left), again([...run.before, { wallet: run.wallet, steps: run.steps }]))] : []), btn(UI.over, again([]), 'plain')));
    host.replaceChildren(box);
    h.focus();
  }

  draw(); look();
  setInterval(look, 250);
  return {
    /** The page passes on what the door told it. */
    saw(what, x = {}) { if (what === 'ready') api = x.api; else if (what === 'gone' && x.reason !== 'locked') api = null; look(); },
    wallet: () => run.wallet, text, get at() { return run.at; }, get run() { return run; },
  };
}
