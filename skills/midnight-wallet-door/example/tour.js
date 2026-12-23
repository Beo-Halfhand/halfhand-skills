// The tour: three steps, one on screen at a time. It watches the door, starts from whatever network the wallet is on, and ticks off
// what it can see for itself. It asks a wallet for nothing: everything here is what the door does anyway.
import { WORDS } from '../door/door-words.js';
import { NETWORKS, labelOf, listWallets } from '../door/wallet-net.js';
import { BUTTONS, IN_WALLET, NOW, SAW, STEPS, UI } from './tour-words.js';

const ORDER = ['connect', 'switch', 'guest'];
const KEY = 'wallet-door-tour-3';
const flip = (net) => (net === 'preview' ? 'preprod' : 'preview');
const netName = (id) => (NETWORKS[id] ? labelOf(id) : id ? `“${String(id).replace(/[^\w.-]/g, '').slice(0, 30)}”, a network this page doesn’t know` : '');

export function startTour(host, { door, pretend = null }) {
  const kept = (() => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } })();
  const fresh = () => ({ at: 0, wallet: null, steps: {} });
  let run = kept && Number.isInteger(kept.at) ? kept : fresh();
  let mem = {}; // what this step has seen so far; gone after a reload, which only means doing the last press again
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(run)); } catch { /* this visit only */ } };
  const step = () => ORDER[run.at];
  const rec = (id = step()) => (run.steps[id] ??= { saw: [], done: false });
  const name = () => run.wallet?.name ?? 'your wallet';
  const wallets = () => listWallets(pretend?.midnight ?? window.midnight);

  // ---- what the page can see ----
  const tick = (text) => { const r = rec(); if (r.saw.includes(text)) return; r.saw.push(text); save(); draw(); };
  const finish = () => { const r = rec(); if (!r.done) { r.done = true; save(); draw(); } };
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
    } else if (id === 'guest') {
      if (s.guest) { tick(SAW.guest); finish(); }
    }
    const say = nowText(); if (mem.say !== say) { mem.say = say; draw(); }
  }

  // ---- the words for this step ----
  const doorButton = () => door.el.querySelector('.mn-door-acts .mn-door-btn:enabled .mn-door-label')?.textContent ?? '';
  function facts() {
    const s = door.state; const at = s.walletNet ?? null;
    return { w: name(), lace: run.wallet?.kind === 'lace', pretend: !!pretend, on: netName(at ?? s.here), to: labelOf(flip(at ?? s.here)), button: doorButton(), back: false, ...BUTTONS[run.wallet?.kind ?? 'other'] };
  }
  /** Which line of NOW is right at this moment, and what goes in it. */
  function now() {
    const s = door.state; const id = step(); const r = rec(); const c = facts();
    const wasOn = mem.now ?? ['start', c];
    if (s.wallet) Object.assign(c, { w: s.wallet.name, lace: s.wallet.kind === 'lace' }, BUTTONS[s.wallet.kind] ?? {});
    if (r.done && id !== 'guest') return wasOn;
    if (id === 'guest') { const stop = s.buttons.find((x) => /^Stop /.test(x)); return !r.done && !s.buttons.includes(WORDS.btnGuest) && stop ? ['letGo', { ...c, button: stop }] : ['guest', c]; }
    if (!s.wallet && !wallets().length) return [s.guest || [WORDS.noWallet, WORDS.stillNone].includes(s.sub) ? 'noWallet' : 'looking', c];
    if (s.face === 'moving' || s.face === 'quiet') return wasOn; // the door has its own words for these
    if (s.face === 'asking') return ['answer', c];
    if (s.face === 'elsewhere') return ['elsewhere', { ...c, on: netName(s.walletNet ?? s.wasOn), button: s.walletNet ? '' : c.button }];
    if (id === 'connect') {
      if (s.face === 'question') return ['pick', c];
      if (s.connected) return wasOn;
      return run.wallet || s.face === 'failed' ? ['connect', c] : ['start', c];
    }
    if (s.face === 'locked') return ['unlock', c];
    if (s.face === 'question') return [r.moving || s.switched ? 'come' : 'pick', c];
    if (s.connected || s.face === 'away') return ['switch', { ...c, back: r.legs > 0 }];
    return ['first', c];
  }
  const nowText = () => { if (run.at >= ORDER.length) return ''; mem.now = now(); return NOW[mem.now[0]](mem.now[1]); };

  // ---- drawing ----
  const mk = (tag, cls, text, kids = []) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; n.append(...kids); return n; };
  const btn = (text, fn, cls = '') => { const b = mk('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
  const icon = () => { const kind = door.state.wallet?.kind ?? run.wallet?.kind; return wallets().find((x) => x.kind === kind)?.icon; };
  let drawnStep = null;
  function draw() {
    if (run.at >= ORDER.length) { drawEnd(); return; }
    const id = step(); const s = STEPS[id]; const r = rec(); const text = nowText(); const key = mem.now[0];
    const had = host.contains(document.activeElement) ? document.activeElement.textContent : null;
    const h = mk('h2', '', s.title); h.tabIndex = -1;
    const box = mk('div', 'step', '', [mk('p', 'count', `${UI.of(run.at + 1, ORDER.length)}${id === 'switch' && !r.done ? `, ${UI.leg((r.legs ?? 0) + 1).toLowerCase()}` : ''}`), h, mk('p', 'life', s.life)]);
    if (!r.done) {
      const line = mk('p', 'now', '', [mk('span', '', text)]);
      const pic = IN_WALLET.includes(key) && icon(); if (pic) { const i = mk('img'); i.alt = ''; i.src = pic; line.prepend(i); }
      box.append(line);
      if (key === 'noWallet') box.append(mk('div', 'go', '', [btn(UI.practice, () => { location.href = '?pretend#tour'; }, 'primary')]));
      else if (key !== 'come') box.append(mk('p', 'see', s.see));
    }
    const live = mk('ul', 'saw'); live.setAttribute('aria-live', 'polite');
    for (const t of r.saw) live.append(mk('li', '', t));
    box.append(live);
    box.append(mk('div', 'go', '', [r.done ? btn(run.at === ORDER.length - 1 ? UI.finish : UI.next, next, 'primary') : btn(UI.skip, next, 'plain')]));
    host.replaceChildren(box);
    if (drawnStep !== null && drawnStep !== id) h.focus(); else if (had) [...host.querySelectorAll('button')].find((b) => b.textContent === had)?.focus();
    drawnStep = id;
  }
  function next() { rec(); run.at += 1; mem = {}; save(); draw(); look(); }
  function drawEnd() {
    drawnStep = 'end';
    const h = mk('h2', '', UI.done); h.tabIndex = -1;
    const list = mk('ol', 'results');
    for (const id of ORDER) { const r = run.steps[id]; list.append(mk('li', r?.done ? 'ok' : 'skipped', '', [mk('strong', '', STEPS[id].title), mk('span', '', r?.saw.length ? r.saw.join(' ') : UI.skipped)])); }
    const get = mk('a', '', UI.name); get.href = UI.link;
    host.replaceChildren(mk('div', 'step end', '', [h, list, mk('p', 'get', UI.get, [get, '.']), mk('div', 'go', '', [btn(UI.over, () => { run = fresh(); mem = {}; save(); door.forget(); draw(); })])]));
    h.focus();
  }

  draw(); look();
  setInterval(look, 250);
  return { look, wallet: () => run.wallet };
}
