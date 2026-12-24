// xpguard.mjs: tells work from a change of scale. The graphs add up the rises in each skill's running total. When a game
// rescales its XP (or a counter jumps for any other reason), every total moves at once: that is not work, and counting
// it puts one absurd bar on the page. Whatever is not counted is reported with its reason, so nothing goes missing quietly.
//
// A step is one agent's two neighbouring readings. Each skill is compared with the last value seen for that skill.
//   a JUMP    the skill rose by more than max(maxStep, perMinute × minutes)
//   a FALL    the skill fell by maxStep / 500 or more
//   a GROWTH  a total of 1,000 or more grew by half or more. Alone it is honest work: a young agent does that all the time. It counts
//             only when three quarters of the agent's totals of that size grew by the SAME factor (within 3 %), as a change of scale does
//             and work doesn't: 3 or more of them in a step of at most 30 minutes, or 2, or a longer step, when another agent shows it too.
//             Or, over a gap of more than 30 minutes, two big totals (2 × maxStep or more) by the same factor: there the limit for a
//             jump has grown too fast to help
// What is not counted:
//   rescale  2 or more agents of the same world with a jump or a fall in steps that end together. Every step of that world
//            that overlaps it is left out, small rises too: they were rescaled as well. An agent that picks the new scale up
//            one reading later (15 minutes at most) joins it. One agent with 3 or more such skills at once is a rescale of its own.
//   jump     a lone jump: only that skill, only that step
//   fell     a lone fall (a correction, a counter that started again)
//   back     a rise that brings a fallen total back to where it was or above, in the next reading that moves it: a reading that
//            was wrong for a moment, not work. What is above the old total still counts
// Limits, in fleet.json: "xpGuard": { "maxStep": 500000, "perMinute": 100000 }, for all agents or for one. The defaults are far above
// what an agent earns in Midnight City, and hold only for adapters that share one XP scale (sharedLevels). Any other agent counts what
// it likes (tokens, bytes), so its jumps and growths count as work until fleet.json gives it limits. Pure: no files, no network.
export const GUARD = Object.freeze({ maxStep: 500_000, perMinute: 100_000 });
export const NO_JUMPS = Object.freeze({ ...GUARD, open: true });   // falls only: for an agent nobody gave limits
const LONG_STEP = 30 * 60_000, LAG = 15 * 60_000, GAP_MAX = 6 * 3_600_000, WORLD_AGENTS = 2, AGENT_SKILLS = 3, GROWTH_FROM = 1_000, SAME = 0.03;

const isJump = (a, b, dt, g) => !g.open && b - a > Math.max(g.maxStep, (g.perMinute * dt) / 60_000);
const isFall = (a, b, g) => b < a && a - b >= g.maxStep / 500;
const isGrowth = (a, b, g) => !g.open && a >= GROWTH_FROM && b >= 1.5 * a;
// How many skills of this step look like a change of scale. A single growth over a long gap gives a half: enough to join others, never alone.
function signs(s, g) {
  const dt = s.b - s.a, hard = s.ds.filter(([, a, b]) => isFall(a, b, g) || isJump(a, b, dt, g)).length;
  const grown = s.ds.filter(([, a, b]) => isGrowth(a, b, g)).sort((x, y) => x[2] / x[1] - y[2] / y[1]), had = s.ds.filter(([, a]) => a >= GROWTH_FROM).length;
  const mid = grown.length ? grown[grown.length >> 1][2] / grown[grown.length >> 1][1] : 0, alike = grown.filter(([, a, b]) => Math.abs(b / a / mid - 1) <= SAME), same = alike.length;
  const scaled = same >= 2 && same >= 0.75 * had;
  if (scaled && same >= AGENT_SKILLS && dt <= LONG_STEP) return Math.max(hard, AGENT_SKILLS);
  const big = dt > LONG_STEP ? alike.filter(([, a]) => a >= 2 * g.maxStep).length : 0;
  return big >= 2 ? Math.max(hard, AGENT_SKILLS) : hard || (scaled || big ? 0.5 : 0);
}
const always = (guard) => () => guard;

// One agent's steps, oldest first: { a, b, ds: [[skill, before, after]] }. A skill missing from one reading is not 0 when it
// comes back; it is 0 only the first time it ever appears.
export function* stepsOf(recs, key) {
  let prev = null; const last = new Map();
  for (const r of recs) {
    const xp = r.a?.[key]?.xp; if (!xp) continue;
    const near = prev !== null && r.t - prev <= GAP_MAX, ds = [];
    for (const [k, raw] of Object.entries(xp)) {
      const v = Number(raw); if (!Number.isFinite(v)) continue;
      const l = last.get(k);
      if (near && (!l || r.t - l.t <= GAP_MAX)) ds.push([k, l?.v ?? 0, v]);
      last.set(k, { v, t: r.t });
    }
    if (near) yield { a: prev, b: r.t, ds };
    prev = r.t;
  }
}

