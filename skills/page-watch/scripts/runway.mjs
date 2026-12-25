// runway.mjs: content made ahead, one file or page per day (a daily puzzle, a menu, a reading, a horoscope). Is today's there,
// and for how many days is there more? It warns while there is still time to make the next batch, not on the day it runs out.
//
// Config: "runways": [{ "name", "url": "https://…/daily-{date}.json", "timeZone": "UTC", "warnDays": 14, "failDays": 3, "missing": [404, 410], "fix" }]
// {date} is YYYY-MM-DD; {yyyy}, {mm} and {dd} are there for addresses such as /2026/12/25/. It only asks for the files, it never reads them.
// Problems: today's is missing · failDays or fewer days left (today counts) · an answer that is neither "there" nor "missing" ·
//   a server that says "there" to any date (then a missing day can't be seen, so nothing was checked). It is
//   asked for a day in 1970 and one ten years from now: some pages say "coming soon" to every later date.
// Notes: warnDays or fewer left · otherwise, how far it is made.
// What changes from day to day stands in (…), so the "since" time of a problem stays put (watch.mjs, keyOf).
import { dayOf } from './schedule.mjs';

export const NEVER = '1970-01-01';   // a day nobody made content for: the server has to say it isn't there
export const urlFor = (url, day) => { const [y, m, d] = day.split('-'); return url.replaceAll('{date}', day).replaceAll('{yyyy}', y).replaceAll('{mm}', m).replaceAll('{dd}', d); };
export const hasDate = (url) => typeof url === 'string' && (url.includes('{date}') || ['{yyyy}', '{mm}', '{dd}'].every((x) => url.includes(x)));
const plus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const LOOK_BACK = 45, FAR = 3653;   // ten years from now: nobody has made that one either

/** HTTP status of one address, 0 when unreachable. HEAD first; GET when the server may not do HEAD. */
async function statusOf(url, fetchFn, ua) {
  const go = async (method) => { const r = await fetchFn(url, { method, redirect: 'follow', headers: { 'user-agent': ua }, signal: AbortSignal.timeout(15000) }); try { await r.body?.cancel?.(); } catch { /* nothing to drop */ } return r.status; };
  try { const s = await go('HEAD'); return [400, 403, 404, 405, 501].includes(s) ? await go('GET') : s; } catch { return 0; }
}

export async function checkRunway(rw, { now = Date.now(), fetchFn = fetch, ua = 'page-watch', concurrency = 6 } = {}) {
  const warn = rw.warnDays ?? 14, fail = rw.failDays ?? 3, gone = rw.missing ?? [404, 410], today = dayOf(now, rw.timeZone ?? 'UTC');
  const r = { url: urlFor(rw.url, today), key: rw.url, name: rw.name, problems: [], notes: [], links: [], runway: true, data: 'not checked' };
  const fix = rw.fix ? `. To fix: ${rw.fix}` : '', P = (detail) => r.problems.push({ kind: 'runway', detail });
  const ask = async (days) => { const out = []; let i = 0; await Promise.all(Array.from({ length: concurrency }, async () => { while (i < days.length) { const k = i++; out[k] = await statusOf(urlFor(rw.url, days[k]), fetchFn, ua); } })); return out; };
  const there = (s) => s >= 200 && s < 300;

  const days = Array.from({ length: warn + 1 }, (_, k) => plus(today, k)), far = plus(today, FAR), probes = [NEVER, far, ...days];
  const got = await ask(probes), odd = (s) => !there(s) && !gone.includes(s);
  const again = probes.map((_, k) => k).filter((k) => odd(got[k]));   // one bad answer can be chance: those are asked once more
  if (again.length) (await ask(again.map((k) => probes[k]))).forEach((s, i) => { got[again[i]] = s; });
  const [never, later, ...ahead] = got;
  r.http = ahead[0];
  for (const [s, d] of [[never, NEVER], [later, far]]) if (there(s)) { P(`the server says "there" for any date (HTTP ${s} for a day nobody made: ${d}), so a missing day can't be seen and the runway was not checked. Make it answer 404 for a day that isn't made`); return r; }
  const unclear = got.map((s, k) => [s, probes[k]]).filter(([s]) => odd(s)), firstOdd = ahead.findIndex(odd);
  const asked = (s) => (s ? `HTTP ${s}` : 'unreachable');

  const first = ahead.findIndex((s) => !there(s)), left = first === -1 ? ahead.length : first;   // days made in a row, today first
  // An unclear answer hides only what lies behind it: what is known up to there is still said.
  const blind = odd(never) || odd(later) || firstOdd === 0, cut = !blind && firstOdd !== -1 && firstOdd === first;
  if (unclear.length) P(`${blind ? 'the runway was not checked' : cut ? `the runway was checked only in part (through ${days[left - 1]}: ${left} day${left === 1 ? '' : 's'} made, today included)` : 'one or more days were not checked'}: the server's answer is neither "there" nor "missing" (${unclear.length} of ${probes.length} days, e.g. ${unclear[0][1]}: ${asked(unclear[0][0])})`);
  if (cut) r.data = `at least ${left} day${left === 1 ? '' : 's'} left`;
  if (blind || cut) return r;
  const next = first === -1 ? -1 : ahead.findIndex((s, k) => k > first && there(s)), gap = next === -1 ? '' : `; made again from ${days[next]}`;
  if (!left) {
    const back = Array.from({ length: LOOK_BACK }, (_, k) => plus(today, -k - 1)), was = (await ask(back)).findIndex(there);
    r.data = "today's is missing";
    P(`today's is missing (${today}: HTTP ${ahead[0]}; ${was === -1 ? `none in the ${LOOK_BACK} days before` : `the last one is ${back[was]}`}${gap})${fix}`);
    return r;
  }
  r.data = first === -1 ? `${left} or more days left` : `${left} day${left === 1 ? '' : 's'} left`;
  if (first === -1) r.notes.push(`made through ${days.at(-1)} at least (${left} days, today included)`);
  else if (left <= fail) P(`running out (${left} day${left === 1 ? '' : 's'} left, today included: the last one is ${days[left - 1]}${gap})${fix}`);
  else r.notes.push(`runs out after ${days[left - 1]} (${left} days left, today included${gap}); it counts as a problem at ${fail}${fix}`);
  return r;
}
