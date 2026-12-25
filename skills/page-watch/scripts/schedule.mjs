// schedule.mjs: what `watch.mjs --auto` does now, a full run or only the self-check, from the last report and the time.
// One rule for the daily run and its retry. Kept apart from watch.mjs, so it can be tested without a browser or a network.
//
//   daily (staleAfterHours is 24 or more): one full run a day. The day starts at report.dayStarts in report.timeZone.
//     Today's run is done when latest.md holds a finished full run that started today. So a run you did by hand last night
//     never pushes this morning's run out, and a morning run that failed or never happened is done at the next slot.
//   more often (staleAfterHours under 24): a full run when the last one is ¾ of staleAfterHours old.
//   Both: a run that FAILED, a report that can't be read, and a time in the future never count as done.

const STATUSES = ['all-fresh', 'problems', 'not-running', 'failed'];

/** latest.md's front matter: when the last full run started and how it ended. Anything unreadable gives ranAt null. */
export function readReport(md) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(String(md ?? ''));
  if (!m) return { ranAt: null, status: null };
  const get = (k) => m[1].match(new RegExp(`^${k}: *(\\S+) *$`, 'm'))?.[1] ?? null;
  const status = get('status'), ranAt = Date.parse(get('ran_at') ?? '');
  return { ranAt: STATUSES.includes(status) && Number.isFinite(ranAt) ? ranAt : null, status };
}

/** "05:00" → 300 (minutes after midnight), or null when it isn't a time of day. */
export const minutesOf = (hhmm) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm)); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/** The day a moment belongs to when days start at `dayStarts`: 03:00 is still yesterday's day if days start at 05:00. */
export function dayOf(t, timeZone, dayStarts = '00:00') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  const early = p.hour * 60 + p.minute < (minutesOf(dayStarts) ?? 0);
  return new Date(Date.UTC(p.year, p.month - 1, p.day - (early ? 1 : 0))).toISOString().slice(0, 10);   // plain calendar arithmetic: a clock change can't skip or repeat a day
}

/** { full, why } for a run at `now`. md: latest.md's text, or null when there is none. */
export function autoPlan(now, md, { timeZone = 'UTC', dayStarts = '00:00', staleAfterHours = 26 } = {}) {
  const r = readReport(md);
  if (r.status === 'failed') return { full: true, why: 'the last run FAILED' };
  if (!r.ranAt) return { full: true, why: 'there is no full run on record' };
  if (r.ranAt > now + 60e3) return { full: true, why: "the last run's time is in the future, so it doesn't count" };
  if (staleAfterHours < 24) {
    const every = staleAfterHours * 0.75, h = (now - r.ranAt) / 3600e3;
    return { full: h >= every, why: `the last full run is ${h.toFixed(1)} h old, and one is due every ${+every.toFixed(2)} h` };
  }
  const today = dayOf(now, timeZone, dayStarts), ran = dayOf(r.ranAt, timeZone, dayStarts);
  if (ran === today) return { full: false, why: `today's full run (${today}) is done` };
  return { full: true, why: `no full run yet for ${today} (the day starts at ${dayStarts}, ${timeZone}); the last one was for ${ran}` };
}
