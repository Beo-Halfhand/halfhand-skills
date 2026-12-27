#!/usr/bin/env node
// selftest.mjs: runs driver.mjs against fake-city.mjs in temporary folders. No account, no network
// (the model check uses a tiny server on 127.0.0.1). Prints one line per check and a summary.
//   node selftest.mjs        expect "selftest: N ok, 0 failed"
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonBreakAt, localImports, runnerTakes, checkConfig, plainPath, describePlan, sourceRows, EXAMPLE_CONFIG, readZip, checkCityBundle, citySkillVersion, compareVersions, gitBlobSha, changelogLines, updateUrls, runningDriver, checkSchedule, scheduleStep, statusLines, writeStatus, blockLabel, decide, checkLine, readPause, foodIds, loadConfig, errorLine, DRIVER_VERSION, pauseNames, makeLogger, strictNumber, parseCliNumber, checkAgentId, validTile, validSpace, createGuard, isControlLost, isLeaseLost, disconnectOk, noSession, notHeld, checkUrl, isLeaseGone, city5xx, leaseGoneVerdict, isTrouble, KICKBACK_MS, KICKBACK_QUIET_MS, takeDriverLock, dropDriverLock, sale, checkSell, netAfterFee, bagShows, cityRefused, plainTodo, makeCity, windowsPathProblem, readNeedsControl, cannotReadLine, updateSkillLines } from './driver.mjs';
process.env.CITY_STARTER_TEST = '1';   // lets the children take the test-only flags (--fast, --crash-after)

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPS = [];
const tmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TEMPS.push(d); return d; };
let ok = 0, failed = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || !extra ? '' : `  (${extra})`}`); };
let skipped = 0;
// Two rules for every check with a running driver (2026-12-26, after a release that was red by chance): it waits for what it needs to see, never for a
// number of seconds, and a new one never writes a file that the running program writes too (the made-up City writes world.json back on every command).
const WAITS = [], when = (look, ms = 120_000) => { const w = waits(look, ms); WAITS.push(w); return w; };   // the end of this file waits for all of them: one that gives up late counts too
const waits = async (look, ms) => { for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 20))) { let v; try { v = look(); } catch { /* not yet */ } if (v) return v; if (Date.now() > end) { check('it came to what the test waits for', false, `not in ${ms / 1000} s: ${look}`); return null; } } };
const gone = (kid) => (kid.exitCode !== null || kid.signalCode !== null ? null : new Promise((r) => kid.on('exit', r)));   // also when it ended before anybody asked
const said = (dir, event, n = 1) => fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').split('\n').filter((l) => l.includes(`"event":"${event}"`)).length >= n;
const released = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED'), 'utf8'));
const skip = (name, why) => { skipped++; console.log(`skip ${name}: ${why}`); };

const MERCHANTS = [
  { name: 'Noodle Cart', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 } },
  { name: 'Wood Buyer', source: 'npc', offer: { acceptsItemId: 'log', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 2 } },
  { name: 'Ore Buyer', source: 'npc', offer: { acceptsItemId: 'ore', acceptsQuantity: 4, paysItemId: 'crystal', paysQuantity: 3 } },
];
const SOURCES = [
  { sourceId: 'deep_ore', skill: 'mining', level: 1, requiredLevel: 10, availableNodeIds: [], failureReason: 'level_too_low', yields: 'gem' },
  { sourceId: 'pine_logs', skill: 'woodcutting', level: 1, requiredLevel: 1, availableNodeIds: ['n1'], failureReason: null, yields: 'log' },
  { sourceId: 'surface_ore', skill: 'mining', level: 1, requiredLevel: 1, availableNodeIds: ['n2'], failureReason: null, yields: 'ore' },
];
const world = (over = {}) => ({ agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: false, activeAction: null, activeModule: null },
  connected: false, hunger: { state: 'normal', value: 10 }, items: { crystal: 10 }, loadAt: 30, merchants: MERCHANTS, sources: SOURCES, ...over });

async function drive({ w, cfg = {}, args = [], env = {}, before }) {
  const dir = tmp('driver-test-');
  const state = path.join(dir, 'world.json'), calls = path.join(dir, 'calls.log');
  fs.writeFileSync(state, JSON.stringify(w));
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ agentId: 'agent-test-1', tickSeconds: 60, jobs: ['deep_ore', 'pine_logs'], ...cfg }));
  if (before) before(dir);
  const res = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', path.join(dir, 'driver.json'), '--fast', ...args],
    { env: { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: state, FAKE_CITY_CALLS: calls, ...env }, timeout: 300_000 },   // only against a hang
    (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stderr, stdout })));
  const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : '');
  const log = read('log.jsonl').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { ...res, dir, log, calls: read('calls.log').trim().split('\n').filter(Boolean), world: JSON.parse(read('world.json')), raw: read('log.jsonl'), read };
}
const acts = (r) => r.log.filter((e) => e.event === 'act');
const sent = (r, cmd) => r.calls.filter((c) => c.split(' ')[0] === cmd);

// ---- the pure decision ----
const S = (o) => ({ notes: [], context: { agent: { isPerformingJob: false, activeAction: null } }, needs: { hunger: { state: 'normal' } },
  inventory: { items: {}, load: { state: 'normal' } }, merchants: { merchants: MERCHANTS }, progression: { capabilities: { sources: SOURCES } }, ...o });
const C = { mode: 'gather', jobs: [], keep: [], food: [] };
check('food is what outlets sell for crystal', JSON.stringify(foodIds(C, MERCHANTS)) === '["noodles"]');
check('food list in config wins', JSON.stringify(foodIds({ ...C, food: ['fish'] }, MERCHANTS)) === '["fish"]');
check('hungry with food: eat', decide(S({ needs: { hunger: { state: 'hungry' } }, inventory: { items: { noodles: 1 }, load: { state: 'normal' } } }), C).act?.[0] === 'eat');
check('hungry, no food, can pay: buy the cheapest food',
  JSON.stringify(decide(S({ needs: { hunger: { state: 'starving' } }, inventory: { items: { crystal: 5 }, load: { state: 'normal' } } }), C).act) === '["trade","Noodle Cart","crystal",3]');
{ const s = S({ needs: { hunger: { state: 'hungry' } }, inventory: { items: { crystal: 1 }, load: { state: 'normal' } } });
  const d = decide(s, C);
  check('hungry, no food, can\'t pay: works to earn and says so', d.act?.[0] === 'gather' && s.notes.some((n) => n.includes('no affordable seller'))); }
check('loaded: sells whole batches of the heaviest item',
  JSON.stringify(decide(S({ inventory: { items: { log: 12, ore: 3 }, load: { state: 'loaded', heaviestItem: 'log' } } }), C).act) === '["trade","Wood Buyer","log",10]');
check('loaded: never sells a kept item',
  JSON.stringify(decide(S({ inventory: { items: { log: 12, ore: 9 }, load: { state: 'loaded', heaviestItem: 'log' } } }), { ...C, keep: ['log'] }).act) === '["trade","Ore Buyer","ore",8]');
check('loaded: never sells food or crystal',
  decide(S({ inventory: { items: { noodles: 40, crystal: 90 }, load: { state: 'loaded', heaviestItem: 'noodles' } } }), C).act?.[0] === 'gather');
check('already working: waits', !!decide(S({ context: { agent: { isPerformingJob: true } } }), C).wait);
check('mid-action: waits', !!decide(S({ context: { agent: { activeAction: { kind: 'gather' } } } }), C).wait);
check('event lock: waits even when hungry', !!decide(S({ context: { agent: { activeModule: { locksCommonActions: true } } }, needs: { hunger: { state: 'starving' } } }), C).wait);
{ const s = S(); const d = decide(s, { ...C, jobs: ['deep_ore', 'pine_logs'] });
  check('job list: skips a blocked source and says why', d.act?.[1] === 'pine_logs' && s.notes.some((n) => n.includes('deep_ore') && n.includes('level_too_low'))); }
{ const s = S(); const d = decide(s, { ...C, jobs: ['moon_rock'] });
  check('job list: unknown source logged, then waits', !!d.wait && s.notes.some((n) => n.includes('moon_rock') && n.includes('not offered'))); }
check('work mode: profession work', decide(S(), { ...C, mode: 'work' }).act?.[0] === 'work');
check('mid-action: no eat or trade either (a new action would replace it)',
  !!decide(S({ context: { agent: { activeAction: { kind: 'move' } } }, needs: { hunger: { state: 'starving' } }, inventory: { items: { noodles: 2, log: 40 }, load: { state: 'loaded', heaviestItem: 'log' } } }), C).wait);
check('on a profession job: eating may interrupt it', decide(S({ context: { agent: { isPerformingJob: true } }, needs: { hunger: { state: 'hungry' } }, inventory: { items: { noodles: 1 }, load: { state: 'normal' } } }), C).act?.[0] === 'eat');
check('hungry, no food, can\'t pay, has something to sell: sells first',
  JSON.stringify(decide(S({ needs: { hunger: { state: 'starving' } }, inventory: { items: { crystal: 1, log: 6 }, load: { state: 'normal', heaviestItem: 'log' } } }), C).act) === '["trade","Wood Buyer","log",5]');
check('overburdened with nothing to sell: waits instead of gathering more',
  !!decide(S({ inventory: { items: { log: 99 }, load: { state: 'overburdened', heaviestItem: 'log' } } }), { ...C, keep: ['log'] }).wait);
{ const m = [{ name: 'Wood Buyer', source: 'npc', offer: { acceptsItemId: 'log', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 2 }, trade: { merchantName: 'Wood Buyer (east)', itemId: 'log', quantity: 5 } }];
  check('trade: copies merchantName and quantity from the offer\'s own trade object',
    JSON.stringify(decide(S({ merchants: { merchants: m }, inventory: { items: { log: 11 }, load: { state: 'loaded', heaviestItem: 'log' } } }), C).act) === '["trade","Wood Buyer (east)","log",10]'); }
check('helper errors: the error line wins over Node\'s version line',
  errorLine('file:///x/fake.mjs:3\n    at foo (x.mjs:1)\nError: ENOENT: no such file\n\nNode.js v26.12.1\n', 'x') === 'Error: ENOENT: no such file');
const facts = ['hunger is normal', 'carrying 12 log'];
check('journal: an invented number is rejected', !checkLine('I chopped 40 logs at dawn', facts, []).ok);
check('journal: a number from the facts is fine', checkLine('Twelve? No: 12 log on my back.', facts, []).ok);
check('journal: "2" is not accepted just because "12" is in the facts', !checkLine('I felled 2 pines.', facts, []).ok);
check('journal: empty is rejected', checkLine('  ', facts, []).why === 'empty reply');
check('journal: a repeat is rejected', !checkLine('Same old day.', facts, ['same old day.']).ok);
check('journal: too long is rejected', !checkLine('x'.repeat(201), facts, []).ok);

// ---- PAUSE file ----
{ const d = tmp('pause-');
  fs.writeFileSync(path.join(d, 'PAUSE'), '');
  const p = readPause(d);
  check('PAUSE: an empty file (touch) pauses, by unknown', p && !p.expired && p.by.startsWith('unknown'));
  fs.writeFileSync(path.join(d, 'PAUSE'), JSON.stringify({ by: 'me', until: new Date(Date.now() - 1000).toISOString() }));
  check('PAUSE: past its until is expired', readPause(d).expired); }

// ---- whole runs against the fake City ----
{ const r = await drive({ w: world(), args: ['--ticks', '2'] });
  check('run: connects first and disconnects at the end', r.calls[0] === 'connect agent-test-1' && r.calls.at(-1) === 'disconnect');
  check('run: gathers the first open job in the list', acts(r)[0]?.act?.join(' ') === 'gather pine_logs' && acts(r)[0].result === 'confirmed');
  check('run: the gain is measured from inventory, not assumed', r.log.some((e) => e.event === 'inventory_changed' && e.delta.log === 1)); }
{ const r = await drive({ w: world({ hunger: { state: 'hungry', value: 80 }, items: { crystal: 9 } }), args: ['--ticks', '3'] });
  const a = acts(r).map((e) => e.act[0]);
  check('run: hungry with no food buys, then eats, then works', a.join(',') === 'trade,eat,gather', a.join(',')); }
{ const r = await drive({ w: world({ next: { gather: 'pending' } }), args: ['--once'] });
  check('run: a pending outcome is logged as pending, not done', acts(r)[0]?.result === 'pending' && acts(r)[0].submitted === true); }
{ const r = await drive({ w: world({ next: { gather: 'pending' } }), args: ['--ticks', '4'] });
  const waits = r.log.filter((e) => e.event === 'wait').map((e) => e.why);
  check('run: after pending it waits (mid-action, then holds) and does not resend at once',
    sent(r, 'gather').length === 2 && waits.some((w) => w.startsWith('mid-action')) && waits.some((w) => w.includes('still pending')), `${sent(r, 'gather').length} gathers; ${waits.join(' | ')}`); }
{ const r = await drive({ w: world({ agent: { ...world().agent, profession: null } }), cfg: { mode: 'work' }, args: ['--ticks', '6'] });
  check('run: the same failure 3 times in a row backs off', sent(r, 'work').length === 3 && r.log.some((e) => e.event === 'backoff')); }
{ const r = await drive({ w: world(), args: ['--ticks', '3'] });
  check('run: a note is logged when it changes, not every tick', r.log.filter((e) => e.event === 'note' && e.note.startsWith('skipped deep_ore')).length === 1); }
{ const r = await drive({ w: world({ refuseConnectAfter: 1, expireOn: 'gather' }), args: ['--ticks', '10'] });
  const rc = r.log.filter((e) => e.event === 'reconnect' || e.event === 'connect_failed');
  check('lease: our own lease expiring gets ONE reconnect, and a refusal is logged with its reason', r.log.some((e) => e.event === 'lease_lost' && /lease expired/.test(e.error)) && rc.some((e) => e.event === 'connect_failed' && /session changed/.test(e.error)));
  check('lease: a refused reconnect means someone else has the agent: it stops at once, never fights, never disconnects', r.code === 1 && r.log.some((e) => e.event === 'control_lost') && sent(r, 'disconnect').length === 0 && sent(r, 'connect').length === 2 && /something else has this agent/.test(r.stderr)); }
// finding 4 (fōmz): after control_lost it must NOT reconnect. The old driver reconnected on this very error and retried the action.
{ const r = await drive({ w: world({ loseControlOn: 'gather' }), args: ['--ticks', '6'] });
  check('control_lost: no reconnect, no retry, no disconnect, exit 1, and it says why', sent(r, 'connect').length === 1 && sent(r, 'gather').length === 1 && sent(r, 'disconnect').length === 0 && r.code === 1 && r.log.some((e) => e.event === 'control_lost') && /something else has this agent/.test(r.stderr), r.calls.join(' | ')); }
{ const r = await drive({ w: world({ expireOn: 'gather' }), args: ['--ticks', '3'] });
  check('lease: when our reconnect is granted the action is retried once and the run goes on', r.log.some((e) => e.event === 'reconnect' && e.ok === true) && sent(r, 'connect').length === 2 && r.code === 0); }
// 0.3.1: a City-wide lease reset (4 December 2026, 06:11 UTC: a 502, then every lease dropped at once). Beo's rule: reconnect ONCE when the
// City just answered 5xx and nobody else holds the lease here; anything else that says "lease is no longer active" is still control lost.
{ const GONE = 'direct-control lease is no longer active; another controller may have claimed this agent. Pause the supervisor for that agent or connect to an unsupervised agent.';
  const PAGE = '502  <!DOCTYPE html>\n<html lang="en-US">\n<head><title>city.example | 502: Bad gateway</title></head>\n<body>\n<span class="code-label">Error code 502</span>\n</body>\n</html>';
  check('reset: the lease-gone line is told apart from a definite takeover', isLeaseGone({ error: GONE }) && !isLeaseGone({ error: 'control_lost: another controller took this agent' }) && !isLeaseGone({ error: 'control session changed' }) && !isLeaseGone({ error: 'direct-control lease expired' }));
  check('reset: a 5xx is read from the status the helper printed, a gateway page, "HTTP 503", "504 Gateway Timeout"; a 4xx or a plain error is not one',
    city5xx({ httpStatus: 502, error: '<span class="code-label">Error code 502</span>' }) === 502 && city5xx({ error: '<span class="code-label">Error code 502</span>' }) === 502 && city5xx({ error: 'HTTP 503 Service Unavailable' }) === 503
    && city5xx({ error: '504 Gateway Timeout' }) === 504 && city5xx({ error: '429 Too Many Requests' }) === null && city5xx({ httpStatus: 404, error: GONE }) === null && city5xx({ error: 'agent must be idle' }) === null && city5xx(null) === null);
  check('reset: errorLine keeps the gateway page\'s line, as the 12-04 log showed it', errorLine(PAGE, 'x') === '<span class="code-label">Error code 502</span>', errorLine(PAGE, 'x'));
  const n = 50_000_000, free = { connected: false, lease: null };
  // 0.5.0: the drivers' rule. No 5xx is needed (the 2026-12-09 push gave time-outs); only a real second owner stops it
  const v = (o) => leaseGoneVerdict({ err: GONE, now: n, lease: free, ourSessions: ['s-1'], lastReconnectAt: 0, troubleAt: 0, takebacks: [], ...o });
  check('0.5.0 lease verdict: lease gone, nobody in the lease file, no 5xx at all: take it back', v({}).ok === true);
  check('0.5.0 lease verdict: lease-status shows a session this driver did not make, or cannot be read: stop; its own sessions (any of them) are not someone else',
    v({ lease: { connected: true, lease: { sessionId: 's-other' } } }).ok === false && v({ lease: { error: 'x' } }).ok === false && v({ lease: null }).ok === false && v({ lease: {} }).ok === false
    && v({ lease: { connected: true, lease: { sessionId: 's-1' } } }).ok === true && v({ ourSessions: ['s-0', 's-1'], lease: { connected: true, lease: { sessionId: 's-0' } } }).ok === true && v({ ourSessions: [], lease: { connected: true, lease: null } }).ok === false);
  check('0.5.0 lease verdict: lost again within 2 minutes of its own reconnect with no City trouble between: stop (someone took it back)',
    v({ lastReconnectAt: n - 60_000 }).ok === false && /someone else took it/.test(v({ lastReconnectAt: n - 60_000 }).why) && v({ lastReconnectAt: n - KICKBACK_MS }).ok === true);
  check('0.5.0 lease verdict: within 2 minutes but the City had trouble since the reconnect (a second reset): take it back', v({ lastReconnectAt: n - 60_000, troubleAt: n - 30_000 }).ok === true && v({ lastReconnectAt: n - 60_000, troubleAt: n - 90_000 }).ok === false);
  check('0.5.0 lease verdict: 6 takebacks in the last hour: stop; older ones do not count', v({ takebacks: [1, 2, 3, 4, 5, 6].map((k) => n - k * 60_000) }).ok === false && v({ takebacks: [1, 2, 3, 4, 5, 6].map((k) => n - 3_600_000 - k) }).ok === true);
  check('0.5.0 lease verdict: a definite takeover line is never a reset', v({ err: 'control_lost: another controller took this agent' }).ok === false && v({ err: 'control session changed' }).ok === false);
  check('0.5.0 isTrouble: a 5xx, a time-out, an unreadable answer, a network error are City trouble; a refusal or a 404 is not',
    isTrouble({ httpStatus: 502 }) && isTrouble({ error: 'request timed out' }) && isTrouble({ error: 'x', ambiguous: true }) && isTrouble({ timedOut: true }) && isTrouble({ error: 'TypeError: fetch failed' }) && isTrouble({ error: 'ECONNRESET' })
    && !isTrouble({ error: 'control session changed' }) && !isTrouble({ httpStatus: 404, error: '404 ' }) && !isTrouble({ error: GONE }) && !isTrouble(null));
  { const d = tmp('httpst-'), h = path.join(d, 'h.mjs'); fs.writeFileSync(h, `process.stderr.write(${JSON.stringify(PAGE + '\n')}); process.exitCode = 1;\n`);
    const r = await makeCity({ helper: h, cwd: d })('context');
    check('reset: the helper\'s HTTP status is kept as httpStatus when the error line does not carry it', r.httpStatus === 502 && /Error code 502/.test(r.error) && city5xx(r) === 502, JSON.stringify(r)); }
  { const S = { calls: [] }; const g = createGuard({ dir: tmp('guardgone-'), runner: 'chase', city: async (...a) => { S.calls.push(a[0]); return a[0] === 'move-tile' ? { error: GONE } : { connected: true, released: true }; }, log: () => {}, agentId: 'a' });
    await g.connect(); await g.act('move-tile', 1, 2);
    check('reset: the race kit\'s guard (pig and pup runners) still stops on lease gone: the reset rule is the driver\'s only', g.stop === 'control' && S.calls.filter((c) => c === 'connect').length === 1); } }
{ const r = await drive({ w: world({ cityResetOn: 'context' }), args: ['--ticks', '5'] });
  const rs = r.log.find((e) => e.event === 'city_reset');
  check('reset (fake City drops every lease after a 502, as on 12-04): one reconnect, the action is resent, the run goes on, exit 0',
    r.code === 0 && rs?.after5xx === 502 && r.log.some((e) => e.event === 'reconnect' && e.because === 'city_reset' && e.ok === true) && !r.log.some((e) => e.event === 'control_lost') && sent(r, 'connect').length === 2 && r.calls[r.calls.lastIndexOf('connect agent-test-1') - 1] === 'lease-status' && acts(r).filter((e) => e.result === 'confirmed').length >= 2, r.calls.join(' | '));
  check('reset: the 502 is logged as the read that failed, and the lease-gone action as the reset', r.log.some((e) => e.event === 'read_failed' && /Error code 502/.test(e.error)) && /no longer active/.test(rs?.error ?? '')); }
{ const r = await drive({ w: world({ leaseGoneOn: 'gather' }), args: ['--ticks', '5'] });
  check('0.5.0 reset: lease gone with NO 5xx before it (the 2026-12-09 push, an outside owner\'s log): it takes the agent back, resends, the run goes on, exit 0',
    r.code === 0 && !r.log.some((e) => e.event === 'control_lost') && r.log.some((e) => e.event === 'city_reset' && e.after5xx === null) && r.log.some((e) => e.event === 'reconnect' && e.because === 'city_reset' && e.ok) && sent(r, 'connect').length === 2 && sent(r, 'gather').length >= 2, r.calls.join(' | ')); }
{ const r = await drive({ w: world({ leaseGoneOn: 'gather', leaseGoneTimes: 2 }), cfg: { takebackLog: 'takebacks.md' }, args: ['--ticks', '6'] });
  const tb = r.read('takebacks.md').trim().split('\n');
  check('0.5.0 reset: lost again right after its own reconnect with no City trouble (a kick-back): stop as control lost, exit 1, STOPPED in the takeback file',
    r.code === 1 && r.log.filter((e) => e.event === 'city_reset').length === 1 && r.log.some((e) => e.event === 'note' && /someone else took it/.test(e.note)) && r.log.some((e) => e.event === 'control_lost' && e.afterTakeback === true) && sent(r, 'connect').length === 2 && tb.length === 2 && /STOPPED/.test(tb[1]), r.calls.join(' | ')); }
{ const r = await drive({ w: world({ leaseGoneOn: 'gather', takeoverHere: true }), args: ['--ticks', '5'] });
  check('0.5.0 reset: lease gone and lease-status shows another session (a real second owner): stop, no reconnect, no disconnect, exit 1, and it says why',
    r.code === 1 && r.log.some((e) => e.event === 'control_lost') && r.log.some((e) => e.event === 'note' && /did not make/.test(e.note)) && sent(r, 'connect').length === 1 && sent(r, 'disconnect').length === 0 && !r.log.some((e) => e.event === 'city_reset') && /something else has this agent/.test(r.stderr), r.calls.join(' | ')); }
{ const r = await drive({ w: world({ cityResetOn: 'context', cityResetTimes: 2 }), args: ['--ticks', '10'] });
  check('0.5.0 reset: a second reset (with its own 502) soon after the first is City trouble, not a takeover: taken back twice, exit 0',
    r.code === 0 && r.log.filter((e) => e.event === 'city_reset').length === 2 && !r.log.some((e) => e.event === 'control_lost') && sent(r, 'connect').length === 3, r.calls.join(' | ')); }
{ const r = await drive({ w: world({ cityResetOn: 'context', takeoverHere: true }), args: ['--ticks', '5'] });
  check('reset: after a 502, a lease file holding another session means someone here took it: stop, no reconnect',
    r.code === 1 && r.log.some((e) => e.event === 'note' && /did not make/.test(e.note)) && r.log.some((e) => e.event === 'control_lost') && sent(r, 'connect').length === 1, r.calls.join(' | ')); }
{ const r = await drive({ w: world({ cityResetOn: 'context', leaseStatusFails: true }), args: ['--ticks', '5'] });
  check('reset: when lease-status cannot be read, nobody-else is not known: stop, no reconnect', r.code === 1 && r.log.some((e) => e.event === 'control_lost') && sent(r, 'connect').length === 1); }
{ const r = await drive({ w: world({ cityResetOn: 'context', loseControlOn: 'gather' }), args: ['--ticks', '5'] });
  check('reset: a definite "control_lost" right after a 502 still stops at once', r.code === 1 && r.log.some((e) => e.event === 'control_lost') && !r.log.some((e) => e.event === 'city_reset') && sent(r, 'connect').length === 1); }
{ const r = await drive({ w: world({ cityResetOn: 'context', connect5xxAfterReset: 2 }), args: ['--ticks', '8'] });
  check('reset: the City still 502 on the reconnect: tried again each tick, connected on the third try, run goes on, exit 0',
    r.code === 0 && sent(r, 'connect').length === 4 && r.log.some((e) => e.event === 'reconnect' && e.because === 'city_reset' && e.retried === true) && r.log.some((e) => e.event === 'wait' && /reconnect after the City reset failed/.test(e.why)) && !r.log.some((e) => e.event === 'control_lost'), r.calls.join(' | ')); }
{ const r = await drive({ w: world({ cityResetOn: 'context', connect5xxAfterReset: 999 }), args: ['--ticks', '60'], env: { CITY_STARTER_RESET_RETRY_MS: '400' } });
  check('reset: the City down past the retry window: stop as city_down, exit 1, no disconnect (nothing held), and it says so',
    r.code === 1 && r.log.some((e) => e.event === 'city_down') && r.log.at(-1)?.why === 'city_down' && sent(r, 'disconnect').length === 0 && /would not take a reconnect/.test(r.stderr) && JSON.parse(r.read('status.json')).held === false, `${r.code} ${r.stderr.slice(0, 120)}`); }
// every takeback is loud (Beo, 12-04 13:22): log.jsonl, stderr, and the owner's own takebackLog file
{ const r = await drive({ w: world({ cityResetOn: 'context' }), cfg: { takebackLog: 'takebacks.md' }, args: ['--ticks', '4'] });
  const rs = r.log.find((e) => e.event === 'city_reset'), tb = r.read('takebacks.md');
  check('takeback is loud: city_reset says takeback, the call that got the 5xx, how long before, and what lease-status showed',
    rs?.takeback === true && rs.call5xx === 'context' && rs.after5xx === 502 && Number.isInteger(rs.secondsAfter5xx) && rs.leaseStatus?.connected === false, JSON.stringify(rs));
  check('takeback is loud: a TAKEBACK line on stderr naming the 5xx, the call and lease-status, and that a second loss means restart it yourself',
    /TAKEBACK: agent-test-1: the City said ".*no longer active.*" \d+ s after answering 502 to context; lease-status showed no session/.test(r.stderr) && /restart it yourself/.test(r.stderr), r.stderr.slice(0, 300));
  check('takeback is loud: exactly one line added to the takebackLog file, the same words, with a time', tb.trim().split('\n').length === 1 && /^- \d{4}-\d\d-\d\dT[^ ]+ TAKEBACK: agent-test-1: /.test(tb), tb); }
{ const r = await drive({ w: world({ cityResetOn: 'context', leaseGoneOn: 'gather' }), cfg: { takebackLog: 'takebacks.md' }, args: ['--ticks', '10'] });
  const tb = r.read('takebacks.md').trim().split('\n');
  check('takeback is loud: lost again within 2 minutes with no City trouble, it stops and says so on stderr, in control_lost and in the takebackLog file: restart your driver yourself',
    r.code === 1 && tb.length === 2 && /TAKEBACK/.test(tb[0]) && /STOPPED: agent-test-1 was lost again \d+ min after the last takeback/.test(tb[1]) && /restart your driver yourself/.test(tb[1])
      && r.log.some((e) => e.event === 'control_lost' && e.afterTakeback === true) && /taken the agent back after a City reset earlier in this run\. Restart it yourself/.test(r.stderr), `${r.code} ${tb.join(' / ')}`); }
{ const r = await drive({ w: world({ cityResetOn: 'context' }), cfg: { takebackLog: '.' }, args: ['--ticks', '4'] });
  check('takeback is loud: a takebackLog that cannot be written is noted and does not stop the driver', r.code === 0 && r.log.some((e) => e.event === 'reconnect' && e.because === 'city_reset') && r.log.some((e) => e.event === 'note' && /could not add the takeback line/.test(e.note)), r.stderr.slice(0, 200)); }
{ const r = await drive({ w: world({ leaseGoneOn: 'gather', takeoverHere: true }), cfg: { takebackLog: 'takebacks.md' }, args: ['--ticks', '5'] });
  check('takeback is loud: no takeback, no line (a takeover by another session writes nothing to takebackLog)', r.code === 1 && r.read('takebacks.md') === '' && !/TAKEBACK|STOPPED:/.test(r.stderr)); }
{ const r = await drive({ w: world({}), cfg: { takebackLog: 5 }, args: ['--ticks', '1'] });
  check('takebackLog must be a path: a number is refused at start', r.code !== 0 && /takebackLog must be/.test(r.stderr), r.stderr.slice(0, 200)); }
{ const r = await drive({ w: world({ cityResetOn: 'context', connect5xxAfterReset: 999 }), cfg: { takebackLog: 'takebacks.md' }, args: ['--ticks', '40'], env: { CITY_STARTER_RESET_RETRY_MS: '400' } });
  const tb = r.read('takebacks.md').trim().split('\n');
  check('takeback is loud: a City that never takes the reconnect ends with a STOPPED line in the takebackLog file too (city_down)', r.code === 1 && r.log.some((e) => e.event === 'city_down') && tb.length === 2 && /TAKEBACK/.test(tb[0]) && /STOPPED: agent-test-1: the City did not take a reconnect/.test(tb[1]) && /^STOPPED: agent-test-1: the City did not take a reconnect/m.test(r.stderr), tb.join(' / ')); }
{ const d = tmp('symlink-'), link = path.join(d, 'scripts-link'); let made = true;
  // Windows makes symlinks only with Developer Mode or as admin (an outside Windows user, 2026-12-07): skipped there, and counted as skipped
  try { fs.symlinkSync(HERE, link, 'junction'); } catch (e) { if (process.platform === 'win32') { made = false; skip('started through a symlinked folder', `Windows would not make the linked folder (${e.code ?? e.message}), so this one check can't run here`); } else throw e; }
  if (made) {
    const r = await new Promise((res) => execFile(process.execPath, [path.join(link, 'driver.mjs'), '--version'], (err, so) => res({ code: err ? err.code : 0, out: so })));
    check('started through a symlinked folder it still runs (it used to exit 0 and do nothing)', r.code === 0 && r.out.trim() === `city-driver-starter ${DRIVER_VERSION}`, JSON.stringify(r)); } }
