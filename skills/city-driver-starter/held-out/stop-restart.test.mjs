// Held-out tests: DRV-41 (an answer with a part missing), DRV-42 (dated copies,
// and the schedule after a restart), DRV-43 (`stop`, and the lines `started:`
// and `stopped:`). City-driver 0.6.0, round 3.
// covers: DRV-41@98190b
// covers: DRV-42@5cf5a4
// covers: DRV-43@c293b7
//
// Written from those lines, the page "Stop the driver", references/log-format.md,
// references/pause.md and references/fake-city.md (incompleteReads). No script
// source was read, and the tests were written without running the driver.
//
// The lines do not say when a dated copy is made, so a test gives the driver two
// runs before it asks for one, and only counts and reads the files. A driver
// that "stopped an hour ago" is one whose status.json has every time moved back.
import fs from 'node:fs';
import path from 'node:path';
import { start, callsOf, logOf, events, assert, brief, waitFor, sleep, readReleased } from './lib.mjs';
import { HTML_502, LEASE_GONE } from './reset.test.mjs';
import { show, short, LOOP, REAL, SOURCES, buyer, HACK, ms, since, sentIn, gathers, gathered, connects, ticks, end, type, lastLine, verdict, does, fileRequest, resultIs, writeHold, dropHold, letGo, snapshot, diffOf, worldOf } from './request-helpers.mjs';
import { folder, live, buys, HUNGRY, statusSays } from './spend-helpers.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });

const screen = (r) => r.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const starting = (r, word) => screen(r).filter((l) => l.startsWith(`${word}:`));
const disconnects = (dir, t0 = 0) => since(dir, t0).filter((c) => c.cmd === 'disconnect');

