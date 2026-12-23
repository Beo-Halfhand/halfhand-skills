// oracle.mjs: a brute-force check of bounds.mjs, used by the self-test only. It knows nothing about moments, windows
// or groups. It plays the contract out: rounds, the holders who act in each, the order of their calls, every amount.
// For each way that can go it works out exactly what an observer sees (the revealed amounts, a member's own, each
// yes/no answer and each total at the time it is published), puts together the histories the observer can't tell
// apart, and reads off what they can tell about each hidden amount. Only for small designs: the work grows as
// (amounts.max + 1) to the number of calls.

/** Every list of `n` whole numbers from lo to hi. */
function* tuples(n, lo, hi) {
  if (n === 0) { yield []; return; }
  for (const rest of tuples(n - 1, lo, hi)) for (let v = lo; v <= hi; v++) yield [...rest, v];
}

/** Every list of whole numbers, one from each [lo, hi] range. */
function* within(ranges) {
  if (!ranges.length) { yield []; return; }
  const [lo, hi] = ranges[ranges.length - 1];
  for (const rest of within(ranges.slice(0, -1))) for (let v = lo; v <= hi; v++) yield [...rest, v];
}

/** Every way one round can go: who acts, as a string of H (a hidden holder), R (a revealed one) and O (the member
 *  whose view this is); with `split`, S is a hidden holder who makes an add call and then a remove call (L2).
 *  `ordered`: the order of the calls matters (some fact is published after every change). */
function roundShapes(maxH, maxR, maxO, fewest, ordered, split = false) {
  const out = [];
  const grow = (seq, h, r, o) => {
    if (seq.length >= fewest) out.push(seq);
    const last = seq[seq.length - 1];
    if (r < maxR && (ordered || !last || last === 'R')) grow(`${seq}R`, h, r + 1, o);
    if (o < maxO && (ordered || last !== 'H')) grow(`${seq}O`, h, r, o + 1);
    if (h < maxH) grow(`${seq}H`, h + 1, r, o);
    if (h < maxH && split) grow(`${seq}S`, h + 1, r, o);
  };
  grow('', 0, 0, 0);
  return out;
}

/** What an observer can tell, over every history of up to `rounds` rounds. audience: "anyone" or "member".
 *  Returns { floor, ceiling, odds0, odds }.
 *  floor: the highest "this hidden amount is at least" any history gives (null: never above the least an amount can
 *  be). ceiling: the lowest "at most" (null: never below amounts.max).
 *  odds0: how likely a hidden amount is to end up with one value, before any call: for each history shape and each
 *  set of known amounts (taken at their worst), the share of the ways the hidden amounts can fall (each equally
 *  likely) in which that amount is known exactly by the end. The highest such share. LEAK or NARROWS goes by this
 *  one (GF-49): it is the chance before the answers, as the 1-in-100 line means it.
 *  odds: the same chance given what the observer has seen so far, at the
 *  worst moment. For each history shape, each hidden amount and each moment before its call: among the ways the
 *  hidden amounts can fall (each equally likely) that look the same to the observer up to that moment, the share in
 *  which the amount is known exactly by the end. The highest such share.
 *  `explain`: also return where the floor, the ceiling and the odds came from. */