// The rescales in these records: [{ a, b, key, world, agents }] (key null = everyone in that world). worldOf says which agents share
// one XP scale: their adapter's name, or the agent alone.
export function rescales(recs, { guard = GUARD, guardOf = always(guard), worldOf = (key) => key } = {}) {
  const keys = new Set(); for (const r of recs) for (const k of Object.keys(r.a ?? {})) keys.add(k);
  const hard = [];
  for (const key of keys) for (const s of stepsOf(recs, key)) {
    const n = signs(s, guardOf(key));
    if (n) hard.push({ key, world: worldOf(key), a: s.a, b: s.b, n });
  }
  const together = new Map(); for (const h of hard) { const id = `${h.b}|${h.world}`; together.set(id, [...(together.get(id) ?? []), h]); }
  const out = [], used = new Set();
  for (const g of together.values()) {
    if (g.length < WORLD_AGENTS) continue;
    out.push({ a: Math.max(...g.map((h) => h.a)), b: g[0].b, key: null, world: g[0].world, agents: g.length }); for (const h of g) used.add(h);
  }
  const wide = out.slice();
  for (const h of hard) {
    if (used.has(h)) continue;
    const w = wide.find((x) => x.world === h.world && h.b > x.a - LAG && h.a < x.b + LAG);
    if (w) w.agents++;
    if (w || h.n >= AGENT_SKILLS) out.push({ a: h.a, b: h.b, key: h.key, world: h.world, agents: 1 });
  }
  return out.sort((x, y) => x.a - y.a);
}
const covers = (w, s, key, world) => (w.key ? w.key === key : w.world === world) && s.a < w.b && w.a < s.b;

// One agent's rises, guarded: { first, pairs: [{ a, b, gains: { skill: xp }, held: [{ kind, skill, xp }] }] }. xp in held is
// negative for a fall. `windows` is what rescales() found in the same records.
export function guarded(recs, key, { guard = GUARD, guardOf = always(guard), worldOf = (k) => k, windows = rescales(recs, { guardOf, worldOf }) } = {}) {
  const g = guardOf(key), world = worldOf(key), fell = new Map(), pairs = [];
  const first = recs.find((r) => r.a?.[key]?.xp)?.t ?? null;
  for (const s of stepsOf(recs, key)) {
    const gains = {}, held = [], inside = windows.some((w) => covers(w, s, key, world));
    if (inside) fell.clear();
    for (const [skill, before, now] of s.ds) {
      const d = now - before; if (!d) continue;
      if (inside) { held.push({ kind: 'rescale', skill, xp: d }); continue; }
      if (d < 0) { { const f = fell.get(skill); fell.set(skill, { was: f && s.b <= f.until ? f.was : before, until: s.b + GAP_MAX }); } held.push({ kind: 'fell', skill, xp: d }); continue; }
      const f = fell.get(skill); let left = d;
      if (f && s.b <= f.until && now >= f.was) { const back = f.was - before; left -= back; held.push({ kind: 'back', skill, xp: back }); }
      fell.delete(skill);
      if (left > 0 && isJump(now - left, now, s.b - s.a, g)) held.push({ kind: 'jump', skill, xp: left });
      else if (left > 0) gains[skill] = left;
    }
    pairs.push({ a: s.a, b: s.b, gains, held });
  }
  return { first, pairs };
}
// The moment this agent's newest rescale ended (-Infinity: none). A pace never mixes XP from before it with XP from after it.
export const scaleSince = (windows, key, world) => windows.reduce((m, w) => ((w.key ? w.key === key : w.world === world) ? Math.max(m, w.b) : m), -Infinity);

export function parseGuard(raw, at = 'xpGuard') {
  const errors = [], out = { ...GUARD };
  if (raw === undefined) return { guard: null, errors };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { guard: out, errors: [`${at} must be an object like { "maxStep": 500000, "perMinute": 100000 }`] };
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in GUARD)) errors.push(`${at}.${String(k).slice(0, 30)} is not a setting (maxStep, perMinute)`);
    else if (!Number.isFinite(v) || v <= 0) errors.push(`${at}.${k} must be a number above 0`);
    else out[k] = v;
  }
  return { guard: out, errors };
}
