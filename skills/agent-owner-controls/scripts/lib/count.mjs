// count.mjs: the spend count. It stays right when several programs change it at the same moment, and when one of them
// is killed or put to sleep halfway.
//
//   spent/<n>.json   the whole count, one new file for each change. The highest number is the count now
//   spent.json       a copy of the newest one, easy to read for people and other programs
//
// The lock is the next number. To change the count, a program reads number n, writes its new count to a file of its
// own, and gives that file the name n+1. The system lets one program do that; the others get "already there", read the
// new count, and decide again. So nobody ever holds a lock: a killed program leaves none behind, and there is none to
// take from a program that is only slow.
//
// Spends are kept per date, and nothing is set back to 0. Today = everything dated today or later. So a clock that
// jumps, or a time zone nobody can read for a moment, can make the count too high for a while, never empty it.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const KEEP = 30;        // old numbers that stay. They also stop a program that slept from using an old number again
const OPEN_MAX = 500;          // spends with no answer yet that keep their id. Older ones stay counted
const DATES_MAX = 100;         // dates that stay in the file
const DATE = /^\d{4}-\d\d-\d\d$/;
const NUMBER = /^[1-9]\d{0,14}\.json$/, LAST = 999_999_999_999_999;

/** The count can't be read or saved. Whoever gets this must not spend. */
export class CountError extends Error {}

const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw new CountError(`${path.basename(file)} can't be read (${e.code})`); } };
const isAmount = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const plus = (a, b) => Math.min(Number.MAX_VALUE, a + b);

function parse(text, name) {
  let s;
  try { s = JSON.parse(text); } catch { s = null; }
  const key = (x) => x === undefined || (typeof x === 'string' && DATE.test(x));
  const days = (d) => d === undefined || (d && typeof d === 'object' && !Array.isArray(d) && Object.entries(d).every(([k, v]) => DATE.test(k) && isAmount(v)));
  if (!s || typeof s !== 'object' || !isAmount(s.day) || !isAmount(s.week) || !key(s.dayKey) || !key(s.weekKey) || !days(s.days)
    || !(s.open === undefined || (Array.isArray(s.open) && s.open.every((h) => typeof h?.id === 'string' && isAmount(h.amount))))) {
    throw new CountError(`the count in ${name} is broken, so nobody knows what is spent`);
  }
  return s;
}

// Our own mark on a count, to tell our copy from one that another program changed.
const mark = (s) => createHash('sha256').update(JSON.stringify({ ...s, own: undefined })).digest('hex').slice(0, 16);

const from = (s, key) => Object.entries(s.days).reduce((a, [k, v]) => (key === undefined || k >= key ? plus(a, v) : a), 0);

/** The latest date that something is counted on, or ''. */
export const latest = (s) => Object.entries(s.days ?? {}).reduce((a, [k, v]) => (v > 0 && k > a ? k : a), '');

// The totals of today and this week, from the dates.
function total(s, { day, week }) {
  s.dayKey = day; s.weekKey = week; s.day = from(s, day); s.week = from(s, week);
  return s;
}

/** Count an amount. On today, or on the latest date there is: a clock that is behind for a moment hides nothing. */
export function add(s, amount) {
  const last = latest(s), day = last > s.dayKey ? last : s.dayKey;
  s.days[day] = plus(s.days[day] ?? 0, amount);
  for (const k of Object.keys(s.days).sort().slice(0, -DATES_MAX)) delete s.days[k];
  total(s, { day: s.dayKey, week: s.weekKey });
  return day;
}

/** Take an amount off the date it was counted on. */
export function takeOff(s, day, amount) {
  if (s.days[day] === undefined) return;
  s.days[day] = Math.max(0, s.days[day] - amount);
  if (!s.days[day]) delete s.days[day];
  total(s, { day: s.dayKey, week: s.weekKey });
}

// The version before this one kept only two totals, in spent.json.
function datesOf(o, today) {
  const day = o.dayKey ?? today, week = o.weekKey ?? day, days = {};
  if (o.day) days[day] = o.day;
  const rest = o.week - (day >= week ? o.day : 0);
  if (rest > 0) days[week] = plus(days[week] ?? 0, rest);
  return days;
}

