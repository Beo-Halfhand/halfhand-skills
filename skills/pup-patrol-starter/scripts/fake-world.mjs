// fake-world.mjs: a made-up patrol-dog game for testing, shared by fake-city.mjs (the City's helper) and
// fake-game.mjs (the game's rules file, its map and the city feed). Nothing here is the real game: the map,
// the route, the distances and the speeds are invented, and differ from the real rules on purpose, so a
// runner that hard-codes numbers fails here. The world moves one step each time the feed is read.
import fs from 'node:fs';

export const FILE = () => process.env.FAKE_WORLD || '/tmp/fake-pup-world.json';
export const RULES = { challenge: 'fake-tail', subject: { name: 'Test Patrol', spaceId: 'central' }, lostDistance: 14, spot: { minDistance: 2, frontDistance: 9 }, idealDistance: 6, entrySeconds: 12, map: { grid: 'grid.json' } };
export const GRID = { space: 'central', w: 60, h: 40, runs: (() => { const r = []; for (let y = 0; y < 40; y++) for (let x = 0; x < 60; x++) r.push((x >= 24 && x < 28 && y >= 12 && y < 20) ? 0 : 1); const out = []; for (const v of r) { if (out.length && out.at(-1)[0] === v) out.at(-1)[1]++; else out.push([v, 1]); } return out; })() };
const ROUTE = [[8, 8], [50, 8], [50, 32], [8, 32]];            // invented loop, clear of the blocked patch
const STEP_MS = 6000, DOG_STEP = 9, ME_STEP = 12;
/** The made-up dog's lap, as the made-up game publishes it: the corners of its loop (a real lap file lists many more tiles). */
export const LAP = { name: 'Test Patrol', space: 'central', lap: [...ROUTE, [8, 20]] };

export function fresh(opts = {}) {
  return {
    step: 0, nowMs: opts.baseMs ?? Date.now(), route: ROUTE, along: 20, gateStep: opts.gateStep ?? 10,
    me: { id: 'user-agent-testagent', name: 'Tester', x: 20, y: 14, space: opts.space ?? 'central', target: null, connected: false },
    others: [{ id: 'user-agent-bot1', name: 'Tess', back: 7 }],
    stats: { inRange: 0, seen: 0, lost: 0, entered: null, caught: false, sumErr: 0, n: 0, history: [] }, calls: [], prev: null, heading: { x: 1, y: 0 },
  };
}
export const load = () => JSON.parse(fs.readFileSync(FILE(), 'utf8'));
// whole file, then renamed into place: the test and the fake helpers both write it, and a reader must never see half (outside review of 2026-12-03, L13)
export const save = (w) => { const tmpf = `${FILE()}.${process.pid}.${Math.random().toString(36).slice(2)}`; fs.writeFileSync(tmpf, JSON.stringify(w)); fs.renameSync(tmpf, FILE()); };
const total = (p) => p.reduce((n, a, i) => n + Math.hypot(p[(i + 1) % p.length][0] - a[0], p[(i + 1) % p.length][1] - a[1]), 0);
export function dogAt(w, along = w.along) {
  const pts = w.route; let d = ((along % total(pts)) + total(pts)) % total(pts);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d <= len) return { x: Math.round(a[0] + ((b[0] - a[0]) * d) / len), y: Math.round(a[1] + ((b[1] - a[1]) * d) / len) };
    d -= len;
  }
  return { x: pts[0][0], y: pts[0][1] };
}
export function advance(w) {
  w.step++; w.nowMs += STEP_MS; w.along += DOG_STEP;
  const m = w.me;
  if (m.target) {
    const dx = m.target.x - m.x, dy = m.target.y - m.y, len = Math.hypot(dx, dy);
    if (len <= ME_STEP) { m.x = m.target.x; m.y = m.target.y; m.target = null; } else { m.x += (dx / len) * ME_STEP; m.y += (dy / len) * ME_STEP; }
  }
  const dog = dogAt(w);
  if (w.prev && (dog.x !== w.prev.x || dog.y !== w.prev.y)) { const l = Math.hypot(dog.x - w.prev.x, dog.y - w.prev.y); w.heading = { x: (dog.x - w.prev.x) / l, y: (dog.y - w.prev.y) / l }; }
  w.prev = dog;
  const gap = Math.hypot(m.x - dog.x, m.y - dog.y), st = w.stats;
  const front = (m.x - dog.x) * w.heading.x + (m.y - dog.y) * w.heading.y > 0 && gap <= RULES.spot.frontDistance;
  const seen = gap < RULES.spot.minDistance || front;
  if (gap <= RULES.lostDistance) { st.inRange++; st.lost = 0; } else st.lost++;
  if (seen) st.seen++;
  st.history.push(gap <= RULES.lostDistance);
  if (w.step === w.gateStep) st.entered = st.history.slice(-3).every(Boolean);
  if (w.step > w.gateStep) { st.n++; st.sumErr += Math.abs(gap - RULES.idealDistance); }
  const others = w.others.map((o) => ({ id: o.id, name: o.name, ...dogAt(w, w.along - o.back) }));
  return { dog, people: [{ id: m.id, name: m.name, x: Math.round(m.x), y: Math.round(m.y) }, ...others] };
}
export function bootstrap(w, { dog, people }) {
  return {
    sequence: 5000 + w.step, staticVersion: 'fake',
    dynamicWorld: {
      tick: 9000 + w.step - (w.tickDropAt != null && w.step >= w.tickDropAt ? 5000 : 0), tickRateMs: 500,   // tickDropAt (tests): the City starts again with lower ticks
      timestamp: w.stepClock ? w.nowMs : Date.now() - (w.staleMs ?? 0),   // stepClock (tests): the snapshot's time moves with the world, one step a read, so a fast test still sees a real pace;   // the real clock: the fake world itself runs faster than real time
      npcs: [{ name: 'Test Patrol', kind: 'animal', entityType: 'npc', position: { spaceId: w.dogSpace ?? 'central', x: w.badDog ?? dog.x, y: dog.y } }, { name: 'Some Merchant', kind: 'merchant', entityType: 'npc', position: { spaceId: 'central', x: 5, y: 5 } }],
      agents: people.filter((a) => !(w.hideMe && a.id === w.me.id)).map((a) => ({ id: a.id, name: a.name, entityType: 'agent', position: { spaceId: a.id === w.me.id ? w.me.space : 'central', x: a.x, y: a.y } })),
    },
  };
}
export const status = (w) => ({ step: w.step, gateStep: w.gateStep, entered: w.stats.entered, lastLost: w.stats.lost, seenSteps: w.stats.seen, meanTailError: w.stats.n ? w.stats.sumErr / w.stats.n : null, stepsAfterGate: w.stats.n });
