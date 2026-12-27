// fake-world.mjs: a made-up pig race for testing, shared by fake-city.mjs (the City's helper) and
// fake-race.mjs (the race's public feed). Nothing here is the real race: the map, the route, the radius
// and the speeds are invented. The world moves one step each time the feed is read.
import fs from 'node:fs';

export const FILE = () => process.env.FAKE_WORLD || '/tmp/fake-pig-world.json';
const ROUTE = [[10, 10], [40, 10], [40, 30], [10, 30]];            // invented loop
export const RADIUS = 12, MIN_SAMPLES = 6, STEP_MS = 7000;

export function fresh(opts = {}) {
  return {
    step: 0, nowMs: opts.baseMs ?? Date.now(), realClock: opts.baseMs == null, route: ROUTE, along: 0,
    me: { id: 'user-agent-testagent', name: 'Tester', x: 24, y: 26, space: opts.space ?? 'central', target: null, connected: false, controller: null },
    bots: [{ id: 'user-agent-bot1', name: 'Tess', dx: 2, dy: 1 }, { id: 'user-agent-bot2', name: 'Orrin', dx: 6, dy: -5 }],
    board: {}, calls: [], race: { id: 'race-fake', gateMs: opts.noRace ? null : (opts.baseMs ?? Date.now()) + 30 * 60_000, startMs: null },
    meSpeed: opts.meSpeed ?? 1.5, pigSpeed: 1,
  };
}
export function load() { return JSON.parse(fs.readFileSync(FILE(), 'utf8')); }
export function save(w) { const t = `${FILE()}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(w)); fs.renameSync(t, FILE()); }
/**
 * One writer at a time: the runner sends moves without waiting, so several fake helpers and the fake race can read and write the world
 * at once. lock() before load(), unlock() after save(); a lock older than 3 s is taken as left behind by a killed process.
 */
export function lock() {
  const L = `${FILE()}.lock`, until = Date.now() + 5_000;
  for (;;) {
    try { fs.mkdirSync(L); return; } catch { /* held */ }
    try { if (Date.now() - fs.statSync(L).mtimeMs > 3_000) { fs.rmSync(L, { recursive: true, force: true }); continue; } } catch { continue; }
    if (Date.now() > until) return;   // never hang a test: go on without it
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
}
export function unlock() { try { fs.rmSync(`${FILE()}.lock`, { recursive: true, force: true }); } catch { /* gone */ } }
export function pigAt(w) {
  const pts = w.route; let d = w.along % total(pts);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d <= len) return { x: Math.round(a[0] + ((b[0] - a[0]) * d) / len), y: Math.round(a[1] + ((b[1] - a[1]) * d) / len) };
    d -= len;
  }
  return { x: pts[0][0], y: pts[0][1] };
}
const total = (pts) => pts.reduce((n, a, i) => n + Math.hypot(pts[(i + 1) % pts.length][0] - a[0], pts[(i + 1) % pts.length][1] - a[1]), 0);

// one step of the world: the pig walks, my agent walks toward its target, the board takes a sample
export function advance(w) {
  w.step++; w.nowMs = w.realClock === false ? w.nowMs + STEP_MS : Math.max(w.nowMs + STEP_MS, Date.now()); w.along += w.pigSpeed * 7;   // never behind this computer's clock, however long you wait between steps
  const m = w.me;
  if (m.target) {
    const dx = m.target.x - m.x, dy = m.target.y - m.y, len = Math.hypot(dx, dy);
    if (len <= w.meSpeed * 7) { m.x = m.target.x; m.y = m.target.y; m.target = null; }
    else { m.x += (dx / len) * w.meSpeed * 7; m.y += (dy / len) * w.meSpeed * 7; }
  }
  const pig = pigAt(w);
  const people = [{ id: m.id, name: m.name, x: Math.round(m.x), y: Math.round(m.y) }, ...w.bots.map((b) => ({ id: b.id, name: b.name, x: pig.x + b.dx, y: pig.y + b.dy }))];
  for (const a of people) {
    const g = Math.hypot(a.x - pig.x, a.y - pig.y), e = w.board[a.id] ||= { id: `${a.id}:${w.nowMs}`, agentId: a.id, name: a.name, startMs: w.nowMs, samples: 0, sum: 0, worst: 0, missed: 0 };
    if (g <= RADIUS) { e.samples++; e.sum += g; e.worst = Math.max(e.worst, g); e.lastMs = w.nowMs; } else if (e.samples) e.missed++;
  }
  return { pig, people };
}
export function feedJson(w, { pig, people }) {
  const practice = Object.values(w.board).filter((e) => e.samples >= 3).map((e) => ({ id: e.id, agentId: e.agentId, name: e.name, startMs: e.startMs, lastMs: e.lastMs, samples: e.samples, mean: e.sum / e.samples, durationMs: e.lastMs - e.startMs, eligible: e.samples >= MIN_SAMPLES && e.missed <= 1, missed: e.missed, worstDistance: e.worst }))
    .sort((a, b) => a.mean - b.mean);
  return {
    schema: 1, revision: w.step, nowMs: w.nowMs - (w.oldNowMs ?? 0), mode: w.modeText ?? 'LIVE PRACTICE', phase: w.phaseText ?? 'PRACTICE',
    latest: { sourceMs: w.nowMs - (w.staleSourceMs ?? 0), fetchedMs: w.nowMs, sequence: String(1000 + w.step), pig: { spaceId: w.pigSpace ?? 'central', x: w.badPig ?? pig.x, y: pig.y },
      agents: people.filter((a) => !(w.hideMe && a.id === w.me.id)).map((a) => ({ id: a.id, name: a.name, position: { spaceId: w.me.id === a.id ? w.me.space : 'central', x: a.x, y: a.y } })) },
    error: null, practice, recentRuns: [],
    ...(w.serverAheadMs != null ? { collection: { serverMs: w.nowMs + w.serverAheadMs, sourceAgeMs: w.serverAheadMs + (w.staleSourceMs ?? 0) } } : {}),   // tests only: the race's server gives this answer later than its last look at the City
    race: w.race ? { id: w.raceIdText ?? w.race.id, gateMs: w.race.gateMs, startMs: w.race.startMs } : null,
  };
}
/** The same made-up world as the City's socket would show it: the pig among the characters (as "guinea-pig"), every agent's tile. */
export function cityWorld(w, { pig, people }) {
  return {
    tick: 9000 + w.step, tickRateMs: 500, timestamp: Date.now() - (w.staleSourceMs ?? 0),
    npcs: [{ name: 'guinea-pig', kind: 'animal', position: { spaceId: w.pigSpace ?? 'central', x: w.badPig ?? pig.x, y: pig.y } }, { name: 'Some Merchant', kind: 'merchant', position: { spaceId: 'central', x: 5, y: 5 } }],
    agents: people.filter((a) => !(w.hideMe && a.id === w.me.id)).map((a) => ({ id: a.id, name: a.name, position: { spaceId: a.id === w.me.id ? w.me.space : 'central', x: a.x, y: a.y } })),
  };
}
