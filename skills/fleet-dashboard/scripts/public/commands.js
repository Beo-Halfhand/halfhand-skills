// fleet-dashboard: the command box on Details. Each button is one request the owner wrote in fleet.json; the page sends only which
// button. Two taps: the first arms it for five seconds, the second sends. The switch starts off and can always be turned off.
'use strict';
window.fdCommands = (() => {
  const { h, put, ago, post } = window.fd;
  let root = null, a = null, reload = () => {}, armed = null, timer = null, note = null;
  const say = (text, bad) => { note = { text, bad }; draw(); };
  const disarm = () => { clearTimeout(timer); armed = null; };
  function tap(id, words, go) {
    if (armed !== id) { disarm(); armed = id; note = null; timer = setTimeout(() => { armed = null; draw(); }, 5_000); return draw(words); }
    disarm(); go();
  }
  async function send(b) {
    try { await post('/api/command', { agent: a.key, button: b.id }); say(`Asked: ${b.label}. ${a.name} answers when it has read it.`); } catch (e) { say(`Not sent: ${e.message}`, true); }
    reload();
  }
  async function flip(on) {
    try { await post('/api/commands-switch', { on }); say(on ? 'Commands are on.' : 'Commands are off.'); } catch (e) { say(`Not changed: ${e.message}`, true); }
    reload();
  }
  function draw() {
    const c = a.commands, focus = document.activeElement?.dataset?.cmd, btn = (id, label, cls, off, go) => h('button', { type: 'button', class: `btn cmd ${armed === id ? 'primary' : cls}`, 'data-cmd': id, disabled: off, onclick: () => tap(id, null, go) }, armed === id ? `Tap again: ${label}` : label);
    const blocked = c.on ? [...new Set(c.buttons.map((b) => b.blocked).filter(Boolean))] : [];
    put(root,
      h('h2', {}, 'Ask it to… ', h('span', { class: 'chip' + (c.on ? ' on' : '') }, c.on ? 'on' : 'off')),
      h('div', { class: 'cmd-row' }, ...(c.on ? c.buttons.map((b) => btn(b.id, b.label, '', !c.allowed || Boolean(b.blocked), () => send(b))) : []),
        c.on ? h('button', { type: 'button', class: 'btn cmd quiet', 'data-cmd': 'off', onclick: () => { disarm(); flip(false); } }, 'Switch off') : btn('on', 'Switch commands on', '', !c.allowed, () => flip(true))),
      !c.allowed ? h('p', { class: 'muted cmd-p' }, 'From here you can only look, or switch it off. The buttons work on the machine itself.') : null,
      c.allowed && blocked.length ? h('p', { class: 'muted cmd-p' }, `${c.buttons.every((b) => b.blocked) ? 'Not now' : 'The grey ones wait'}: ${blocked.join(' · ')}.`) : null,
      h('div', { 'aria-live': 'polite' }, note ? h('p', { class: 'cmd-p ' + (note.bad ? 'ask-err' : 'ask-done') }, note.text) : null),
      c.recent.length ? h('ul', { class: 'cmd-log' }, ...c.recent.map((r) => h('li', {}, h('b', {}, r.label), h('span', { class: 'muted' }, ` · ${ago(r.t)} · `), h('span', { class: r.open ? 'cmd-open' : '' }, r.state), r.why ? h('span', { class: 'muted' }, ` (${r.why})`) : null))) : null,
      h('p', { class: 'muted cmd-p' }, 'A button leaves a request in a file. The agent’s own driver reads it and decides.'));
    if (focus) root.querySelector(`[data-cmd="${focus}"]`)?.focus();
  }
  return { render(el, agent, again) { root = el; reload = again; el.hidden = !agent.commands; if (!agent.commands) return; a = agent; if (armed && armed !== 'on' && !agent.commands.buttons.some((b) => b.id === armed && !b.blocked)) disarm(); draw(); } };
})();