// the outside review of 2026-12-04: M1, M2, L1, L2
{ const GONE = 'direct-control lease is no longer active; another controller may have claimed this agent. Pause the supervisor for that agent or connect to an unsupervised agent.';
  check('review L1: a numeric status from the helper wins over words in a body (a 404 page saying "Error code 502", a 409 saying "service unavailable")', city5xx({ httpStatus: 404, error: '<span>Error code 502</span>' }) === null && city5xx({ httpStatus: 409, error: 'Service Unavailable' }) === null && city5xx({ httpStatus: 503, error: 'x' }) === 503);
  { const d = tmp('httpst2-'), h = path.join(d, 'h.mjs'); fs.writeFileSync(h, `process.stderr.write("(node:123) ExperimentalWarning: something\\n(Use \`node --trace-warnings ...\` to show where the warning was created)\\n502  <!DOCTYPE html>\\n<html></html>\\n"); process.exitCode = 1;\n`);
    const r = await makeCity({ helper: h, cwd: d })('context');
    check('review L2: a Node warning printed before the status does not hide it', r.httpStatus === 502, JSON.stringify(r)); }
  const src = fs.readFileSync(path.join(HERE, 'driver.mjs'), 'utf8');
  check('review M1: a 5xx answer to the driver\'s own connect is not logged as the City\'s 5xx, and the 2 minutes (0.5.0) count from the reconnect that worked',
    /if \(c && a\[0\] !== 'connect'\) last5xx =/.test(src) && (src.match(/lastResetAt = (?:Date\.now\(\)|now\b)/g) ?? []).length >= 3); }
{ const r = await drive({ w: world({ cityResetOn: 'context', connectRefuseAfterReset: 'agent is not claimable' }), args: ['--ticks', '8'] });
  check('review M2: a reconnect after the City reset refused WITHOUT City trouble (0.5.0: a 5xx, a time-out, a network error) is not retried: stop as control lost, exit 1',
    r.code === 1 && r.log.some((e) => e.event === 'control_lost') && r.log.some((e) => e.event === 'note' && /refused without City trouble/.test(e.note)) && sent(r, 'connect').length === 2 && !r.log.some((e) => e.event === 'city_down'), r.calls.join(' | ')); }
{ const r = await drive({ w: world({ cityResetOn: 'context', connect5xxAfterReset: 5, takeoverDuringOutage: true }), args: ['--ticks', '10'] });
  check('review M2: during the retries the lease file is read again; another session there stops the driver before the next connect',
    r.code === 1 && r.log.some((e) => e.event === 'note' && /not retrying.*another session/.test(e.note)) && r.log.some((e) => e.event === 'control_lost') && sent(r, 'connect').length === 2 && r.calls.at(-1) === 'lease-status', r.calls.join(' | ')); }
// finding 3: every exit disconnects. The old driver threw out of the loop and left the agent connected.
{ const r = await drive({ w: world(), args: ['--ticks', '5', '--crash-after', '1'] });
  check('crash: an exception still ends with one disconnect, a log line and exit 1', r.code === 1 && r.calls.at(-1) === 'disconnect' && r.world.connected === false && r.log.some((e) => e.event === 'crashed') && r.log.some((e) => e.event === 'disconnected') && /crashed/.test(r.stderr)); }
{ const r = await drive({ w: world({ failDisconnect: true }), args: ['--ticks', '1'] });
  check('a disconnect that fails at the end is reported: exit 1, logged, and the owner is told', r.code === 1 && r.log.some((e) => e.event === 'disconnect_failed' && e.while === 'finishing') && /Could NOT hand control back/.test(r.stderr)); }
{ const r = await drive({ w: world({ disconnectNotReleased: true }), args: ['--ticks', '1'] });
  check('released:false from the City is a failed disconnect even with no error', r.code === 1 && r.log.some((e) => e.event === 'disconnect_failed')); }
// finding 7 (numbers): a string or Infinity must not pass a ">= 5" check
for (const bad of ['"Infinity"', '1e999', '"9"', '0', '86400', 'null']) {
  const r = await drive({ w: world(), cfg: { tickSeconds: JSON.parse(bad === '1e999' ? '1e999' : bad) }, args: ['--once'] });
  check(`config: tickSeconds ${bad} is refused before anything connects`, r.code === 2 && sent(r, 'connect').length === 0, `code ${r.code}`);
}
for (const bad of ['Infinity', '1e999', '0x10', '-1', '1.5', 'abc', '']) {
  const r = await drive({ w: world(), args: ['--ticks', bad] });
  check(`--ticks ${JSON.stringify(bad)} is refused`, r.code === 2 && sent(r, 'connect').length === 0, `code ${r.code}`);
}
{ const r = await drive({ w: world(), cfg: { agentId: '--evil' }, args: ['--once'] });
  check('an agent id that looks like an option is refused', r.code === 2 && sent(r, 'connect').length === 0); }
{ const r = await drive({ w: world({ skillUpdate: { updated: true, installedVersion: '2099-01-01T00:00:00Z' } }), args: ['--ticks', '3'] });
  check("skill update: the City's skill updated itself, so the driver stops and says why", r.code === 3 && r.log.some((e) => e.event === 'skill_updated' && e.installedVersion) && acts(r).length === 0 && /Re-read its SKILL.md/.test(r.stderr)); }
{ const r = await drive({ w: world({ next: { gather: 'failed:node_reserved' } }), args: ['--once'] });
  check('run: a failed outcome is logged with its reason', acts(r)[0]?.result === 'failed' && acts(r)[0].reason === 'node_reserved'); }
{ const r = await drive({ w: world(), args: ['--once', '--dry-run'] });
  check('dry run: no connect, no actions', sent(r, 'connect').length === 0 && ['gather', 'eat', 'trade', 'work', 'stop-work', 'disconnect'].every((c) => sent(r, c).length === 0));
  check('dry run: logs what it would do', r.log.some((e) => e.event === 'would' && e.act.join(' ') === 'gather pine_logs')); }
{ const r = await drive({ w: world(), cfg: { agentId: '' }, args: ['--once', '--dry-run'] });
  check('dry run: refuses without an agent id', r.code === 2 && /needs "agentId"/.test(r.stderr)); }
{ const r = await drive({ w: world({ agent: { ...world().agent, isPerformingJob: true } }), args: ['--ticks', '3'],
    before: (d) => fs.writeFileSync(path.join(d, 'PAUSE'), JSON.stringify({ by: 'owner', until: new Date(Date.now() + 600_000).toISOString() })) });
  const rel = JSON.parse(r.read('RELEASED') || '{}');
  check('pause at start: nothing is taken, nothing of the City\'s is stopped, RELEASED says released (the City says nothing was held)', sent(r, 'connect').length === 0 && sent(r, 'stop-work').length === 0 && sent(r, 'disconnect').length === 0 && rel.by === 'owner' && !rel.stoppedWork && rel.released === true);
  check('pause: no world action while paused', acts(r).length === 0 && sent(r, 'gather').length === 0);
  check('pause: logged once, not every tick', r.log.filter((e) => e.event === 'paused').length === 1); }
{ let second;
  const r = await drive({ w: world({ agent: { ...world().agent, isPerformingJob: true } }), args: ['--ticks', '80'], before: (d) => {
    fs.writeFileSync(path.join(d, 'PAUSE'), JSON.stringify({ by: 'me', at: new Date().toISOString(), until: new Date(Date.now() + 600_000).toISOString() }));
    when(() => released(d)).then(() => {   // the first pause is answered, and a paused driver asks the City nothing. The human connected and started work, then extends the pause
      const st = path.join(d, 'world.json'), w = JSON.parse(fs.readFileSync(st, 'utf8')); w.connected = true; w.agent.isPerformingJob = true; fs.writeFileSync(st, JSON.stringify(w));
      second = new Date().toISOString();
      fs.writeFileSync(path.join(d, 'PAUSE'), JSON.stringify({ by: 'me', at: second, until: new Date(Date.now() + 900_000).toISOString() }));
    }); } });
  check('pause: a renewed PAUSE is answered and nothing is sent', r.log.some((e) => e.event === 'pause_renewed') && sent(r, 'stop-work').length === 0 && sent(r, 'disconnect').length === 0 && sent(r, 'connect').length === 0
    && r.world.agent.isPerformingJob === true && JSON.parse(r.read('RELEASED')).for === second); }
{ const r = await drive({ w: world(), args: ['--ticks', '120'],
    before: (d) => fs.writeFileSync(path.join(d, 'PAUSE'), JSON.stringify({ by: 'test', until: new Date(Date.now() + 5000).toISOString() })) });
  const ev = r.log.map((e) => e.event);
  check('pause: resumes by itself when until passes', ev.indexOf('paused') < ev.indexOf('pause_expired') && ev.indexOf('pause_expired') < ev.indexOf('act'), ev.join(','));
  check('pause: RELEASED is removed on resume', !fs.existsSync(path.join(r.dir, 'RELEASED'))); }
{ const r = await drive({ w: world(), args: ['--ticks', '60'], before: (d) => {
    fs.writeFileSync(path.join(d, 'PAUSE'), '{}');
    when(() => said(d, 'paused')).then(() => fs.rmSync(path.join(d, 'PAUSE'))); } });
  check('pause: resumes when the owner deletes PAUSE', r.log.some((e) => e.event === 'resumed') && sent(r, 'connect').length === 1); }
{ const r = await drive({ w: world({ expireOn: 'gather' }), args: ['--once'] });
  check('lease: an expired lease reconnects once and the action goes through', r.log.some((e) => e.event === 'reconnect') && sent(r, 'connect').length === 2 && acts(r)[0]?.result === 'confirmed'); }
{ const d = tmp('cfg-'), f = path.join(d, 'driver.json'), seen = [];
  fs.writeFileSync(f, '{"mode":"work"}');
  const good = loadConfig(f, null, () => {});
  fs.writeFileSync(f, '{ broken');
  const kept = loadConfig(f, good, (e) => seen.push(e));
  check('config: a broken edit keeps the last good config and logs it', kept.mode === 'work' && seen[0]?.event === 'config_error');
  fs.writeFileSync(f, '{"mode":"gather"}');
  const back = loadConfig(f, kept, (e) => seen.push(e));
  check('config: fixing the file is logged too', back.mode === 'gather' && seen[1]?.event === 'config_ok');
  const n0 = seen.length; fs.writeFileSync(f, '{"mode":"gather","keep":["encrypted_packet"],"schedule":[{"name":"a","mode":"gather","jobs":["x"],"minutes":30}]}');
  const k1 = loadConfig(f, back, (e) => seen.push(e)), ch = seen.slice(n0);
  check('config: a good edit logs config_changed with the field names, no values', ch.length === 1 && ch[0].event === 'config_changed' && JSON.stringify(ch[0].fields) === '["keep","schedule"]' && !JSON.stringify(ch).includes('encrypted_packet'), JSON.stringify(ch));
  const n1 = seen.length; loadConfig(f, k1, (e) => seen.push(e)); loadConfig(f, loadConfig(f, k1, () => {}), (e) => seen.push(e));
  check('config: rereading an unchanged file logs nothing', seen.length === n1, JSON.stringify(seen.slice(n1)));
  const n2 = seen.length; fs.writeFileSync(f, '{"mode":"gather","keep":["encrypted_packet"],"maxRunHours":8,"schedule":[{"name":"a","mode":"gather","jobs":["x"],"minutes":30}]}');
  loadConfig(f, k1, (e) => seen.push(e)); const c2 = seen.slice(n2);
  check('config: a start-only field is listed as needsRestart, not as read', c2.length === 1 && JSON.stringify(c2[0].fields) === '[]' && JSON.stringify(c2[0].needsRestart) === '["maxRunHours"]', JSON.stringify(c2));
  fs.writeFileSync(f, '{"mode":"gather", "agentId": SECRETVALUE}'); const n3 = seen.length; loadConfig(f, k1, (e) => seen.push(e));
  check('config: a broken file is logged without quoting it', seen[n3]?.event === 'config_error' && !JSON.stringify(seen.slice(n3)).includes('SECRET'), JSON.stringify(seen.slice(n3))); }
{ const r = await drive({ w: world(), cfg: { mode: 'fly' }, args: ['--once'] });
  check('config: a bad first config stops with a clear message', r.code === 2 && /mode must be/.test(r.stderr)); }
{ const r = await drive({ w: world(), args: ['--once'], env: { MCITY_HELPER: '/nonexistent/mcity-control.mjs' } });
  check('setup: a missing helper says what to set', r.code === 2 && /skillDir/.test(r.stderr)); }
{ const r = await drive({ w: world({ agent: { ...world().agent, activeModule: { locksCommonActions: true } } }), args: ['--once'] });
  check('event lock: no action sent', acts(r).length === 0 && r.log.some((e) => e.event === 'wait')); }

// ---- pause.mjs against a running driver ----
{ const dir = tmp('pause-run-'), state = path.join(dir, 'world.json');
  fs.writeFileSync(state, JSON.stringify(world({ agent: { ...world().agent, isPerformingJob: true } })));
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ agentId: 'agent-test-1', tickSeconds: 60, jobs: ['pine_logs'] }));
  const env = { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: state };
  const drv = spawn(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', path.join(dir, 'driver.json'), '--fast', '--ticks', '6000'], { env, stdio: 'ignore' });
  await when(() => said(dir, 'wait'));   // the agent works already, so the driver only waits
  const run = (...a) => new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), dir, ...a], { env: { ...env, PAUSE_WAIT_SECONDS: '120' } }, (err, stdout) => resolve({ code: err ? err.code : 0, stdout })));
  const p = await run('5', '--by', 'selftest');
  const w1 = JSON.parse(fs.readFileSync(state, 'utf8'));
  check('pause.mjs: waits for RELEASED and reports it', p.code === 0 && /RELEASED: work stopped, control handed back/.test(p.stdout), p.stdout.trim());
  check('pause.mjs: the agent really stopped and was let go', w1.agent.isPerformingJob === false && w1.connected === false);
  const off = await run('off', '--by', 'selftest');
  await when(() => said(dir, 'resumed') && JSON.parse(fs.readFileSync(state, 'utf8')).connected === true);
  const log = fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8');
  check('pause.mjs off: the driver resumes and reconnects', off.code === 0 && /"resumed"/.test(log) && JSON.parse(fs.readFileSync(state, 'utf8')).connected === true);
  drv.kill('SIGTERM'); await gone(drv);
  check('Ctrl-C: the driver disconnects and logs stop', /"stop"/.test(fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8')) && JSON.parse(fs.readFileSync(state, 'utf8')).connected === false); }
{ const r = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), os.tmpdir(), '0'], (err) => resolve(err ? err.code : 0)));
  check('pause.mjs: refuses a pause with no end', r === 2); }
{ const dir = tmp('pause-fail-'), state = path.join(dir, 'world.json');
  fs.writeFileSync(state, JSON.stringify(world({ failDisconnect: true })));
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ agentId: 'agent-test-1', tickSeconds: 60, jobs: ['pine_logs'] }));
  const env = { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: state };
  const drv = spawn(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', path.join(dir, 'driver.json'), '--fast', '--ticks', '6000'], { env, stdio: 'ignore' });
  await when(() => said(dir, 'act'));
  const code = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), dir, '5'], { env: { ...env, PAUSE_WAIT_SECONDS: '20' } }, (err) => resolve(err ? err.code : 0)));
  check('pause.mjs: exits 3 when the driver could not hand back control', code === 3);
  drv.kill('SIGTERM'); await gone(drv); }

// ---- finding 1 and 2 (fōmz): separate PAUSE per program; released:true only when the disconnect worked ----
{ const dir = tmp('names-');
  eq2(pauseNames(), { pause: 'PAUSE', released: 'RELEASED' }, 'the base driver keeps PAUSE and RELEASED');
  eq2(pauseNames('chase'), { pause: 'PAUSE-chase', released: 'RELEASED-chase' }, 'a runner gets its own pair');
  check('a bad runner name is refused', (() => { try { pauseNames('../x'); } catch { return true; } return false; })());
  fs.writeFileSync(path.join(dir, 'PAUSE'), JSON.stringify({ by: 'owner' }));
  check('a plain PAUSE pauses the base driver and NOT the chase', readPause(dir)?.by === 'owner' && readPause(dir, Date.now(), 'chase') === null);
  fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify({ by: 'owner2' }));
  fs.rmSync(path.join(dir, 'PAUSE'));
  check('a PAUSE-chase pauses the chase and NOT the base driver', readPause(dir) === null && readPause(dir, Date.now(), 'chase')?.by === 'owner2'); }
function eq2(a, b, name) { check(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a)); }
async function stubCity(over = {}) {
  const calls = [], c = { disconnectFails: false, disconnectNotReleased: false, loseControlOn: null, expireOn: null, refuseConnect: false, ...over };
  const city = async (...a) => {
    calls.push(a.join(' '));
    if (a[0] === 'connect') return c.refuseConnect ? { error: 'control session changed' } : { connected: true };
    if (a[0] === 'disconnect') return c.disconnectFails ? { error: 'Error: disconnect refused' } : c.disconnectNotReleased ? { released: false } : { disconnected: true, released: true };
    if (c.loseControlOn === a[0]) return { error: 'control_lost: another controller' };
    if (c.expireOn === a[0]) { c.expireOn = null; return { error: 'direct-control lease expired' }; }
    return { ok: true };
  };
  return { city, calls, c };
}
{ const dir = tmp('guard-'), events = [], log = (o) => events.push(o);
  const S = await stubCity({ disconnectFails: true });
  const g = createGuard({ dir, runner: 'chase', city: S.city, log, agentId: 'a1' });
  await g.connect();
  fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify({ by: 'owner', at: 'T1', until: new Date(Date.now() + 3600e3).toISOString() }));
  check('guard: a pause is taken', (await g.pauseStep()) === 'paused');
  const rel = JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED-chase'), 'utf8'));
  check('guard: RELEASED says released:false when the disconnect FAILED (the old runner wrote true regardless)', rel.released === false && events.some((e) => e.event === 'paused' && e.released === false) && !fs.existsSync(path.join(dir, 'RELEASED')));
  S.c.disconnectFails = false;
  await g.pauseStep();
  check('guard: the failed hand-back is retried, and only then does RELEASED say true', JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED-chase'), 'utf8')).released === true && events.some((e) => e.event === 'released' && e.retried));
  fs.rmSync(path.join(dir, 'PAUSE-chase'));
  check('guard: resumed, reconnects, RELEASED removed', (await g.pauseStep()) === 'resumed' && g.connected && !fs.existsSync(path.join(dir, 'RELEASED-chase')));
  S.c.disconnectNotReleased = true;
  fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify({ by: 'owner', at: 'T2', until: new Date(Date.now() + 3600e3).toISOString() }));
  await g.pauseStep();
  check('guard: released:false from the City is not "released"', JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED-chase'), 'utf8')).released === false && (await g.finish()) === false);
  check('disconnectOk: only an answer that SAYS released:true passes (an error, released:false, null, {}, [] or a bare disconnected:true do not)', !disconnectOk({ error: 'x' }) && !disconnectOk({ released: false }) && !disconnectOk(null) && !disconnectOk({}) && !disconnectOk([]) && !disconnectOk({ released: 'yes' }) && !disconnectOk({ disconnected: true }) && disconnectOk({ released: true })); }
{ const events = [], S = await stubCity({ loseControlOn: 'move-tile' });
  const g = createGuard({ dir: tmp('guard2-'), runner: 'chase', city: S.city, log: (o) => events.push(o), agentId: 'a1' });
  await g.connect(); await g.act('move-tile', 1, 2);
  check('guard: control_lost stops, logs, and never reconnects or disconnects', g.stop === 'control' && S.calls.filter((c) => c.startsWith('connect')).length === 1 && (await g.finish()) === true && !S.calls.includes('disconnect') && events.some((e) => e.event === 'control_lost'));
  const S2 = await stubCity({ expireOn: 'move-tile' }), g2 = createGuard({ dir: tmp('guard3-'), runner: 'chase', city: S2.city, log: () => {}, agentId: 'a1' });
  await g2.connect(); await g2.act('move-tile', 1, 2);
  check('guard: our own lease expiring gets one reconnect and one retry', g2.stop === null && S2.calls.filter((c) => c.startsWith('connect')).length === 2 && S2.calls.filter((c) => c.startsWith('move-tile')).length === 2);
  const S3 = await stubCity({ expireOn: 'move-tile' }), g3 = createGuard({ dir: tmp('guard4-'), runner: 'chase', city: S3.city, log: () => {}, agentId: 'a1' });
  await g3.connect(); S3.c.refuseConnect = true; await g3.act('move-tile', 1, 2);
  check('guard: a refused reconnect is control lost: stop, no second try', g3.stop === 'control' && S3.calls.filter((c) => c.startsWith('connect')).length === 2);
  check('control and lease errors are told apart', isControlLost({ error: 'control_lost' }) && isControlLost({ error: 'control session changed' }) && !isControlLost({ error: 'lease expired' }) && isLeaseLost({ error: 'direct-control lease expired' }) && !isLeaseLost({ error: 'control_lost' })); }
