// Held-out tests: DRV-30 (`hold`, `release`, `pause`, `resume`, the files in
// holds/) and DRV-36 (`"takeback": false`). City-driver 0.6.0, round 2.
// covers: DRV-30@ee6b52
// covers: DRV-36@9a68cf
// DRV-03: a hold or PAUSE from before the start (lease-status, no disconnect), and the hand-backs that cite it.
// covers: DRV-03@fef584
//
// Written from those two lines, DRV-03, DRV-07 and DRV-12, the page "Take the
// agent yourself", references/requests.md (holds/), references/pause.md and
// references/fake-city.md. No script source was read, and the tests were
// written without running the driver.
//
// "It sends nothing" is read from the calls that reach the fake City; each such
// test ends the hold and then sees the driver take the agent again, so a driver
// that does nothing at all fails it. DRV-36: each loss is run with
// `"takeback": false` and, as a control, without it.
import fs from 'node:fs';
import path from 'node:path';
import { setup, run, start, callsOf, events, assert, brief, waitFor, sleep, readReleased, writePause } from './lib.mjs';
import { LEASE_GONE } from './reset.test.mjs';
import {
  show, short, sentIn, LOOP, buyer, CART, cityWorld, PLAN, writeWhole, drive, end, ticks, since, gathers, connects, gathered, planGoesOn,
  type, verdict, does, otherProgram, worldOf, holdFile, inMs, writeHold, dropHold, letGo, snapshot, diffOf, ms,
} from './request-helpers.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });

const H = 3600e3;
const pauseFile = (dir) => path.join(dir, 'PAUSE');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const json = (f) => { try { return JSON.parse(read(f)); } catch { return null; } };
const bobs = (dir, untilMs = 20 * 60e3) => { writePause(dir, { by: 'bob', at: new Date().toISOString(), until: inMs(untilMs) }); return read(pauseFile(dir)); };
// `until` is `minutes` after `at`, and `at` is now.
function rightTimes(h, minutes, r, what) {
  assert(h && ms(h.at) >= r.t0 - 1000 && ms(h.at) <= r.t1 + 1000, `${what}: at is not the time it was typed: ${show(h)}`);
  assert(Math.abs(ms(h.until) - ms(h.at) - minutes * 60e3) < 5000 && /Z$/.test(h.until), `${what}: until is not ${minutes} minutes later: ${show(h)}`);
}
const taken = (dir, n) => waitFor(() => connects(dir).length >= n, 45000, `connect number ${n}`);
// For `forMs` nothing but reads reaches the City.
async function quiet(dir, t0, forMs, what) {
  await sleep(forMs);
  const sent = sentIn(since(dir, t0));
  assert(sent.length === 0, `${what}: sent ${brief(sent)}`);
}

