// fleet-dashboard: the Skills panel on Details. One row per skill: level, the way to the next level, what it gained in the last
// six hours, its pace. Skills with no XP in that time are folded away. The numbers come worked out from the server (lib/skills.mjs).
'use strict';
window.fdSkills = (() => {
  const { h, fmt, rate, compact, nice, swatch, span } = window.fd;
  const bar = (pct, words) => { const i = h('i', {}); i.style.width = `${pct}%`; return h('div', { class: 'bar', role: 'img', 'aria-label': words }, i); };
  function row(r) {
    const lvl = r.level !== null ? h('span', { class: 'lv' }, `level ${r.level}`) : null;
    const bit = (t) => (t ? h('span', {}, t) : null);
    const way = r.toNext !== null ? `${fmt(r.toNext)} XP to level ${r.level + 1}` : null;
    const facts = [way, r.gained ? `+${fmt(r.gained)} in 6 h` : null, r.rate ? `${rate(r.rate)} XP/h` : null, r.etaMs !== null ? `next level in ${span(r.etaMs)} at this pace` : null].filter(Boolean);
    return h('div', { class: 'skl' },
      h('div', { class: 'skl-top' }, swatch(r.skill), h('b', {}, nice(r.skill)), lvl, r.state === 'now' ? h('span', { class: 'chip on' }, 'working now') : null, h('span', { class: 'skl-xp' }, `${fmt(r.xp)} XP`)),
      r.pct !== null ? bar(r.pct, `${r.pct}% of the way to level ${r.level + 1}`) : null,
      facts.length ? h('div', { class: 'skl-sub muted' }, ...facts.map(bit)) : null);
  }
  function render(root, rows) {
    const live = rows.filter((r) => r.state !== 'quiet'), quiet = rows.filter((r) => r.state === 'quiet'), was = root.querySelector('details')?.open;
    const kids = [h('h2', {}, 'Skills')];
    if (!rows.length) kids.push(h('p', { class: 'muted' }, 'No skills read yet.'));
    else if (!live.length) kids.push(h('p', { class: 'muted' }, 'No XP in the last 6 hours.'));
    kids.push(...live.map(row));
    if (quiet.length) { const d = h('details', { class: 'fold' }, h('summary', {}, `${quiet.length} skill${quiet.length === 1 ? '' : 's'} with no XP in the last 6 h`), ...quiet.map(row)); d.open = was ?? !live.length; kids.push(d); }
    root.replaceChildren(...kids);
  }
  return { render, bar, compact };
})();
