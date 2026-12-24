// skills.mjs: the Skills panel's numbers for one agent: total, level, the way to the next level, and the pace. From history only.
//
// Levels come from the readings: { "level": 12, "next": 84000 }, where next is the TOTAL XP at which level 13 starts. A game can change
// its table, so nothing here is built in. Where a level STARTS is known only when some reading has shown the level before it, or when
// fleet.json gives the agent a "levelXp" table; until then the page shows the XP to go and draws no bar.
import { guarded, scaleSince } from './xpguard.mjs';
import { lastGood } from './history.mjs';

const HOUR = 3_600_000;
export const PACE_HOURS = 6, PACE_MIN_HOURS = 1, NOW_MS = 30 * 60_000;

// (skill, level) → the total XP at which that level starts, or null: learned from every reading since the last change of scale.
// Agents on one shared table (sharedLevels) teach each other, for every skill. Any other agent's skills may each have a table of
// their own, so there a skill learns only from itself. A levelXp table in fleet.json is for all of that agent's skills.
export function startsFor(a, recs, opts) {
  if (a.levelXp) return (skill, level) => a.levelXp[level - 1] ?? null;
  const at = new Map(), shared = opts.shared?.(a.key) === true, since = scaleSince(opts.windows, a.key, opts.worldOf(a.key)), id = (skill, level) => (shared ? level : `${skill}|${level}`);
  for (const r of recs) if (r.t >= since) for (const k of opts.mates(a.key)) for (const [skill, [level, next]] of Object.entries(r.a?.[k]?.lv ?? {})) if (Number.isFinite(next)) at.set(id(skill, level + 1), next);
  return (skill, level) => at.get(id(skill, level)) ?? null;
}
// The level a total stands for in a table (index i = the total at which level i + 1 starts).
export const levelIn = (table, xp) => { let l = 1; for (let i = 1; i < table.length && xp >= table[i]; i++) l = i + 1; return l; };

// One skill's own pace over the last hours, on the scale of now: { rate (XP/h) | null, hours, gained, at (last gain) }
export function pace(pairs, skill, now, since = -Infinity) {
  const t0 = Math.max(now - PACE_HOURS * HOUR, since); let covered = 0, gained = 0, at = null;
  for (const p of pairs) {
    if (p.b <= t0) continue;
    const part = (p.b - Math.max(p.a, t0)) / (p.b - p.a); covered += (p.b - p.a) * part;
    const g = p.gains[skill]; if (g) { gained += g * part; at = p.b; }
  }
  const hours = covered / HOUR;
  return { rate: hours >= PACE_MIN_HOURS && gained > 0 ? gained / hours : null, hours, gained: Math.round(gained), at };
}

// → [{ skill, xp, level, start, next, toNext, pct, gained, rate, etaMs, state }], working ones first. state: now | today | quiet
export function skillRows(a, recs, now, opts) {
  const good = lastGood(recs, a.key); if (!good?.xp) return [];
  const { pairs } = guarded(recs, a.key, opts), world = opts.worldOf(a.key), since = scaleSince(opts.windows, a.key, world);
  const starts = startsFor(a, recs, opts);
  const rows = Object.entries(good.xp).map(([skill, xp]) => {
    const [level, told] = good.lv?.[skill] ?? (a.levelXp ? [levelIn(a.levelXp, xp)] : [null]);
    const next = told ?? (level !== null ? starts(skill, level + 1) : null), start = level !== null ? (level === 1 ? 0 : starts(skill, level)) : null;
    const p = pace(pairs, skill, now, since), toNext = next !== null && next > xp ? next - xp : null;
    return { skill, xp, level, start, next, toNext, gained: p.gained, rate: p.rate === null ? null : Number(p.rate.toPrecision(6)),
      pct: toNext !== null && start !== null && start <= xp ? Math.floor((100 * (xp - start)) / (next - start)) : null,
      etaMs: toNext !== null && p.rate ? Math.round((toNext / p.rate) * HOUR) : null,
      state: p.at !== null && now - p.at <= NOW_MS ? 'now' : p.gained > 0 ? 'today' : 'quiet' };
  });
  const rank = { now: 0, today: 1, quiet: 2 };
  return rows.sort((x, y) => rank[x.state] - rank[y.state] || y.gained - x.gained || y.xp - x.xp);
}

export function parseLevelXp(raw, at) {
  if (raw === undefined) return { table: null, errors: [] };
  const ok = Array.isArray(raw) && raw.length >= 2 && raw.length <= 500 && raw[0] === 0 && raw.every((x, i) => Number.isFinite(x) && (i === 0 || x > raw[i - 1]));
  return ok ? { table: raw, errors: [] } : { table: null, errors: [`${at} must be a rising list of totals that starts with 0, like [0, 100, 250, 500]: the XP at which level 1, 2, 3, 4 starts`] };
}