// ---------- DRV-30: hold and release ----------
t(['DRV-30', 'DRV-03'], 'hold race 5 with a driver running: holds/race.json for 5 minutes, done: only with RELEASED released: true and holds.race equal to its at, one disconnect, nothing sent while it lasts; release race removes the file and the driver takes the agent again', async () => {
  await drive({}, async (dir) => {
    const r = await does(dir, 'hold race 5');
    const rel = readReleased(dir);
    const h = json(holdFile(dir, 'race'));
    rightTimes(h, 5, r, 'holds/race.json');
    assert(rel?.released === true && rel.holds?.race === h.at, `it said done: but RELEASED is ${show(rel)}, the hold's at is ${h.at}`);
    const d = callsOf(dir).filter((c) => c.cmd === 'disconnect');
    assert(d.length === 1 && d[0].t >= r.t0, `disconnects: ${brief(d) || 'none'}`);
    await quiet(dir, r.t1, 6000, 'during the hold');
    const n = connects(dir).length;
    const e = await does(dir, 'release race');
    assert(!fs.existsSync(holdFile(dir, 'race')), 'release left the file');
    await taken(dir, n + 1);
    await planGoesOn(dir, e.t0);
  });
});
t(['DRV-30'], 'no driver runs: hold and pause say done: at once and write their file; release and resume remove it; nothing is sent', async () => {
  const dir = setup({ w: cityWorld(), config: PLAN });
  const a = await does(dir, 'hold race 30');
  rightTimes(json(holdFile(dir, 'race')), 30, a, 'holds/race.json');
  const b = await does(dir, 'pause 60');
  rightTimes(json(pauseFile(dir)), 60, b, 'PAUSE');
  for (const r of [a, b]) assert(r.t1 - r.t0 < 30000, `"${r.cmd}" took ${(r.t1 - r.t0) / 1000} s with no driver to wait for`);
  await does(dir, 'release race');
  assert(!fs.existsSync(holdFile(dir, 'race')) && fs.existsSync(pauseFile(dir)), '"release race" must remove holds/race.json and leave PAUSE');
  await does(dir, 'resume');
  assert(!fs.existsSync(pauseFile(dir)), 'resume left PAUSE');
  assert(callsOf(dir).length === 0, `sent: ${brief(callsOf(dir))}`);
});
t(['DRV-30'], 'names and minutes: 1 and 32 characters, digits and "-", 1 and 720 minutes are taken; a capital, a space, "!", "_", 33 characters, "../x", no name, and 0, 721, 1.5, ten or no minutes are refused and no file changes; the same for pause with 1 and 1440 against 0, 1441, 1.5 and ten', async () => {
  const dir = setup({ w: cityWorld(), config: PLAN });
  const own = { test: false };
  const before = snapshot(dir);
  for (const args of [['Race', '5'], ['my race', '5'], ['race!', '5'], ['my_race', '5'], ['x'.repeat(33), '5'], ['../x', '5'], ['', '5'], ['race', '0'], ['race', '721'], ['race', '1.5'], ['race', 'ten'], ['race'], []]) verdict(await type(dir, ['hold', ...args], own), 'not done');
  for (const m of ['0', '1441', '1.5', 'ten']) verdict(await type(dir, ['pause', m], own), 'not done');
  const d = diffOf(before, snapshot(dir));
  assert(d.length === 0 && !fs.existsSync(path.join(dir, 'x.json')), `a refused hold or pause changed ${d.join(', ')}`);
  for (const [name, m] of [['a', 1], ['race-2-of-9', 720], ['x'.repeat(32), 5]]) {
    const r = await does(dir, ['hold', name, String(m)], own);
    rightTimes(json(holdFile(dir, name)), m, r, `hold ${name} ${m}`);
  }
  for (const m of [1, 1440]) { const r = await does(dir, ['pause', String(m)], own); rightTimes(json(pauseFile(dir)), m, r, `pause ${m}`); await does(dir, 'resume', own); }
});
t(['DRV-30'], 'a hold that runs out: the driver takes the agent again by itself, and not before the time', async () => {
  await drive({}, async (dir) => {
    await does(dir, 'hold race 0.15');
    const until = ms(json(holdFile(dir, 'race')).until);
    await taken(dir, 2);
    assert(connects(dir)[1].t >= until - 100, `it connected ${until - connects(dir)[1].t} ms before the hold ended`);
    await planGoesOn(dir, until - 100);
  });
});
t(['DRV-30'], 'a second hold with the same name takes the place of the first: hold race 30, then hold race 0.15: RELEASED answers the new one, and the driver takes the agent when the new one ends', async () => {
  await drive({}, async (dir) => {
    await does(dir, 'hold race 30');
    const old = json(holdFile(dir, 'race'));
    const r = await does(dir, 'hold race 0.15');
    const h = json(holdFile(dir, 'race'));
    rightTimes(h, 0.15, r, 'holds/race.json');
    assert(h.at !== old.at, 'holds/race.json is still the first hold');
    await taken(dir, 2);
    assert(connects(dir)[1].t >= ms(h.until) - 100, `it connected ${ms(h.until) - connects(dir)[1].t} ms before the new hold ended`);
  });
});
t(['DRV-30', 'DRV-03'], 'a hold that is there before the driver starts: it sends nothing at all, RELEASED answers the hold (released: true); when the file goes, it connects and works', async () => {
  let h;
  await drive({ before: (dir) => { h = writeHold(dir, 'race', 10 * 60e3); }, ready: (dir) => readReleased(dir) }, async (dir) => {
    await letGo(dir, 'race', h.at);
    await sleep(4000);
    const sent = sentIn(callsOf(dir));
    assert(sent.length === 0, `sent under a hold from before the start: ${brief(sent)}`);
    dropHold(dir, 'race');
    await taken(dir, 1);
    await gathered(dir, 'pine_logs');
  });
});
for (const first of ['hold', 'PAUSE']) t(['DRV-30', 'DRV-04', 'DRV-03'], `a ${first} from before the start, and another program has a session in the same skill folder: the driver sends no disconnect, at its start, for a hold that comes after it, or when it is stopped in it, and the session stays open; once they are gone a driver connects`, async () => {
  const session = (dir, when) => assert(!callsOf(dir).some((c) => c.cmd === 'disconnect') && worldOf(dir).connected === true, `${when}: ${brief(sentIn(callsOf(dir))) || 'nothing sent'}; the other program's session is ${worldOf(dir).connected ? 'open' : 'gone'}`);
  for (const stop of [true, false]) {
    let h;
    await drive({ before: async (dir) => { if (first === 'hold') h = writeHold(dir, 'race', 10 * 60e3); else { h = { by: 'bob', at: new Date().toISOString(), until: inMs(10 * 60e3) }; writePause(dir, h); } await otherProgram(dir); }, ready: (dir) => readReleased(dir) }, async (dir, p) => {
      if (first === 'hold') await letGo(dir, 'race', h.at); else await waitFor(() => { const r = readReleased(dir); return r?.for === h.at && r.released === true; }, 40000, 'RELEASED to answer the PAUSE with released: true');
      await sleep(2000);
      session(dir, 'after the start');
      await letGo(dir, 'anna', writeHold(dir, 'anna', 10 * 60e3).at);
      await sleep(1000);
      session(dir, 'after a hold that came later');
      if (stop) { await end(p); return session(dir, `stopped (SIGINT) during the ${first}`); }
      dropHold(dir, 'race'); dropHold(dir, 'anna'); fs.rmSync(pauseFile(dir), { force: true });
      await taken(dir, 1);
      await gathered(dir, 'pine_logs');
    });
  }
});
t(['DRV-30'], 'two holds and a pause: RELEASED names both holds and answers the pause too; with one hold released, then the pause ended, the agent stays free; the driver takes it only when the last hold is gone', async () => {
  await drive({}, async (dir) => {
    const first = await does(dir, 'hold race 30');
    await does(dir, 'hold anna 30');
    await does(dir, 'pause 30');
    const rel = readReleased(dir);
    const [a, b, p] = [json(holdFile(dir, 'race')), json(holdFile(dir, 'anna')), json(pauseFile(dir))];
    assert(rel.released === true && rel.holds?.race === a.at && rel.holds?.anna === b.at && rel.for === p.at, `RELEASED is ${show(rel)}; the holds' at: race ${a.at}, anna ${b.at}; the pause's: ${p.at}`);
    await does(dir, 'release race');
    assert(!json(holdFile(dir, 'race')) && json(holdFile(dir, 'anna')) && json(pauseFile(dir)), '"release race" must remove only holds/race.json');
    await quiet(dir, first.t1, 6000, 'with one hold of two released');
    await does(dir, 'resume');
    assert(json(holdFile(dir, 'anna')), 'resume removed a hold');
    await quiet(dir, first.t1, 6000, 'with the pause ended and one hold left');
    await does(dir, 'release anna');
    await taken(dir, 2);
    await planGoesOn(dir, first.t1);
  });
});

