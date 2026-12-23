// The tour: five steps, one on screen at a time. It watches the door and ticks off what it can see for itself. It asks the person
// only about what a page can't see (whether a wallet's window opened).
import { WORDS } from '../door/door-words.js';
import { labelOf } from '../door/wallet-net.js';
import { ANSWER, ASK, FIRST, LET_GO, NO_WALLET, PRACTICE, SAID_YES, SAW, STEPS, UI } from './tour-words.js';

const ORDER = ['connect', 'switch', 'lock', 'no', 'guest'];
const KEY = 'wallet-door-tour';
const other = (net) => labelOf(net === 'preview' ? 'preprod' : 'preview');

export function startTour(host, { door, pretend = null }) {
  const kept = (() => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } })();
  const fresh = (wallet = null, before = []) => ({ at: 0, wallet, before, steps: {}, felt: '', versions: {} });
  let run = kept && Number.isInteger(kept.at) ? kept : fresh();
  let mem = {}; // what this step has seen so far; gone after a reload, which only means doing the step again
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(run)); } catch { /* this visit only */ } };
  const step = () => ORDER[run.at];
  const rec = (id = step()) => (run.steps[id] ??= { saw: [], answers: {}, done: false });
  const name = () => run.wallet?.name ?? 'your wallet';
  const isLace = () => run.wallet?.kind === 'lace';

  // ---- what the page can see ----
  const tick = (text) => { const r = rec(); if (r.saw.includes(text)) return; r.saw.push(text); save(); draw(); };
  const finish = () => { const r = rec(); if (!r.done) { r.done = true; save(); draw(); } };
  function look() {
    if (run.at >= ORDER.length) return;
    const s = door.state;
    if (s.wallet && s.walletNet && !run.wallet) { run.wallet = { name: s.wallet.name, kind: s.wallet.kind }; save(); draw(); }
    const w = s.wallet?.name ?? name();
    const holds = /^It holds (.+)\.$/.exec(s.sub)?.[1];
    const id = step();
    if (id === 'connect') {
      if (s.face === 'question') { tick(SAW.yes(w)); tick(SAW.read(w, labelOf(s.walletNet))); mem.asked = s.walletNet; }
      if (s.connected) {
        tick(SAW.yes(w)); tick(SAW.read(w, labelOf(s.here)));
        if (mem.asked === s.here) tick(SAW.asked(labelOf(s.here)));
        if (holds) { tick(SAW.holds(holds)); finish(); }
      } else if (s.face === 'away' && mem.asked) { tick(SAW.stayed); finish(); }
    } else if (id === 'switch') {
      if (s.connected || s.face === 'away') mem.ready = true; // a question straight after connecting is not a switch
      if (s.face === 'question' && mem.ready) { tick(SAW.noticed); mem.noticed = true; }
      if (mem.noticed && s.connected) { tick(SAW.moved(labelOf(s.here))); finish(); }
      if (mem.noticed && s.face === 'away') { tick(SAW.stayed); finish(); }
      if (mem.noticed && s.face === 'idle') { tick(SAW.stayedApart(w)); finish(); }
    } else if (id === 'lock') {
      if (s.face === 'locked') { mem.locked = true; tick(SAW.locked(w)); }
      if (mem.locked && s.connected) { tick(SAW.unlocked); finish(); }
      const ask = s.connected && !isLace() && !mem.locked && !rec().done; // 1AM can't be seen locking: the person has to say
      if (!!mem.ask !== ask) { mem.ask = ask; draw(); }
    } else if (id === 'no') {
      if (s.failKind === 'rejected' && s.face === 'failed') { mem.yes = false; tick(SAW.no); finish(); }
      if (s.face === 'asking') mem.asked = true;
      else if (mem.asked) { mem.asked = false; if (s.connected && !rec().done) { mem.yes = true; mem.goal = null; draw(); } }
    } else if (id === 'guest') {
      if (s.guest) { tick(SAW.guest); mem.guest ??= Date.now(); if (Date.now() - mem.guest > 2500 && !s.wallet) { tick(SAW.quiet); finish(); } }
    }
    const say = nowText(); if (mem.say !== say) { mem.say = say; draw(); }
  }

  // ---- the words for this step ----
  /** The network to switch to: the one the wallet is not on, settled once it is connected. */
  function goal() {
    const s = door.state; const to = mem.goal ?? other(s.walletNet ?? s.here);
    if (s.connected || s.face === 'away') mem.goal = to;
    return to;
  }
  function nowText() {
    const s = STEPS[step()];
    if (!s) return '';
    const { face, sub, buttons } = door.state; const id = step();
    if (id === 'connect' && [WORDS.noWallet, WORDS.stillNone].includes(sub)) return NO_WALLET;
    if (['switch', 'lock'].includes(id) && face === 'asking') return ANSWER(name());
    if (id === 'guest' && !rec().done && !buttons.includes(WORDS.btnGuest)) { const b = buttons.find((x) => /^Stop /.test(x)); if (b) return LET_GO(b); }
    if (face !== 'asking' && face !== 'moving') mem.on = ['connected', 'away', 'question'].includes(face);
    const ready = door.state.connected || (step() === 'switch' && ['away', 'question'].includes(door.state.face));
    if (['switch', 'lock'].includes(step()) && !ready && !rec().saw.length && door.state.face !== 'locked') {
      const b = door.el.querySelector('.mn-door-acts .mn-door-btn:enabled .mn-door-label')?.textContent;
      if (b) return FIRST(b);
    }
    return typeof s.now === 'function' ? s.now(id === 'connect' ? run.wallet?.name : name(), goal(), isLace(), mem.on) : s.now;
  }
  const seeText = () => { const s = STEPS[step()]; return typeof s.see !== 'function' ? s.see : step() === 'switch' ? s.see(goal()) : s.see(name(), isLace()); };
  function question() {
    const id = step(); const r = rec(); const w = name();
    if (id === 'connect' && !pretend && r.done && r.answers.opened === undefined) return { key: 'opened', text: ASK.opened(w) };
    if (id === 'switch' && !pretend && mem.noticed && r.answers.byItself === undefined) return { key: 'byItself', text: ASK.byItself(w) };
    if (id === 'lock' && mem.ask && !r.done) return { key: 'isLocked', text: ASK.isLocked(w), only: true };
    return null;
  }

  // ---- drawing ----
  const mk = (tag, cls, text, kids = []) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; n.append(...kids); return n; };
  const btn = (text, fn, cls = '') => { const b = mk('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
  let drawnStep = null;
  function draw() {
    if (run.at >= ORDER.length) { drawEnd(); return; }
    const id = step(); const s = STEPS[id]; const r = rec();
    const had = host.contains(document.activeElement) ? document.activeElement.textContent : null;
    const h = mk('h2', '', s.title); h.tabIndex = -1;
    const box = mk('div', 'step', '', [
      mk('p', 'count', UI.of(run.at + 1, ORDER.length)), h,
      mk('p', 'life', s.life),
      mk('p', 'now', nowText()),
    ]);
    const where = pretend && !r.done && (typeof PRACTICE[id] === 'function' ? PRACTICE[id](isLace()) : PRACTICE[id]);
    if (where) box.append(mk('p', 'where', where));
    if (nowText() === NO_WALLET) box.append(mk('div', 'go', '', [btn(UI.practice, () => { location.href = '?pretend#tour'; }, 'primary')]));
    else box.append(mk('p', 'see', seeText()));
    if (mem.yes && !r.done) box.append(mk('p', 'where', SAID_YES(name(), isLace())));
    const live = mk('ul', 'saw'); live.setAttribute('aria-live', 'polite');
    for (const t of r.saw) live.append(mk('li', '', t));
    box.append(live);
    if (!r.done && !r.saw.length) box.append(mk('p', 'watching', UI.waiting));
    const q = question();
    if (q) box.append(mk('div', 'ask', '', [mk('p', '', q.text), btn(UI.yes, () => answer(q.key, true)), ...(q.only ? [] : [btn(UI.no, () => answer(q.key, false))])]));
    const last = run.at === ORDER.length - 1;
    box.append(mk('div', 'go', '', [r.done ? btn(last ? UI.finish : UI.next, next, 'primary') : btn(UI.skip, next, 'plain')]));
    host.replaceChildren(box);
    if (drawnStep !== null && drawnStep !== id) h.focus(); else if (had) [...host.querySelectorAll('button')].find((b) => b.textContent === had)?.focus();
    drawnStep = id;
  }
  function answer(key, yes) {
    const r = rec();
    if (key === 'isLocked') { r.answers.isLocked = true; tick(SAW.silent(name())); finish(); return; }
    r.answers[key] = yes; save(); draw();
  }
  function next() { rec().done ||= false; run.at += 1; mem = {}; save(); draw(); look(); }

  function text() {
    const lines = ['Wallet door tour', `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC${pretend ? ', pretend wallets' : ''}`];
    for (const one of [...run.before, run]) {
      lines.push('', one.wallet?.name ?? 'No wallet');
      ORDER.forEach((id, i) => {
        const r = one.steps[id];
        lines.push(`${i + 1}. ${STEPS[id].title}: ${r?.done ? 'done' : 'skipped'}`);
        for (const t of r?.saw ?? []) lines.push(`   - ${t}`);
        if (r?.answers.opened !== undefined) lines.push(`   - Window opened when connecting: ${r.answers.opened ? 'yes' : 'no'}`);
        if (r?.answers.byItself !== undefined) lines.push(`   - Window opened by itself: ${r.answers.byItself ? 'YES' : 'no'}`);
      });
    }
    const v = Object.entries(run.versions).filter(([, x]) => x);
    lines.push('', ...v.map(([k, x]) => `${k}: ${x}`), `${UI.browser}: ${navigator.userAgent}`);
    if (run.felt) lines.push('', `Stopped to think: ${run.felt}`);
    return lines.join('\n');
  }
  function drawEnd() {
    drawnStep = 'end';
    const h = mk('h2', '', UI.done); h.tabIndex = -1;
    const box = mk('div', 'step end', '', [h, mk('p', 'life', UI.doneSub)]);
    const list = mk('ol', 'results');
    for (const id of ORDER) { const r = run.steps[id]; list.append(mk('li', r?.done ? 'ok' : 'skipped', '', [mk('strong', '', STEPS[id].title), mk('span', '', r?.saw.length ? r.saw.join(' ') : UI.skipped)])); }
    box.append(list);
    const all = Object.values((pretend?.midnight ?? window.midnight) ?? {}).map((x) => String(x?.name ?? '')).filter(Boolean).map((n) => (n === n.toLowerCase() ? n[0].toUpperCase() + n.slice(1) : n));
    const names = [...new Set([...run.before.map((b) => b.wallet?.name), run.wallet?.name].filter(Boolean))];
    if (!pretend && names.length) {
      const d = mk('details', 'versions', '', [mk('summary', '', UI.versions), mk('p', '', UI.versionsWhy), mk('p', '', UI.versionsHow)]);
      for (const n of names) { const i = mk('input'); i.value = run.versions[n] ?? ''; i.oninput = () => { run.versions[n] = i.value.slice(0, 40); save(); }; d.append(mk('label', '', UI.versionOf(n), [i])); }
      box.append(d);
    }
    const felt = mk('textarea'); felt.rows = 2; felt.value = run.felt; felt.oninput = () => { run.felt = felt.value.slice(0, 600); save(); };
    box.append(mk('label', 'felt', UI.felt, [felt]));
    const said = mk('p', 'watching'); said.setAttribute('role', 'status');
    const out = mk('textarea', 'out'); out.readOnly = true; out.hidden = true; out.rows = 10; out.setAttribute('aria-label', UI.copy);
    const go = mk('div', 'go', '', [btn(UI.copy, async () => {
      const t = text(); out.value = t;
      try { await navigator.clipboard.writeText(t); said.textContent = UI.copied; } catch { out.hidden = false; out.select(); said.textContent = UI.byHand; }
    }, 'primary')]);
    const left = all.find((n) => !names.includes(n));
    if (left && names.length) box.append(mk('p', 'life', UI.stop(left)));
    if (left && names.length) go.append(btn(UI.again(left), () => { run = fresh(null, [...run.before, { wallet: run.wallet, steps: run.steps }]); mem = {}; save(); door.forget(); draw(); }));
    go.append(btn(UI.over, () => { run = fresh(); mem = {}; save(); door.forget(); draw(); }, 'plain'));
    box.append(go, said, out);
    host.replaceChildren(box);
    h.focus();
  }

  draw(); look();
  setInterval(look, 250);
  return { saw: () => look(), wallet: () => run.wallet, text, get at() { return run.at; }, get run() { return run; } };
}