// ---------- DRV-41 ----------
// What each read decides on, and three ways for it to be missing. `over` makes the agent want to act on a wrong guess.
const LACKS = {
  context: { over: {}, answers: [{}, { agent: null }, { latestSkillVersion: { installedVersion: '2026-12-04T15:18:53Z' } }] },
  needs: { over: { hunger: HUNGRY, items: { crystal: 50, noodles: 2 } }, answers: [{}, { hunger: null }, { hunger: { value: 70 } }] },
  inventory: { over: { hunger: HUNGRY, items: { crystal: 50, noodles: 2 } }, answers: [{}, { items: null }, { load: { state: 'loaded' } }] },
  merchants: { over: { hunger: HUNGRY, items: { crystal: 50 } }, answers: [{}, { merchants: null }, { updatedAt: '2026-12-16T10:00:00Z' }] },
  progression: { over: {}, config: { jobs: ['not_listed_yet'] }, answers: [{}, { capabilities: {} }, { capabilities: { sources: null } }] },
};
// The ticks whose read came without its part sent nothing; each is in the log; the driver read again at the next tick.
async function skipped(dir, read, isBad, n, what) {
  await waitFor(() => events(dir, 'read_incomplete').length >= n, 40000, `${n} read_incomplete lines (${what})`);
  await waitFor(() => callsOf(dir).filter((c) => c.cmd === read && c.code === 0 && !isBad(c)).length >= 1, 40000, `a whole ${read} after them (${what})`);
  const calls = callsOf(dir);
  const bad = calls.filter((c) => c.cmd === read && isBad(c));
  const lines = events(dir, 'read_incomplete');
  assert(bad.length === n && lines.length === n && lines.every((l) => l.call === read), `${what}: ${bad.length} incomplete answers, ${lines.length} read_incomplete lines: ${show(lines)}; want ${n} with call ${read}`);
  for (const b of bad) {
    const next = calls.find((c) => c.cmd === 'context' && c.t > b.t);
    const sent = sentIn(calls.filter((c) => c.t > b.t && (!next || c.t < next.t)));
    assert(sent.length === 0, `${what}: sent in the tick whose ${read} was incomplete: ${brief(sent)}`);
  }
}
for (const [read, { over, config = {}, answers }] of Object.entries(LACKS)) {
  t(['DRV-41'], `${read} without its part (the fake City's incompleteReads, 3 times): nothing is sent in those ticks, each is logged as read_incomplete with call ${read}, the driver reads again at the next tick and then acts`, async () => {
    const dir = folder({ over: { ...over, incompleteReads: { [read]: 3 } }, config });
    const firstThree = (c) => callsOf(dir).filter((x) => x.cmd === read).slice(0, 3).some((x) => x.t === c.t);
    await live(dir, async () => {
      await skipped(dir, read, firstThree, 3, 'incompleteReads');
      await waitFor(() => sentIn(callsOf(dir)).filter((c) => c.cmd !== 'connect').length >= 1, 20000, 'the first action after them');
    });
  });
  t(['DRV-41'], `${read} answers ${answers.map(show).join(', then ')}: unknown each time, never read as empty, zero or not hungry; no action before a whole answer`, async () => {
    const dir = folder({ over, config, rules: { steps: answers.map((stdout, i) => ({ id: `lack${i}`, cmd: read, ...(i ? { after: `lack${i - 1}` } : {}), stdout })) } });
    await live(dir, async () => {
      await skipped(dir, read, (c) => /^step:lack/.test(c.how), 3, 'answers with a part missing');
      const whole = callsOf(dir).find((c) => c.cmd === read && c.how === 'fwd');
      const early = sentIn(callsOf(dir)).filter((c) => c.cmd !== 'connect' && c.t < whole.t);
      assert(early.length === 0, `sent before the first whole ${read}: ${brief(early)}`);
    });
  });
}
t(['DRV-41'], 'hungry, and the bag can\'t be read whole: it does not buy a meal as if it carried none; when it can, it eats the noodles it has and buys nothing', async () => {
  const dir = folder({ over: { hunger: HUNGRY, items: { crystal: 50, noodles: 1 }, foods: { noodles: 24 }, incompleteReads: { inventory: 5 } } });
  await live(dir, async () => { await waitFor(() => callsOf(dir).some((c) => c.cmd === 'eat'), 40000, 'the agent to eat'); await ticks(dir, 3); assert(buys(dir).length === 0, `it bought ${buys(dir).map((b) => b.raw).join(' | ')}`); });
});
for (const read of ['context', 'needs']) {
  t(['DRV-41', 'DRV-03', 'DRV-43'], `${read} stays incomplete: a hold still gets the agent (released: true), and stop still ends the driver with one hand-back; nothing else is sent`, async () => {
    const dir = folder({ over: { hunger: HUNGRY, incompleteReads: { [read]: 1000000 } } });
    const p = start(dir, LOOP, { timeoutMs: 120000 });
    try {
      await waitFor(() => events(dir, 'read_incomplete').length >= 2, 40000, 'read_incomplete');
      await letGo(dir, 'race', writeHold(dir, 'race', 600000).at);
      dropHold(dir, 'race');
      await waitFor(() => connects(dir).length === 2, 40000, 'the agent taken again');
      await does(dir, 'stop');
      const r = await p.done;
      assert(r.code === 0, `the driver: exit ${r.code}: ${short(r.out)}`);
      const sent = sentIn(callsOf(dir)).map((c) => c.cmd);
      assert(show(sent) === '["connect","disconnect","connect","disconnect"]', `sent ${sent.join(', ')}`);
    } finally { await end(p); }
  });
}