// ---------- DRV-30: files that are not as they should be ----------
const DAYS = (n) => JSON.stringify({ by: 'x', at: new Date().toISOString(), until: inMs(n * 24 * H) });
t(['DRV-30'], 'files that hold: not JSON, {} with no until, an until that is no time, one 2 days ago that names no zone, until 3 days ahead, not JSON but 11 hours old: no connect, and RELEASED names the hold with its at (the file\'s time when it has none); with the file gone the driver connects', async () => {
  const bad = [];
  for (const [what, text, ageMs] of [['not JSON', 'back in 5 minutes', 0], ['no until', '{"by":"x"}', 0], ['until "tomorrow"', '{"by":"x","until":"tomorrow"}', 0], ['until 2 days ago, no zone', JSON.stringify({ by: 'x', until: inMs(-48 * H).slice(0, 19) }), 0], ['until 3 days ahead', DAYS(3), 0], ['not JSON, 11 hours old', '{"by":', 11 * H], ['until 3 days ahead, the file 11 hours old', DAYS(3), 11 * H]]) {
    try {
      await drive({ before: (dir) => writeWhole(holdFile(dir, 'odd'), text, { ageMs }), ready: (dir) => readReleased(dir) || connects(dir).length }, async (dir) => {
        const rel = await letGo(dir, 'odd');
        const want = json(holdFile(dir, 'odd'))?.at ?? fs.statSync(holdFile(dir, 'odd')).mtime.toISOString();
        assert(Math.abs(ms(rel.holds.odd) - ms(want)) < 1000, `RELEASED.holds.odd is ${show(rel.holds.odd)}, want ${want}`);
        await sleep(1500);
        assert(connects(dir).length === 0, 'the driver connected');
        dropHold(dir, 'odd');
        await taken(dir, 1);
      });
    } catch (e) { bad.push(`${what}: ${e.message}`); }
  }
  assert(bad.length === 0, bad.join('\n       '));
});
t(['DRV-30'], 'files that don\'t hold: not JSON, no until, and until 3 days ahead, each with a file time 13 hours ago; an until that has passed; a file that does not end in .json: the driver works', async () => {
  for (const [what, text, ageMs, name = 'odd.json'] of [['not JSON, 13 hours old', 'back soon', 13 * H], ['no until, 13 hours old', '{"by":"x"}', 13 * H], ['until 3 days ahead, the file 13 hours old', DAYS(3), 13 * H], ['until passed', JSON.stringify({ by: 'x', at: inMs(-60e3), until: inMs(-1000) }), 0], ['half.tmp', DAYS(0.1), 0, 'half.tmp']]) {
    await drive({ before: (dir) => writeWhole(path.join(dir, 'holds', name), text, { ageMs }) }, async (dir) => {
      await ticks(dir, 1);
      assert(connects(dir).length === 1 && gathers(dir).length >= 1, 'it does not work');
    }).catch((e) => { throw new Error(`${what}: ${e.message}`); });
  }
});
t(['DRV-30'], 'no hold lasts longer than 12 hours after its file time: one that can\'t be read and one with until 3 days ahead, both 12 hours old in 10 s: held until then, then the driver takes the agent', async () => {
  for (const text of ['back soon', DAYS(3)]) {
    let ends;
    await drive({ before: (dir) => { ends = Date.now() + 10000; writeWhole(holdFile(dir, 'odd'), text, { ageMs: 12 * H - 10000 }); }, ready: (dir) => readReleased(dir) || connects(dir).length }, async (dir) => {
      await taken(dir, 1);
      const c = connects(dir)[0];
      assert(c.t >= ends - 1500, `it connected ${((ends - c.t) / 1000).toFixed(1)} s before the 12 hours were over (${text.slice(0, 20)})`);
      await gathered(dir, 'pine_logs');
    });
  }
});

