// The pretend wallets' own windows, drawn on the page so somebody with no wallet can take the tour. Not part of the door.
const NAMES = { '1am': '1AM', lace: 'Lace' };
const WHAT = 'This box is your pretend wallet. A real one lives in the corner of your browser.';
const ASKS = { '1am': { approve: ['Let this page connect?', 'Approve', 'Reject'], sign: ['Sign this note?', 'Approve', 'Reject'] }, lace: { approve: ['Let this page connect?', 'Authorize', 'Cancel'], sign: ['Sign this note?', 'Sign', 'Deny'] } }; // the real windows' own button names
const NETS = ['preview', 'preprod'];
const label = (n) => n[0].toUpperCase() + n.slice(1);

export function show(host, pretend, touring) {
  pretend.auto = false; // a window now waits for the person
  host.hidden = false;
  let tab = null; let was = null; let last = '';
  const mk = (tag, cls, text, kids = []) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; n.append(...kids); return n; };
  const btn = (text, fn, cls = '', on = null) => { const b = mk('button', cls, text); b.type = 'button'; b.onclick = fn; if (on !== null) b.setAttribute('aria-pressed', String(on)); return b; };
  function draw() {
    const asking = Object.keys(NAMES).find((k) => ['approve', 'sign', 'unlock'].includes(pretend.open[k]?.what));
    const now = touring(); if (now && now !== was) { was = now; tab = null; } // follow the wallet the door is talking to
    const kind = asking ?? tab ?? now ?? '1am';
    const s = pretend.state[kind]; const what = pretend.open[kind]?.what ?? null; const n = NAMES[kind];
    const sig = JSON.stringify([kind, what, s.net, s.locked, s.allowed]); if (sig === last) return; last = sig;
    const top = mk('div', 'hand-tabs', '', Object.keys(NAMES).map((k) => btn(`Pretend ${NAMES[k]}`, () => { tab = k; last = ''; draw(); }, '', k === kind)));
    const body = mk('div', 'hand-body');
    if (s.locked) body.append(mk('p', '', `${n} is locked.`), btn('Unlock it', () => pretend.unlock(kind), 'primary'));
    else if (ASKS[kind][what]) { const [ask, yes, no] = ASKS[kind][what]; body.append(mk('p', 'hand-asks', `${n}: ${ask}`), btn(yes, () => pretend.answer(kind, 'yes'), 'primary'), btn(no, () => pretend.answer(kind, 'no'))); }
    else {
      body.append(mk('p', '', `${n} is on`), mk('div', 'hand-row', '', NETS.map((net) => btn(label(net), () => pretend.flip(kind, net), '', s.net === net))), btn('Lock Wallet', () => pretend.lock(kind)));
      if (kind === 'lace' && s.allowed) body.append(btn('Take this page off its list', () => pretend.drop(kind)));
    }
    const news = asking && host.dataset.asking !== 'true';
    host.dataset.asking = String(!!asking);
    host.replaceChildren(mk('p', 'hand-what', WHAT), top, body);
    if (news) host.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); // on a phone it would ask below the screen
  }
  pretend.onChange(draw); setInterval(draw, 400); draw();
}