// ---------- DRV-42: dated copies ----------
const copies = (dir, kind) => { try { return fs.readdirSync(path.join(dir, 'backups')).filter((n) => new RegExp(`^${kind}\\..+\\.json$`).test(n)).sort(); } catch { return []; } };
const statusFile = (dir) => path.join(dir, 'status.json');
const without = (id) => SOURCES.filter((s) => s.sourceId !== id);
const setSources = (dir, sources) => fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ ...worldOf(dir), sources }, null, 2));
const shortRun = (dir) => live(dir, async () => { await ticks(dir, 2); });
t(['DRV-42'], 'places.<time>.json: each run makes one copy when it first reads the places (and no second one within the hour), so 1, 2, 3 and then always the newest 3; each can be read and has the places', async () => {
  const dir = folder();
  let had = [];
  for (let k = 1; k <= 6; k++) {
    await shortRun(dir);
    const c = copies(dir, 'places');
    assert(c.length === Math.min(k, 3), `after run ${k} backups/ has ${c.length} copies, want ${Math.min(k, 3)}: ${c.join(', ')}`);
    if (k > 1) assert(show(c.slice(0, -1)) === show(had.slice(-(c.length - 1))), `run ${k} did not keep the newest ones: before ${had.join(', ')}, after ${c.join(', ')}`);
    had = c;
    for (const n of c) { const text = fs.readFileSync(path.join(dir, 'backups', n), 'utf8'); JSON.parse(text); assert(text.includes('roof_tomato'), `${n} does not have a place the driver saw: ${short(text)}`); }
  }
});
for (const [what, spoil] of [['gone', (f) => fs.rmSync(f)], ['half a file', (f) => fs.writeFileSync(f, fs.readFileSync(f, 'utf8').slice(0, 60))]]) {
  t(['DRV-42', 'DRV-27'], `status.json ${what}, and the newest copy is broken too: the driver uses the newest copy that can be read, so "schedule farming" still takes roof_tomato, which the City does not list now`, async () => {
    const dir = folder();
    await shortRun(dir);
    const c = copies(dir, 'places');
    assert(c.length >= 1, 'no copy in backups/ after one run');
    // A newer copy, broken: the name of a real one, ten years later.
    const newer = c.at(-1).replace(/20\d\d/, (y) => String(Number(y) + 10));
    if (newer !== c.at(-1)) fs.writeFileSync(path.join(dir, 'backups', newer), '{"sources": [');
    spoil(statusFile(dir));
    setSources(dir, without('roof_tomato'));
    await shortRun(dir);
    const r = await does(dir, 'schedule farming 40 hacking 20');
    assert(r.out.includes('roof_tomato'), `the place from the copy was not used: ${short(r.out)}`);
  });
}
// DRV-12's count over a restart, at --fast: each loss has a 502 before it, so only six in the hour can stop the driver.
function losses(n) {
  const steps = [{ id: 'five1', cmd: 'context', skip: 1, stderr: HTML_502 }];
  for (let k = 1; k <= n; k++) {
    steps.push({ id: `gone${k}`, cmd: 'gather', after: `five${k}`, stderr: LEASE_GONE }, { id: `c${k}`, cmd: 'connect', after: `gone${k}`, pass: true });
    if (k < n) steps.push({ id: `five${k + 1}`, cmd: 'context', after: `c${k}`, stderr: HTML_502 });
  }
  return { steps: [...steps, { id: 'ls', cmd: 'lease-status', times: null, stdout: { connected: false, lease: null } }] };
}
t(['DRV-42', 'DRV-12'], 'takebacks.<time>.json: none in a run that never lost the agent, one after the first takeback, two after the second', async () => {
  for (const n of [0, 1, 2]) {
    const dir = folder({ rules: n ? losses(n) : {} });
    await live(dir, async () => { await waitFor(() => events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok).length === n, 60000, `${n} takebacks`); await ticks(dir, 2); });
    const c = copies(dir, 'takebacks');
    assert(c.length === n, `after ${n} takebacks backups/ has ${c.length} copies: ${c.join(', ')}`);
    for (const x of c) JSON.parse(fs.readFileSync(path.join(dir, 'backups', x), 'utf8'));
  }
});
for (const [what, spoil] of [['gone', (f) => fs.rmSync(f)], ['broken', (f) => fs.writeFileSync(f, '[17')]]) {
  t(['DRV-42', 'DRV-12'], `.takebacks.json ${what} after six takebacks: the copy in backups/ (never more than 3) counts, so the next loss stops the new driver: control_lost, exit 1, no reconnect`, async () => {
    const dir = folder({ rules: losses(6) });
    await live(dir, async () => { await waitFor(() => events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok).length === 6, 60000, 'six takebacks'); await ticks(dir, 2); });
    const c = copies(dir, 'takebacks');
    assert(c.length >= 1 && c.length <= 3, `backups/ has ${c.length} copies of .takebacks.json: ${c.join(', ')}`);
    spoil(path.join(dir, '.takebacks.json'));
    for (const f of ['rules.json.steps', 'rules.json.count']) fs.rmSync(path.join(dir, f), { force: true });
    fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify(losses(1)));
    const t0 = Date.now();
    const p = start(dir, LOOP, { timeoutMs: 60000 });
    const r = await p.done;
    const gone = since(dir, t0).find((x) => x.how === 'step:gone1');
    assert(gone, `setup: the new driver never lost the agent (exit ${r.code}): ${short(r.out)}`);
    assert(r.code === 1 && connects(dir, gone.t).length === 0 && events(dir, 'control_lost').length >= 1, `the 7th loss in the hour: exit ${r.code}, ${connects(dir, gone.t).length} reconnects: ${short(r.out)}`);
  });
}