// ---------- DRV-30: done: only when the agent is free ----------
t(['DRV-30', 'DRV-03'], 'the City\'s disconnect fails: hold and pause say not done:, RELEASED says released: false, and both files stay; once a disconnect works, RELEASED answers both and the next hold says done:', async () => {
  await drive({ rules: { fail: { disconnect: { stderr: 'disconnect failed: HTTP 500' } } } }, async (dir) => {
    verdict(await type(dir, 'hold race 30', { wait: 8 }), 'not done', { say: false });
    const h = json(holdFile(dir, 'race'));
    assert(h && ms(h.until) > Date.now(), 'the hold file did not stay');
    assert(readReleased(dir)?.released === false, `RELEASED after a failed disconnect: ${show(readReleased(dir))}`);
    verdict(await type(dir, 'pause 30', { wait: 8 }), 'not done', { say: false });
    const p = json(pauseFile(dir));
    assert(p && json(holdFile(dir, 'race')), 'the PAUSE or the hold file did not stay');
    writeWhole(path.join(dir, 'rules.json'), '{}');
    await letGo(dir, 'race', h.at);
    await waitFor(() => readReleased(dir)?.for === p.at, 20000, 'RELEASED to answer the pause');
    await does(dir, 'hold anna 30');
  });
});
t(['DRV-30'], 'RELEASED of an older hold or pause is not taken for an answer: with the driver stopped in its tracks (SIGSTOP), hold and pause say not done: though RELEASED says released: true, and their files stay; when the driver goes on, it answers both', async () => {
  await drive({}, async (dir, p) => {
    p.child.kill('SIGSTOP');
    const old = inMs(-10 * 60e3);
    writeWhole(path.join(dir, 'RELEASED'), JSON.stringify({ at: old, for: old, by: 'owner', stoppedWork: false, released: true, holds: { race: old } }));
    verdict(await type(dir, 'hold race 30', { wait: 4 }), 'not done', { say: false });
    verdict(await type(dir, 'pause 30', { wait: 4 }), 'not done', { say: false });
    const [h, q] = [json(holdFile(dir, 'race')), json(pauseFile(dir))];
    assert(h && q, `the files did not stay: hold ${show(h)}, PAUSE ${show(q)}`);
    p.child.kill('SIGCONT');
    await letGo(dir, 'race', h.at);
    await waitFor(() => readReleased(dir)?.for === q.at, 30000, 'RELEASED to answer the pause');
  });
});

