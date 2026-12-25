// parts.mjs: a page that refreshes itself is made of parts (cards, tiles, rows), each with its own age. The page as a whole can
// be fresh while one part still shows this morning's numbers. This looks at every part a visitor can see and asks: does it say
// when it is from, and is it still within its own max age? A part that is too old should be gone; one that still shows is a problem.
// One that is gone is a problem too, of another kind: your visitors are spared, but its source has stopped and nobody told you.
//
// Each part carries its own time:  <article data-fresh="part" data-updated="2026-12-25T09:00:00Z" data-max-age="90">
// fresh.js hides such a part once it is too old. Config, on a page: "parts": true, or { "selector", "maxAgeMinutes", "atLeast", "hiddenOld" }.

export const PARTS = { selector: '[data-fresh="part"]', maxAgeMinutes: null, atLeast: 1, hiddenOld: 'problem' };

/** Runs inside the page: every element the selector finds, whether a visitor can see it, and what it says about its age. */
export function probeParts(selector) {
  return [...document.querySelectorAll(selector)].map((el) => {
    const box = el.getBoundingClientRect(), seen = el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true }) : true;
    const head = el.getAttribute('aria-label') || el.querySelector('h1,h2,h3,h4,h5,h6')?.textContent || el.textContent || '';
    return { shown: seen && box.width > 0 && box.height > 0, updated: el.getAttribute('data-updated'), maxAge: el.getAttribute('data-max-age'), name: head.replace(/\s+/g, ' ').trim().slice(0, 40) };
  });
}

/** Pure: what is wrong with the parts a page drew. say: { ago(ms), at(date) }, the report's own words for times. */
export function judgeParts(list, conf, now, say) {
  const c = { ...PARTS, ...(conf === true ? {} : conf) }, problems = [], notes = [];
  const met = new Map(); list = list.map((p) => { const n = (met.get(p.name) ?? 0) + 1; met.set(p.name, n); return { ...p, key: n > 1 ? `${p.name} #${n}` : p.name }; });   // two parts with one name keep their own "since"
  const shown = list.filter((p) => p.shown), hidden = list.length - shown.length, named = (p) => (p.name ? `"${p.name}"` : 'a part with no words');
  const undated = [], noMax = [], maxOf = (p) => (p.maxAge === null || p.maxAge === '' ? c.maxAgeMinutes : Number(p.maxAge));
  const goneOld = list.filter((p) => !p.shown && (now - Date.parse(p.updated ?? '')) / 60000 > (maxOf(p) || Infinity));
  for (const p of shown) {
    const t = Date.parse(p.updated ?? ''), max = maxOf(p);
    if (!Number.isFinite(t)) { undated.push(p); continue; }
    if (!(max > 0)) { noMax.push(p); continue; }
    const min = (now - t) / 60000;
    if (min < -5) problems.push({ kind: 'stale', key: p.key, detail: `the part ${named(p)} has a time in the future (${p.updated}): a clock or time zone is wrong where it is written` });
    else if (min > max + 1) problems.push({ kind: 'stale', key: p.key, detail: `an old part still shows as live: ${named(p)} (from ${say.at(t)}, ${say.ago(now - t)} ago, max ${say.ago(max * 60000)})`, since: new Date(t).toISOString() });
  }
  const told = c.hiddenOld === 'problem' ? goneOld : [];
  for (const p of told) { const t = Date.parse(p.updated); problems.push({ kind: 'stale', key: p.key, detail: `a part is hidden because it is too old: ${named(p)} (from ${say.at(t)}, ${say.ago(now - t)} ago, max ${say.ago(maxOf(p) * 60000)}): has its source stopped?`, since: new Date(t).toISOString() }); }
  if (undated.length) problems.push({ kind: 'stale', detail: `parts on the page don't say when they are from (${undated.length} of ${shown.length}, e.g. ${named(undated[0])}): each needs data-updated` });
  if (noMax.length) problems.push({ kind: 'config', detail: `parts on the page have no max age (${noMax.length} of ${shown.length}, e.g. ${named(noMax[0])}): give each data-max-age, or set parts.maxAgeMinutes` });
  if (shown.length + told.length < c.atLeast) problems.push({ kind: 'stale', detail: `the page shows too few parts (${shown.length}, at least ${c.atLeast} expected; ${list.length ? `${hidden} hidden, ${goneOld.length} of them too old` : `nothing matches ${c.selector}`})` });
  else if (!list.length) notes.push(`no part matches ${c.selector}, so none was checked`);
  if (list.length) notes.push(`${shown.length} part(s) shown${hidden ? `, ${hidden} hidden${goneOld.length ? ` (${goneOld.length} too old)` : ''}` : ''}`);
  return { problems, notes };
}