// ---------- DRV-42: the schedule after a restart ----------
const TWO = (a = 1, b = 1) => ({ jobs: [], schedule: [{ name: 'woods', mode: 'gather', jobs: ['pine_logs'], minutes: a }, { name: 'stones', mode: 'gather', jobs: ['old_mine'], minutes: b }] });
// Every time in status.json and in the copies, moved back by `min` minutes (ISO text and numbers of milliseconds).
function longAgo(dir, min) {
  const back = (s) => s.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, (x) => new Date(Date.parse(x) - min * 60e3).toISOString()).replace(/\b1[789]\d{11}\b/g, (x) => String(Number(x) - min * 60e3));
  fs.writeFileSync(statusFile(dir), back(fs.readFileSync(statusFile(dir), 'utf8')));
  const d = new Date(Date.now() - min * 60e3); fs.utimesSync(statusFile(dir), d, d);
}
t(['DRV-42'], 'a restart: the schedule goes on in block 2 with the minutes it had left, also when the driver stopped 55 minutes ago; with block 2 changed from 1 to 2 minutes, or stopped 61 minutes ago, it begins with block 1 (about 130 s)', async () => {
  const dir = folder({ config: TWO() });
  let left = 0;
  await live(dir, async () => {
    const g = await waitFor(() => gathers(dir, 'old_mine')[0], 90000, 'block 2');
    await sleep(Math.max(0, g.t + 20000 - Date.now()));
    left = 60 - (Date.now() - g.t) / 1000;
  });
  left -= 1; // the stop takes a moment
  const copy = (name, change) => { const d = `${dir}-${name}`; fs.cpSync(dir, d, { recursive: true }); fs.writeFileSync(path.join(d, 'driver.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(d, 'driver.json'), 'utf8')), skillDir: d }, null, 2)); change(d); return d; };
  const edit = (d) => fs.writeFileSync(path.join(d, 'driver.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(d, 'driver.json'), 'utf8')), ...TWO(1, 2) }, null, 2));
  const first = (d, want, what) => live(d, async (p, t0) => { const g = await waitFor(() => gathers(d, null, t0)[0], 40000, `the first gather (${what})`); assert(g.args[1] === want, `${what}: it began with ${g.args[1]}, want ${want}`); });
  await first(copy('edited', edit), 'pine_logs', 'a changed schedule');
  await first(copy('old', (d) => longAgo(d, 61)), 'pine_logs', 'stopped 61 minutes ago');
  await first(copy('recent', (d) => longAgo(d, 55)), 'old_mine', 'stopped 55 minutes ago');
  await live(dir, async (p, t0) => {
    const g = await waitFor(() => gathers(dir, null, t0)[0], 40000, 'the first gather after the restart');
    assert(g.args[1] === 'old_mine', `after the restart it gathers ${g.args[1]}, want block 2 (old_mine)`);
    const w = await waitFor(() => gathers(dir, 'pine_logs', g.t)[0], 75000, 'block 1 to come round');
    const took = (w.t - g.t) / 1000;
    assert(took >= left - 6 && took <= left + 12, `block 2 lasted ${took.toFixed(1)} s after the restart, it had ${left.toFixed(1)} s left`);
  });
});
t(['DRV-42'], 'a restart in block 1 does not begin its minutes again: 35 s of 60 have passed, so block 2 comes about 25 s after the restart (about 75 s)', async () => {
  const dir = folder({ config: TWO() });
  let t1 = 0; let ran = 0;
  await live(dir, async () => { t1 = gathers(dir)[0]?.t ?? Date.now(); await sleep(Math.max(0, t1 + 35000 - Date.now())); ran = (Date.now() - t1) / 1000; });
  await live(dir, async (p, t0) => {
    const g = await waitFor(() => gathers(dir, null, t0)[0], 40000, 'the first gather after the restart');
    const s = await waitFor(() => gathers(dir, 'old_mine', t0)[0], 75000, 'block 2');
    const took = (s.t - g.t) / 1000;
    assert(g.args[1] === 'pine_logs' && took <= 60 - ran + 12 && took >= 60 - ran - 8, `it began with ${g.args[1]}, and block 2 came ${took.toFixed(1)} s later, want about ${(60 - ran).toFixed(0)}`);
  });
});

// ---------- DRV-43: stop ----------
// One started: line, the first of the two; stopped: the last line on the screen; one hand-back, and nothing after it.
function endedWell(dir, r, what, { code = 0 } = {}) {
  assert(r.code === code, `${what}: the driver's exit is ${r.code}, want ${code}: ${short(r.out)}`);
  assert(starting(r, 'started').length === 1, `${what}: ${starting(r, 'started').length} lines start with started:, want 1: ${short(r.out)}`);
  assert(starting(r, 'stopped').length === 1 && screen(r).at(-1).startsWith('stopped:'), `${what}: the last line on the screen is ${short(screen(r).at(-1))}, want one line stopped: ${short(r.out)}`);
}
async function stops(dir, args, when, what, { held = true } = {}) {
  const p = start(dir, args, { timeoutMs: 200000 });
  try {
    await when(p);
    const r = await does(dir, 'stop');
    assert(p.child.exitCode !== null || p.child.signalCode !== null || await Promise.race([p.done.then(() => true), sleep(1000).then(() => false)]), `${what}: stop said done: and the driver still runs`);
    const d = await p.done;
    endedWell(dir, d, what);
    const last = sentIn(callsOf(dir)).at(-1);
    assert(last?.cmd === 'disconnect' && worldOf(dir).connected === false, `${what}: the last thing sent is ${last?.args.join(' ')}, the agent is ${worldOf(dir).connected ? 'still connected' : 'free'}`);
    if (held) assert(disconnects(dir, r.t0).length === 1, `${what}: ${disconnects(dir, r.t0).length} hand-backs after stop, want 1`);
    return r;
  } finally { await end(p); }
}
const working = (dir) => () => waitFor(() => gathers(dir).length >= 1, 40000, 'a gather');
t(['DRV-43', 'DRV-04'], 'stop while the driver works: done:, exit 0, the command sends nothing; the driver hands the agent back once, exits 0, and its screen begins with started: and ends with stopped:; a second stop, and a stop where no driver ever ran, say done: and change nothing', async () => {
  const dir = folder();
  await stops(dir, LOOP, working(dir), 'at work');
  for (const d of [dir, folder()]) {
    const before = snapshot(d);
    await does(d, 'stop');
    const diff = diffOf(before, snapshot(d)).filter((x) => !x.startsWith('RELEASED'));
    assert(diff.length === 0, `stop with no driver changed ${diff.join(', ')}`);
  }
  await live(dir, async (p) => { await ticks(dir, 5); assert(p.child.exitCode === null, 'a driver started after these stops ended'); });
});
t(['DRV-43'], 'stop during a focus (its result is interrupted), during a hold, and in a wait of an hour between ticks', async () => {
  const focus = folder();
  let id;
  await stops(focus, LOOP, async () => { await working(focus)(); id = fileRequest(focus, HACK(10)); await gathered(focus, 'node_rack'); }, 'in a focus');
  await resultIs(focus, id, 'interrupted', { started: true });
  const hold = folder();
  await stops(hold, LOOP, async () => { await working(hold)(); await letGo(hold, 'race', writeHold(hold, 'race', 600000).at); }, 'in a hold', { held: false });
  const wait = folder({ config: { tickSeconds: 3600 } });
  const r = await stops(wait, REAL, async () => { await working(wait)(); await sleep(6000); }, 'in a wait');
  assert(r.t1 - r.t0 < 60000, `stop took ${((r.t1 - r.t0) / 1000).toFixed(0)} s in a wait`);
});
t(['DRV-43'], 'two windows at once: two stops typed at the same moment both say done:, and the agent is handed back once', async () => {
  const dir = folder();
  const p = start(dir, LOOP, { timeoutMs: 120000 });
  try {
    await working(dir)();
    for (const r of await Promise.all([type(dir, 'stop'), type(dir, 'stop')])) verdict(r, 'done');
    endedWell(dir, await p.done, 'two stops');
    assert(disconnects(dir).length === 1, `${disconnects(dir).length} hand-backs`);
  } finally { await end(p); }
});
t(['DRV-43', 'DRV-04'], 'the hand-back fails (failDisconnect): stop says not done:, and so does a stop typed after it; the driver exits 1 and its last line is stopped:', async () => {
  const dir = folder({ over: { failDisconnect: true } });
  const p = start(dir, LOOP, { timeoutMs: 170000 });
  try {
    await working(dir)();
    verdict(await type(dir, 'stop', { timeoutMs: 170000 }), 'not done');
    endedWell(dir, await p.done, 'a failed hand-back', { code: 1 });
    verdict(await type(dir, 'stop', { timeoutMs: 170000 }), 'not done');
  } finally { await end(p); }
});
t(['DRV-43'], 'the last driver was killed with the agent in its hands: stop says not done: and sends nothing; a driver started after that stop is not stopped by it', async () => {
  const dir = folder();
  const a = start(dir, LOOP, { timeoutMs: 60000 });
  await working(dir)(); await ticks(dir, 2);
  a.child.kill('SIGKILL'); await a.done;
  verdict(await type(dir, 'stop', { timeoutMs: 170000 }), 'not done');
  await live(dir, async (p) => { await ticks(dir, 8); assert(p.child.exitCode === null && gathers(dir, null, Date.now() - 20000).length >= 1, 'the new driver was stopped by an old stop'); });
});
t(['DRV-43'], 'a driver that does not answer (frozen): stop says not done: after 2 minutes; when it wakes it stops by itself and hands the agent back; a driver started later runs on (about 135 s)', async () => {
  const dir = folder();
  const p = start(dir, LOOP, { timeoutMs: 280000 });
  try {
    await working(dir)();
    p.child.kill('SIGSTOP');
    const r = verdict(await type(dir, 'stop', { timeoutMs: 170000 }), 'not done');
    const s = (r.t1 - r.t0) / 1000;
    assert(s >= 110 && s <= 145, `stop answered after ${s.toFixed(0)} s, want 2 minutes`);
    p.child.kill('SIGCONT');
    const d = await Promise.race([p.done, sleep(30000).then(() => null)]);
    assert(d, 'the driver still runs 30 s after it woke');
    endedWell(dir, d, 'after it woke');
    assert(disconnects(dir).length === 1 && worldOf(dir).connected === false, `${disconnects(dir).length} hand-backs`);
  } finally { await end(p); }
  await live(dir, async (q) => { await ticks(dir, 6); assert(q.child.exitCode === null, 'a driver started later was stopped by the old stop'); });
});
t(['DRV-43'], 'a stop asked of a driver that is then killed does not stop the next driver', async () => {
  const dir = folder();
  const a = start(dir, LOOP, { timeoutMs: 120000 });
  await working(dir)();
  a.child.kill('SIGSTOP');
  const typed = type(dir, 'stop', { timeoutMs: 170000 });
  await sleep(3000);
  a.child.kill('SIGKILL'); await a.done;
  await live(dir, async (p) => {
    await ticks(dir, 10);
    assert(p.child.exitCode === null, 'the next driver was stopped by a stop typed for the one before');
    const r = await Promise.race([typed, sleep(130000).then(() => null)]);
    assert(r, 'stop never answered'); verdict(r, null);
    await ticks(dir, 4);
    assert(p.child.exitCode === null, 'the next driver was stopped later');
  });
});

// ---------- DRV-43: started: and stopped: ----------
t(['DRV-43'], 'the two lines: started: while it waits for a hold that was there before it (nothing sent), stopped: after Ctrl-C (SIGINT), at the end of its run time, and as the last line when control is lost (exit 1)', async () => {
  const held = folder();
  writeHold(held, 'race', 600000);
  const p = start(held, LOOP, { timeoutMs: 60000 });
  let out = ''; p.child.stdout.on('data', (d) => (out += d)); p.child.stderr.on('data', (d) => (out += d));
  try { await waitFor(() => /^started:/m.test(out), 30000, `a line started: during a hold; the screen: ${short(out)}`); assert(connects(held).length === 0, 'it connected during the hold'); } finally { endedWell(held, await end(p), 'Ctrl-C in a hold'); }
  const sig = folder();
  const q = start(sig, LOOP, { timeoutMs: 60000 });
  await working(sig)();
  endedWell(sig, await end(q), 'Ctrl-C at work');
  const time = folder({ config: { maxRunHours: 0.001 } });
  endedWell(time, await start(time, ['--config', 'driver.json', '--fast'], { timeoutMs: 60000 }).done, 'the run time');
  const lost = folder({ rules: { fail: { gather: { skip: 1, stderr: 'control_lost: control session changed' } } } });
  endedWell(lost, await start(lost, LOOP, { timeoutMs: 60000 }).done, 'control lost', { code: 1 });
});
t(['DRV-43', 'DRV-25'], 'a driver that never had the agent says no started:: one that may not start beside another, and one with a bad setting; --once prints neither line', async () => {
  const dir = folder();
  await live(dir, async () => { const r = await start(dir, LOOP, { timeoutMs: 60000 }).done; assert(r.code === 1 && starting(r, 'started').length === 0, `the second driver: exit ${r.code}: ${short(r.out)}`); });
  const bad = folder({ config: { tickSeconds: '60' } });
  const b = await start(bad, REAL, { timeoutMs: 60000 }).done;
  assert(b.code === 2 && starting(b, 'started').length === 0, `a bad setting: exit ${b.code}: ${short(b.out)}`);
  const once = folder();
  const o = await start(once, ['--config', 'driver.json', '--once'], { timeoutMs: 60000 }).done;
  assert(o.code === 0 && starting(o, 'started').length === 0 && starting(o, 'stopped').length === 0, `--once: exit ${o.code}: ${short(o.out)}`);
});