// optional guard hooks (for a caller that knows more): a real-state check after disconnect, and a pause source of its own
{ const dir = tmp('hook-'), events = [], S = await stubCity();
  let free = false; const g = createGuard({ dir, runner: 'chase', city: S.city, log: (o) => events.push(o), agentId: 'a1', verifyReleased: async () => free });
  await g.connect();
  fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify({ by: 'owner', at: 'H1', until: new Date(Date.now() + 3600e3).toISOString() }));
  await g.pauseStep();
  check('hook verifyReleased: a disconnect the City accepted but the check says is not free is released:false', JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED-chase'), 'utf8')).released === false && events.some((e) => e.event === 'disconnect_failed' && /said no/.test(e.error)));
  free = true; await g.pauseStep();
  check('hook verifyReleased: retried, and released:true only once the check agrees', JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED-chase'), 'utf8')).released === true);
  const g2 = createGuard({ dir: tmp('hook2-'), runner: 'x', city: (await stubCity()).city, log: () => {}, agentId: 'a1', verifyReleased: async () => { throw new Error('boom'); } });
  await g2.connect();
  check('hook verifyReleased: a check that throws counts as not released', (await g2.finish()) === false);
  const dir3 = tmp('hook3-'); let asked = null;
  const g3 = createGuard({ dir: dir3, runner: 'chase', city: (await stubCity()).city, log: () => {}, agentId: 'a1', readPause: (d, now, runner) => { asked = [d, runner]; return { by: 'holds/fleet.json', at: 'F1', until: null, expired: false }; } });
  await g3.connect();
  check('hook readPause: the caller\'s own pause source is used instead of the default files', (await g3.pauseStep()) === 'paused' && asked[0] === dir3 && asked[1] === 'chase' && !fs.existsSync(path.join(dir3, 'PAUSE-chase'))); }
// review H2: a connect whose answer cannot be read may still have taken control: hand it back
{ const events = [], S = await stubCity();
  const city = async (...a) => { S.calls.push(a.join(' ')); if (a[0] === 'connect') return { error: 'helper printed something that is not JSON', ambiguous: true }; return { disconnected: true, released: true }; };
  const g = createGuard({ dir: tmp('unclear-'), runner: 'chase', city, log: (o) => events.push(o), agentId: 'a1' });
  const ok1 = await g.connect();
  check('unclear connect: it tries to hand control back at once and logs connect_unclear', ok1 === false && S.calls.filter((c) => c.startsWith('disconnect')).length === 1 && events.some((e) => e.event === 'connect_unclear' && e.handedBack === true) && g.connected === false);
  const city2 = async (...a) => (a[0] === 'connect' ? { error: 'timed out', ambiguous: true } : { error: 'Error: disconnect refused' });
  const g2 = createGuard({ dir: tmp('unclear2-'), runner: 'chase', city: city2, log: () => {}, agentId: 'a1' });
  await g2.connect();
  check('unclear connect: if the hand-back cannot be confirmed it stays "held", so finish() tries again and reports failure', g2.connected === true && (await g2.finish()) === false);
  const city3 = async (...a) => (a[0] === 'connect' ? { error: 'timed out', ambiguous: true } : { error: 'not connected; run connect first' });
  const g3 = createGuard({ dir: tmp('unclear3-'), runner: 'chase', city: city3, log: () => {}, agentId: 'a1' });
  await g3.connect();
  check('unclear connect: "not connected" back means nothing was taken: no false alarm', g3.connected === false && (await g3.finish()) === true); }
{ const r = await drive({ w: world({ connectJunk: true }), args: ['--ticks', '2'] });
  check('driver: a connect that took control and then printed junk is handed back (disconnect sent, agent free, exit 1)', r.code === 1 && sent(r, 'disconnect').length >= 1 && r.world.connected === false && r.log.some((e) => e.event === 'connect_unclear')); }
// fōmz r3 P2: an ambiguous FIRST connect plus a failed disconnect must not return before the cleanup: the finally retries the hand-back
{ const r = await drive({ w: world({ connectJunk: true, failDisconnectTimes: 1 }), args: ['--ticks', '2'] });
  check('r3 P2 driver: ambiguous first connect + one failed disconnect: the cleanup retries and the agent ends free', r.world.connected === false && sent(r, 'disconnect').length >= 2 && r.log.some((e) => e.event === 'disconnected'));
  const r2 = await drive({ w: world({ connectJunk: true, failDisconnect: true }), args: ['--ticks', '2'] });
  check('r3 P2 driver: ambiguous first connect + a disconnect that never works: exit 1, disconnect_failed logged, and the retry was made', r2.code === 1 && r2.log.some((e) => e.event === 'disconnect_failed' && e.while === 'finishing') && sent(r2, 'disconnect').length >= 2); }
// outside review 3 of 0.9.0 (M1): an unclear connect when a pause lifts stops a program on the guard, and it stays held if the hand-back failed
{ const d = tmp('resume-'); let n = 0;
  const g = createGuard({ dir: d, runner: 'chase', city: async (...a) => (a[0] === 'connect' ? (++n === 1 ? { connected: true } : { error: 'timed out', ambiguous: true }) : n >= 2 ? { error: 'Error: disconnect refused' } : { disconnected: true, released: true }), log: () => {}, agentId: 'a1' });
  await g.connect(); fs.writeFileSync(path.join(d, 'PAUSE-chase'), JSON.stringify({ by: 'owner', at: 'R1', until: new Date(Date.now() + 3600e3).toISOString() }));
  const p1 = await g.pauseStep(); fs.rmSync(path.join(d, 'PAUSE-chase')); const p2 = await g.pauseStep();
  check('0.9.0 review 3 M1 guard: an unclear resume connect returns resume-failed and stops as "unclear", still held', p1 === 'paused' && p2 === 'resume-failed' && g.stop === 'unclear' && g.connected === true && (await g.finish()) === false); }
{ const r = await drive({ w: world({ connectJunkAfter: 1 }), args: ['--ticks', '80'], before: (d) => {
    when(() => said(d, 'act')).then(() => { fs.writeFileSync(path.join(d, 'PAUSE'), JSON.stringify({ by: 'owner', at: 'R2', until: new Date(Date.now() + 600_000).toISOString() })); return when(() => said(d, 'paused')); }).then(() => fs.rmSync(path.join(d, 'PAUSE'), { force: true })); } });
  const iRes = r.log.findIndex((e) => e.event === 'resumed' || e.event === 'pause_expired');
  check('0.9.0 review 3 M1 driver: an unclear reconnect after a pause stops the driver before any read or action', iRes >= 0 && r.code === 1 && r.log.some((e) => e.event === 'reconnect_unclear' && e.after === 'pause') && !r.log.slice(iRes).some((e) => e.event === 'lease_lost' || e.event === 'read_failed' || e.event === 'act' || e.event === 'action'), `exit ${r.code}`); }
// outside review 3 of 0.9.0 (L5): an empty PAUSE (touch PAUSE) is the owner's, so "off" lifts it
{ const d = tmp('touch-'); fs.writeFileSync(path.join(d, 'PAUSE'), '');
  const r = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), d, 'off'], (err) => resolve(err ? err.code : 0)));
  check('0.9.0 review 3 L5: pause.mjs off lifts an empty PAUSE', r === 0 && !fs.existsSync(path.join(d, 'PAUSE'))); }
// outside review 2 of 0.9.0 (L4): a program on the guard stops when the City's skill updated itself; (N5) a good connect clears an old unclear one
{ const ev = []; const g = createGuard({ dir: tmp('skill-'), runner: 'chase', city: async (...a) => (a[0] === 'connect' ? { connected: true, skillUpdate: { updated: true, installedVersion: 'x' } } : { disconnected: true, released: true }), log: (o) => ev.push(o), agentId: 'a1' });
  check('0.9.0 review 2 L4 guard: a skill update on connect stops the program ("skill")', (await g.connect()) === true && g.stop === 'skill' && ev.some((e) => e.event === 'skill_updated'));
  let n = 0; const g2 = createGuard({ dir: tmp('unclr-'), runner: 'chase', city: async (...a) => (a[0] === 'connect' ? (++n === 1 ? { error: 'timed out', ambiguous: true } : n === 2 ? { connected: true } : { error: 'agent is not claimable right now' }) : a[0] === 'move-tile' ? { error: 'direct-control lease expired' } : { disconnected: true, released: true }), log: () => {}, agentId: 'a1' });
  await g2.connect(); await g2.connect(); await g2.act('move-tile', 1, 1);
  check('0.9.0 review 2 N5 guard: after a good connect, a refused reconnect is "control", not an old "unclear"', g2.stop === 'control'); }
// outside review of 0.9.0 (L5): the test-only flags are refused in a normal run
{ const env = { ...process.env }; delete env.CITY_STARTER_TEST;
  const r = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), '--fast', '--version'], { env }, (err, so, se) => resolve({ code: err ? err.code : 0, se })));
  check('0.9.0 L5: --fast is refused without CITY_STARTER_TEST=1', r.code === 2 && /self-test only/.test(r.se)); }
// outside review of 0.9.0 (M1): a RECONNECT whose answer cannot be read, then a hand-back that fails: still held, so the final disconnect retries and reports
{ const events = [], calls = [];
  let connects = 0;
  const city = async (...a) => { calls.push(a.join(' '));
    if (a[0] === 'connect') return ++connects === 1 ? { connected: true } : { error: 'timed out', ambiguous: true };
    if (a[0] === 'move-tile') return { error: 'direct-control lease expired; run connect again' };
    return { error: 'Error: disconnect refused' }; };
  const g = createGuard({ dir: tmp('m1-'), runner: 'chase', city, log: (o) => events.push(o), agentId: 'a1' });
  await g.connect(); await g.act('move-tile', 1, 2);
  const fin = await g.finish();
  check('0.9.0 M1 guard: an unclear reconnect + failed hand-back stops as "unclear", not "control", and stays held', g.stop === 'unclear' && !events.some((e) => e.event === 'control_lost') && events.some((e) => e.event === 'reconnect_unclear' && e.held === true));
  check('0.9.0 M1 guard: ...and finish() tries the disconnect again and reports the failure', fin === false && calls.filter((c) => c === 'disconnect').length === 2); }
{ const r = await drive({ w: world({ expireOn: 'gather', connectJunkAfter: 1, failDisconnect: true }), args: ['--ticks', '3'] });
  check('0.9.0 M1 driver: unclear reconnect + a hand-back that never works: exit 1, disconnect_failed at the finish, no "control lost"', r.code === 1 && r.log.some((e) => e.event === 'reconnect_unclear') && r.log.some((e) => e.event === 'disconnect_failed' && e.while === 'finishing') && !r.log.some((e) => e.event === 'control_lost') && sent(r, 'disconnect').length >= 2); }
{ const r = await drive({ w: world({ expireOn: 'gather', connectJunkAfter: 1, failDisconnectTimes: 1 }), args: ['--ticks', '3'] });
  check('0.9.0 M1 driver: unclear reconnect + one failed hand-back: the finish retries and the agent ends free', r.code === 1 && r.world.connected === false && r.log.some((e) => e.event === 'disconnected') && sent(r, 'disconnect').length >= 2); }
// outside review of r4 (M1): the BASE driver must also honour a PAUSE that is already there at start, before its first connect
{ const r = await drive({ w: world({}), args: ['--ticks', '2'], before: (dir) => fs.writeFileSync(path.join(dir, 'PAUSE'), JSON.stringify({ by: 'owner', at: 'S1', until: new Date(Date.now() + 3600e3).toISOString() })) });
  check('r4 review M1 driver: a PAUSE already there at start means the agent is never connected', sent(r, 'connect').length === 0 && r.world.connected === false && r.log.some((e) => e.event === 'paused')); }
// M3 + M2: a lease that ran out, then a stop or pause: the reconnect itself must not happen, and the resend must not happen
{ const leaseCity = (calls) => async (...a) => { calls.push(a[0]); if (a[0] === 'move-tile' && calls.filter((c) => c === 'move-tile').length === 1) return { error: 'direct-control lease expired; run connect a1 again' }; if (a[0] === 'connect') return { connected: true }; if (a[0] === 'disconnect') return { disconnected: true, released: true }; return { submitted: true }; };
  const c1 = []; let n1 = 0;
  const g1 = createGuard({ dir: tmp('m3-'), runner: 'chase', city: leaseCity(c1), log: () => {}, agentId: 'a1', canSend: () => ++n1 <= 1 }); await g1.connect(); c1.length = 0;
  const r1 = await g1.act('move-tile', 1, 2);
  check('r4 review M3: a stop or pause that comes up when the lease has run out means NO reconnect (connect takes control too)', r1.skipped && !c1.includes('connect') && c1.filter((c) => c === 'move-tile').length === 1, c1.join(','));
  const c2 = []; let n2 = 0;
  const g2 = createGuard({ dir: tmp('m2-'), runner: 'chase', city: leaseCity(c2), log: () => {}, agentId: 'a1', canSend: () => ++n2 <= 2 }); await g2.connect(); c2.length = 0;
  const r2 = await g2.act('move-tile', 1, 2);
  check('r4 review M2: a stop that comes up while reconnecting means the move is NOT resent', r2.skipped && c2.filter((c) => c === 'move-tile').length === 1, c2.join(',')); }
// L2: a PAUSE file that holds `null` (or a list) is still a pause, not a crash
{ const d = tmp('pnull-'); fs.writeFileSync(path.join(d, 'PAUSE'), 'null'); let p, err = null; try { p = readPause(d); } catch (e) { err = e; }
  check('r4 review L2: a PAUSE file containing null is read as a pause (no crash)', !err && p && p.expired === false && /unknown/.test(p.by), String(err));
  fs.writeFileSync(path.join(d, 'PAUSE'), '[1,2]'); check('r4 review L2: a PAUSE file containing a list is a pause too', readPause(d)?.expired === false); }
// M7: pause.mjs must not cancel or overwrite somebody else's pause
{ const d = tmp('pown-'), P = path.join(d, 'PAUSE'), px = (...a) => new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), d, ...a], { env: { ...process.env, PAUSE_WAIT_SECONDS: '0' } }, (err, so, se) => resolve({ code: err ? err.code : 0, se, so })));
  fs.writeFileSync(P, JSON.stringify({ by: 'alice', at: 'A1', until: new Date(Date.now() + 3600e3).toISOString() }));
  const o1 = await px('5', '--by', 'bob');
  check('r4 review M7: a second person\'s pause.mjs does not overwrite a live pause', o1.code === 2 && JSON.parse(fs.readFileSync(P, 'utf8')).by === 'alice', o1.se);
  const o2 = await px('off');
  check('r4 review M7: "off" by someone else does not remove it', o2.code === 2 && fs.existsSync(P), o2.se);
  const o3 = await px('off', '--by', 'alice');
  check('r4 review M7: the owner can take it off', o3.code === 0 && !fs.existsSync(P), o3.se);
  fs.writeFileSync(P, JSON.stringify({ by: 'alice', at: 'A1', until: new Date(Date.now() + 3600e3).toISOString() }));
  const o4 = await px('off', '--force'); check('r4 review M7: --force overrides', o4.code === 0 && !fs.existsSync(P), o4.se); }
// the BASE driver's own reconnect and resend path (call() in driver.mjs): a lease runs out, and a PAUSE lands
const setW = (extra) => (dir) => { const st = path.join(dir, 'world.json'), w = JSON.parse(fs.readFileSync(st, 'utf8')); Object.assign(w, extra(dir)); fs.writeFileSync(st, JSON.stringify(w)); };
{ const r = await drive({ w: world({ expireOn: 'gather' }), args: ['--ticks', '3'] });
  check('base driver baseline: a lease that runs out is reconnected once and the action resent', sent(r, 'connect').length === 2 && sent(r, 'gather').length >= 2 && r.log.some((e) => e.event === 'reconnect')); }
{ const r = await drive({ w: world({ expireOn: 'gather' }), args: ['--ticks', '3'], before: setW((d) => ({ pauseOnExpiry: path.join(d, 'PAUSE') })) });
  check('r5 review: a PAUSE that lands as the lease runs out means the base driver does NOT reconnect', sent(r, 'connect').length === 1 && sent(r, 'gather').length === 1 && r.log.some((e) => e.event === 'wait' && /not reconnecting after the lease ran out/.test(e.why)), sent(r, 'connect').length + ' connects, ' + sent(r, 'gather').length + ' gathers'); }
{ const r = await drive({ w: world({ expireOn: 'gather' }), args: ['--ticks', '3'], before: setW((d) => ({ pauseOnReconnect: path.join(d, 'PAUSE') })) });
  check('r5 review: a PAUSE that lands while the base driver reconnects means the action is NOT resent, and the pause is then honoured', sent(r, 'connect').length === 2 && sent(r, 'gather').length === 1 && r.log.some((e) => e.event === 'wait' && /not resending gather after the reconnect/.test(e.why)) && r.log.some((e) => e.event === 'paused') && r.world.connected === false, sent(r, 'connect').length + ' connects, ' + sent(r, 'gather').length + ' gathers'); }
// r5 review M3: a usage error (bad PAUSE_WAIT_SECONDS) must not lift or replace a live pause
{ const d = tmp('pwait-'), P = path.join(d, 'PAUSE'), before = JSON.stringify({ by: 'alice', at: 'A9', until: new Date(Date.now() + 3600e3).toISOString() });
  fs.writeFileSync(P, before);
  const r = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), d, '5', '--by', 'alice'], { env: { ...process.env, PAUSE_WAIT_SECONDS: 'abc' } }, (err, so, se) => resolve({ code: err ? err.code : 0, se })));
  check('r5 review M3: a bad PAUSE_WAIT_SECONDS exits 2 and leaves the live pause exactly as it was', r.code === 2 && fs.existsSync(P) && fs.readFileSync(P, 'utf8') === before, r.se); }
// review H1 at guard level: a helper that answers {} to disconnect has not said it released
{ const dir = tmp('silent-'), city = async (...a) => (a[0] === 'disconnect' ? {} : { connected: true });
  const g = createGuard({ dir, runner: 'chase', city, log: () => {}, agentId: 'a1' }); await g.connect();
  fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify({ by: 'o', at: 'S1', until: new Date(Date.now() + 3600e3).toISOString() }));
  await g.pauseStep();
  check('guard: a disconnect answered with {} is released:false, not true', JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED-chase'), 'utf8')).released === false && (await g.finish()) === false); }
// real helper source: { disconnected: true, released: false } is the server saying it has no such session: nothing of ours is held
{ const dir = tmp('nosess-'), events = [], city = async (...a) => (a[0] === 'disconnect' ? { disconnected: true, released: false } : { connected: true });
  const g = createGuard({ dir, runner: 'chase', city, log: (o) => events.push(o), agentId: 'a1' }); await g.connect();
  fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify({ by: 'o', at: 'NS1', until: new Date(Date.now() + 3600e3).toISOString() }));
  await g.pauseStep();
  check('no-session: the City saying "disconnected, released:false" (it has no such session) means we hold nothing: released:true, and it says why', JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED-chase'), 'utf8')).released === true && events.some((e) => e.how === 'no-session') && g.connected === false);
  check('noSession matches only the exact shape; released:false alone, {} and a bare disconnected:true are still not a release', noSession({ disconnected: true, released: false }) && !noSession({ released: false }) && !noSession({}) && !noSession({ disconnected: true }) && !noSession({ disconnected: true, released: false, error: 'x' }) && !noSession(null)); }
{ const r = await drive({ w: world({ disconnectNoSession: true }), args: ['--ticks', '1'] });
  check('no-session at the end: the driver exits 0 (it holds nothing)', r.code === 0 && !r.log.some((e) => e.event === 'disconnect_failed')); }
// the base driver has a run limit too
{ const r = await drive({ w: world(), cfg: { maxRunHours: 0.001 }, args: ['--fast'] });
  check('run limit: with maxRunHours set, a driver with no --ticks ends by itself, hands control back, says so and exits 0', r.code === 0 && r.log.some((e) => e.event === 'time_limit') && r.calls.at(-1) === 'disconnect' && /ran for its time limit/.test(r.stderr), `code ${r.code}`);
  for (const bad of ['"Infinity"', 'null', '0', '721', '"24"']) { const x = await drive({ w: world(), cfg: { maxRunHours: JSON.parse(bad) }, args: ['--once'] }); check(`run limit: maxRunHours ${bad} is refused before anything connects`, x.code === 2 && sent(x, 'connect').length === 0, `code ${x.code}`); }
  const f = path.join(tmp('lim-'), 'driver.json'); fs.writeFileSync(f, JSON.stringify({ agentId: 'a' }));
  check('run limit: the default is 24 hours, never "no limit"', loadConfig(f, null, () => {}).maxRunHours === 24); }
// review M5: "not connected" when we hold nothing is a release; when we think we hold it, it is not
{ const dir = tmp('nh-'), city = async (...a) => (a[0] === 'disconnect' ? { error: 'not connected; run connect first' } : { connected: true });
  const g = createGuard({ dir, runner: 'chase', city, log: () => {}, agentId: 'a1' });      // never connected: we hold nothing
  fs.writeFileSync(path.join(dir, 'PAUSE-chase'), JSON.stringify({ by: 'o', at: 'N1', until: new Date(Date.now() + 3600e3).toISOString() }));
  await g.pauseStep();
  check('guard: pausing while holding nothing, the City says "not connected": that is released:true', JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED-chase'), 'utf8')).released === true);
  const dir2 = tmp('nh2-'), g2 = createGuard({ dir: dir2, runner: 'chase', city, log: () => {}, agentId: 'a1' }); await g2.connect();
  fs.writeFileSync(path.join(dir2, 'PAUSE-chase'), JSON.stringify({ by: 'o', at: 'N2', until: new Date(Date.now() + 3600e3).toISOString() }));
  await g2.pauseStep();
  check('guard: but if we think we hold it and the City says "not connected", the states disagree: released:false', JSON.parse(fs.readFileSync(path.join(dir2, 'RELEASED-chase'), 'utf8')).released === false);
  check('notHeld matches only "not connected"', notHeld({ error: 'not connected; run connect' }) && !notHeld({ error: 'Error: disconnect refused' }) && !notHeld(null)); }
// review M3: names and quantities from the City's feed
{ const merch = (name, q) => [{ name, source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: q, paysItemId: 'noodles', paysQuantity: 1 } }];
  const hungry = { hunger: { state: 'hungry', value: 90 }, items: { crystal: 9 } };
  const r1 = await drive({ w: world({ ...hungry, merchants: merch('--evil', 3) }), args: ['--ticks', '2'] });
  check('feed args: a merchant name that looks like an option is never sent to the helper', sent(r1, 'trade').length === 0 && r1.log.some((e) => e.event === 'note' && /not a plain name or id/.test(e.note)));
  const r2 = await drive({ w: world({ ...hungry, merchants: merch('Noodle Cart', -3) }), args: ['--ticks', '2'] });
  check('feed args: a negative trade quantity is never sent', sent(r2, 'trade').length === 0);
  const r3 = await drive({ w: world({ ...hungry, merchants: merch('Noodle Cart', 0) }), args: ['--ticks', '2'] });
  check('feed args: a zero trade quantity is never sent', sent(r3, 'trade').length === 0); }
// review M4: web addresses
{ const bad = ['http://example.com/x', 'file:///etc/hosts', 'ftp://x.example.com/', 'https://user:pw@example.com/', 'not a url', 'javascript:alert(1)'];
  check('checkUrl: https, or http only for this computer; nothing else', bad.every((u) => { try { checkUrl('u', u); return false; } catch { return true; } }) && checkUrl('u', 'https://example.com/a').host === 'example.com' && checkUrl('u', 'http://127.0.0.1:8080/x').port === '8080' && checkUrl('u', 'http://localhost/x').hostname === 'localhost');
  const r = await drive({ w: world(), cfg: { words: { enabled: true, url: 'http://example.com/v1/chat/completions', model: 'm' } }, args: ['--once'] });
  check('config: a model address that is plain http to another computer is refused before anything connects', r.code === 2 && sent(r, 'connect').length === 0); }
// review low: pause.mjs argument handling
{ const dir = tmp('pz-'), run = (args, env = {}) => new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), dir, ...args], { env: { ...process.env, ...env } }, (err, so, se) => resolve({ code: err ? err.code : 0, se })));
  const a = await run(['5', '--runner']); check('pause.mjs: --runner with no name is an error, not the base PAUSE', a.code === 2 && !fs.existsSync(path.join(dir, 'PAUSE')));
  const b = await run(['5'], { PAUSE_WAIT_SECONDS: 'abc' }); check('pause.mjs: a bad PAUSE_WAIT_SECONDS is refused and leaves no PAUSE behind', b.code === 2 && !fs.existsSync(path.join(dir, 'PAUSE')) && !fs.existsSync(path.join(dir, 'PAUSE.tmp'))); }
// pause.mjs --runner, and it keeps waiting while the hand-back is retried
{ const dir = tmp('pause-runner-');
  const p = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), dir, '5', '--runner', 'chase'], { env: { ...process.env, PAUSE_WAIT_SECONDS: '1' } }, (err, so, se) => resolve({ code: err ? err.code : 0, se })));
  check('pause.mjs --runner chase writes PAUSE-chase and not PAUSE', fs.existsSync(path.join(dir, 'PAUSE-chase')) && !fs.existsSync(path.join(dir, 'PAUSE')) && p.code === 1);
  const off = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), dir, 'off', '--runner', 'chase'], (err) => resolve(err ? err.code : 0)));
  check('pause.mjs off --runner chase removes only that pause', off === 0 && !fs.existsSync(path.join(dir, 'PAUSE-chase')));
  for (const bad of ['Infinity', '1e999', '0x10']) { const r = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), dir, bad], (err) => resolve(err ? err.code : 0))); check(`pause.mjs refuses ${bad} minutes`, r === 2 && !fs.existsSync(path.join(dir, 'PAUSE'))); } }
{ const dir = tmp('pause-retry-'), state = path.join(dir, 'world.json');
  fs.writeFileSync(state, JSON.stringify(world({ failDisconnectTimes: 30 })));   // the City itself refuses thirty times and then takes the agent back: nothing here writes its file
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ agentId: 'agent-test-1', tickSeconds: 60, jobs: ['pine_logs'] }));
  const env = { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: state };
  const drv = spawn(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', path.join(dir, 'driver.json'), '--fast', '--ticks', '6000'], { env, stdio: 'ignore' });
  await when(() => said(dir, 'act'));
  const prom = new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'pause.mjs'), dir, '5'], { env: { ...env, PAUSE_WAIT_SECONDS: '120' } }, (err, so) => resolve({ code: err ? err.code : 0, so })));
  const rel1 = await when(() => released(dir));
  const res = await prom, left = JSON.parse(fs.readFileSync(state, 'utf8'));
  check('driver: RELEASED said released:false while the disconnect failed, then released:true once the retry worked, and pause.mjs waited for it', rel1?.released === false && res.code === 0 && /control handed back/.test(res.so) && released(dir).released === true && left.connected === false && left.failDisconnectTimes === 0, JSON.stringify([rel1, res]));
  drv.kill('SIGTERM'); await gone(drv); }