// No driver runs: "hold race 5" and "pause 5" both give `want`; their files are taken away again.
async function bothSay(dir, want, what) {
  for (const line of ['hold race 5', 'pause 5']) {
    const r = await type(dir, line, { wait: 5 });
    try { verdict(r, want, { say: false }); } catch (e) { throw new Error(`${what}: ${e.message}`); }
  }
  dropHold(dir, 'race'); fs.rmSync(pauseFile(dir), { force: true });
}
const statusFile = (dir) => path.join(dir, 'status.json');
t(['DRV-30', 'DRV-04'], 'the last driver was stopped and the City\'s disconnect failed: no driver runs, and hold and pause say not done:; after another driver has run and handed the agent back, they say done:', async () => {
  let dir;
  await drive({ rules: { fail: { disconnect: { stderr: 'disconnect failed: HTTP 500' } } } }, async (d, p) => {
    dir = d;
    const r = await end(p);
    assert(r.code === 1, `setup: a failed final disconnect must exit 1 (DRV-04), it was ${r.code}`);
  });
  await bothSay(dir, 'not done', 'the last driver could not hand the agent back');
  writeWhole(path.join(dir, 'rules.json'), '{}');
  const t1 = Date.now();
  const p = start(dir, LOOP, { timeoutMs: 120000 });
  try { await gathered(dir, 'pine_logs', t1); } finally { await end(p); }
  await bothSay(dir, 'done', 'the last driver handed the agent back');
});
t(['DRV-30'], 'the last driver was killed (SIGKILL) with the agent in its hands: hold and pause say not done:; each sign alone is enough: held true in status.json with no RELEASED, or RELEASED with released: false; with neither, they say done:', async () => {
  let dir;
  await drive({}, async (d, p) => { dir = d; p.child.kill('SIGKILL'); await p.done; });
  const st = json(statusFile(dir));
  assert(st?.held === true, `setup: status.json of a driver killed at work says held ${show(st?.held)}, the line says true`);
  await bothSay(dir, 'not done', 'killed, as it left the folder');
  const old = inMs(-60e3);
  const relIs = (released) => { const f = path.join(dir, 'RELEASED'); if (released == null) fs.rmSync(f, { force: true }); else writeWhole(f, JSON.stringify({ at: old, for: old, by: 'owner', stoppedWork: false, released, holds: {} })); };
  for (const [held, released, want] of [[true, null, 'not done'], [false, false, 'not done'], [false, null, 'done'], [false, true, 'done']]) {
    writeWhole(statusFile(dir), JSON.stringify({ ...st, held }));
    relIs(released);
    await bothSay(dir, want, `held ${held}, RELEASED ${released == null ? 'not there' : `released: ${released}`}`);
  }
  assert(sentIn(callsOf(dir)).every((c) => c.cmd !== 'disconnect'), 'something sent a disconnect');
});