// spent.json was changed by a program that does not know the numbers (an older version of this file). It read our copy
// number o.n, and added to it. What it added counts too, once.
function merge(s, o, base) {
  const same = (a, k) => a && a[k] === o[k];
  let more;
  if (base) {
    const day = o.day - (same(base, 'dayKey') ? base.day : 0), week = o.week - (same(base, 'weekKey') ? base.week : 0), had = s.other?.[o.n];
    more = Math.max(day - (same(had, 'dayKey') ? had.day : 0), week - (same(had, 'weekKey') ? had.week : 0));
    if (more > 0) s.other = { ...s.other, [o.n]: { dayKey: o.dayKey, day, weekKey: o.weekKey, week } };
  } else more = Math.max(o.day - from(s, o.dayKey), o.week - from(s, o.weekKey));     // nobody knows what it read: the higher total wins
  if (more > 0) { const day = o.dayKey ?? (latest(s) || o.weekKey); if (day) s.days[day] = plus(s.days[day] ?? 0, more); }
  if (o.frozen && !base?.frozen) s.frozen ??= o.frozen;
}

export function openCount(dir, { waitMs = 5000 } = {}) {
  const box = path.join(dir, 'spent'), copy = path.join(dir, 'spent.json');
  const file = (n) => path.join(box, `${n}.json`);
  const list = () => { try { return fs.readdirSync(box); } catch (e) { if (e.code === 'ENOENT') return []; throw new CountError(`the folder spent can't be read (${e.code})`); } };
  const numbers = () => list().filter((f) => NUMBER.test(f)).map((f) => parseInt(f, 10));
  const top = () => numbers().reduce((a, n) => Math.max(a, n), 0);
  const drop = (f) => { try { fs.rmSync(f, { force: true }); } catch { /* tidy() tries again */ } };

  /** The count now: { n, s, seen }. keys(s) = { day, week } in the owner's time zone. seen = spent.json as it was. */
  function load(keys) {
    let n, text;
    for (let turn = 0; ; turn++) {                                                      // cleaned up while we looked: look again
      n = top(); text = n ? read(file(n)) : null;
      if (!n || text !== null) break;
      if (turn >= 200) throw new CountError(`spent/${n}.json is listed, but it can't be read`);
      if (turn > 20) nap(1);
    }
    const c = read(copy);
    let s, o = null;
    try { o = c === null ? null : parse(c, 'spent.json'); } catch (e) { if (!n) throw e; /* only the copy is broken: the next change writes it again */ }
    if (o?.days && o.own === mark(o) && o.n > n) { s = o; n = o.n; }                    // our own copy is newer than what we saw in the folder
    else if (n) {
      s = parse(text, `spent/${n}.json`); s.days ??= {};
      if (s.own !== mark(s)) merge(s, { ...s }, null);                                   // another program wrote this number: its totals count
      if (o && o.own !== mark(o)) {
        const b = Number.isSafeInteger(o.n) && o.n > 0 ? read(file(o.n)) : null;
        merge(s, o, b === null ? null : parse(b, `spent/${o.n}.json`));
      }
    } else {
      s = o ?? { day: 0, week: 0, days: {} };
      if (!s.days || s.own !== mark(s)) s.days = datesOf(s, keys(s).day);
    }
    return { n, s: total(s, keys(s)), seen: c };
  }

  // Write text to a new file of our own, and wait until the disk has it.
  function write(name, text) {
    const fd = fs.openSync(name, 'wx', 0o600);
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  }
  const cantSave = (e) => new CountError(`the count can't be saved (${e.code ?? e.message})${['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(e.code) ? ': the disk must allow hard links, so keep this folder on a normal local disk' : ''}`);

  // The files are for one user only. Another user (the owner, root) who saves one locks the agent out of its own count.
  function sameUser() {
    if (!process.getuid) return;
    const of = (f) => { try { return fs.statSync(f).uid; } catch { return undefined; } }, me = process.getuid();
    const uid = of(box) ?? of(copy) ?? (me === 0 ? of(dir) : undefined);                 // no count yet: only root has to ask whose folder it is
    if (uid !== undefined && uid !== me) throw new CountError(`the count can't be saved by this user: it belongs to user ${uid}. Run this as that user (sudo -u '#${uid}' ...)`);
  }

  // Save s as number n. False = another program was first.
  function put(n, s) {
    const mine = path.join(box, `.${randomUUID()}`);
    sameUser();
    if (n > LAST) throw new CountError(`there is no number after spent/${LAST}.json`);
    try {
      fs.mkdirSync(box, { recursive: true, mode: 0o700 });
      const out = { ...s, n }; delete out.own; out.own = mark(out);
      write(mine, JSON.stringify(out, null, 2) + '\n');
      fs.linkSync(mine, file(n));
    } catch (e) {
      if (e.code === 'EEXIST' || e.code === 'ENOENT') return false;
      throw cantSave(e);
    } finally { drop(mine); }
    // We may have slept so long that number n was used and cleaned up in the meantime. Then ours is not the count.
    if (n <= top() - KEEP) { drop(file(n)); return false; }
    try { const fd = fs.openSync(box, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch { /* Windows can't do this for a folder */ }
    return true;
  }

  /** Can a count be saved here? Writes and links a file, removes both. Throws CountError. For doctor. */
  function tryOut() {
    sameUser(); list();
    const a = path.join(fs.existsSync(box) ? box : dir, `.${randomUUID()}`), b = `${a}.2`;
    try { write(a, '{}'); fs.linkSync(a, b); } catch (e) { throw cantSave(e); } finally { drop(a); drop(b); }
  }

  function tidy(n, seen) {
    try {
      for (const x of numbers()) if (x <= n - KEEP) fs.rmSync(file(x), { force: true });
      for (const f of list()) if (f.startsWith('.') && Date.now() - fs.statSync(path.join(box, f)).mtimeMs > 600_000) fs.rmSync(path.join(box, f), { force: true });
    } catch { /* the next change tidies again */ }
    const tmp = path.join(box, `.${randomUUID()}`);
    try {
      for (let i = 0; i < 10; i++) {
        const t = top(), text = read(file(t));
        if (text === null) continue;
        fs.writeFileSync(tmp, text, { mode: 0o600 });
        // An older version wrote here since we read it? Leave it: the next change counts it first.
        const c = read(copy);
        if (c !== seen && c !== null) { let o = null; try { o = parse(c, 'spent.json'); } catch { /* broken: write it again */ } if (o && o.own !== mark(o)) return; }
        fs.renameSync(tmp, copy);
        if (top() === t) return;                                                        // else a newer one came: copy that
      }
    } catch { /* it is only the copy */ } finally { drop(tmp); }
  }

  /**
   * Change the count. fn(s) gets the count now, may change it, and returns { save, value }. It runs again when another
   * program was first, or when we slept so long that nobody can say whether our change is in. So it must decide from s,
   * and see for itself that its change is there already. When this returns, the change is on disk. Throws CountError.
   */
  function change(keys, fn) {
    const end = performance.now() + waitMs;
    for (let turn = 0; ; turn++) {
      const { n, s, seen } = load(keys);
      s.open ??= [];
      const { save, value } = fn(s);
      if (!save) return value;
      if (s.open.length > OPEN_MAX) s.open = s.open.slice(-OPEN_MAX);
      if (s.other) for (const k of Object.keys(s.other)) if (Number(k) <= n - KEEP) delete s.other[k];
      if (put(n + 1, s)) { tidy(n + 1, seen); return value; }
      if (turn >= 10 && performance.now() > end) throw new CountError(`other programs kept changing the count for ${waitMs / 1000} s`);
      nap(1 + Math.random() * Math.min(25, 2 ** turn));
    }
  }

  return { load, change, tryOut, files: { box, copy } };
}