export function oracle(s, { rounds = 1, audience = 'anyone', explain = false, split = false } = {}) {
  if (split && s.operations.includes('remove')) return apart(s, { rounds, audience });
  const N = s.holders.max, M = s.amounts.max, removes = s.operations.includes('remove');
  const amt = s.public.find((f) => f.fact === 'amount');
  const revealed = !amt ? 0 : amt.holders === 'all' ? N : Math.min(amt.holders, N);
  const member = audience === 'member' ? 1 : 0;
  const hidden = N - revealed - member;
  const fewest = s.rounds ? Math.min(s.rounds.min_per_round, N) : 1;
  const lowest = !removes ? 0 : s.remove_rule.who === 'holder_own' ? 0 : -M;   // a net change, when removes exist
  const asked = s.public.filter((f) => (f.fact === 'at_least_goal' || f.fact === 'at_most_cap') && f.value !== undefined);
  const total = s.public.find((f) => f.fact === 'total');
  const paidF = !removes && s.public.find((f) => f.fact === 'everyone_paid');
  const paid = !!paidF, paidEach = paid && paidF.when === 'round_end';   // answered at every round end, or once at the close
  const ordered = asked.some((f) => f.when === 'every_change') || (!!total && total.when === 'every_change');
  let floor = null, ceiling = null, odds = 0, odds0 = 0;
  const from = {};
  if (hidden < 1) return { floor, ceiling, odds, odds0 };
  const shapes = roundShapes(hidden, revealed, member, fewest, ordered);
  const plays = [];   // every sequence of 1..rounds round shapes
  const extend = (sofar) => { if (sofar.length) plays.push(sofar); if (sofar.length < rounds) for (const sh of shapes) extend([...sofar, sh]); };
  extend([]);
  for (const play of plays) {
    const slots = play.flatMap((sh, r) => [...sh].map((type, i) => ({ type, round: r, endOfRound: i === sh.length - 1 })));
    const hid = slots.flatMap((x, i) => (x.type === 'H' ? [i] : [])), known = slots.flatMap((x, i) => (x.type === 'H' ? [] : [i]));
    if (!hid.length) continue;
    // "Everyone paid" is about the whole roster of a round. If the roster is larger than those who acted, the answer
    // is a plain no that says nothing; if they are the whole roster, it is yes exactly when every amount of that round
    // is 1 or more. Answered at each round end (or once, about the last round), each round with its own roster.
    let rosters = [''];
    if (paid) for (let r = 0; r < play.length; r++) {
      const asked = paidEach || r === play.length - 1;
      const opts = !asked ? ['-'] : play[r].length < N ? ['L', 'W'] : ['W'];
      rosters = rosters.flatMap((x) => opts.map((o) => x + o));
    }
    for (const roster of rosters) for (const shown of tuples(known.length, lowest, M)) {
      const classes = new Map(), runs = [];
      for (const h of tuples(hid.length, lowest, M)) {
        const value = new Array(slots.length);
        hid.forEach((i, n) => { value[i] = h[n]; });
        known.forEach((i, n) => { value[i] = shown[n]; });
        let sum = 0;
        const seen = [], upTo = [0];   // upTo[c]: how much of `seen` was published before call c + 1
        slots.forEach((slot, i) => {
          sum += value[i];
          const closing = i === slots.length - 1;
          for (const f of asked) if (f.when === 'every_change' || (f.when === 'round_end' && slot.endOfRound) || (f.when === 'once' && closing)) seen.push(f.fact === 'at_least_goal' ? sum >= f.value : sum <= f.value);
          if (total && (total.when === 'every_change' || (total.when === 'round_end' && slot.endOfRound) || (total.when === 'once' && closing))) seen.push(sum);
          if (slot.endOfRound && roster[slot.round] === 'W') seen.push(slots.every((x, j) => x.round !== slot.round || value[j] >= 1));
          upTo.push(seen.length);
        });
        const key = seen.join(',');
        if (!classes.has(key)) classes.set(key, hid.map(() => new Set()));
        classes.get(key).forEach((set, n) => set.add(h[n]));
        runs.push([h, key, seen, upTo]);
      }
      for (const [key, sets] of classes) for (const set of sets) {
        const lo = Math.min(...set), hi = Math.max(...set);
        if (lo > lowest && (floor === null || lo > floor)) { floor = lo; from.floor = `${play.join('|')} ${roster} shown ${shown} saw ${key}`; }
        if (hi < M && (ceiling === null || hi < ceiling)) { ceiling = hi; from.ceiling = `${play.join('|')} ${roster} shown ${shown} saw ${key}`; }
      }
      // The odds. For the hidden amount in place n and each moment before its call (after 0, 1, ... calls): among the
      // histories that looked the same up to then, the share in which amount n is known exactly at the end.
      for (let n = 0; n < hid.length; n++) for (let calls = 0; calls <= hid[n]; calls++) {
        const tally = new Map();
        for (const [h, key, seen, upTo] of runs) {
          const sofar = seen.slice(0, upTo[calls]).join(',');
          const t = tally.get(sofar) || [0, 0];
          t[0] += classes.get(key)[n].size === 1 ? 1 : 0;
          t[1] += 1;
          tally.set(sofar, t);
        }
        if (calls === 0) for (const [hit, all] of tally.values()) if (hit / all > odds0) { odds0 = hit / all; from.odds0 = `${play.join('|')} ${roster} shown ${shown} hidden #${n + 1}: ${hit} of ${all}`; }
        for (const [sofar, [hit, all]] of tally) if (hit / all > odds) { odds = hit / all; from.odds = `${play.join('|')} ${roster} shown ${shown} hidden #${n + 1} after ${calls} calls having seen [${sofar}]: ${hit} of ${all}`; }
      }
    }
  }
  return explain ? { floor, ceiling, odds, odds0, from } : { floor, ceiling, odds, odds0 };
}