// ---------- DRV-30: pause, resume, and what belongs to someone else ----------
t(['DRV-30', 'DRV-03'], 'pause 5 with a driver running: done: only with RELEASED for that very pause; nothing sent; resume ends it. pause and pause.mjs are one thing: "pause.mjs . off" ends a pause, and resume ends a "pause.mjs . 5"', async () => {
  await drive({}, async (dir) => {
    const r = await does(dir, 'pause 5');
    const q = json(pauseFile(dir));
    rightTimes(q, 5, r, 'PAUSE');
    const rel = readReleased(dir);
    assert(rel?.for === q.at && rel.released === true, `it said done: but RELEASED is ${show(rel)}, the pause's at is ${q.at}`);
    await quiet(dir, r.t1, 6000, 'during the pause');
    const n = connects(dir).length;
    const off = await run(dir, ['.', 'off'], { script: 'pause.mjs', timeoutMs: 30000 });
    assert(off.code === 0 && !fs.existsSync(pauseFile(dir)), `"pause.mjs . off" did not end a "pause 5": exit ${off.code}: ${short(off.out)}`);
    await taken(dir, n + 1);
    const on = await run(dir, ['.', '5'], { script: 'pause.mjs', timeoutMs: 60000 });
    assert(on.code === 0 && fs.existsSync(pauseFile(dir)), `setup: pause.mjs . 5: exit ${on.code}: ${short(on.out)}`);
    const t1 = Date.now();
    await does(dir, 'resume');
    assert(!fs.existsSync(pauseFile(dir)), 'resume did not end a "pause.mjs . 5"');
    await taken(dir, n + 2);
    await planGoesOn(dir, t1);
  });
});
t(['DRV-30'], 'what belongs to someone else stays byte for byte: pause and resume leave a PAUSE by bob and say not done:, release leaves the other holds and PAUSE, release of a name that is not there leaves all and says done:', async () => {
  const dir = setup({ w: cityWorld(), config: PLAN });
  writeHold(dir, 'race', 20 * 60e3);
  writeHold(dir, 'race-2', 20 * 60e3);
  writeHold(dir, 'anna', 20 * 60e3);
  bobs(dir);
  const before = snapshot(dir);
  const unchanged = (what, allowed = []) => { const d = diffOf(before, snapshot(dir)).filter((x) => !allowed.includes(x)); assert(d.length === 0, `${what}: ${d.join(', ')}`); };
  verdict(await type(dir, 'pause 5'), 'not done');
  unchanged('"pause 5" over bob\'s PAUSE');
  verdict(await type(dir, 'resume'), 'not done');
  unchanged('"resume" with bob\'s PAUSE');
  await does(dir, 'release nosuch');
  unchanged('"release nosuch"');
  await does(dir, 'release race');
  assert(!fs.existsSync(holdFile(dir, 'race')), '"release race" left holds/race.json');
  unchanged('"release race"', ['holds/race.json (gone)']);
});
t(['DRV-30', 'DRV-26'], 'holds lists who has the agent: both live holds by name and the pause by its owner, not one that has ended; it changes no file', async () => {
  const dir = setup({ w: cityWorld(), config: PLAN });
  const none = await does(dir, 'holds');
  writeHold(dir, 'race', 20 * 60e3);
  writeHold(dir, 'anna', 40 * 60e3);
  writeHold(dir, 'zeppelin', -60e3);
  bobs(dir);
  const before = snapshot(dir);
  const r = await does(dir, 'holds');
  for (const w of ['race', 'anna', 'bob']) assert(new RegExp(`\\b${w}\\b`).test(r.out) && !new RegExp(`\\b${w}\\b`).test(none.out), `holds does not name ${w}: ${short(r.out)}`);
  assert(!/zeppelin/.test(r.out), `holds names a hold that has ended: ${short(r.out)}`);
  const d = diffOf(before, snapshot(dir));
  assert(d.length === 0, `holds changed ${d.join(', ')}`);
});