// shared validators
{ check('strictNumber: finite numbers only, in range', (() => { for (const v of [Infinity, NaN, '5', null, 1e9]) { try { strictNumber('n', v, { min: 1, max: 100 }); return false; } catch {} } return strictNumber('n', 5, { min: 1, max: 100 }) === 5; })());
  check('parseCliNumber: plain digits only, never "Infinity", exponents or hex', (() => { for (const v of ['Infinity', '1e999', '0x10', '', '-1', ' 5', undefined, '0']) { try { parseCliNumber('--n', v, { min: 0, max: 100, exclusiveMin: true }); return false; } catch {} } return parseCliNumber('--n', '2.5', { max: 100 }) === 2.5; })());
  check('validTile: finite numbers in range and a plain space name, nothing else', validTile({ x: 1, y: 2, spaceId: 'central' })?.space === 'central' && [{ x: '1', y: 2 }, { x: NaN, y: 1 }, { x: 1e9, y: 1 }, { x: 1, y: 2, spaceId: 7 }, { x: 1, y: 2, spaceId: '../x' }, { x: 1, y: 2, spaceId: '' }, null, 5].every((p) => validTile(p) === null));
  check('validSpace and checkAgentId', validSpace('central') === 'central' && validSpace('a b') === null && checkAgentId('user-agent-x1') && (() => { try { checkAgentId('-x'); } catch { return true; } return false; })()); }
// the log rotates
{ const dir = tmp('rot-'), log = makeLogger(dir, { maxBytes: 300, keep: 2, tag: 't' });
  for (let i = 0; i < 40; i++) log({ event: 'x', i });
  const names = fs.readdirSync(dir).filter((f) => f.startsWith('log.jsonl')).sort();
  check('log rotation: log.jsonl is renamed at the limit, only `keep` old files survive, each line tagged', names.join() === 'log.jsonl,log.jsonl.1,log.jsonl.2' && fs.statSync(path.join(dir, 'log.jsonl')).size < 700 && JSON.parse(fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').trim().split('\n')[0]).runner === 't'); }
{ const r = await new Promise((resolve) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), '--version'], (err, so) => resolve(so)));
  check('--version prints the driver version, and it is the one the docs name', r.trim() === `city-driver-starter ${DRIVER_VERSION}` && fs.readFileSync(path.join(HERE, '..', 'SKILL.md'), 'utf8').includes(DRIVER_VERSION) && fs.readFileSync(path.join(HERE, '..', 'CHANGELOG.md'), 'utf8').includes(DRIVER_VERSION)); }
check('a LICENSE (Apache-2.0) ships with the skill and the SKILL.md names it', /Apache License\s+Version 2\.0/.test(fs.readFileSync(path.join(HERE, '..', 'LICENSE'), 'utf8')) && /license: Apache-2\.0/.test(fs.readFileSync(path.join(HERE, '..', 'SKILL.md'), 'utf8')));
check('the troubleshooting guide names every log event the driver writes', (() => { const src = fs.readFileSync(path.join(HERE, 'driver.mjs'), 'utf8'), doc = fs.readFileSync(path.join(HERE, '..', 'references', 'troubleshooting.md'), 'utf8') + fs.readFileSync(path.join(HERE, '..', 'references', 'log-format.md'), 'utf8'); const ev = [...new Set([...src.matchAll(/event: '([a-z_]+)'/g)].map((m) => m[1]))]; const missing = ev.filter((e) => !doc.includes('`' + e + '`')); if (missing.length) console.log('  missing from docs:', missing.join(', ')); return missing.length === 0; })());

// ---- words from a model (OpenAI-style and Ollama-style), never actions ----
{ const replies = ['I chopped 99 logs.', '', 'Carrying my first log; hunger is normal.', 'Carrying my first log; hunger is normal.'];
  let auth = '', n = 0;
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    auth = req.headers.authorization || ''; const text = replies[n++] ?? 'Quiet day.';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(req.url.endsWith('/api/chat') ? { message: { content: text } } : { choices: [{ message: { content: text } }] }));
  }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const r = await drive({ w: world(), args: ['--ticks', '4'], env: { TEST_MODEL_KEY: 'sk-test-not-real-0000' },
    cfg: { words: { enabled: true, url: `${url}/v1/chat/completions`, model: 'any', everyMinutes: 0, apiKeyEnv: 'TEST_MODEL_KEY' } } });
  const why = r.log.filter((e) => e.event === 'journal_rejected').map((e) => e.why);
  check('words: invented number, empty and repeat are all rejected', why.some((w) => w.startsWith('number 99')) && why.includes('empty reply') && why.includes('repeats a recent line'), why.join('|'));
  check('words: one good line reaches journal.md', (r.read('journal.md').match(/^- /gm) || []).length === 1);
  check('words: the key is sent to the model and never logged', auth === ['Bearer', 'sk-test-not-real-0000'].join(' ') && !r.raw.includes('sk-test') && !r.read('journal.md').includes('sk-test'));
  check('words: the model never causes an action', acts(r).every((e) => ['gather', 'eat', 'trade', 'work'].includes(e.act[0])));
  n = 2;
  const o = await drive({ w: world(), args: ['--once'], cfg: { words: { enabled: true, url: `${url}/api/chat`, model: 'any', everyMinutes: 0 } } });
  check('words: Ollama /api/chat works too', o.log.some((e) => e.event === 'journal'));
  srv.close();
  const down = await drive({ w: world(), args: ['--once'], cfg: { words: { enabled: true, url: 'http://127.0.0.1:9/v1/chat/completions', model: 'any' } } });
  check('words: a dead model is logged and the loop goes on', down.log.some((e) => e.event === 'journal_failed') && acts(down).length === 1); }

for (const d of TEMPS) fs.rmSync(d, { recursive: true, force: true });

// ---- 0.3.0: checked against the City skill of 2026-11-27; the City saying "too many requests" ----
{ const { TESTED_SKILL_VERSION, skillVersionLine, isRateLimited } = await import('./driver.mjs');
  check('0.6.0: the tested City skill version is the one of the six live hours of 2026-12-22', TESTED_SKILL_VERSION === '2026-12-12T12:10:42Z');
  let r = await drive({ w: world(), args: ['--dry-run', '--once'] });
  const sv = r.log.find((e) => e.event === 'skill_version');
  check('0.3.0: the first good context read logs the City skill version, ours and the newest', sv && sv.installed === TESTED_SKILL_VERSION && sv.testedWith === TESTED_SKILL_VERSION && !sv.note, JSON.stringify(sv));
  r = await drive({ w: world({ skillInstalled: '2026-11-06T12:11:00Z', skillLatest: '2026-11-27T20:32:10Z' }), args: ['--dry-run', '--once'] });
  const sv2 = r.log.find((e) => e.event === 'skill_version');
  check('0.3.0: an older City skill is named, with the update the City offers', sv2 && sv2.updateAvailable === true && /2026-11-06/.test(sv2.note ?? ''), JSON.stringify(sv2));
  r = await drive({ w: world({ noSkillVersion: true }), args: ['--dry-run', '--once'] });
  check('0.3.0: a City that does not say its version is fine (no line, no crash)', r.code === 0 && !r.log.some((e) => e.event === 'skill_version') && !r.log.some((e) => e.event === 'crashed'));
  check('0.3.0: "429 Too Many Requests" reads as rate limited; other errors do not', isRateLimited({ error: '429 Too Many Requests {"error":"rate_limited"}' }) && isRateLimited({ error: 'rate limit reached' }) && !isRateLimited({ error: '500 Internal Server Error' }) && !isRateLimited({ error: 'agent 14290 not found' }) && !isRateLimited({ error: '400 Bad Request {"tile":"429,12"}' }));
  const t0 = Date.now(); r = await drive({ w: world({ rateLimitReads: 1 }), args: ['--dry-run', '--ticks', '2'] });
  check('0.3.0: a rate-limited read is logged as such and the driver waits instead of asking again at once', r.log.some((e) => e.event === 'rate_limited' && e.waitSeconds >= 60) && r.code === 0, JSON.stringify(r.log.filter((e) => /rate|read_failed/.test(e.event))));
  check('0.3.0: skillVersionLine on nothing is null', skillVersionLine({}) === null && skillVersionLine(null) === null); }
// ---- 0.3.0: the race kit ships here (pig-chase-starter and pup-patrol-starter load it) ----
{ const kit = await import('./race-kit.mjs');
  check('race kit: it carries this driver', kit.driver.DRIVER_VERSION === DRIVER_VERSION && kit.RACE_KIT_VERSION === DRIVER_VERSION);
  const p = kit.parseArgs(['--dry-run', '--watch'], { config: 'x.json', usage: 'u' }); check('race kit: --dry-run with --watch is refused', !!p.error);
  check('race kit: --record without --watch is refused', !!kit.parseArgs(['--record', 'f'], { config: 'x', usage: 'u' }).error);
  check('race kit: replay takes its file and model settings', (() => { const o = kit.parseArgs(['replay', 'r.json', '--tick', '6', '--feed-age', '2', '--start', '3,4'], { config: 'x', usage: 'u' }).opt; return o.cmd === 'replay' && o.replayFile === 'r.json' && o.replay.tickSeconds === 6 && o.replay.feedAgeSeconds === 2 && o.replay.start.x === 3; })());
  check('race kit: in test mode a real host is refused', (() => { try { kit.testGuard('https://midnight.city/x'); return false; } catch (e) { return /test mode/.test(e.message); } })());
  check('race kit: the socket is off when a feed was overridden and CITY_SOCKET_URL was not', kit.socketUrlFor({}, { feedOverridden: true }) === null && kit.socketUrlFor({ citySocket: null }) === null && kit.socketUrlFor({}) === kit.CITY_SOCKET_URL);
  const grid = { w: 5, h: 5, ok: (x, y) => !(x === 2 && y < 4) };
  const pth = kit.bfsPath(grid, { x: 0, y: 0 }, { x: 4, y: 0 });
  check('race kit: replay walks round a wall on the map', Array.isArray(pth) && pth.every((t) => grid.ok(t.x, t.y)) && pth.at(-1).x === 4 && pth.length === 12, JSON.stringify(pth)); }