/** L2 (round 9): with removes, a hidden holder's change in a round can be one call, or an add call and then a remove
 *  call, each followed by what is published after every change. What the observer can tell about each hidden
 *  holder's net change in the round: { floor, ceiling, exact } (exact: some history leaves one net change one value).
 *  The chance is not worked out here: an add and a remove apart are two numbers, not one evenly spread net change. */
function apart(s, { rounds, audience }) {
  const N = s.holders.max, M = s.amounts.max;
  const amt = s.public.find((f) => f.fact === 'amount');
  const revealed = !amt ? 0 : amt.holders === 'all' ? N : Math.min(amt.holders, N);
  const member = audience === 'member' ? 1 : 0;
  const hidden = N - revealed - member;
  const fewest = s.rounds ? Math.min(s.rounds.min_per_round, N) : 1;
  const own = s.remove_rule.who === 'holder_own';
  const lowest = own ? 0 : -M;
  const asked = s.public.filter((f) => (f.fact === 'at_least_goal' || f.fact === 'at_most_cap') && f.value !== undefined);
  const total = s.public.find((f) => f.fact === 'total');
  const ordered = asked.some((f) => f.when === 'every_change') || (!!total && total.when === 'every_change');
  let floor = null, ceiling = null, exact = false;
  if (hidden < 1) return { floor, ceiling, exact };
  const shapes = roundShapes(hidden, revealed, member, fewest, ordered, ordered);
  const plays = [];
  const extend = (sofar) => { if (sofar.length) plays.push(sofar); if (sofar.length < rounds) for (const sh of shapes) extend([...sofar, sh]); };
  extend([]);
  for (const play of plays) {
    // Calls in order. An S is two calls of one actor: an add (0 to max) and a remove (0 to max taken back; a holder
    // who only takes back their own takes back no more than that add).
    const calls = [];
    let actors = 0;
    play.forEach((sh, r) => [...sh].forEach((type, i) => {
      const end = i === sh.length - 1;
      if (type === 'S') { calls.push({ who: actors, part: 'add', range: [0, M] }); calls.push({ who: actors++, part: 'remove', range: [-M, 0], end }); }
      else if (type === 'H') calls.push({ who: actors++, range: [lowest, M], end });
      else calls.push({ known: true, range: [lowest, M], end });
    }));
    const hid = calls.flatMap((c, i) => (c.known ? [] : [i])), known = calls.flatMap((c, i) => (c.known ? [i] : []));
    for (const shown of within(known.map((i) => calls[i].range))) {
      const classes = new Map();
      for (const h of within(hid.map((i) => calls[i].range))) {
        const value = new Array(calls.length);
        hid.forEach((i, n) => { value[i] = h[n]; });
        known.forEach((i, n) => { value[i] = shown[n]; });
        const net = new Array(actors).fill(0);
        calls.forEach((c, i) => { if (!c.known) net[c.who] += value[i]; });
        if (own && net.some((v) => v < 0)) continue;
        let sum = 0;
        const seen = [];
        calls.forEach((c, i) => {
          sum += value[i];
          const closing = i === calls.length - 1;
          for (const f of asked) if (f.when === 'every_change' || (f.when === 'round_end' && c.end) || (f.when === 'once' && closing)) seen.push(f.fact === 'at_least_goal' ? sum >= f.value : sum <= f.value);
          if (total && (total.when === 'every_change' || (total.when === 'round_end' && c.end) || (total.when === 'once' && closing))) seen.push(sum);
        });
        const key = seen.join(',');
        if (!classes.has(key)) classes.set(key, net.map(() => new Set()));
        classes.get(key).forEach((set, n) => set.add(net[n]));
      }
      for (const sets of classes.values()) for (const set of sets) {
        const lo = Math.min(...set), hi = Math.max(...set);
        if (lo > lowest && (floor === null || lo > floor)) floor = lo;
        if (hi < M && (ceiling === null || hi < ceiling)) ceiling = hi;
        if (set.size === 1) exact = true;
      }
    }
  }
  return { floor, ceiling, exact };
}
