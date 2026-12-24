// fleet-dashboard: the Tab Board (/tabs). Every terminal tab in one of four states, the ones waiting on you first. Look only: there is
// nothing here to type into a tab.
'use strict';
(() => {
  const { h, ago, clock, zoneName, setZone, getJSON, $ } = window.fd;
  const NAMES = { waiting: 'Waiting on you', ready: 'Ready when you are', running: 'Running', idle: 'Idle' };
  function card(t) {
    return h('li', { class: `tab ${t.state}${t.old ? ' old' : ''}` }, h('div', { class: 'tab-top' }, h('b', {}, t.name), h('span', { class: 'tab-when muted' }, t.changedAt ? ago(t.changedAt) : '')),
      t.text ? h('div', { class: 'tab-text' }, t.text) : null, h('div', { class: 'muted tab-why' }, t.why));
  }
  async function load() {
    try {
      const j = await getJSON('/api/tabs'); setZone(j.timeZone); document.title = `Tabs · ${j.title}`;
      const count = (s) => j.tabs.filter((t) => t.state === s).length;
      $('counts').replaceChildren(...Object.keys(NAMES).map((s) => h('span', { class: `tab-n ${s}` }, h('b', {}, String(count(s))), ` ${NAMES[s].toLowerCase()}`)));
      $('counts').hidden = !j.tabs.length;
      if (j.error) $('board').replaceChildren(h('p', { class: 'panel ask-err' }, `The tabs can't be read: ${j.error}`));
      else if (!j.tabs.length) $('board').replaceChildren(h('p', { class: 'panel muted' }, `${j.note ? j.note[0].toUpperCase() + j.note.slice(1) : 'No tabs are open'}.`));
      else $('board').replaceChildren(...Object.entries(NAMES).flatMap(([s, name]) => (count(s) ? [h('section', { 'aria-label': name }, h('h2', { class: 'sec' }, name, h('span', { class: 'muted' }, `· ${count(s)}`)), h('ul', { class: 'tab-list' }, ...j.tabs.filter((t) => t.state === s).map(card)))] : [])));
      $('updated').textContent = `as of ${clock(j.now)} ${zoneName()}`;
    } catch (e) { $('updated').textContent = e.message === 'HTTP 404' ? 'the Tab Board is off: add "tabs" to fleet.json' : 'tabs unavailable: ' + e.message; }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  load(); setInterval(() => { if (!document.hidden) load(); }, 10_000);
})();