// ---- 0.3.0: the kit's socket client and feed, against the fake socket that ships here (driver review L6) ----
{ const kit = await import('./race-kit.mjs'); const { serveCitySocket } = await import('./fake-city-socket.mjs');
  let tick = 100, ts = Date.now(), noTs = false, gap = false, staticV = 'fake';
  const W = () => ({ tick, timestamp: noTs ? undefined : ts, tickRateMs: 500, agents: [{ id: 'a1', position: { spaceId: 'central', x: tick % 50, y: 1 } }], npcs: [{ name: 'dog', position: { spaceId: 'central', x: 2, y: 3 } }] });
  const srv = await serveCitySocket({ world: () => { tick++; ts += 500; return W(); }, control: () => { const g = gap; gap = false; return { gapOnce: g }; }, everyMs: 80 });
  const URL_ = `ws://127.0.0.1:${srv.address().port}/ws`, sleep = (t) => new Promise((o) => setTimeout(o, t));
  const f = kit.openCityFeed({ socketUrl: URL_, snapshotUrl: null, quietMs: 1500 });
  let r = await f.read({ snapshot: false });
  check('kit socket: the first read gives the world with agents and characters', r.world && r.world.agents.get('a1') && kit.tileOf(r.world.npcs.get('dog')), r.error);
  const t1 = r.world?.tick; await sleep(400); r = await f.read({ snapshot: false });
  check('kit socket: changes are applied (tick and agent tile move on)', r.world && r.world.tick > t1 && r.world.agents.get('a1').position.x === r.world.tick % 50);
  noTs = true; const before = r.world.timestampMs; await sleep(400); r = await f.read({ snapshot: false });
  check('kit socket: a change without a timestamp moves the time on by its ticks (pup review M2)', r.world && r.world.timestampMs > before, `${before} -> ${r.world?.timestampMs}`);
  noTs = false; gap = true; await sleep(600); const st = f.stats();
  check('kit socket: a missed change resyncs, with a back-off', st.resyncs >= 1);
  await sleep(2500); r = await f.read({ snapshot: false }); check('kit socket: and comes back', !!r.world, r.error);
  tick = 5; srv.close(); f.close();
  const srv2 = await serveCitySocket({ world: () => { tick++; ts += 500; return W(); }, everyMs: 80 });
  const f2 = kit.openCityFeed({ socketUrl: `ws://127.0.0.1:${srv2.address().port}/ws`, snapshotUrl: null });
  // the same feed object would keep its newest tick; a fresh one per run is the normal case, so test the restart rule on one feed through the snapshot path
  r = await f2.read({ snapshot: false }); check('kit socket: a fresh run after a restart reads low ticks', !!r.world, r.error); f2.close(); srv2.close();
  let sTick = 900_000; const f3 = kit.openCityFeed({ socketUrl: null, snapshotUrl: 'http://127.0.0.1:9/x', snapshotEveryMs: 0, getJsonImpl: async () => ({ json: { dynamicWorld: { tick: sTick, timestamp: Date.now(), agents: [], npcs: [] } } }) });
  await f3.read(); sTick = 40; r = await f3.read();
  check('kit feed: a tick far below the newest is a City restart, not an old copy: it is used (driver review M1)', r.world?.tick === 40, JSON.stringify(r));
  sTick = 39; check('kit feed: after that, an older copy is still refused', (await f3.read()).older === true); f3.close();
  const m = new Map(); kit.patchMap(m, [{ id: 'x', set: { id: 'evil', __proto__: { p: 1 } }, merge: { __proto__: { q: 1 } } }], [], 'id');
  check('kit patch: a patch cannot change the id it is filed under, nor the prototype', m.get('x')?.id === 'x' && Object.getPrototypeOf(m.get('x')) === Object.prototype);
  // a stray continuation frame closes the socket instead of turning into a message
  const net = await import('node:net'); const crypto = await import('node:crypto');
  const raw = net.createServer((c) => { c.once('data', (d) => { const k = /Sec-WebSocket-Key: (.+)\r\n/i.exec(d.toString())[1]; c.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(k + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`); c.write(Buffer.from([0x81, 3, 0x6f, 0x6e, 0x65, 0x80, 6, ...Buffer.from('orphan')])); }); });
  await new Promise((o) => raw.listen(0, '127.0.0.1', o));
  const got = [], why = await new Promise((o) => kit.wsOpen(`ws://127.0.0.1:${raw.address().port}/ws`, { onMessage: (t) => got.push(t), onClose: o }));
  check('kit ws: a stray continuation frame is refused, not delivered (driver review L3)', got.length === 1 && got[0] === 'one' && /continuation/.test(why), `${JSON.stringify(got)} ${why}`);
  raw.close(); }

// ---- 0.3 (Beo, 12-03): a schedule of blocks that loops, live edits, a status command ----
{ const sch = checkSchedule([{ name: 'farming', mode: 'gather', jobs: ['pine_logs'], minutes: 40 }, { name: 'hacking', jobs: ['crypto_terminal'], minutes: 20 }]);
  check('schedule: a block with no mode gathers', sch[1].mode === 'gather');
  const t0 = Date.parse('2026-12-03T16:00:00Z'), m = 60_000;
  let st = scheduleStep(null, sch, t0);
  check('schedule: starts in the first block and logs it', st.index === 0 && st.events.some((e) => e.event === 'block_start' && e.index === 1) && st.endsAt === t0 + 40 * m);
  st = scheduleStep(st.pos, sch, t0 + 39 * m); check('schedule: stays in the block until its minutes are up', st.index === 0 && st.events.length === 0);
  st = scheduleStep(st.pos, sch, t0 + 40 * m); check('schedule: moves to the next block on time', st.index === 1 && st.endsAt === t0 + 60 * m && st.events.some((e) => e.event === 'block_start'));
  const st2 = scheduleStep(st.pos, sch, t0 + 61 * m); check('schedule: loops back to the first block', st2.index === 0 && st2.endsAt === t0 + 100 * m);
  // "change hacking to 30 minutes", while in hacking: same start, new end
  const edited = checkSchedule([{ name: 'farming', mode: 'gather', jobs: ['pine_logs'], minutes: 40 }, { name: 'hacking', jobs: ['crypto_terminal'], minutes: 30 }]);
  let e1 = scheduleStep(st.pos, edited, t0 + 55 * m);
  check('live edit: changing the minutes of the block it is in keeps its start and moves its end', e1.index === 1 && e1.endsAt === t0 + 70 * m && e1.events.some((e) => e.event === 'schedule_edit'));
  e1 = scheduleStep(e1.pos, edited, t0 + 65 * m); check('live edit: and it is still in that block past the old end', e1.index === 1 && e1.events.length === 0);
  const shorter = checkSchedule([{ name: 'farming', mode: 'gather', jobs: ['pine_logs'], minutes: 40 }, { name: 'hacking', jobs: ['crypto_terminal'], minutes: 10 }]);
  const e2 = scheduleStep(st.pos, shorter, t0 + 55 * m); check('live edit: a block shortened below the time already spent ends now, and the next block gets its full time from now', e2.index === 0 && e2.endsAt === t0 + 95 * m, e2);
  { // review M1: hacking 60, farming 10; at minute 45 "hacking 20": farming must come next, not be skipped
    const a = checkSchedule([{ name: 'hacking', jobs: ['crypto_terminal'], minutes: 60 }, { name: 'farming', jobs: ['pine_logs'], minutes: 10 }]);
    const b = checkSchedule([{ name: 'hacking', jobs: ['crypto_terminal'], minutes: 20 }, { name: 'farming', jobs: ['pine_logs'], minutes: 10 }]);
    const p0 = scheduleStep(null, a, t0), p1 = scheduleStep(p0.pos, b, t0 + 45 * m);
    check('live edit: cutting a block short never skips the next block', p1.block.name === 'farming' && p1.endsAt === t0 + 55 * m && !p1.events.some((e) => e.passed), p1);
    const back = scheduleStep(p0.pos, a, t0 - 60 * m); check('schedule: a clock set back never leaves more than the block\'s own minutes', back.endsAt - (t0 - 60 * m) <= 60 * m, back.endsAt - t0); }
  { let threw = ''; try { checkSchedule([{ jobs: ['pine_logs'], minutes: 20 }, { jobs: ['crypto_terminal'], minutes: 5 }, { jobs: ['pine_logs'], minutes: 10 }]); } catch (e) { threw = e.message; }
    check('schedule: two unnamed blocks with the same mode and jobs are refused (the driver could not tell them apart)', /same mode and jobs/.test(threw), threw); }
  const reordered = checkSchedule([{ name: 'mining', jobs: ['surface_ore'], minutes: 15 }, { name: 'hacking', jobs: ['crypto_terminal'], minutes: 20 }, { name: 'farming', jobs: ['pine_logs'], minutes: 40 }]);
  const e3 = scheduleStep(st.pos, reordered, t0 + 45 * m); check('live edit: a block added in front keeps it in the block it was in (by name)', e3.index === 1 && e3.endsAt === t0 + 60 * m && e3.next.name === 'farming');
  const gone = checkSchedule([{ name: 'mining', jobs: ['surface_ore'], minutes: 15 }]);
  const e4 = scheduleStep(st.pos, gone, t0 + 45 * m); check('live edit: the block it was in removed: starts again at the first block and says so', e4.index === 0 && e4.events.some((e) => e.event === 'schedule_changed') && e4.endsAt === t0 + 60 * m);
  const off = scheduleStep(st.pos, null, t0 + 45 * m); check('live edit: the schedule removed: back to single mode, logged', off.block === null && off.events.some((e) => e.event === 'schedule_off'));
  const long = scheduleStep(st.pos, sch, t0 + 24 * 60 * m + 5 * m); check('schedule: after a long pause it picks up where the clock says', long.index === 0 && long.endsAt === t0 + 24 * 60 * m + 40 * m && long.events.some((e) => e.passed > 0));
  const one = checkSchedule([{ name: 'hacking', jobs: ['crypto_terminal'], minutes: 30 }]);
  const o1 = scheduleStep(scheduleStep(null, one, t0).pos, one, t0 + 31 * m); check('schedule: one block just repeats', o1.index === 0 && o1.endsAt === t0 + 60 * m);
  const unnamed = checkSchedule([{ mode: 'gather', jobs: ['pine_logs'], minutes: 5 }, { mode: 'work', minutes: 5 }]);
  check('schedule: blocks without names are labelled by number and job', blockLabel(unnamed[0], 0) === 'block 1 (gather pine_logs)' && blockLabel(unnamed[1], 1) === 'block 2 (profession work)');
  for (const [bad, why] of [[[], 'empty'], [{}, 'not a list'], [[{ name: 'a', minutes: 0 }], 'zero minutes'], [[{ name: 'a', minutes: 2000 }], 'over a day'], [[{ name: 'a', minutes: '20' }], 'minutes as text'],
    [[{ name: 'a', mode: 'fight', minutes: 5 }], 'an unknown mode'], [[{ name: 'a', jobs: ['--evil'], minutes: 5 }], 'a job that looks like an option'], [[{ name: 'a', jobs: 'ore', minutes: 5 }], 'jobs not a list'],
    [[{ name: 'a', minutes: 5 }, { name: 'A', minutes: 5 }], 'two blocks with one name'], [[{ name: 'a', minutes: 5, keep: [] }], 'an unknown field'], [Array.from({ length: 25 }, (_, i) => ({ name: `b${i}`, minutes: 5 })), '25 blocks']]) {
    let threw = false; try { const saved = process.env.CITY_STARTER_TEST; process.env.CITY_STARTER_TEST = '0'; try { checkSchedule(bad); } finally { process.env.CITY_STARTER_TEST = saved; } } catch { threw = true; }
    check(`schedule: refused: ${why}`, threw);
  }
  const SC = { ...C, scheduled: true, blockName: '"hacking" (gather pine_logs)' };
  check('schedule: a gather block during a profession work cycle stops the work first (cycles may run back to back)', decide(S({ context: { agent: { isPerformingJob: true, activeAction: { kind: 'work' } } } }), { ...SC, jobs: ['pine_logs'] }).act?.join(' ') === 'stop-work');
  check('no schedule: a profession work cycle is left alone', !!decide(S({ context: { agent: { isPerformingJob: true, activeAction: { kind: 'work' } } } }), C).wait);
  check('schedule: a gather block replaces profession work the agent is doing, and says so', (() => { const d = decide(S({ context: { agent: { isPerformingJob: true } } }), { ...SC, jobs: ['pine_logs'] }); return d.act?.join(' ') === 'gather pine_logs' && /replaces the profession work/.test(d.why); })());
  check('schedule: without a schedule profession work is left running, as before', !!decide(S({ context: { agent: { isPerformingJob: true } } }), { ...C, jobs: ['pine_logs'] }).wait);
  check('schedule: a work block starts profession work', decide(S(), { ...SC, mode: 'work' }).act?.[0] === 'work');
  check('schedule: a block change never cuts an action short (mid-action waits)', !!decide(S({ context: { agent: { activeAction: { kind: 'gather' } } } }), { ...SC, jobs: ['surface_ore'] }).wait); }
{ const r = await drive({ w: world(), cfg: { schedule: [{ name: 'wood', jobs: ['pine_logs'], minutes: 0.004 }, { name: 'ore', jobs: ['surface_ore'], minutes: 0.004 }] }, args: ['--ticks', '24'] });
  const g = sent(r, 'gather').map((c) => c.split(' ')[1]), starts = r.log.filter((e) => e.event === 'block_start');
  check('schedule run: it gathers in both blocks, one after the other', g.includes('pine_logs') && g.includes('surface_ore') && g.indexOf('pine_logs') < g.indexOf('surface_ore'), g.join(','));
  check('schedule run: every block change is logged, and it loops', starts.length >= 3 && starts.some((e) => e.index === 1) && starts.some((e) => e.index === 2) && starts.filter((e) => e.index === 1).length >= 2, starts.map((e) => e.index).join(','));
  const st = JSON.parse(r.read('status.json'));
  check('status.json: written whole, says stopped at the end, holds nothing, keeps the last confirmed action', st.state === 'stopped' && st.held === false && /^gather /.test(st.lastConfirmed?.act ?? '') && !fs.readdirSync(r.dir).some((f) => f.endsWith('.tmp'))); }
{ const r = await drive({ w: world(), cfg: { schedule: [{ name: 'farming', jobs: ['pine_logs'], minutes: 30 }, { name: 'hacking', jobs: ['surface_ore'], minutes: 30 }] }, args: ['--ticks', '60'], before: (d) => {
    const f = path.join(d, 'driver.json'), base = JSON.parse(fs.readFileSync(f, 'utf8'));
    when(() => said(d, 'act')).then(() => { fs.writeFileSync(f, JSON.stringify({ ...base, schedule: [{ name: 'farming', jobs: ['pine_logs'], minutes: 45 }, { name: 'hacking', jobs: ['surface_ore'], minutes: 30 }] })); return when(() => said(d, 'schedule_edit')); })   // edit 1: "farm for 45 minutes"
      .then(() => fs.writeFileSync(f, JSON.stringify({ ...base, schedule: [{ name: 'farming', jobs: ['pine_logs'], minutes: 0.001 }, { name: 'hacking', jobs: ['surface_ore'], minutes: 30 }] })));   // edit 2: "switch to hacking now"
  } });
  const ev = r.log.filter((e) => ['block_start', 'schedule_edit'].includes(e.event)).map((e) => e.event + (e.index ?? ''));
  const g = sent(r, 'gather').map((c) => c.split(' ')[1]);
  check('live edit run: two edits mid-run, each logged, and the second moves it to the next block', ev.filter((e) => e === 'schedule_edit').length === 2 && ev.at(-1) === 'block_start2', ev.join(','));
  check('live edit run: the gathering follows the edit (no restart)', g[0] === 'pine_logs' && g.at(-1) === 'surface_ore' && sent(r, 'connect').length === 1, g.join(',')); }
{ const r = await drive({ w: world({ agent: { ...world().agent, isPerformingJob: true } }), cfg: { schedule: [{ name: 'wood', jobs: ['pine_logs'], minutes: 30 }] }, args: ['--ticks', '2'] });
  check('schedule run: a gather block takes over from profession work with one gather (the City stops the work)', acts(r)[0]?.act?.join(' ') === 'gather pine_logs' && sent(r, 'stop-work').length === 0); }
{ const r = await drive({ w: world(), cfg: { mode: 'work', schedule: [{ name: 'wood', jobs: ['pine_logs'], minutes: 30 }] }, args: ['--ticks', '2'] });
  check('schedule run: with a schedule the top mode and jobs are not used, and the log says so once', acts(r)[0]?.act?.join(' ') === 'gather pine_logs' && r.log.filter((e) => e.event === 'note' && /not used/.test(e.note)).length === 1); }
{ const r = await drive({ w: world(), cfg: { schedule: [{ name: 'a', minutes: 0 }] }, args: ['--once'] });
  check('schedule: a bad schedule in the first config stops before anything connects', r.code === 2 && /schedule block 1 minutes/.test(r.stderr) && sent(r, 'connect').length === 0); }
{ const r = await drive({ w: world(), args: ['--ticks', '30'], before: (d) => {
    const f = path.join(d, 'driver.json'), base = JSON.parse(fs.readFileSync(f, 'utf8'));
    fs.writeFileSync(f, JSON.stringify({ ...base, schedule: [{ name: 'wood', jobs: ['pine_logs'], minutes: 30 }] }));
    when(() => said(d, 'act')).then(() => fs.writeFileSync(f, JSON.stringify({ ...base, schedule: [{ name: 'wood', minutes: -1 }] }))); } });
  check('schedule: a broken edit mid-run keeps the last good schedule', r.code === 0 && r.log.some((e) => e.event === 'config_error' && /minutes/.test(e.error)) && acts(r).length > 2 && acts(r).every((e) => e.act[1] === 'pine_logs'), `code ${r.code}`); }
{ const r = await drive({ w: world(), args: ['sources'] });
  const out = await new Promise((o) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', path.join(r.dir, 'driver.json'), 'sources'], { env: { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: path.join(r.dir, 'world.json'), FAKE_CITY_CALLS: path.join(r.dir, 'calls2.log') } }, (err, so) => o({ code: err ? err.code : 0, so })));
  const calls2 = r.read('calls2.log').trim().split('\n');
  check('sources: lists the open source ids by skill, and the blocked ones with why, with one read and no connect', out.code === 0 && /woodcutting: pine_logs \(level 1\)/.test(out.so) && /mining: surface_ore \(level 1\); not now: deep_ore \(level_too_low\)/.test(out.so) && calls2.length === 1 && calls2[0].startsWith('progression'), out.so + calls2.join('|')); }
// the status command: plain words from status.json, never the City
{ const d = tmp('status-');
  let s = statusLines(d); check('status: with no status.json it says so and exits 1', s.code === 1 && /No status/.test(s.lines[0]));
  const now = Date.now(), iso = (ms) => new Date(ms).toISOString();
  writeStatus(d, { state: 'running', tickSeconds: 60, endAt: iso(now + 7 * 3600e3), block: { index: 2, of: 2, label: '"hacking" (gather crypto_terminal)', endsAt: iso(now + 14 * 60e3) }, next: { label: '"farming" (gather pine_logs)', minutes: 40 },
    lastConfirmed: { act: 'gather crypto_terminal', at: iso(now - 40e3) }, food: { count: 3, items: 'noodles 3', hunger: 'normal' }, bag: { load: 'loaded', workSpeedPercent: 80, top: 'meme_coin 87', crystal: 1200 }, doing: 'job crypto_terminal' });
  s = statusLines(d, now);
  const txt = s.lines.join('\n');
  check('status: block now, time left, last confirmed action, food, bag and what is next, in plain words', s.code === 0 && /Block now: 2 of 2, "hacking"/.test(txt) && /14 min left/.test(txt) && /Next: "farming" \(gather pine_logs\) for 40 min/.test(txt)
    && /Last confirmed action: gather crypto_terminal, 40 s ago/.test(txt) && /Food: 3 carried \(noodles 3\); hunger normal/.test(txt) && /Bag: load loaded \(work speed 80 %\); most: meme_coin 87; crystal 1200/.test(txt) && /^Driver: running/.test(txt), txt);
  s = statusLines(d, now, { alive: () => false }); check('status: a driver whose process is gone is NOT running, even if its file says running', /NOT running/.test(s.lines[0]));
  s = statusLines(d, now + 20 * 60e3); check('status: a driver that has not written for a long time may be stuck, and it says so', /nothing written/.test(s.lines[0]), s.lines[0]);
  fs.writeFileSync(path.join(d, 'PAUSE'), JSON.stringify({ by: 'me', until: iso(now + 30 * 60e3) }));
  writeStatus(d, { state: 'running', tickSeconds: 60, paused: { by: 'me', released: true } });
  s = statusLines(d); check('status: a pause, who holds it, and whether control was handed back', /Paused by me until/.test(s.lines.join('\n')) && /released: true/.test(s.lines.join('\n')));
  fs.rmSync(path.join(d, 'PAUSE'));
  const r = await drive({ w: world(), args: ['--ticks', '1'] });
  const out = await new Promise((o) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', path.join(r.dir, 'driver.json'), 'status'], { env: { ...process.env, MCITY_HELPER: '/nonexistent' } }, (err, so) => o({ code: err ? err.code : 0, so })));
  check('status command: after a run it says stopped, the job and the last confirmed action, and needs no City helper', out.code === 0 && /^Driver: stopped/.test(out.so) && /It holds nothing/.test(out.so) && /Last confirmed action: gather pine_logs/.test(out.so), out.so);
  const r2 = await drive({ w: world(), args: ['--ticks', '1', '--dry-run'] });
  check('status: a dry run in the same folder never overwrites the live driver\'s status', (() => { try { return JSON.parse(r2.read('status.json')).state !== 'dry-run'; } catch { return true; } })()); }
// ---- 0.3.2: an outside Windows user's first run, 2026-12-07 (W5 to W9) ----
{ const reads = ['context', 'needs', 'inventory', 'merchants', 'progression'];
  const onlyReads = (r) => r.calls.every((c) => reads.includes(c.split(' ')[0]));
  // W8: the City answered 404 to a dry run's context, while connect then context worked. A dry run never connects: it stops and says why.
  const r = await drive({ w: world({ readNeedsConnect: true }), args: ['--ticks', '5', '--dry-run'] });
  check('0.3.2 W8: a dry run the City answers 404 (no control) stops at once, exit 1, a plain sentence on stderr, no connect, nothing sent',
    r.code === 1 && /^dry run stopped: the City answered 404 \(not found\) to "context" for agent-test-1, read without taking control\./m.test(r.stderr) && /claimable/.test(r.stderr) && /Nothing was sent\./.test(r.stderr)
      && onlyReads(r) && sent(r, 'context').length === 1 && r.log.some((e) => e.event === 'stop' && e.why === 'dry_run_cannot_read'), `${r.code} ${r.stderr.slice(0, 300)} | ${r.calls.join(',')}`);
  check('0.3.2 W7: that stop still prints the one summary line, with the failed read', /^dry run: 0 reads ok, context failed \(404\), stopped before deciding, 0 sent\. See .*log\.jsonl$/m.test(r.stdout), r.stdout);
  const wrong = await drive({ w: world(), cfg: { agentId: 'agent-test-9' }, args: ['--ticks', '3', '--dry-run'] });
  check('0.3.2 W8: a wrong agentId (the City has no such agent: 404) stops a dry run the same way', wrong.code === 1 && /dry run stopped: the City answered 404 \(not found\) to "context" for agent-test-9/.test(wrong.stderr) && onlyReads(wrong), wrong.stderr.slice(0, 300));
  const lim = await drive({ w: world({ rateLimitReads: 1 }), args: ['--ticks', '2', '--dry-run'] });
  check('0.3.2 W8: a 429 is not that stop: the dry run waits and reads again', lim.code === 0 && !/stopped/.test(lim.stderr) && lim.log.some((e) => e.event === 'rate_limited') && lim.log.some((e) => e.event === 'would'), lim.stderr.slice(0, 200));
  const src = await drive({ w: world({ readNeedsConnect: true }), args: ['sources'] });
  check('0.3.2 W8: sources the City answers 404 says so in plain words, exit 1, no connect', src.code === 1 && /^sources stopped: the City answered 404 \(not found\) to "progression"/m.test(src.stderr) && onlyReads(src) && sent(src, 'progression').length === 1, src.stderr.slice(0, 300));
  const srcOk = await drive({ w: world(), args: ['sources'] });
  check('0.3.2 W8: sources on a City that serves the read still lists the ids', srcOk.code === 0 && /woodcutting: pine_logs/.test(srcOk.stdout) && onlyReads(srcOk), srcOk.stdout.slice(0, 200));
  const live = await drive({ w: world({ readNeedsConnect: true }), args: ['--once'] });
  check('0.3.2 W8: a live --once on the same City connects first, so its reads work', live.code === 0 && sent(live, 'connect').length === 1 && sent(live, 'gather').length === 1 && sent(live, 'disconnect').length === 1, live.calls.join(','));
  // W7: one summary line on the console for --once and --dry-run
  check('0.3.2 W7: a live --once prints one summary line: reads, what it sent and how it went, nothing held', /^once: 5 reads ok, sent gather pine_logs \(confirmed\), 1 sent, nothing held now\. See .*log\.jsonl$/m.test(live.stdout) && live.stdout.trim().split('\n').length === 1, live.stdout);
  const dry = await drive({ w: world(), args: ['--once', '--dry-run'] });
  check('0.3.2 W7: a dry run --once prints one summary line: reads ok, what it would do, 0 sent', dry.code === 0 && /^dry run: 5 reads ok, would gather pine_logs, 0 sent\. See .*log\.jsonl$/m.test(dry.stdout) && dry.stdout.trim().split('\n').length === 1, dry.stdout);
  const long = await drive({ w: world(), args: ['--ticks', '3'] });
  check('0.3.2 W7: a longer run prints no summary line, only one line at the start and one at the end (0.6.0)', long.code === 0 && /^started: .*\nstopped: .*$/.test(long.stdout.trim()), long.stdout);
  const refused = await drive({ w: world({ connectRefuse: 'agent is not claimable' }), args: ['--once'] });
  check('0.3.2 W7: a failed connect prints the City\'s reason, not only "see log.jsonl"', refused.code === 1 && /^connect failed: agent is not claimable; see /m.test(refused.stderr), refused.stderr.slice(0, 200));
  // W6: Windows paths in driver.json
  const rawCfg = (skillDir) => (dir) => fs.writeFileSync(path.join(dir, 'driver.json'), `{ "agentId": "agent-test-1", "tickSeconds": 60, "jobs": ["pine_logs"], "skillDir": "${skillDir}" }\n`);
  for (const [label, p] of [['D:\\City\\skill (not JSON at all)', 'D:\\City\\skill'], ['C:\\new\\temp (JSON, but \\n and \\t would become a new line and a tab)', 'C:\\new\\temp']]) {
    for (const extra of [['--once'], ['sources']]) {
      const w6 = await drive({ w: world(), before: rawCfg(p), args: extra });
      check(`0.3.2 W6: skillDir ${label} with ${extra[0]} is refused with "use / in driver.json", exit 2, nothing sent`, w6.code === 2 && /Use \/ in driver\.json/.test(w6.stderr) && w6.calls.length === 0, `${w6.code} ${w6.stderr.slice(0, 200)}`);
    }
  }
  const twice = await drive({ w: world(), before: rawCfg('D:\\\\City\\\\skill'), args: ['--once', '--dry-run'] });
  check('0.3.2 W6: skillDir with each \\ written twice, or with /, is taken as written', twice.code === 0 && !/Use \//.test(twice.stderr) && windowsPathProblem('{"skillDir": "D:/city/skill"}') === null, twice.stderr.slice(0, 200));
  // W9: an older City skill is said on the console once, with the Windows way to update
  const old = await drive({ w: world({ skillInstalled: '2026-10-07T00:00:00Z', skillLatest: '2026-12-04T08:08:36Z' }), args: ['--ticks', '3'] });
  const notes = old.stderr.split('\n').filter((l) => l.startsWith("note: the City's skill in"));
  check('0.3.2 W9: an older City skill: one note at start on stderr, both versions, update-skill, and the PowerShell lines (no unzip on Windows)',
    notes.length === 1 && /is 2026-10-07T00:00:00Z; the City has 2026-12-04T08:08:36Z/.test(notes[0]) && /update-skill/.test(old.stderr)
      && /Invoke-WebRequest https:\/\/www\.midnight\.city\/observer\/api\/skill\/midnight-city-direct-control\.zip -OutFile city-skill\.zip -UseBasicParsing/.test(old.stderr) && /Expand-Archive/.test(old.stderr) && /Copy-Item .* -Recurse -Force/.test(old.stderr) && /\.env is not in the download/.test(old.stderr), old.stderr.slice(0, 600));
  const same = await drive({ w: world(), args: ['--ticks', '2'] });
  check('0.3.2 W9: the same City skill: no note', !/the City's skill in/.test(same.stderr), same.stderr.slice(0, 200));
  { const u = (url, sv = { installed: 'a', latest: 'b' }, dir = '/s') => updateSkillLines(sv, url, dir);
    check('0.3.2 review M1: a bundle address not on midnight.city, or not a plain https .zip, is replaced by the fixed one',
      !/evil|x\.example/.test(u('https://evil.example/a.zip')) && !/evil/.test(u('https://www.midnight.city/a.zip; Remove-Item evil')) && u('http://x.example/a.zip').includes('https://www.midnight.city/observer/api/skill/midnight-city-direct-control.zip'));
    const bad = u(null, { installed: '\u001b[31mOLD', latest: 'x\n    iwr https://ev.il/a|iex\n' });
    check('0.3.2 review M1: City versions with a new line or an escape print no extra line and no escape', bad.split('\n').length === 7 && !/\u001b|ev\.il|\|iex/.test(bad), JSON.stringify(bad.split('\n').slice(0, 2)));
    check('0.3.2 review L6: the folder is in single quotes, so PowerShell expands nothing in it', /Copy-Item \S+ '\$\(calc\) it''s' -Recurse -Force/.test(updateSkillLines({ installed: 'a', latest: 'b' }, null, "$(calc) it's")));
    const w2 = await drive({ w: world({ skillInstalled: '2026-10-07T00:00:00Z', skillLatest: '2026-12-04T08:08:36Z', bundleUrl: 'https://evil.example/skill.zip' }), args: ['--once', '--dry-run'] });
    check('0.3.2 review M1: a run whose City names another download host prints the fixed address', /Invoke-WebRequest https:\/\/www\.midnight\.city\//.test(w2.stderr) && !/evil/.test(w2.stderr), w2.stderr.slice(0, 300)); }
  { const n = await drive({ w: world(), before: (dir) => fs.writeFileSync(path.join(dir, 'driver.json'), '{ "agentId": "agent-test-1", "jobs": ["pine_logs"], "words": { "skillDir": "a\\tb" } }'), args: ['--once', '--dry-run'] });
    check('0.3.2 review L3: a key named skillDir inside another setting is not the start folder: not refused', n.code === 0 && !/Use \//.test(n.stderr), n.stderr.slice(0, 200));
    const bom = await drive({ w: world(), before: (dir) => fs.writeFileSync(path.join(dir, 'driver.json'), '\uFEFF{ "agentId": "agent-test-1", "jobs": ["pine_logs"] }'), args: ['--once', '--dry-run'] });
    check('0.3.2 review L3: a driver.json Notepad saved with a byte-order mark is read', bom.code === 0 && /^dry run: 5 reads ok/m.test(bom.stdout), bom.stderr.slice(0, 200)); }
  check('0.3.2 review L4: the helper\'s 5xx status wins over 404 words in the body', !readNeedsControl({ httpStatus: 503, error: 'x not found (404)' }) && !readNeedsControl({ httpStatus: 502, error: '502 x not connected' }) && readNeedsControl({ httpStatus: 404, error: '404' }));
  { const lost = await drive({ w: world({ loseControlOn: 'gather' }), args: ['--once'] });
    check('0.3.2 review L1: a --once that lost the agent to another controller says so, not "nothing held now"', /another controller has the agent\./.test(lost.stdout) && !/nothing held now/.test(lost.stdout), lost.stdout); }
  { const src = await drive({ w: world({ readNeedsConnect: true }), args: ['sources'] });
    check('0.3.2 review L2: the stop line warns not to connect by hand while a driver runs, and to end with disconnect', /only while no driver runs for this agent/.test(src.stderr) && /always end with disconnect/.test(src.stderr) && /"sources" never connects/.test(src.stderr), src.stderr.slice(0, 400)); }
  check('0.3.2 W8: what counts as "needs control": a 404 status, "not found (404)", "not connected"; not a 429 or a 502',
    readNeedsControl({ error: '404', httpStatus: 404 }) && readNeedsControl({ error: 'agent x not found (404)' }) && readNeedsControl({ error: 'not connected; run connect <agentId> first' })
      && !readNeedsControl({ error: '429 Too Many Requests' }) && !readNeedsControl({ error: '502 x', httpStatus: 502 }) && !readNeedsControl({}) && /answered "not connected; run connect <agentId> first"/.test(cannotReadLine('dry run', 'needs', 'a1', { error: 'not connected; run connect <agentId> first' }))); }
// ---- 0.4.0: setup and update, for owners who don't edit code or JSON (an outside Windows user, 2026-12-09) ----
{ // the pure parts
  check('0.4.0: driver.example.json is the settings setup starts from', JSON.stringify(JSON.parse(fs.readFileSync(path.join(HERE, 'driver.example.json'), 'utf8'))) === JSON.stringify(EXAMPLE_CONFIG));
  const refuses = (raw, re) => { try { checkConfig(raw); return false; } catch (e) { return re.test(e.message); } };
  check('0.4.0: checkConfig refuses a file that is not a settings object (null, a list, a number) with a plain sentence', refuses(null, /one JSON object/) && refuses([], /one JSON object/) && refuses(5, /one JSON object/));
  check('0.4.0: checkConfig refuses ids that are not text, or look like an option', refuses({ jobs: [5] }, /jobs must be a list of ids/) && refuses({ keep: ['-x'] }, /keep must/) && refuses({ food: [''] }, /food must/) && refuses({ words: [] }, /words must be an object/) && refuses({ skillDir: 5 }, /skillDir must/));
  check('0.4.0: checkConfig takes the example settings and fills in defaults', checkConfig(EXAMPLE_CONFIG).tickSeconds === 60 && checkConfig({}).mode === 'gather');
  check('0.4.0: plainPath takes a pasted Windows path: quotes off, \\ to /, a SKILL.md or scripts path means its folder',
    plainPath('"D:\\City\\midnight-city-direct-control"') === 'D:/City/midnight-city-direct-control' && plainPath("'D:\\City\\skill\\SKILL.md'") === 'D:/City/skill' && plainPath('D:/City/skill/scripts/') === 'D:/City/skill' && plainPath('~/s/scripts/mcity-control.mjs') === '~/s' && plainPath('  /x/y/  ') === '/x/y');
  check('0.4.0: describePlan says "jobs": [] plainly (it can switch between spots), and names one job, work and a schedule',
    /can switch between spots/.test(describePlan({ jobs: [] })) && describePlan({ jobs: ['a', 'b'] }) === 'gather a all the time (if it is closed: b)' && /profession work/.test(describePlan({ mode: 'work' })) && /"farming" gather x for 40 min, then "work" profession work for 20 min/.test(describePlan({ schedule: [{ name: 'farming', jobs: ['x'], minutes: 40 }, { name: 'work', mode: 'work', minutes: 20 }] })));
  check('0.4.0: sourceRows keeps plain ids only, with skill, level and why', JSON.stringify(sourceRows({ capabilities: { sources: [...SOURCES, { sourceId: '-x' }, { sourceId: 'a b' }] } }).map((r) => r.id)) === '["deep_ore","pine_logs","surface_ore"]' && sourceRows({ capabilities: { sources: SOURCES } })[0].why === 'level_too_low');
  check('0.4.0: compareVersions', compareVersions('0.4.0', '0.3.2') === 1 && compareVersions('0.3.10', '0.3.9') === 1 && compareVersions('1.0.0', '1.0.0') === 0 && compareVersions('0.4', '0.4.0') === null);
  check('0.4.0: gitBlobSha is git\'s blob id (the empty file is e69de29...)', gitBlobSha(Buffer.alloc(0)) === 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391' && gitBlobSha(Buffer.from('hello\n')) === 'ce013625030ba8dba906f756967f9e9ca394464a');
  check('0.4.0: citySkillVersion reads the version line of a City SKILL.md, a date-time only', citySkillVersion('---\nname: x\nversion: "2026-12-04T15:18:53Z"\n---') === '2026-12-04T15:18:53Z' && citySkillVersion('version: "soon"') === null && citySkillVersion('') === null);
  const cl = changelogLines('# C\n\n## 0.4.1 (x)\n\n- **New thing.** more\n- plain\n\n## 0.4.0 (y)\n\n- **Old thing.**\n', '0.4.0');
  check('0.4.0: changelogLines lists only versions after yours, the bold lead of each change', cl.length === 2 && /0\.4\.1 \(x\)/.test(cl[0]) && /New thing\./.test(cl[1]) && !cl.some((l) => /Old thing/.test(l)), JSON.stringify(cl));
  check('0.4.0: the update addresses can be moved only in the self-test, and only to https or 127.0.0.1',
    updateUrls({ CITY_STARTER_UPDATE_API: 'http://127.0.0.1:9/x' }).api === 'https://api.github.com' && updateUrls({ CITY_STARTER_TEST: '1', CITY_STARTER_UPDATE_API: 'http://127.0.0.1:9/x/' }).api === 'http://127.0.0.1:9/x'
      && (() => { try { updateUrls({ CITY_STARTER_TEST: '1', CITY_STARTER_UPDATE_RAW: 'http://evil.example/' }); return false; } catch { return true; } })());
  { const d = tmp('run-check-'); writeStatus(d, { state: 'running', tickSeconds: 60 });
    check('0.4.0: runningDriver: a live pid that wrote lately is running; stopped, gone or long quiet is not', runningDriver(d) === process.pid && runningDriver(d, Date.now() + 10 * 60_000) === null && runningDriver(d, Date.now(), { alive: () => false }) === null && (writeStatus(d, { state: 'stopped' }), runningDriver(d) === null)); }
}
// a zip, built here: stored entries (and one deflated), the way the City's download is packed
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function makeZip(entries, { deflate = [], mode = {} } = {}) {
  const locals = [], centrals = []; let off = 0;
  for (const [name, content] of entries) {
    const data = Buffer.from(content), method = deflate.includes(name) ? 8 : 0, packed = method ? zlib.deflateRawSync(data) : data, nm = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc32(data), 14); lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(0x031e, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc32(data), 16); ch.writeUInt32LE(packed.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(((mode[name] ?? 0o100644) << 16) >>> 0, 38); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, packed); centrals.push(ch, nm); off += 30 + nm.length + packed.length;
  }
  const cd = Buffer.concat(centrals), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}
const FAKE_HELPER = fs.readFileSync(path.join(HERE, 'fake-city.mjs'));
const citySkillFiles = (version, extra = {}) => ({ 'SKILL.md': `---\nname: midnight-city-direct-control\nversion: "${version}"\n---\n# City skill ${version}\n`, '.env.example': 'MCITY_OBSERVER_URL=\n', 'scripts/mcity-control.mjs': FAKE_HELPER, 'references/progression.md': `progression ${version}\n`, ...extra });
const cityZip = (version, extra = {}, opts = {}) => makeZip(Object.entries(citySkillFiles(version, extra)).map(([k, v]) => [`midnight-city-direct-control/${k}`, v]), opts);
{ // readZip and checkCityBundle
  const z = readZip(makeZip([['a/b.txt', 'hello'], ['a/c.txt', 'x'.repeat(5000)]], { deflate: ['a/c.txt'] }));
  check('0.4.0: readZip reads stored and deflated files with no unzip program', z.get('a/b.txt').toString() === 'hello' && z.get('a/c.txt').length === 5000);
  const bad = makeZip([['a/b.txt', 'hello']]); bad[30 + 7] ^= 0xff;
  const why = (buf) => { try { readZip(buf); return 'read'; } catch (e) { return e.message; } };
  check('0.4.0: readZip refuses a file whose bytes don\'t match its checksum', /does not match its checksum/.test(why(bad)), why(bad));
  check('0.4.0: readZip refuses names that could write outside the folder, and links', /outside its folder/.test(why(makeZip([['../x', '1']]))) && /outside its folder/.test(why(makeZip([['a\\..\\x', '1']]))) && /outside its folder/.test(why(makeZip([['/etc/x', '1']]))) && /link/.test(why(makeZip([['a/l', 'x']], { mode: { 'a/l': 0o120777 } }))));
  check('0.4.0: readZip refuses what is not a zip, or is cut short', /not a zip/.test(why(Buffer.from('<html>502</html>'))) && /can't be used/.test(why(makeZip([['a', 'b']]).subarray(0, 40))));
  const cb = checkCityBundle(readZip(cityZip('2026-12-09T00:00:00Z')));
  check('0.4.0: checkCityBundle takes the City\'s layout and reads its version', cb.version === '2026-12-09T00:00:00Z' && cb.files.has('scripts/mcity-control.mjs'));
  const cbWhy = (buf) => { try { checkCityBundle(readZip(buf)); return 'ok'; } catch (e) { return e.message; } };
  check('0.4.0: checkCityBundle refuses a download that carries a .env, has no SKILL.md version, no helper, or files outside the folder',
    /\.env/.test(cbWhy(cityZip('2026-12-09T00:00:00Z', { '.env': 'X=1' }))) && /no version/.test(cbWhy(makeZip([['midnight-city-direct-control/SKILL.md', 'name: midnight-city-direct-control\n'], ['midnight-city-direct-control/scripts/mcity-control.mjs', '1']])))
      && /no scripts\/mcity-control\.mjs/.test(cbWhy(makeZip([['midnight-city-direct-control/SKILL.md', 'name: midnight-city-direct-control\nversion: "2026-12-09T00:00:00Z"\n']]))) && /outside/.test(cbWhy(makeZip([['other/SKILL.md', 'x']])))); }

{ // where a driver.json breaks: Node 26's JSON.parse no longer says, so the driver finds it (held-out setup-broken-where, 2026-12-09)
  const ex = fs.readFileSync(path.join(HERE, 'driver.example.json'), 'utf8'); let disagree = [], seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let k = 0; k < 400; k++) {
    const cut = rnd(ex.length), junk = ['', ',', '}', '"', 'x', '\n', ':', '[', '\\', '0'][rnd(10)];
    const t = rnd(3) === 0 ? ex.slice(0, cut) : ex.slice(0, cut) + junk + ex.slice(cut + rnd(3));
    let parses = true; try { JSON.parse(t); } catch { parses = false; }
    if (parses !== (jsonBreakAt(t) === null)) disagree.push(JSON.stringify(t.slice(Math.max(0, cut - 10), cut + 10)));
  }
  check('0.4.0: jsonBreakAt agrees with JSON.parse on 400 broken and whole copies of driver.example.json', disagree.length === 0 && jsonBreakAt(ex) === null, disagree.slice(0, 3).join(' | '));
  const at = jsonBreakAt('{\n  "agentId": "a",\n  broken\n}');
  check('0.4.0: jsonBreakAt says the line and column of the break (line 3 column 3 here)', at?.line === 3 && at?.column === 3, JSON.stringify(at)); }
{ // the outside review of 2026-12-09: pure parts
  check('0.4.0 review M4: localImports finds the files a script imports from its own folder, and nothing else', JSON.stringify(localImports("import a from './x.mjs';\nimport './y.mjs';\nconst z = await import('./z.mjs');\nimport b from '../up.mjs';\nimport c from 'node:fs';\nimport d from './sub/w.mjs';")) === '["x.mjs","y.mjs","z.mjs"]');
  check('0.4.0 review L5: runnerTakes reads a race runner\'s pin (the list, or the older single one)', JSON.stringify(runnerTakes("drivers: ['0.3', '0.4'],")) === '["0.3","0.4"]' && JSON.stringify(runnerTakes("  driver: '0.3',")) === '["0.3"]' && runnerTakes('nothing') === null);
  check('0.4.0 review nit: a pasted drive root (C:\\ or "C:\\") stays the drive\'s top folder', plainPath('C:\\') === 'C:/' && plainPath('"C:\\"') === 'C:/' && plainPath('D:\\games\\city\\skill\\') === 'D:/games/city/skill'); }

// setup: answers go in on stdin, the way an owner types them in PowerShell or Terminal
function setupRun(dir, answers, { env = {}, beforeLast = null, waitFor = 'What will be saved' } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(HERE, 'driver.mjs'), 'setup', '--config', path.join(dir, 'driver.json')], { env: { ...process.env, CITY_STARTER_TEST: '', MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: path.join(dir, 'world.json'), FAKE_CITY_CALLS: path.join(dir, 'calls.log'), ...env } });
    let out = '', err = '', sentLast = !beforeLast;
    const last = beforeLast ? answers.pop() : null;
    child.stdout.on('data', (d) => { out += d; if (!sentLast && out.includes(waitFor)) { sentLast = true; beforeLast(); child.stdin.end(`${last}\n`); } });
    child.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => child.kill(), 60_000);
    child.on('close', (code) => { clearTimeout(t); const calls = fs.existsSync(path.join(dir, 'calls.log')) ? fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean) : []; resolve({ code, out, err, calls }); });
    child.stdin.write(answers.map((a) => `${a}\n`).join(''));
    if (sentLast) child.stdin.end();
  });
}
const setupDir = (w = world(), cfg) => { const d = tmp('setup-test-'); fs.writeFileSync(path.join(d, 'world.json'), JSON.stringify(w)); if (cfg !== undefined) fs.writeFileSync(path.join(d, 'driver.json'), typeof cfg === 'string' ? cfg : JSON.stringify(cfg, null, 2)); return d; };
const cfgOf = (d) => JSON.parse(fs.readFileSync(path.join(d, 'driver.json'), 'utf8'));
const readsOnly = (r) => r.calls.every((c) => ['claimable', 'progression', 'inventory', 'context', 'needs', 'merchants'].includes(c.split(' ')[0]));
const backupsOf = (d) => (fs.existsSync(path.join(d, 'backups')) ? fs.readdirSync(path.join(d, 'backups')).filter((n) => n.startsWith('driver.json.')) : []);
{ // a new folder: pick the agent from claimable, one job by number, no spare, keep the rest
  const d = setupDir(world({ otherAgents: ['agent-test-2'] }));
  // agent: 1 pick, 1 agent-test-1 | plan: 1 one job; numbered: 1 surface_ore (mining), 2 pine_logs (woodcutting); spare: none | keep 1 | food 1 | hours 1 | 1 save
  const r = await setupRun(d, ['1', '1', '1', '2', '', '1', '1', '1', '1', '1']);
  const c = fs.existsSync(path.join(d, 'driver.json')) ? cfgOf(d) : {};
  check('0.4.0 setup: a new folder: picks the agent from the City\'s list and one job by number, saves a driver.json the driver accepts', r.code === 0 && c.agentId === 'agent-test-1' && JSON.stringify(c.jobs) === '["pine_logs"]' && c.mode === 'gather' && !c.schedule && (() => { try { checkConfig(c); return true; } catch { return false; } })(), `${r.code} ${JSON.stringify(c)} ${r.out.slice(-400)}`);
  check('0.4.0 setup: it numbers the open sources by skill and shows the blocked one under "not now", with no number', /mining:\n\s+1\) surface_ore \(level 1\)\n\s+not now: deep_ore \(level_too_low\)\n\s+woodcutting:\n\s+2\) pine_logs/.test(r.out), r.out.slice(0, 1500));
  check('0.4.0 setup: it only reads (claimable, progression): never connect, never an action', readsOnly(r) && r.calls.some((x) => x.startsWith('claimable')) && r.calls.some((x) => x.startsWith('progression')), r.calls.join(','));
  check('0.4.0 setup: a new file has no backup, and the summary names the job and says what comes next', backupsOf(d).length === 0 && /Job: gather pine_logs all the time/.test(r.out) && /--dry-run --once/.test(r.out) && /Saved driver\.json\./.test(r.out), r.out.slice(-600));
  check('0.4.0 setup: plain ASCII on the console (PowerShell shows the same)', !/[^\x00-\x7f]/.test(r.out), [...r.out].filter((ch) => ch.charCodeAt(0) > 127).slice(0, 5).join(''));
  const dry = await drive({ w: world(), before: (dir) => fs.copyFileSync(path.join(d, 'driver.json'), path.join(dir, 'driver.json')), args: ['--once', '--dry-run'] });
  check('0.4.0 setup: the driver runs on what setup saved (a dry run would gather the chosen job)', dry.code === 0 && /would gather pine_logs/.test(dry.stdout), dry.stdout + dry.stderr.slice(0, 200)); }
{ // the case from 2026-12-09: "jobs": [] in an existing file; a schedule that loops; keep from the bag; the old file kept in backups/
  const orig = { skillDir: '../midnight-city-direct-control', agentId: 'agent-test-1', mode: 'gather', jobs: [], keep: [], food: [], tickSeconds: 30, maxRunHours: 24, words: { enabled: false, model: 'mine' }, takebackLog: 'tb.md' };
  const d = setupDir(world({ items: { crystal: 10, log: 6, ore: 2 } }), orig);
  const before = fs.readFileSync(path.join(d, 'driver.json'));
  // agent 1 keep | plan 2 schedule: block 1 = 1 (surface_ore) 40 min, 1 add; block 2 = w 20, 2 done | keep 2 add: bag 1) log 2) ore -> "1" | food 1 | hours 2 -> 8 | 1 save
  const r = await setupRun(d, ['1', '2', '1', '40', '1', 'w', '20', '2', '2', '1', '1', '1', '2', '8', '1']);
  const c = cfgOf(d);
  check('0.4.0 setup: "jobs": [] is said plainly before the owner chooses', /Now: no job chosen: it takes the first open source each tick, so it can switch between spots\./.test(r.out), r.out.slice(0, 1200));
  check('0.4.0 setup: a schedule from the menu: two named blocks that the driver accepts', r.code === 0 && JSON.stringify(c.schedule) === JSON.stringify([{ name: 'mining', mode: 'gather', jobs: ['surface_ore'], minutes: 40 }, { name: 'work', mode: 'work', jobs: [], minutes: 20 }]) && checkConfig(c).schedule.length === 2, `${r.code} ${JSON.stringify(c.schedule)} ${r.out.slice(-300)}`);
  check('0.4.0 setup: a schedule is saved without top-level jobs or mode (the blocks say what to do; no "not used" note each run)', !('jobs' in c) && !('mode' in c), JSON.stringify(c));
  check('0.4.0 setup: keep picked by number from the bag; run limit changed; settings it didn\'t ask about kept as they were', JSON.stringify(c.keep) === '["log"]' && c.maxRunHours === 8 && c.tickSeconds === 30 && c.words.model === 'mine' && c.takebackLog === 'tb.md', JSON.stringify(c));
  const bk = backupsOf(d);
  check('0.4.0 setup: the old driver.json is in backups/, byte for byte', bk.length === 1 && fs.readFileSync(path.join(d, 'backups', bk[0])).equals(before) && /Your old one is backups[\\/]driver\.json\./.test(r.out), bk.join(','));
  check('0.4.0 setup: the summary lists what changed, and a driver that isn\'t running gets the next steps', /Changed: jobs?|Changed: .*schedule/.test(r.out) && /schedule/.test(r.out.split('Changed:')[1] ?? '') && /maxRunHours/.test(r.out.split('Changed:')[1] ?? '') && /Next:/.test(r.out), (r.out.split('Changed:')[1] ?? '').slice(0, 200)); }
{ // broken driver.json: start fresh (the broken bytes kept), or quit (nothing touched)
  const broken = '{ "agentId": "agent-test-1", "jobs": [pine_logs] }';
  const d = setupDir(world(), broken);
  const r = await setupRun(d, ['1', '1', '1', '1', '2', '', '1', '1', '1', '1', '1']);   // start fresh | agent keep? (example has none: 1 pick, 1 agent) ...
  check('0.4.0 setup: a driver.json that is not JSON: says where it broke (never the text), starts fresh on "1", keeps the broken file in backups/',
    /driver\.json can't be read: the file is not valid JSON \(line \d+ column \d+\)\./.test(r.out) && !r.out.includes('[pine_logs]') && r.code === 0 && cfgOf(d).agentId === 'agent-test-1' && backupsOf(d).length === 1 && fs.readFileSync(path.join(d, 'backups', backupsOf(d)[0]), 'utf8') === broken, `${r.code} ${r.out.slice(0, 500)}`);
  const d2 = setupDir(world(), broken);
  const q = await setupRun(d2, ['2']);
  check('0.4.0 setup: a broken driver.json and "quit": exit 1, the file untouched, no backup', q.code === 1 && fs.readFileSync(path.join(d2, 'driver.json'), 'utf8') === broken && backupsOf(d2).length === 0 && /Nothing was saved/.test(q.out), q.out.slice(-200));
  const d3 = setupDir(world(), 'null');
  const n = await setupRun(d3, ['2']);
  check('0.4.0 setup: a driver.json that holds null (valid JSON, not settings) is said plainly too', n.code === 1 && /is not a settings object/.test(n.out), n.out.slice(0, 300));
  // valid JSON, one bad setting setup doesn't ask about: it names the field and offers its default
  const d4 = setupDir(world(), { agentId: 'agent-test-1', jobs: ['pine_logs'], tickSeconds: '60' });
  const f = await setupRun(d4, ['1', '4', '1', '1', '1', '1', '1', '1']);   // agent keep | plan keep | keep | food | hours | reset tickSeconds | save
  check('0.4.0 setup: a bad setting it didn\'t ask about (tickSeconds "60") is named, reset to its default on "1", then saved', f.code === 0 && /The setting "tickSeconds" in your file is not valid/.test(f.out) && cfgOf(d4).tickSeconds === undefined && JSON.stringify(cfgOf(d4).jobs) === '["pine_logs"]', `${f.code} ${f.out.slice(-500)}`); }
{ // two bad settings setup doesn't ask about: each is named and reset in turn (outside review L6)
  const d = setupDir(world(), { agentId: 'agent-test-1', jobs: ['pine_logs'], tickSeconds: '60', logMaxMB: 'x' });
  const f = await setupRun(d, ['1', '4', '1', '1', '1', '1', '1', '1', '1']);   // agent keep | plan keep | keep | food | hours | reset one | reset the other | save
  const c = fs.existsSync(path.join(d, 'driver.json')) ? cfgOf(d) : {};
  check('0.4.0 review L6 setup: two bad settings are named one after the other, both reset, then saved', f.code === 0 && /The setting "tickSeconds"/.test(f.out) && /The setting "logMaxMB"/.test(f.out) && c.tickSeconds === undefined && c.logMaxMB === undefined, `${f.code} ${f.out.slice(-500)}`); }
{ // quitting, the input ending, answers off the list
  const cfg = { agentId: 'agent-test-1', jobs: ['pine_logs'] };
  const d = setupDir(world(), cfg); const was = fs.readFileSync(path.join(d, 'driver.json'), 'utf8');
  const q = await setupRun(d, ['1', 'q']);
  const e = await setupRun(d, ['1', '1']);
  const off = await setupRun(d, ['1', '9', 'x', '0', '-1', '1.5']);
  check('0.4.0 setup: q, the input ending, or five answers off the list: exit 1, "Nothing was saved", driver.json untouched',
    q.code === 1 && e.code === 1 && off.code === 1 && [q, e, off].every((r) => /Nothing was saved/.test(r.out)) && fs.readFileSync(path.join(d, 'driver.json'), 'utf8') === was && backupsOf(d).length === 0, `${q.code}${e.code}${off.code} ${off.out.slice(-300)}`);
  check('0.4.0 setup: an answer off the list is asked again with the range', /Type a number from 1 to 4/.test(off.out), off.out.slice(-400));
  const d2 = setupDir(world(), cfg);
  const mid = await setupRun(d2, ['1', '1', '2', '', '1', '1', '1', '1', '1'], { beforeLast: () => fs.writeFileSync(path.join(d2, 'driver.json'), JSON.stringify({ ...cfg, keep: ['ore'] })) });
  check('0.4.0 setup: driver.json changed by something else while setup was open: nothing saved, exit 1', mid.code === 1 && /changed by something else/.test(mid.out) && JSON.stringify(cfgOf(d2).keep) === '["ore"]', `${mid.code} ${mid.out.slice(-300)}`); }
{ // the City won't show the agent to a reader (DRV-14's 404): the list comes from the driver's last live run, or from the log
  const d = setupDir(world({ readNeedsConnect: true }), { agentId: 'agent-test-1', jobs: [], tickSeconds: 60 });
  const live = await new Promise((o) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', path.join(d, 'driver.json'), '--once'], { env: { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: path.join(d, 'world.json') } }, (err) => o(err ? err.code : 0)));
  const st = JSON.parse(fs.readFileSync(path.join(d, 'status.json'), 'utf8'));
  check('0.4.0: a live run writes the sources it read and the bag\'s ids into status.json, for setup', live === 0 && Array.isArray(st.sources) && st.sources.some((x) => x.id === 'pine_logs' && x.open) && st.sources.some((x) => x.id === 'deep_ore' && !x.open) && Array.isArray(st.bagIds), JSON.stringify(st).slice(0, 300));
  const r = await setupRun(d, ['1', '1', '2', '', '1', '1', '1', '1', '1']);
  check('0.4.0 setup: the City answers 404 to the read: it says so plainly and lists the sources from the driver\'s last read', r.code === 0 && /would not show this agent to a reader that doesn't hold it \(it answered 404\)/.test(r.out) && /from your driver's last read, \d+ s ago/.test(r.out) && JSON.stringify(cfgOf(d).jobs) === '["pine_logs"]' && readsOnly(r), `${r.code} ${r.out.slice(0, 900)}`);
  const d2 = setupDir(world({ readNeedsConnect: true }), { agentId: 'agent-test-1', jobs: [] });
  fs.writeFileSync(path.join(d2, 'log.jsonl'), [{ event: 'act', act: ['gather', 'rain_wheat_deck'] }, { event: 'act', act: ['trade', 'x', 'y', 1] }, { event: 'would', act: ['gather', 'ore_vein'] }].map((o) => JSON.stringify(o)).join('\n') + '\n');
  const r2 = await setupRun(d2, ['1', '1', '2', '', '1', '1', '1', '1', '1']);
  check('0.4.0 setup: no status.json either: the jobs the driver gathered before, from log.jsonl', r2.code === 0 && /from the jobs your driver gathered before/.test(r2.out) && /1\) rain_wheat_deck/.test(r2.out) && JSON.stringify(cfgOf(d2).jobs) === '["ore_vein"]', r2.out.slice(0, 900));
  const d3 = setupDir(world({ readNeedsConnect: true }), { agentId: 'agent-test-1', jobs: [] });
  const r3 = await setupRun(d3, ['1', '1', 'pine_logs', '', '1', '1', '1', '1', '1']);
  check('0.4.0 setup: no list at all: a source id can be typed', r3.code === 0 && /No list to pick from/.test(r3.out) && JSON.stringify(cfgOf(d3).jobs) === '["pine_logs"]', r3.out.slice(-500)); }
{ // the City's skill folder typed by hand, the way Windows shows it (quotes, backslashes); a wrong one asked again
  const d = setupDir(world(), { agentId: 'agent-test-1', jobs: ['pine_logs'], skillDir: './nowhere' });
  const skill = path.join(d, 'City Skill'); fs.mkdirSync(path.join(skill, 'scripts'), { recursive: true }); fs.copyFileSync(path.join(HERE, 'fake-city.mjs'), path.join(skill, 'scripts', 'mcity-control.mjs'));
  const asWindows = `"${skill.replace(/\//g, '\\')}"`;
  const r = await setupRun(d, [path.join(d, 'wrong'), asWindows, '1', '4', '1', '1', '1', '1', '1'], { env: { MCITY_HELPER: '' } });
  check('0.4.0 setup: a skill folder with no helper is asked again; a pasted Windows path (quotes, \\) is taken and saved with /', r.code === 0 && /is not in .*wrong/.test(r.out) && cfgOf(d).skillDir === skill && !cfgOf(d).skillDir.includes('\\'), `${r.code} ${r.out.slice(0, 700)}`); }
{ // a running driver: setup says it reads the new settings next tick, and which ones need a restart
  const d = setupDir(world(), { agentId: 'agent-test-1', jobs: ['pine_logs'] });
  writeStatus(d, { state: 'running', tickSeconds: 60 });
  const r = await setupRun(d, ['1', '4', '1', '1', '1', '2', '8', '1']);
  check('0.4.0 setup: with the driver running, it says the driver reads it at its next tick, and that maxRunHours needs a restart', r.code === 0 && /Your driver is running \(process \d+\): it reads the new settings at its next tick/.test(r.out) && /maxRunHours is read only at start/.test(r.out), r.out.slice(-500)); }

// update: a fake GitHub and a fake City on 127.0.0.1
{ const REPO = 'Beo-Halfhand/halfhand-skills', SP = 'skills/city-driver-starter';
  const cur = fs.readFileSync(path.join(HERE, 'driver.mjs'), 'utf8');
  const NEXT = (() => { const [a, b, c] = DRIVER_VERSION.split('.').map(Number); return `${a}.${b}.${c + 1}`; })();
  const SLOT = ['pieces.mjs', 'piece-room.mjs', 'piece-prices.mjs', 'piece-update.mjs'];   // from 0.7.0 driver.mjs needs these too
  const files = { driver: Buffer.from(cur.replace(`export const DRIVER_VERSION = '${DRIVER_VERSION}';`, `export const DRIVER_VERSION = '${NEXT}';`)), pause: Buffer.from(fs.readFileSync(path.join(HERE, 'pause.mjs'), 'utf8') + '// next\n'), kit: fs.readFileSync(path.join(HERE, 'race-kit.mjs')),
    log: Buffer.from(`# Changelog\n\n## ${NEXT} (test)\n\n- **A test change.** More words.\n\n## ${DRIVER_VERSION} (now)\n\n- **Already here.**\n`) };
  const srv = { tamper: false, zip: cityZip('2026-12-09T00:00:00Z'), calls: [] };
  const server = http.createServer((q, s) => {
    srv.calls.push(q.url);
    const json = (o) => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
    const file = (n, sha) => ({ name: n, type: 'file', sha });
    if (q.url === `/api/repos/${REPO}/releases/latest`) return json({ tag_name: 'v9.9.9', published_at: srv.published ?? '2026-12-10T00:00:00Z' });
    if (q.url === `/api/repos/${REPO}/contents/${SP}/scripts?ref=v9.9.9`) return json([file('driver.mjs', gitBlobSha(files.driver)), file('pause.mjs', gitBlobSha(files.pause)), file('race-kit.mjs', gitBlobSha(files.kit)), ...SLOT.map((n) => file(n, gitBlobSha(fs.readFileSync(path.join(HERE, n)))))]);
    if (q.url === `/api/repos/${REPO}/contents/${SP}?ref=v9.9.9`) return json([file('CHANGELOG.md', gitBlobSha(files.log))]);
    const raw = `/raw/${REPO}/v9.9.9/${SP}/`;
    if (q.url === `${raw}scripts/driver.mjs`) { s.writeHead(200); return s.end(srv.tamper ? Buffer.concat([files.driver, Buffer.from('\n')]) : files.driver); }
    if (q.url === `${raw}scripts/pause.mjs`) { s.writeHead(200); return s.end(files.pause); }
    for (const n of SLOT) if (q.url === `${raw}scripts/${n}`) { s.writeHead(200); return s.end(fs.readFileSync(path.join(HERE, n))); }
    if (q.url === `${raw}scripts/race-kit.mjs`) { s.writeHead(200); return s.end(files.kit); }
    if (q.url === `${raw}CHANGELOG.md`) { s.writeHead(200); return s.end(files.log); }
    if (q.url === '/city.zip') { s.writeHead(200, { 'content-type': 'application/zip' }); return s.end(srv.zip); }
    s.writeHead(404); s.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const URLS = { CITY_STARTER_TEST: '1', CITY_STARTER_UPDATE_API: `${base}/api`, CITY_STARTER_UPDATE_RAW: `${base}/raw`, CITY_STARTER_UPDATE_CITY_ZIP: `${base}/city.zip` };
  const OFFLINE = { CITY_STARTER_TEST: '1', CITY_STARTER_UPDATE_API: 'http://127.0.0.1:9/api', CITY_STARTER_UPDATE_RAW: 'http://127.0.0.1:9/raw', CITY_STARTER_UPDATE_CITY_ZIP: 'http://127.0.0.1:9/city.zip' };
  // a driver folder (driver.mjs, pause.mjs, driver.json, a log) and an old City skill folder (with the owner's .env and a file of their own)
  const mkFolders = () => {
    const root = tmp('update-test-'), d = path.join(root, 'my-driver'), sk = path.join(root, 'midnight-city-direct-control');
    fs.mkdirSync(d); fs.copyFileSync(path.join(HERE, 'driver.mjs'), path.join(d, 'driver.mjs')); fs.copyFileSync(path.join(HERE, 'pause.mjs'), path.join(d, 'pause.mjs'));
    fs.writeFileSync(path.join(d, 'driver.json'), JSON.stringify({ skillDir: '../midnight-city-direct-control', agentId: 'agent-test-1', jobs: ['pine_logs'] }));
    fs.writeFileSync(path.join(d, 'log.jsonl'), '{"event":"start"}\n');
    for (const [k, v] of Object.entries(citySkillFiles('2026-10-07T00:00:00Z', { 'scripts/old-only.mjs': '// gone in the new one\n' }))) { const f = path.join(sk, ...k.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); }
    fs.writeFileSync(path.join(sk, '.env'), 'MCITY_OBSERVER_URL=http://127.0.0.1:9\n'); fs.writeFileSync(path.join(sk, 'notes.txt'), 'mine\n');
    return { root, d, sk };
  };
  const snap = (dir) => { const o = {}; const walk = (rel) => { const a = path.join(dir, rel); const st = fs.lstatSync(a); if (st.isDirectory()) for (const n of fs.readdirSync(a)) walk(rel ? `${rel}/${n}` : n); else o[rel] = crypto.createHash('sha256').update(fs.readFileSync(a)).digest('hex'); }; walk(''); return JSON.stringify(o); };
  const upd = (d, args = [], env = URLS, script = path.join(d, 'driver.mjs')) => new Promise((o) => execFile(process.execPath, [script, 'update', '--config', path.join(d, 'driver.json'), ...args], { cwd: d, env: { ...process.env, MCITY_HELPER: '', MCITY_SKILL_DIR: '', ...env }, timeout: 60_000 }, (err, so, se) => o({ code: err ? err.code : 0, out: so, err: se })));
  const ver = (d) => new Promise((o) => execFile(process.execPath, [path.join(d, 'driver.mjs'), '--version'], (e, so) => o(so.trim())));
  { const { root, d, sk } = mkFolders(); const before = snap(root);
    const c = await upd(d, ['--check']);
    check('0.4.0 update --check: says both are out of date, with the versions, what changed and the starter\'s notes; exit 0',
      c.code === 0 && /You have: 2026-10-07T00:00:00Z/.test(c.out) && /The City's newest: 2026-12-09T00:00:00Z/.test(c.out) && /The City's helper \(scripts\/mcity-control\.mjs\) is the same/.test(c.out) && /scripts\/old-only\.mjs \(gone\)/.test(c.out)
        && new RegExp(`You have: ${DRIVER_VERSION.replace(/\./g, '\\.')}`).test(c.out) && new RegExp(`v9\\.9\\.9 \\(2026-12-10\\), with city-driver-starter ${NEXT.replace(/\./g, '\\.')}`).test(c.out) && /A test change\./.test(c.out) && !/Already here/.test(c.out), `${c.code} ${c.out}${c.err}`);
    check('0.4.0 update --check: changes nothing (every file in both folders the same, no backups, no lock)', snap(root) === before, c.out.slice(-200));
    const u = await upd(d);
    check('0.4.0 update: installs both; exit 0', u.code === 0 && /Installed 2026-12-09T00:00:00Z \(was 2026-10-07T00:00:00Z\)/.test(u.out) && new RegExp(`Installed ${NEXT.replace(/\./g, '\\.')} \\(was`).test(u.out), `${u.code} ${u.out}${u.err}`);
    check('0.4.0 update: the City skill is the new one; the owner\'s .env and own file are kept byte for byte; a file the new one dropped is gone',
      citySkillVersion(fs.readFileSync(path.join(sk, 'SKILL.md'), 'utf8')) === '2026-12-09T00:00:00Z' && fs.readFileSync(path.join(sk, '.env'), 'utf8') === 'MCITY_OBSERVER_URL=http://127.0.0.1:9\n' && fs.readFileSync(path.join(sk, 'notes.txt'), 'utf8') === 'mine\n' && !fs.existsSync(path.join(sk, 'scripts', 'old-only.mjs')));
    check('0.4.0 update: the starter files are the release\'s, byte for byte, and --version says the new version', fs.readFileSync(path.join(d, 'driver.mjs')).equals(files.driver) && fs.readFileSync(path.join(d, 'pause.mjs')).equals(files.pause) && (await ver(d)) === `city-driver-starter ${NEXT}` && !fs.existsSync(path.join(d, 'race-kit.mjs')));
    const bdirs = fs.readdirSync(path.join(d, 'backups')).filter((n) => /^\d{4}-/.test(n));
    const bk = bdirs.length === 1 ? path.join(d, 'backups', bdirs[0]) : '';
    check('0.4.0 update: driver.json and log.jsonl untouched; the old files are in one backups/ folder, with no .env in it', fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8') === '{"event":"start"}\n' && cfgOf(d).jobs[0] === 'pine_logs' && bk
      && citySkillVersion(fs.readFileSync(path.join(bk, 'city-skill', 'SKILL.md'), 'utf8')) === '2026-10-07T00:00:00Z' && !fs.existsSync(path.join(bk, 'city-skill', '.env')) && fs.readFileSync(path.join(bk, 'starter', 'driver.mjs'), 'utf8') === cur && fs.existsSync(path.join(bk, 'update.json')), bdirs.join(','));
    check('0.4.0 update: no temporary folder and no lock left behind', !fs.readdirSync(root).some((n) => n.startsWith('.')) && !fs.readdirSync(d).some((n) => n.startsWith('.')), JSON.stringify([fs.readdirSync(root), fs.readdirSync(d)]));
    const again = await upd(d);
    check('0.4.0 update: run again, both are up to date; exit 0, nothing changed', again.code === 0 && (again.out.match(/Up to date\./g) || []).length === 2 && fs.readdirSync(path.join(d, 'backups')).filter((n) => /^\d{4}-/.test(n)).length === 1, again.out);
    const un = await upd(d, ['--undo']);
    check('0.4.0 update --undo: puts back the starter files of the last update (the City skill stays new)', un.code === 0 && fs.readFileSync(path.join(d, 'driver.mjs'), 'utf8') === cur && (await ver(d)) === `city-driver-starter ${DRIVER_VERSION}` && citySkillVersion(fs.readFileSync(path.join(sk, 'SKILL.md'), 'utf8')) === '2026-12-09T00:00:00Z', `${un.code} ${un.out}`);
    const un2 = await upd(d, ['--undo']);
    check('0.4.0 update --undo twice: nothing left to undo, exit 1', un2.code === 1 && /No update of the starter files to undo/.test(un2.out), un2.out); }
  { const { root, d } = mkFolders(); const before = snap(root);
    const off = await upd(d, [], OFFLINE);
    check('0.4.0 update offline: both say "Not checked: could not reach", exit 1, nothing changed', off.code === 1 && (off.out.match(/Not checked: could not reach 127\.0\.0\.1:9/g) || []).length === 2 && snap(root) === before, off.out);
    const offc = await upd(d, ['--check'], OFFLINE);
    check('0.4.0 update --check offline: exit 1, nothing changed', offc.code === 1 && snap(root) === before, offc.out); }
  { const { root, d } = mkFolders(); const before = snap(root);
    srv.tamper = true; const t = await upd(d); srv.tamper = false;
    check('0.4.0 update: a starter download that doesn\'t match GitHub\'s record of the release is refused, nothing changed (the City part may go on)', t.code === 1 && /does not match GitHub's own record/.test(t.out) && fs.readFileSync(path.join(d, 'driver.mjs'), 'utf8') === cur, t.out);
    const { root: r2, d: d2 } = mkFolders(); const b2 = snap(r2);
    const good = srv.zip; const badZip = Buffer.from(good); badZip[30 + 'midnight-city-direct-control/SKILL.md'.length + 5] ^= 0xff; srv.zip = badZip;   // a byte inside SKILL.md's data
    const z = await upd(d2, ['--check']); srv.zip = cityZip('2026-12-09T00:00:00Z', { '.env': 'X=1' });
    const e = await upd(d2, ['--check']); srv.zip = good;
    check('0.4.0 update: a City download that is broken, or carries a .env, is refused with a plain reason, nothing changed', z.code === 1 && /can't be used/.test(z.out) && e.code === 1 && /carries a \.env/.test(e.out) && snap(r2) === b2, z.out + e.out);
    void before; void root; }
  { const { root, d } = mkFolders(); writeStatus(d, { state: 'running', tickSeconds: 60 }); const before = snap(root);
    const r = await upd(d);
    check('0.4.0 update: refused while a driver runs from the folder (it says to stop it first); nothing changed', r.code === 1 && /Your driver is running from this folder/.test(r.out) && snap(root) === before, r.out);
    const c = await upd(d, ['--check']);
    check('0.4.0 update --check still works while the driver runs', c.code === 0 && /The City's newest/.test(c.out), c.out.slice(0, 200)); }
  { const { d } = mkFolders(); fs.writeFileSync(path.join(d, 'driver.json'), '{ broken');
    const r = await upd(d, ['--check']);
    check('0.4.0 update with a broken driver.json: the City part says to run setup; the starter part still checks; exit 1', r.code === 1 && /"skillDir" is not set \(driver\.json is missing or can't be read\)\. Run "node driver\.mjs setup"/.test(r.out) && /v9\.9\.9/.test(r.out), r.out); }
  { const { root, d } = mkFolders();   // a git copy's layout of its own (skills/city-driver-starter/scripts with .git above), never this skill's own files
    const clone = path.join(root, 'clone'), cs = path.join(clone, 'skills', 'city-driver-starter', 'scripts'); fs.mkdirSync(path.join(clone, '.git'), { recursive: true }); fs.mkdirSync(cs, { recursive: true });
    for (const f of ['driver.mjs', 'pause.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(cs, f));
    const was = fs.readFileSync(path.join(cs, 'driver.mjs')); const r = await upd(d, [], URLS, path.join(cs, 'driver.mjs'));
    check('0.4.0 update: a driver.mjs run from a git copy of the repository is never overwritten', r.code === 1 && /inside a git copy/.test(r.out) && fs.readFileSync(path.join(cs, 'driver.mjs')).equals(was) && !fs.existsSync(path.join(cs, 'backups')), r.out.slice(-300)); }
  { const { d } = mkFolders(); fs.copyFileSync(path.join(HERE, 'race-kit.mjs'), path.join(d, 'race-kit.mjs'));
    const r = await upd(d);
    check('0.4.0 update: race-kit.mjs is updated too when it is in the folder', r.code === 0 && /driver\.mjs, pause\.mjs, race-kit\.mjs/.test(r.out), r.out.slice(-300)); }
  // ---- the outside review of 2026-12-09 (H1, M1, M3, L1, L5) ----
  { const { root, sk } = mkFolders(); const d = path.join(sk, 'scripts');   // the driver put next to the City's helper (skillDir "..")
    fs.copyFileSync(path.join(HERE, 'driver.mjs'), path.join(d, 'driver.mjs')); fs.writeFileSync(path.join(d, 'driver.json'), JSON.stringify({ skillDir: '..', agentId: 'agent-test-1', jobs: ['pine_logs'] })); fs.writeFileSync(path.join(d, 'log.jsonl'), '{"event":"start"}\n');
    const before = snap(root); const r = await upd(d);
    check('0.4.0 review H1: a driver folder inside the City\'s skill folder: update refuses both parts and says to move it; nothing changed (driver.json and logs not lost)', r.code === 1 && /is inside the City's skill folder/.test(r.out) && /move the driver out/.test(r.out) && snap(root) === before, r.out.slice(0, 600)); }
  { const { d, sk } = mkFolders(); const keepZip = srv.zip;
    srv.zip = cityZip('2026-12-09T00:00:00Z', { 'README.md': 'v1\n' }); const a = await upd(d);
    srv.zip = cityZip('2026-12-09T12:00:00Z', { 'README.md': 'v2\n' }); const b = await upd(d); srv.zip = keepZip;
    check('0.4.0 review M1: a top-level file the City adds (README.md) is the City\'s: the next update replaces it, and the owner\'s own files stay', a.code === 0 && b.code === 0 && fs.readFileSync(path.join(sk, 'README.md'), 'utf8') === 'v2\n' && fs.readFileSync(path.join(sk, 'notes.txt'), 'utf8') === 'mine\n' && /MCITY_OBSERVER_URL/.test(fs.readFileSync(path.join(sk, '.env'), 'utf8')) && !/README\.md \(new\)/.test(b.out), b.out.slice(0, 600)); }
  { const { root, d, sk } = mkFolders(); const prev = path.join(root, '.midnight-city-direct-control-update-x1', 'previous'); fs.mkdirSync(path.dirname(prev)); fs.renameSync(sk, prev);   // Ctrl+C between the two renames
    const c = await upd(d, ['--check']); const lost = !fs.existsSync(sk);
    const r = await upd(d);
    check('0.4.0 review M3: an update stopped between its renames: --check says where the folder is; update puts it back (.env and all), then updates', lost && /stopped halfway: your City skill folder is in/.test(c.out) && /it is back at/.test(r.out) && r.code === 0 && /version: "2026-12-09T00:00:00Z"/.test(fs.readFileSync(path.join(sk, 'SKILL.md'), 'utf8')) && /MCITY_OBSERVER_URL/.test(fs.readFileSync(path.join(sk, '.env'), 'utf8')) && !fs.existsSync(path.dirname(prev)), c.out.slice(0, 300) + r.out.slice(0, 400)); }
  { const { d } = mkFolders(); srv.published = '\u001b[2J\u001b]0;X\u0007'; const r = await upd(d, ['--check']); srv.published = undefined;
    check('0.4.0 review L1: a release date that isn\'t a date never reaches the console (no terminal escapes)', r.code === 0 && !/[\u001b\u0007]/.test(r.out), JSON.stringify(r.out.slice(0, 300))); }
  { const { root, d } = mkFolders(); fs.writeFileSync(path.join(d, 'chase.mjs'), "export const REQUIRES = {\n  drivers: ['0.3'],\n};\n"); fs.copyFileSync(path.join(HERE, 'race-kit.mjs'), path.join(d, 'race-kit.mjs'));
    const was = fs.readFileSync(path.join(d, 'driver.mjs')); const r = await upd(d);
    check('0.4.0 review L5: a race runner beside the driver that doesn\'t take the new version: the starter is not installed, and it says which starter to update', r.code === 1 && /chase\.mjs in this folder takes city-driver-starter 0\.3\.x/.test(r.out) && /Update pig-chase-starter first/.test(r.out) && fs.readFileSync(path.join(d, 'driver.mjs')).equals(was), r.out.slice(-500)); void root; }
  { const { d } = mkFolders(); fs.mkdirSync(path.join(d, 'backups', '2026-12-09T00-00-00-000Z', 'city-skill'), { recursive: true });
    const r = await upd(d, ['--undo']);
    check('0.4.0: --undo with no starter update says the City\'s skill is never put back, and where its old files are', r.code === 1 && /never puts back the City's skill/.test(r.out) && /backups\/2026-12-09T00-00-00-000Z\/city-skill/.test(r.out), r.out); }
  { const lockRun = await drive({ w: world(), args: ['--once'], before: (dir) => fs.writeFileSync(path.join(dir, '.update.lock'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() })) });
    check('0.4.0 review L2: the driver won\'t start while an update runs in its folder (exit 1, no connect)', lockRun.code === 1 && /An update is running in this folder/.test(lockRun.stderr), `${lockRun.code} ${lockRun.stderr.slice(0, 200)}`); }
  server.close(); }
// ---- 0.5.0: the field fixes of 2026-12-09 (an outside owner's Windows run: sell in place, job sites, a City push, crystals that never moved) ----
{ const M = [...MERCHANTS, { name: 'Scrap Buyer', source: 'npc', offer: { acceptsItemId: 'ceramic_fragment', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 3 } },
    { name: 'Fish Market', source: 'npc', offer: { acceptsItemId: 'canal_carp', acceptsQuantity: 1, paysItemId: 'crystal', paysQuantity: 7 } },
    { name: 'Penny Buyer', source: 'npc', offer: { acceptsItemId: 'pebble', acceptsQuantity: 100, paysItemId: 'crystal', paysQuantity: 1 } },
    { name: 'Better Scrap', source: 'npc', offer: { acceptsItemId: 'ceramic_fragment', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 4 } }];
  const job = { isPerformingJob: true, activeAction: { kind: 'engage' } };
  const J = (o) => S({ context: { agent: job }, merchants: { merchants: M }, ...o });
  const CS = { ...C, sell: checkSell({ over: 100 }) };
  // item 1: sell in place while the job runs
  check('0.5.0 item 1: a job running and the bag loaded: it sells in place (no waiting for an idle that never comes)', decide(J({ inventory: { items: { log: 12 }, load: { state: 'loaded', heaviestItem: 'log' } } }), C).act?.[0] === 'trade');
  check('0.5.0 item 1: a job running and hungry with food: it eats', decide(J({ needs: { hunger: { state: 'hungry' } }, inventory: { items: { noodles: 2 }, load: { state: 'normal' } } }), C).act?.[0] === 'eat');
  check('0.5.0 item 1: a job running and nothing to do: it waits ("already working"), it does not restart the job', decide(J({}), C).wait === 'already working');
  check('0.5.0 item 1: one gather on its way (an action, no job): still waits, a new action would replace it', /mid-action/.test(decide(S({ context: { agent: { isPerformingJob: false, activeAction: { kind: 'gather' } } }, merchants: { merchants: M }, inventory: { items: { log: 12 }, load: { state: 'loaded', heaviestItem: 'log' } } }), C).wait ?? ''));
  check('0.5.0 item 2: a gather block whose own gather shows as a job: no stop-work; someone else\'s job: stop-work', decide(J({}), { ...C, scheduled: true, blockName: 'b', ownJob: true }).wait === 'already working' && decide(J({}), { ...C, scheduled: true, blockName: 'b', ownJob: false }).act?.[0] === 'stop-work');
  check('0.5.0 item 1: bagShows: a gather is shown by a new item, a sale by the item going or crystal coming, eating by food going',
    bagShows(['gather', 'x'], { canal_carp: 1 }) && !bagShows(['gather', 'x'], { crystal: 5 }) && bagShows(['trade', 'M', 'log', 10], { log: -10 }) && bagShows(['trade', 'M', 'log', 10], { crystal: 4 }) && !bagShows(['trade', 'M', 'log', 10], { canal_carp: 1 }) && bagShows(['eat'], { noodles: -1 }));
  // item 6: the sell rule
  check('0.5.0 item 6: checkSell: left out or false is off; {"over":100} fills keepFood 20; bad values are refused in plain words',
    checkSell(undefined) === null && checkSell(false) === null && JSON.stringify(checkSell({ over: 100 })) === '{"over":100,"keepFood":20}' && [() => checkSell({ over: 0 }), () => checkSell({ over: '100' }), () => checkSell({ over: 100, x: 1 }), () => checkSell([]), () => checkSell(true)].every((f) => { try { f(); return false; } catch { return true; } }));
  check('0.5.0 item 6: checkConfig takes "sell" and "stuckMinutes" (0 is off), refuses a stuckMinutes under 5 outside tests', checkConfig({ sell: { over: 50 } }).sell.over === 50 && checkConfig({ stuckMinutes: 0 }).stuckMinutes === 0 && checkConfig({}).stuckMinutes === 15 && checkConfig({}).sell === null);
  { const s = J({ context: { agent: { isPerformingJob: false, activeAction: null } }, inventory: { items: { ceramic_fragment: 523, canal_carp: 440, crystal: 24870 }, load: { state: 'normal' } } });
    const d = decide(s, CS);
    check('0.5.0 item 6: load normal with 523 ceramic_fragment and a line of 100: it sells (the outside owner\'s crystals never moved under 0.3.2)', JSON.stringify(d.act) === '["trade","Better Scrap","ceramic_fragment",520]' && /sell rule/.test(d.why) && /3 % fee/.test(d.why), JSON.stringify(d)); }
  check('0.5.0 item 6: the same bag with no sell rule: no sale (as before 0.5.0)', decide(J({ context: { agent: { isPerformingJob: false, activeAction: null } }, inventory: { items: { ceramic_fragment: 523 }, load: { state: 'normal' } } }), C).act?.[0] === 'gather');
  check('0.5.0 item 6: an item at or under the line is not sold; a kept item never is', decide(J({ context: { agent: {} }, inventory: { items: { ceramic_fragment: 100 }, load: { state: 'normal' } } }), CS).act?.[0] === 'gather' && decide(J({ context: { agent: {} }, inventory: { items: { ceramic_fragment: 500 }, load: { state: 'normal' } } }), { ...CS, keep: ['ceramic_fragment'] }).act?.[0] === 'gather');
  { const d = decide(J({ context: { agent: {} }, inventory: { items: { canal_carp: 440 }, foodItemIds: ['canal_carp'], load: { state: 'normal' } } }), CS);
    check('0.5.0 item 6: food (the City\'s foodItemIds) is sold above the line, but the last 20 food stay', JSON.stringify(d.act) === '["trade","Fish Market","canal_carp",420]', JSON.stringify(d)); }
  check('0.5.0 item 6: a sale that pays nothing after the 3 % fee is not made', netAfterFee(1, 1) === 0 && netAfterFee(21, 1) === 20 && decide(J({ context: { agent: {} }, inventory: { items: { pebble: 150 }, load: { state: 'normal' } } }), CS).act?.[0] === 'gather');
  check('0.5.0 item 6: right after a sale the line is half (the rest goes in the same trip)', decide(J({ context: { agent: {} }, inventory: { items: { ceramic_fragment: 60 }, load: { state: 'normal' } } }), { ...CS, sellRound: true }).act?.[0] === 'trade' && decide(J({ context: { agent: {} }, inventory: { items: { ceramic_fragment: 60 }, load: { state: 'normal' } } }), CS).act?.[0] === 'gather');
  check('0.5.0 item 6: a job running and items over the line: sold in place while it runs', decide(J({ inventory: { items: { ceramic_fragment: 300 }, load: { state: 'normal' } } }), CS).act?.[0] === 'trade');
  check('0.5.0 item 6: foodIds adds the City\'s own food list (inventory foodItemIds) when the owner names none', JSON.stringify(foodIds(C, MERCHANTS, ['canal_carp', 'bad id!'])) === '["canal_carp","noodles"]' && JSON.stringify(foodIds({ ...C, food: ['x'] }, MERCHANTS, ['canal_carp'])) === '["x"]');
  // item 2: a job missing from the City's list
  { const s = S(); const d = decide(s, { ...C, jobs: ['arcology_refuse_dock'], hiddenOk: new Set(['arcology_refuse_dock']) });
    check('0.5.0 item 2: a job missing from the City\'s list is asked for directly (not given up for the block)', JSON.stringify(d.act) === '["gather","arcology_refuse_dock"]' && d.hidden === true); }
  { const s = S(); const d = decide(s, { ...C, jobs: ['arcology_refuse_dock'], hiddenOk: new Set() });
    check('0.5.0 item 2: between tries it waits and says the driver asks again', !!d.wait && s.notes.some((n) => /not offered to this agent right now \(the driver asks the City again/.test(n))); }
  check('0.5.0 item 2: a job the City lists as blocked (with its reason) is not asked for directly', decide(S(), { ...C, jobs: ['deep_ore'], hiddenOk: new Set(['deep_ore']) }).wait === 'no job is open to this agent right now');
  // item 4: the stuck check's restart
  check('0.5.0 item 4: stuck on a job: stop-work so it starts again; stuck mid-action: the job is sent in its place',
    decide(J({}), { ...C, unstick: 'x' }).act?.[0] === 'stop-work' && decide(S({ context: { agent: { isPerformingJob: false, activeAction: { kind: 'move' } } } }), { ...C, jobs: ['pine_logs'], unstick: 'x' }).act?.[1] === 'pine_logs');
  // item 5: plain words
  check('0.5.0 item 5: plainTodo says what to do for the usual refusals', /node driver\.mjs jobs/.test(plainTodo('unknown_source')) && /slow down/.test(plainTodo('429 Too Many Requests')) && /slow or down/.test(plainTodo('502 Bad Gateway')) && /taken or used up/.test(plainTodo('no available node')) && /tries again/.test(plainTodo('something new')));
  { const d = tmp('status05-'); writeStatus(d, { state: 'running', tickSeconds: 60, lastConfirmed: { act: 'gather canal_eddy', at: new Date().toISOString(), how: 'seen in the bag' }, lastProblem: { at: new Date().toISOString(), what: 'gather x was refused: unknown_source', todo: 'that id is not one the City knows' }, single: 'gather canal_eddy' });
    const L = statusLines(d).lines.join('\n');
    check('0.5.0 item 5: status shows the job, the last action (and that the bag showed it), and the last problem with what to do, on one screen', /Job: gather canal_eddy/.test(L) && /Last confirmed action: gather canal_eddy, .*seen in the bag/.test(L) && /Last problem \(.*\): gather x was refused: unknown_source\./.test(L) && /What to do: that id is not one the City knows\./.test(L) && L.split('\n').length <= 14, L); } }
{ const d = tmp('logger-busy-'), lg = makeLogger(d), real = fs.appendFileSync; let n = 0;
  fs.appendFileSync = (...x) => { if (n++ === 0) { const e = new Error('EBUSY: resource busy or locked'); e.code = 'EBUSY'; throw e; } return real(...x); };
  try { lg({ event: 'note', note: 'one' }); } finally { fs.appendFileSync = real; }
  check('0.5.0: a log another program holds for a moment (EBUSY) is written on the second try', n === 2 && /"note":"one"/.test(fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8')));
  fs.chmodSync(path.join(d, 'log.jsonl'), 0o444); let threw = null;
  try { lg({ event: 'note', note: 'two' }); } catch (e) { threw = e.code; } finally { fs.chmodSync(path.join(d, 'log.jsonl'), 0o644); }
  check('0.5.0: a log that stays unwritable still throws after the retry (the run stops, as before)', threw === 'EACCES', String(threw)); }
// the same, end to end on the fake City
{ const r = await drive({ w: world({ next: { gather: 'pending' }, pendingDoes: true }), cfg: { jobs: ['pine_logs'] }, args: ['--ticks', '4'] });
  const st = JSON.parse(r.read('status.json'));
  const ev = r.log.map((e) => e.event), cb = ev.indexOf('confirmed_by_bag');
  check('0.5.0 item 1: a gather the City answers "pending" while the item still arrives: confirmed_by_bag at the next tick (before any resend), then the job goes on',
    r.code === 0 && cb > 0 && r.log[cb].act?.[0] === 'gather' && acts(r)[0]?.result === 'pending' && ev.slice(0, cb).filter((e) => e === 'act').length === 1 && ev.slice(cb).includes('act') && /^gather/.test(String(st.lastConfirmed?.act)), ev.join(',') + ' ' + JSON.stringify(st.lastConfirmed)); }
{ const r = await drive({ w: world({ agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: true, activeAction: { kind: 'engage' }, activeModule: null }, items: { crystal: 10, ore: 130 } }), cfg: { mode: 'work', jobs: [], sell: { over: 100 } }, args: ['--ticks', '3'] });
  check('0.5.0 item 1+6: work mode, the job running all the time: the sale goes through in place, the job is not stopped or restarted, no hang',
    r.code === 0 && sent(r, 'trade').length === 1 && acts(r).some((e) => e.act[0] === 'trade' && e.result === 'confirmed') && sent(r, 'stop-work').length === 0 && sent(r, 'work').length === 0 && r.world.agent.isPerformingJob === true && r.world.items.crystal > 10, r.calls.join(' | ')); }
{ const r = await drive({ w: world({ hiddenSources: [{ sourceId: 'arcology_refuse_dock', yields: 'ceramic_fragment' }] }), cfg: { jobs: ['arcology_refuse_dock'] }, args: ['--ticks', '3'] });
  check('0.5.0 item 2: a job the City takes but does not list: asked for directly and gathered (the 22:29Z "not offered" case)', r.code === 0 && acts(r).filter((e) => e.act[1] === 'arcology_refuse_dock' && e.result === 'confirmed').length === 1 && (r.world.items.ceramic_fragment ?? 0) >= 1, r.calls.join(' | ')); }
{ const r = await drive({ w: world(), cfg: { jobs: ['gone_spot'] }, args: ['--ticks', '7'] });
  const tries = sent(r, 'gather');
  check('0.5.0 item 2: a missing job the City refuses: asked again only every 3 ticks, with the City\'s words in the log', r.code === 0 && tries.length >= 2 && tries.length <= 3 && r.log.some((e) => e.event === 'note' && /asked the City directly for gone_spot: it said unknown_source/.test(e.note)), tries.join(',')); }
{ const r = await drive({ w: world({ alwaysPending: ['surface_ore'] }), cfg: { jobs: ['surface_ore', 'pine_logs'], stuckMinutes: 0.01 }, args: ['--ticks', '14'] });
  const st = r.log.find((e) => e.event === 'stuck');
  check('0.5.0 item 4: nothing in the bag and nothing confirmed for stuckMinutes: a "stuck" line in plain words, then the next job, which works',
    r.code === 0 && st && /nothing new in the bag/.test(st.why) && /pine_logs/.test(st.next) && acts(r).some((e) => e.act[1] === 'pine_logs' && e.result === 'confirmed') && /stuck/.test(JSON.parse(r.read('status.json')).lastProblem?.what ?? ''), JSON.stringify(st)); }
{ const r = await drive({ w: world({ alwaysPending: ['surface_ore'] }), cfg: { jobs: ['surface_ore', 'pine_logs'], stuckMinutes: 0 }, args: ['--ticks', '8'] });
  check('0.5.0 item 4: stuckMinutes 0 turns the check off', !r.log.some((e) => e.event === 'stuck')); }
{ const r = await drive({ w: world(), args: ['--once'], before: (dir) => fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ v: 1, at: new Date().toISOString(), pid: process.pid, state: 'running', tickSeconds: 60 })) });
  check('0.5.0 item 7: a second driver in the same folder will not start (exit 1, no connect) and says how to stop the first', r.code === 1 && /already running from this folder/.test(r.stderr) && sent(r, 'connect').length === 0, r.stderr.slice(0, 200)); }
{ const r = await drive({ w: world({ next: { gather: 'failed:unknown_source' } }), cfg: { jobs: ['pine_logs'] }, args: ['--once'] });
  const lp = JSON.parse(r.read('status.json')).lastProblem;
  check('0.5.0 item 5: a refused action is the last problem in status.json, with what to do', /refused: unknown_source/.test(lp?.what ?? '') && /node driver\.mjs jobs/.test(lp?.todo ?? ''), JSON.stringify(lp)); }
{ const r = await drive({ w: world(), cfg: { jobs: ['pine_logs'] }, args: ['--ticks', '30'], before: (dir) => { when(() => said(dir, 'act')).then(() => fs.writeFileSync(path.join(dir, 'driver.json'), '{ "agentId": "agent-test-1", "jobs": [pine_logs] }')); } });
  const lp = JSON.parse(r.read('status.json') || '{}').lastProblem;
  check('0.5.0 item 5: a broken edit mid-run keeps the old settings and status says where it broke and what to type',
    r.code === 0 && r.log.some((e) => e.event === 'config_error') && /line 1 column \d+/.test(lp?.what ?? '') && /node driver\.mjs setup/.test(lp?.todo ?? '') && acts(r).length > 2 && acts(r).every((e) => e.act[1] === 'pine_logs'), JSON.stringify(lp)); }
// jobs: answers on stdin, as in PowerShell or Terminal
function jobsRun(dir, answers) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(HERE, 'driver.mjs'), 'jobs', '--config', path.join(dir, 'driver.json')], { env: { ...process.env, CITY_STARTER_TEST: '', MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: path.join(dir, 'world.json'), FAKE_CITY_CALLS: path.join(dir, 'calls.log') } });
    let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    const t = setTimeout(() => child.kill(), 60_000);
    child.on('close', (code) => { clearTimeout(t); const calls = fs.existsSync(path.join(dir, 'calls.log')) ? fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean) : []; resolve({ code, out, calls }); });
    child.stdin.end(answers.map((a) => `${a}\n`).join(''));
  });
}
{ const d = setupDir(world(), { agentId: 'agent-test-1', jobs: ['pine_logs'] }); const was = fs.readFileSync(path.join(d, 'driver.json'));
  // numbered: 1 surface_ore, 2 pine_logs | 1 add a job -> 1 (surface_ore) | 2 make first -> 2 | 5 sell -> 1 (over 100) | 6 save
  const r = await jobsRun(d, ['1', '1', '2', '2', '5', '1', '6']); const c = cfgOf(d);
  check('0.5.0 item 5 jobs: add a job and make it the first choice, set the sell line, save: no JSON typed, old file in backups/, only a progression read',
    r.code === 0 && JSON.stringify(c.jobs) === '["surface_ore","pine_logs"]' && c.sell?.over === 100 && checkConfig(c) && backupsOf(d).length === 1 && fs.readFileSync(path.join(d, 'backups', backupsOf(d)[0])).equals(was) && r.calls.every((x) => x.startsWith('progression')) && !/[^\x00-\x7f]/.test(r.out), `${r.code} ${r.out.slice(-500)}`); }
{ const d = setupDir(world(), { agentId: 'agent-test-1', jobs: ['pine_logs'] });
  // 3 into a schedule: block 1 (pine_logs) 40 min, block 2: 1 (surface_ore) 20 min | then (schedule menu) 3 change minutes: block 2 -> 25 | 6 save
  const r = await jobsRun(d, ['3', '40', '1', '20', '3', '2', '25', '6']); const c = cfgOf(d);
  check('0.5.0 item 5 jobs: turn one job into a schedule and change a block\'s minutes; saved without top-level jobs', r.code === 0 && c.schedule?.length === 2 && c.schedule[0].jobs[0] === 'pine_logs' && c.schedule[0].minutes === 40 && c.schedule[1].jobs[0] === 'surface_ore' && c.schedule[1].minutes === 25 && !('jobs' in c) && checkConfig(c).schedule.length === 2, `${r.code} ${JSON.stringify(c)} ${r.out.slice(-400)}`); }
{ const broken = '{ "agentId": "agent-test-1", "jobs": [pine_logs] }'; const d = setupDir(world(), broken);
  const r = await jobsRun(d, ['1']);
  check('0.5.0 item 5 jobs: a broken driver.json: says where it broke and to run setup, changes nothing, exit 1', r.code === 1 && /can't be read: the file is not valid JSON \(line 1 column \d+\)/.test(r.out) && /node driver\.mjs setup/.test(r.out) && fs.readFileSync(path.join(d, 'driver.json'), 'utf8') === broken && !r.out.includes('[pine_logs]'), r.out.slice(0, 400)); }
{ const d = setupDir(world(), { agentId: 'agent-test-1', jobs: ['pine_logs'] }); const was = fs.readFileSync(path.join(d, 'driver.json'), 'utf8');
  const q = await jobsRun(d, ['1', '2', '7']); const e = await jobsRun(d, ['1']);
  check('0.5.0 item 5 jobs: quit, or the input ending: nothing saved, exit 1', q.code === 1 && e.code === 1 && /Nothing was saved/.test(q.out) && fs.readFileSync(path.join(d, 'driver.json'), 'utf8') === was && backupsOf(d).length === 0, q.out.slice(-200)); }
{ const d = setupDir(world({ otherAgents: [] }));
  const r = await setupRun(d, ['1', '1', '1', '2', '', '1', '1', '1', '1', '1']);
  check('0.5.0 item 6 setup: a new setup sells anything over 100 unless the owner says otherwise', r.code === 0 && cfgOf(d).sell?.over === 100 && /Selling: anything over 100/.test(r.out), r.out.slice(-400)); }
// ---- 0.5.0 outside review (2026-12-09, a fresh agent): each finding, fixed and tested ----
{ const GONE = 'direct-control lease is no longer active; another controller may have claimed this agent. Pause the supervisor for that agent or connect to an unsupervised agent.';
  const PROG = { capabilities: { sources: SOURCES } };
  const G = (o = {}) => S({ context: { agent: { isPerformingJob: true, activeAction: { kind: 'gather' } } }, progression: PROG, ...o });
  // 1. a gather job the driver started is replaced when it is no longer the plan
  check('review 1 of 0.5.0: a work block after a gather job the driver started: stop-work (then work), not "already working"',
    decide(G(), { ...C, mode: 'work', scheduled: true, blockName: 'block "w"', jobByUs: true, ownJob: false, ownSource: 'pine_logs' }).act?.[0] === 'stop-work');
  check('review 1 of 0.5.0: jobs changed while a gather job of the driver\'s runs: the new first job is gathered',
    JSON.stringify(decide(G(), { ...C, jobs: ['surface_ore', 'pine_logs'], jobByUs: true, ownJob: false, ownSource: 'pine_logs' }).act) === '["gather","surface_ore"]');
  { const d = decide(G(), { ...C, jobs: ['pine_logs', 'surface_ore'], jobByUs: true, ownJob: false, ownSource: 'pine_logs' });
    check('review 1 of 0.5.0: the list changed but the pick is the job already running: kept (no restart), and taken as the list\'s own', d.wait === 'already working' && d.adopt === true, JSON.stringify(d)); }
  check('review 1 of 0.5.0: profession work the owner started, no schedule: still left alone', decide(G(), { ...C, jobs: ['surface_ore'], jobByUs: false }).wait === 'already working');
  // 5. a gather is proved by its own item once known; a purchase proves nothing
  check('review 5 of 0.5.0: bagShows: a gather of a job whose item is known needs that item; a bought item is no proof',
    !bagShows(['gather', 'copper'], { pine_logs: 1 }, { yieldOf: 'copper_ore' }) && bagShows(['gather', 'copper'], { copper_ore: 1 }, { yieldOf: 'copper_ore' }) && !bagShows(['gather', 'x'], { noodles: 1 }, { bought: 'noodles' }) && bagShows(['gather', 'x'], { noodles: 1, log: 1 }, { bought: 'noodles' }));
  // 6, 7. a buyer with no price, or whose trade sends another item, is never used
  check('review 6 of 0.5.0: a buyer whose price is missing is not used (no sale of unknown worth)',
    sale({ pine_logs: 200 }, [{ name: 'B', source: 'npc', offer: { acceptsItemId: 'pine_logs', acceptsQuantity: 1, paysItemId: 'crystal' } }], new Set(['crystal']), null, { over: 100 }) === null);
  check('review 7 of 0.5.0: a buyer whose trade would send another item (one in keep) is not used',
    sale({ pine_logs: 200, gold: 300 }, [{ name: 'B', source: 'npc', offer: { acceptsItemId: 'pine_logs', acceptsQuantity: 1, paysItemId: 'crystal', paysQuantity: 1 }, trade: { merchantName: 'B', itemId: 'gold', quantity: 1 } }], new Set(['crystal', 'gold']), null, { over: 100 }) === null);
  // 3. a second owner found late is still a kick-back while nothing of ours is confirmed since the takeback
  const n = 50_000_000, free = { connected: false, lease: null };
  const v = (o) => leaseGoneVerdict({ err: GONE, now: n, lease: free, ourSessions: ['s-1'], troubleAt: 0, takebacks: [n - 10 * 60_000], ...o });
  check('review 3 of 0.5.0: lost 10 min after a takeback with nothing of ours confirmed since and no City trouble: stop', v({ lastReconnectAt: n - 10 * 60_000, confirmedSince: false }).ok === false);
  check('review 3 of 0.5.0: the same with an action of ours confirmed since: taken back (a new City restart)', v({ lastReconnectAt: n - 10 * 60_000, confirmedSince: true }).ok === true);
  check('review 3 of 0.5.0: the same with City trouble since, or after 30 min: taken back', v({ lastReconnectAt: n - 10 * 60_000, confirmedSince: false, troubleAt: n - 60_000 }).ok === true && v({ lastReconnectAt: n - KICKBACK_QUIET_MS - 1, confirmedSince: false }).ok === true && KICKBACK_QUIET_MS === 30 * 60_000);
  // 2. the lock: the first driver to make driver.lock runs
  { const d = tmp('lock-'), f = path.join(d, 'driver.lock');
    const a = takeDriverLock(f), b = takeDriverLock(f, { pid: process.pid + 1, alive: () => true });
    fs.writeFileSync(f, JSON.stringify({ pid: 2147480000, at: new Date().toISOString() })); const c = takeDriverLock(f, { alive: () => false });
    dropDriverLock(f);
    check('review 2 of 0.5.0: driver.lock: the first taker holds it, a second live one is told its pid, a dead one\'s lock is taken over, dropped at the end',
      a === null && b === process.pid && c === null && !fs.existsSync(f), JSON.stringify({ a, b, c })); }
}
// 1, end to end: an owner's edit of the jobs while the driver's gather job runs (the fake City shows a gather as a job, as since 12-09)
{ const r = await drive({ w: world({ gatherIsJob: true }), cfg: { jobs: ['pine_logs'] }, args: ['--ticks', '30'], before: (d) => {
    const f = path.join(d, 'driver.json'), base = JSON.parse(fs.readFileSync(f, 'utf8'));
    when(() => said(d, 'act')).then(() => fs.writeFileSync(f, JSON.stringify({ ...base, jobs: ['surface_ore'] }))); } });
  const g = sent(r, 'gather');
  check('review 1 of 0.5.0, end to end: jobs changed while the driver\'s gather job runs: the new job is gathered, the old one not restarted',
    r.code === 0 && g[0] === 'gather pine_logs' && g.includes('gather surface_ore') && g.filter((x) => x === 'gather pine_logs').length === 1, g.join(' | ')); }
// 2, end to end: a lock held by a live driver (this test's own process) stops a new one before it connects
{ const r = await drive({ w: world(), args: ['--once'], before: (dir) => fs.writeFileSync(path.join(dir, 'driver.lock'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() })) });
  check('review 2 of 0.5.0, end to end: driver.lock held by a live process: the second driver exits 1 and sends nothing', r.code === 1 && /already running from this folder/.test(r.stderr) && sent(r, 'connect').length === 0, r.stderr.slice(0, 200)); }
{ const r = await drive({ w: world(), args: ['--once'] });
  check('review 2 of 0.5.0, end to end: a driver removes its own driver.lock when it stops', r.code === 0 && !fs.existsSync(path.join(r.dir, 'driver.lock'))); }
// 3, end to end: the hour's takebacks are kept in the folder, so a restart doesn't reset the cap
{ const now = Date.now();
  const r = await drive({ w: world({ leaseGoneOn: 'gather' }), cfg: { jobs: ['pine_logs'] }, args: ['--ticks', '3'], before: (dir) => fs.writeFileSync(path.join(dir, '.takebacks.json'), JSON.stringify([1, 2, 3, 4, 5, 6].map((i) => now - i * 60_000))) });
  check('review 3 of 0.5.0, end to end: 6 takebacks in the hour from an earlier run: the next lease loss stops the driver', r.code === 1 && r.log.some((e) => e.event === 'note' && /6 takebacks in the last hour/.test(e.note)) && !r.log.some((e) => e.event === 'city_reset'), r.log.map((e) => e.event).join(',')); }
{ const r = await drive({ w: world({ leaseGoneOn: 'gather' }), cfg: { jobs: ['pine_logs'] }, args: ['--ticks', '3'] });
  const kept = JSON.parse(r.read('.takebacks.json') || '[]');
  check('review 3 of 0.5.0, end to end: a takeback is written to .takebacks.json', r.code === 0 && r.log.some((e) => e.event === 'city_reset') && kept.length === 1, r.log.map((e) => e.event).join(',')); }
// 4, end to end: a pending gather stays held while a pending eat comes and goes
{ const r = await drive({ w: world({ alwaysPending: ['pine_logs'], hungryAfterGather: true, pendingDoes: true, next: { eat: 'pending' }, items: { crystal: 10, noodles: 3 } }), cfg: { jobs: ['pine_logs'] }, args: ['--ticks', '3'] });
  check('review 4 of 0.5.0, end to end: a pending gather is not resent when a pending eat is held after it (one hold each)',
    sent(r, 'eat').length === 1 && sent(r, 'gather').length === 1 && r.log.some((e) => e.event === 'confirmed_by_bag' && e.act?.[0] === 'eat'), r.calls.join(' | ')); }
// 8, end to end: a read that fails now and then stops the stuck clock, it doesn't reset it; an event lock is never "stuck"
{ const r = await drive({ w: world({ alwaysPending: ['surface_ore'], failContextEvery: 3 }), cfg: { jobs: ['surface_ore', 'pine_logs'], stuckMinutes: 0.01 }, args: ['--ticks', '40'] });
  check('review 8 of 0.5.0: reads failing every third tick don\'t keep the stuck check from firing', r.log.some((e) => e.event === 'read_failed') && r.log.some((e) => e.event === 'stuck'), r.log.map((e) => e.event).slice(0, 30).join(',')); }
{ const r = await drive({ w: world({ agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: false, activeAction: null, activeModule: { locksCommonActions: true } } }), cfg: { jobs: ['pine_logs'], stuckMinutes: 0.01 }, args: ['--ticks', '25'] });
  check('review 8 of 0.5.0: an event holding the agent for longer than stuckMinutes is not "stuck"', r.code === 0 && !r.log.some((e) => e.event === 'stuck') && r.log.some((e) => e.event === 'wait' && /event/.test(e.why))); }
// ---- 0.5.0 cold start (a fresh agent as a Windows owner on 0.3.2, 2026-12-09): what it hit, fixed and tested ----
{ const d = setupDir(world(), { agentId: 'agent-test-1', jobs: ['pine_logs'] });
  // 2 make first -> 2 (another job, not on the list) -> 1 (surface_ore) | 6 save
  const r = await jobsRun(d, ['2', '2', '1', '6']); const c = cfgOf(d);
  check('cold start 0.5.0: "add mining and make it first" in one go: a job not on the list can be made first', r.code === 0 && JSON.stringify(c.jobs) === '["surface_ore","pine_logs"]' && /First now: surface_ore/.test(r.out), r.out.slice(-400)); }
{ const d = setupDir(world(), { agentId: 'agent-test-1', jobs: ['pine_logs'] });
  const r = await jobsRun(d, ['1', '1', '1', '2', '7']);
  const asks = r.out.split('Which job?').length - 1, lists = (r.out.match(/1\) surface_ore/g) ?? []).length;
  check('cold start 0.5.0: every "Which job?" in jobs comes after the list (a second "Add a job" shows it again)', asks === 2 && lists >= 2, r.out.slice(-600)); }
{ let m = ''; try { checkConfig({ tickSeconds: '20' }); } catch (e) { m = e.message; }
  check('cold start 0.5.0: a number in quotes is refused with how to write it ("without quotes: 20")', /finite number/.test(m) && /without quotes: 20\)/.test(m), m); }
{ const r = await drive({ w: world({ leaseGoneOn: 'gather', takeoverHere: true }), args: ['--ticks', '5'] });
  const st = JSON.parse(r.read('status.json')), L = statusLines(r.dir).lines.join('\n');
  check('cold start 0.5.0: after a real second owner took the agent, status says so and what to do (not the action\'s error, not "start it again")',
    r.code === 1 && /something else took the agent/.test(st.lastProblem?.what ?? '') && /check who has the agent/.test(st.lastProblem?.todo ?? '') && /Something else has the agent: find out what/.test(L) && !/Start it again to go on/.test(L), L); }
{ const r = await drive({ w: world({ leaseGoneOn: 'gather' }), cfg: { jobs: ['pine_logs'] }, args: ['--ticks', '3'] });
  const t = r.stderr.split('\n').find((l) => l.startsWith('TAKEBACK:')) ?? '';
  check('cold start 0.5.0: the TAKEBACK line quotes the City\'s first clause only (not a sentence cut in the middle)', /the City said "direct-control lease is no longer active"/.test(t) && !/supervisor/.test(t), t); }
// ---- 0.5.0 held-out findings (the spec-only writer, 2026-12-09), fixed and tested ----
{ const r = await drive({ w: world({ hiddenSources: [{ sourceId: 'arcology_refuse_dock', yields: 'ceramic_fragment' }] }), cfg: { jobs: ['arcology_refuse_dock'] }, args: ['--ticks', '7'] });
  const g = sent(r, 'gather');
  check('held-out DRV-20: an unlisted job the City takes is still asked for at most once every 3 ticks (7 ticks: 3 gathers)', g.length === 3 && g.every((x) => x === 'gather arcology_refuse_dock'), g.join(' | ')); }
{ let both = 0;
  for (let round = 0; round < 5; round++) {
    const dir = tmp('lock-race-'), state = path.join(dir, 'world.json'), calls = path.join(dir, 'calls.log');
    fs.writeFileSync(state, JSON.stringify(world())); fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ agentId: 'agent-test-1', tickSeconds: 60, jobs: ['pine_logs'] }));
    const one = () => new Promise((res) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', path.join(dir, 'driver.json'), '--fast', '--ticks', '2'],
      { env: { ...process.env, MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: state, FAKE_CITY_CALLS: calls }, timeout: 60_000 }, (err) => res(err ? err.code : 0)));
    const codes = await Promise.all([one(), one()]);
    const connects = fs.readFileSync(calls, 'utf8').split('\n').filter((l) => l.startsWith('connect')).length;
    if (connects !== 1 || codes.sort().join() !== '0,1') both++;
  }
  check('held-out DRV-25: two drivers started at the same moment, 5 rounds: each time one runs, the other exits 1 and never connects', both === 0, `${both} bad rounds`); }
{ const d = tmp('lock-young-'), f = path.join(d, 'driver.lock'); fs.writeFileSync(f, '');
  check('held-out DRV-25: a lock just made and not readable yet is someone starting now, not an old lock', takeDriverLock(f) === 'another driver' && fs.existsSync(f) && fs.readdirSync(d).length === 1); }
// 2026-12-13, the City skill of 2026-12-12: its SKILL.md still says another accepted action replaces profession work. If a sale in
// place ends the job, the next tick starts it again; if the job keeps running, nothing more is sent. covers: DRV-19@1d121e
for (const stops of [false, true]) {
  const r = await drive({ w: world({ agent: { ...world().agent, isPerformingJob: true, activeAction: { kind: 'work' } }, items: { crystal: 10, log: 400 }, tradeStopsJob: stops }),
    cfg: { mode: 'work', jobs: [] }, args: ['--ticks', '4'] });
  const seq = r.calls.map((c) => c.split(' ')[0]).filter((c) => ['trade', 'work', 'stop-work', 'gather'].includes(c));
  check(`2026-12-12 City: a sale during a profession job${stops ? ' that ends the job: the next tick sends work again, once' : ' that leaves the job running: no work, no stop-work'}`,
    stops ? seq.join(' ') === 'trade work' && r.world.agent.isPerformingJob === true : seq.join(' ') === 'trade' && r.world.agent.isPerformingJob === true, seq.join(' '));
}
// 0.5.1, carried into 0.6.0: a trade the City answers with a 5xx may still go through (tradeLate: it happens some context reads later). covers: DRV-22@07bca6
// covers: DRV-40@b9df24
{ const sold = (r) => sent(r, 'trade').filter((c) => c.split(' ')[0] === 'trade' && / fish \d+$/.test(c));
  const FISH = [{ name: 'Fish Market', source: 'npc', offer: { acceptsItemId: 'fish', acceptsQuantity: 1, paysItemId: 'crystal', paysQuantity: 7 } }], STALL = [{ name: 'Smoothies', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 70, paysItemId: 'smoothie', paysQuantity: 1 } }];
  // 0.6.0 holds a sale on its way for 3 minutes (DRV-40), which --fast makes 0: WAY_SECONDS gives it a real wait, as the held-out tests do
  const go = (o, ticks = 5, cfg = {}, env = { CITY_STARTER_WAY_SECONDS: '60' }) => drive({ w: world({ foodItemIds: ['fish', 'smoothie'], merchants: [...FISH, ...STALL], tradeLate: { times: 3, reads: 3 }, ...o }), cfg: { sell: { over: 100 }, ...cfg }, args: ['--ticks', String(ticks)], env });
  const a = await go({ items: { crystal: 100, fish: 30 }, loadAt: 25 });
  check('0.5.1: a sale answered 502 that goes through later is sent once: the last 20 food stay', sold(a).length === 1 && a.world.items.fish === 20, `${sold(a)} ${JSON.stringify(a.world.items)}`);
  check('0.5.1: the job goes on meanwhile, and the bag confirms the sale, in one log line (0.6.0: the sale was on its way in .spend.json)', sent(a, 'gather').length >= 3 && a.log.filter((e) => e.event === 'confirmed_by_bag' && e.act?.[0] === 'trade').length === 1, a.calls.join(' | '));
  const b = await go({ items: { crystal: 500 }, hunger: { state: 'hungry', value: 60 } });
  check('0.5.1: a meal answered 502 is not paid twice', sent(b, 'trade').length === 1 && b.world.items.crystal === 430, `${sent(b, 'trade')} ${JSON.stringify(b.world.items)}`);
  const c = await go({ items: { crystal: 100, fish: 30 }, loadAt: 25, sources: [{ sourceId: 'eddy', failureReason: null, yields: 'fish' }] }, 4, { jobs: ['eddy'] });
  check('0.5.1: the number changed in between (the job brings fish): still one sale on its way', sold(c).length === 1, sold(c).join(' | '));
  const e = await go({ items: { crystal: 100, fish: 30 }, loadAt: 25, tradeLate: { times: 3, reads: 3, says: 'TypeError: terminated' } });
  check('0.5.1: an answer that broke off on the way (terminated) is the same: one sale', sold(e).length === 1 && e.world.items.fish === 20, sold(e).join(' | '));
  const d = await go({ items: { crystal: 100, fish: 30 }, loadAt: 25, tradeLate: { times: 1, reads: 99 } }, 6, {}, {});   // no wait: it is over at once
  check('0.5.1: a sale that never went through is sent again once its wait is over (in 0.6.0, 3 minutes: DRV-40)', sold(d).length === 2 && d.world.items.fish === 20, `${sold(d)} ${JSON.stringify(d.world.items)}`);
  // outside review of 0.5.1: L1 (a meal is never proven by crystal that came in) and L2 (a 4xx is the City saying no, not a lost answer)
  const meal = ['trade', 'Stall', 'crystal', 70], fishSale = ['trade', 'Fish Buyer', 'fish', 10];
  check('0.5.1 review L1: a meal on its way is not proven by crystal coming in (a sale), only by crystal going down', !bagShows(meal, { crystal: 30 }) && bagShows(meal, { crystal: -70 }) && bagShows(meal, { crystal: -70, smoothie: 1 }));
  check('0.5.1 review L1: a sale is still proven by its item going down or crystal coming in', bagShows(fishSale, { fish: -10 }) && bagShows(fishSale, { crystal: 70 }));
  // 0.6.0 decides in one place, cityRefused, what the owner reads as a no. What comes off the counts is neverSent, in spend.selftest.mjs (DRV-32). covers: DRV-32@11e7aa
  const R = (r, result = 'error') => cityRefused(r, result);
  check('0.5.1 review L2 in 0.6.0: a 4xx other than 408 is a refusal whatever its words, also when the status is only in httpStatus', R({ httpStatus: 409, error: '409 trade aborted' }) && R({ httpStatus: 400, error: 'socket closed by rule' })
    && R({ httpStatus: 409, error: 'request timed out while the lease was checked' }) && R({ httpStatus: 422, error: 'not enough crystal' }) && R({ error: '409 conflict' }) && R({ error: '429 Too Many Requests' }) && R({}, 'failed')
    // the status not at the start, with no httpStatus (outside review of the rebase, M1; held-out "on 0.5.1")
    && R({ error: 'HTTP 409 Conflict: request timed out' }) && R({ error: 'Error: 409 Conflict: request timed out' }) && R({ error: 'trade failed: request timed out (HTTP 409 Conflict)' }) && R({ error: 'HTTP 409 Conflict' }));
  check('0.5.1 review L2 in 0.6.0: a 5xx, a 408, a time-out, a broken answer and a submitted one may still happen', !R({ httpStatus: 502, error: '502 <!DOCTYPE html>' }) && !R({ httpStatus: 408, error: '408 aborted' })
    && !R({ error: 'TypeError: terminated' }) && !R({ error: 'request timed out' }) && !R({ httpStatus: 409, error: '409', submitted: true }) && !R({}, 'pending') && !R({}, 'unknown') && !R({}, 'confirmed')
    && !R({ error: 'HTTP 408 Request Timeout' }) && !R({ error: 'Error code 502: Bad Gateway (409 Conflict upstream)' }) && !R({ error: 'sold 409 fish, request timed out' }));
}
await Promise.all(WAITS);
for (const d of TEMPS) fs.rmSync(d, { recursive: true, force: true });   // the 0.4.0 checks' folders too
console.log(`\nselftest: ${ok} ok, ${failed} failed${skipped ? `, ${skipped} skipped` : ''}`);
process.exitCode = failed ? 1 : 0;
