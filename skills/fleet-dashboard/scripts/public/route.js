// fleet-dashboard: the Route page (/route, /route?key=…). One panel per agent that has a route: the stops behind it folded away, the
// one it is on, the ones ahead, each with what is left and how long that takes at the agent's own pace.
'use strict';
(() => {
  const { h, fmt, rate, nice, clock, zoneName, setZone, setSkills, swatch, sigil, span, getJSON, $ } = window.fd;
  const KEY = (new URLSearchParams(location.search).get('key') ?? '').toLowerCase(), open = new Set();
  const goal = (s) => (s.level !== undefined ? `${nice(s.skill)} to level ${s.level}` : `${nice(s.skill)} to ${fmt(s.xp)} XP`);
  function stop(s, i, r) {
    const here = i === r.here, at = [s.now.level !== null ? `level ${s.now.level} now` : null, s.now.xp !== null ? `${fmt(s.now.xp)} XP` : 'not read yet'].filter(Boolean).join(', ');
    const left = s.reached ? 'reached' : s.toGo !== null ? `${fmt(s.toGo)} XP to go` : s.level !== undefined && s.now.level !== null ? `${s.level - s.now.level} level${s.level - s.now.level === 1 ? '' : 's'} to go` : null;
    const time = s.reached ? null : s.etaMs !== null ? `${span(s.etaMs)} at ${rate(s.rate)} XP/h` : s.now.xp !== null ? 'no recent pace' : null;
    return h('li', { class: `stop${here ? ' here' : ''}${s.reached ? ' past' : ''}` },
      h('div', { class: 'stop-top' }, swatch(s.skill), h('b', {}, goal(s)), here ? h('span', { class: 'chip on' }, 'next stop') : null, s.working && !s.reached ? h('span', { class: 'chip' }, 'working now') : null),
      s.note ? h('div', { class: 'stop-note' }, s.note) : null,
      s.pct !== null && !s.reached ? window.fdSkills.bar(s.pct, `${s.pct}% of the way`) : null,
      h('div', { class: 'muted stop-sub' }, ...[at, left, time].filter(Boolean).map((t) => h('span', {}, t))));
  }
  function panel(r) {
    const past = [], ahead = []; r.stops.forEach((s, i) => (s.reached ? past : ahead).push(stop(s, i, r)));
    const d = past.length ? h('details', { class: 'fold', ontoggle: (e) => { if (e.target.open) open.add(r.key); else open.delete(r.key); } }, h('summary', {}, `${past.length} stop${past.length === 1 ? '' : 's'} reached`), h('ol', { class: 'stops' }, ...past)) : null;
    if (d) d.open = open.has(r.key);
    return h('section', { class: 'panel', 'aria-label': `${r.name}'s route` },
      h('h2', { class: 'rt-h' }, sigil(r, 26), h('a', { href: `/agent?key=${encodeURIComponent(r.key)}` }, r.name), h('span', { class: 'sec-note muted' }, `${r.done} of ${r.stops.length} reached`)),
      d, ahead.length ? h('ol', { class: 'stops' }, ...ahead) : h('p', {}, 'Every stop is reached.'));
  }
  async function load() {
    try {
      const j = await getJSON('/api/route'), list = j.agents.filter((r) => !KEY || r.key === KEY);
      setZone(j.timeZone); setSkills(j.skills); document.title = `Route · ${j.title}`;
      $('routes').replaceChildren(...(list.length ? list.map(panel) : [h('p', { class: 'muted' }, KEY ? 'This agent has no route yet.' : 'No agent has a route yet.', ' Add "route" to the agent in fleet.json: a list of stops like { "skill": "mining", "level": 20 }.')]));
      $('all').hidden = !KEY || j.agents.length < 2; $('updated').textContent = `as of ${clock(j.now)} ${zoneName()}`;
    } catch (e) { $('updated').textContent = 'route unavailable: ' + e.message; }
  }
  load(); setInterval(() => { if (!document.hidden) load(); }, 30_000);
})();