// ---------- DRV-36: "takeback": false ----------
const NOBODY = { connected: false, lease: null };
const goneOn = (cmd, skip = 1) => ({ steps: [{ id: 'gone', cmd, skip, stderr: LEASE_GONE }, { id: 'ls', cmd: 'lease-status', times: null, stdout: NOBODY }] });
const FULL = { items: { crystal: 9, log: 30 }, loadAt: 10, merchants: [CART, buyer('Wood Buyer', 'log', 5, 4)] };
const eightTicks = (dir) => run(dir, ['--config', 'driver.json', '--ticks', '8', '--fast'], { timeoutMs: 90000 });
const tail = (dir) => events(dir, 'control_lost').length + ' control_lost; calls: ' + brief(callsOf(dir).slice(-8));
async function stops(what, { over = {}, rules = {}, config = {} }) {
  const dir = setup({ w: cityWorld(over), rules, config: { ...PLAN, takeback: false, ...config } });
  const r = await eightTicks(dir);
  assert(connects(dir).length === 1, `${what}, "takeback": false: ${connects(dir).length} connects, want only the first; ${tail(dir)}`);
  assert(r.code === 1 && events(dir, 'control_lost').length >= 1, `${what}, "takeback": false: exit ${r.code}, want 1 and control_lost; ${tail(dir)}`);
  assert(!/^TAKEBACK:/m.test(r.err), `${what}, "takeback": false: ${short(r.err)}`);
  return dir;
}
async function takesBack(what, { over = {}, rules = {}, config = {} }) {
  const dir = setup({ w: cityWorld(over), rules, config: { ...PLAN, ...config } });
  const r = await eightTicks(dir);
  const c = connects(dir);
  assert(r.code === 0 && c.length === 2, `control (${what}, takeback ${config.takeback ?? 'left out'}): exit ${r.code}, ${c.length} connects, want 0 and 2, or the test with false shows nothing; ${tail(dir)}`);
  assert(sentIn(since(dir, c[1].t)).some((x) => x.cmd === 'gather' || x.cmd === 'trade'), `control (${what}): it did not go on after the takeback; ${tail(dir)}`);
}
for (const [what, loss] of [
  ['the lease is no longer active on a gather, with no 5xx', { rules: goneOn('gather') }],
  ['the lease is no longer active on a sale', { rules: goneOn('trade', 0), over: FULL }],
  ['a City reset (a 502, then the lease is gone)', { over: { cityResetOn: 'gather' } }],
  ['its own lease ran out', { over: { expireOn: 'gather' } }],
]) {
  t(['DRV-36', 'DRV-12'], `${what}: with "takeback": false it stops (exit 1, control_lost, no second connect); without it, or with true, it takes the agent back`, async () => {
    await stops(what, loss);
    await takesBack(what, loss);
    if (what.startsWith('the lease is no longer active on a gather')) await takesBack(what, { ...loss, config: { takeback: true } });
  });
}
t(['DRV-36', 'DRV-07'], '"takeback": false and lost control (control_lost on a gather, "control session changed" on a read): stops with exit 1 and control_lost, no second connect', async () => {
  await stops('control_lost on a gather', { rules: { fail: { gather: { skip: 1, stderr: 'control_lost: another controller has this agent' } } } });
  await stops('control session changed on a read', { rules: { fail: { needs: { skip: 1, stderr: 'control session changed' } } } });
});
t(['DRV-36', 'DRV-30'], '"takeback": false: after a hold, and after a PAUSE, has ended it connects again and works; a lease lost after that still stops it, with no further connect', async () => {
  const dir = setup({ w: cityWorld(), config: { ...PLAN, takeback: false } });
  const p = start(dir, LOOP, { timeoutMs: 200000 });
  let r;
  try {
    await gathered(dir, 'pine_logs');
    await letGo(dir, 'race', writeHold(dir, 'race', 20 * 60e3).at);
    const t1 = Date.now();
    dropHold(dir, 'race');
    await taken(dir, 2);
    await planGoesOn(dir, t1);
    const at = new Date().toISOString();
    writePause(dir, { by: 'bob', at, until: inMs(5000) });
    await waitFor(() => readReleased(dir)?.for === at, 30000, 'RELEASED for the pause');
    const t2 = Date.now();
    await taken(dir, 3);
    await planGoesOn(dir, t2);
    assert(events(dir, 'control_lost').length === 0, 'control_lost after a hold or a pause');
    writeWhole(path.join(dir, 'rules.json'), JSON.stringify(goneOn('gather', 0)));
    r = await Promise.race([p.done, sleep(40000).then(() => null)]);
    assert(r, 'the driver still runs 40 s after its lease was lost');
  } finally { await end(p); }
  const said = [...r.out.split('\n'), ...(read(path.join(dir, 'log.jsonl')) || '').split('\n')].filter((l) => /takeback/.test(l) && /nothing yet|do(es)? nothing/i.test(l));
  assert(said.length === 0, `the driver says that takeback does nothing: ${short(said[0])}`);
  assert(r.code === 1 && events(dir, 'control_lost').length >= 1 && connects(dir).length === 3, `after the loss: exit ${r.code}, ${connects(dir).length} connects (want 3); ${tail(dir)}`);
});
t(['DRV-36'], 'takeback set to false while the driver runs counts from the next tick (SKILL.md: every such field is reread): a lease lost after that stops it', async () => {
  const dir = setup({ w: cityWorld(), config: PLAN });
  const p = start(dir, LOOP, { timeoutMs: 120000 });
  let r;
  try {
    await gathered(dir, 'pine_logs');
    const f = path.join(dir, 'driver.json');
    writeWhole(f, JSON.stringify({ ...json(f), takeback: false }, null, 2));
    await waitFor(() => events(dir, 'config_changed').some((l) => (l.fields || []).includes('takeback')), 30000, 'config_changed with takeback');
    writeWhole(path.join(dir, 'rules.json'), JSON.stringify(goneOn('gather', 0)));
    r = await Promise.race([p.done, sleep(40000).then(() => null)]);
    assert(r, 'the driver still runs 40 s after its lease was lost');
  } finally { await end(p); }
  assert(r.code === 1 && connects(dir).length === 1, `exit ${r.code}, ${connects(dir).length} connects, want 1 and 1; ${tail(dir)}`);
});
t(['DRV-36', 'DRV-10'], '"takeback" must be true or false: "no" and 0 are refused at start with exit 2, named, and nothing is sent (they would read as a switch that is off)', async () => {
  for (const takeback of ['no', 0]) {
    const dir = setup({ w: cityWorld(), config: { ...PLAN, takeback } });
    const r = await run(dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 45000 });
    assert(r.code === 2 && r.out.includes('takeback'), `takeback ${show(takeback)}: exit ${r.code}: ${short(r.out)}`);
    assert(sentIn(callsOf(dir)).length === 0, `takeback ${show(takeback)}: sent ${brief(sentIn(callsOf(dir)))}`);
  }
});
