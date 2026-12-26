#!/usr/bin/env node
// fake-city.mjs: a stand-in for the City's mcity-control.mjs, for testing a driver with no account and
// no network. Same command names, same JSON shapes for the fields a starter driver reads, and the same
// error lines on stderr (exit 1). The world is a JSON file you can edit between ticks.
//
//   FAKE_CITY_STATE=world.json node fake-city.mjs <command> [args]
//   FAKE_CITY_CALLS=calls.log  (optional) appends every command line, so a test can see what was sent
//
// It is not the City: a walk (move-area) is only a number of context reads, and there is no time, and other agents only stand there (0.7.0). Use it to test your loop's decisions,
// then run --dry-run against your real agent before letting it act.
import fs from 'node:fs';

if (process.env.FAKE_CITY_SLOW_MS && process.argv[2] === 'merchants') await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CITY_SLOW_MS)));   // a City that takes its time over this read
const file = process.env.FAKE_CITY_STATE;   // give a full path: the driver runs this from another folder
if (!file) { process.stderr.write('set FAKE_CITY_STATE to a world JSON file\n'); process.exit(1); }
const w = JSON.parse(fs.readFileSync(file, 'utf8'));
const [cmd, ...args] = process.argv.slice(2);
if (process.env.FAKE_CITY_CALLS) fs.appendFileSync(process.env.FAKE_CITY_CALLS, [cmd, ...args].join(' ') + '\n');
// whole, then renamed into place: two commands at once never read half a world
const saveWorld = () => { const t = `${file}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(w, null, 2)); try { fs.renameSync(t, file); } catch { fs.rmSync(t, { force: true }); fs.writeFileSync(file, JSON.stringify(w, null, 2)); } };
// 0.6.0: incompleteReads {"needs": 2}: the next 2 answers of that read come without the part a driver needs
const PART = { context: 'agent', needs: 'hunger', inventory: 'items', merchants: 'merchants', progression: 'capabilities' };
const out = (v) => { if (v?.submitted) v = { ...v, lease: leaseNow() };   // as the real helper: every action's answer names the session
  if (w.incompleteReads?.[cmd] > 0 && PART[cmd]) { w.incompleteReads[cmd]--; v = { ...v }; delete v[PART[cmd]]; } saveWorld(); process.stdout.write(JSON.stringify(v, null, 2) + '\n'); };
const fail = (m) => { saveWorld(); process.stderr.write(m + '\n'); process.exit(1); };
const items = (w.items ||= {});
const food = () => [...new Set([...(w.merchants || []).filter((m) => m.source === 'outlet').map((m) => m.offer.paysItemId), ...(w.foodItemIds || []), ...Object.entries(w.foods || {}).filter(([, n]) => n > 0).map(([id]) => id)])];
const heavy = () => Object.entries(items).filter(([id, n]) => id !== 'crystal' && n > 0).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
const carried = () => Object.entries(items).filter(([id]) => id !== 'crystal').reduce((n, [, q]) => n + q, 0);
// The lease runs out by the clock, as in the real City (0.6.0, a live run of 2026-12-21): it lasts leaseTtlMs (default 5 minutes) from the last
// connect, action or heartbeat. Reads do not renew it. After that the City answers every read of the agent with a bare 404, and the helper's
// own lease file still says connected, with expired: true. A world with `connected: true` written by hand has no end time.
const TTL = () => (w.leaseTtlMs > 0 ? w.leaseTtlMs : 300_000);
const ranOut = () => !!w.connected && w.leaseUntil != null && Date.now() >= w.leaseUntil;
const renew = () => { if (w.leaseUntil != null) w.leaseUntil = Date.now() + TTL(); };
const leaseNow = () => ({ sessionId: `s-${w.connects}`, agentId: w.agent.id, ...(w.leaseUntil != null ? { expiresAt: w.leaseUntil } : {}), heartbeatIntervalMs: Math.round(TTL() / 10), leaseTtlMs: TTL() });
const agentFor = (id) => {
  if (id && id !== w.agent.id) fail(`agent ${id} not found (404)`);
  if (ranOut()) fail('404 ');
  if (id && w.readNeedsConnect && !w.connected) fail('404 ');   // a test: the City serves a read by id only while someone holds the agent (the live helper prints "404 ", no body; 2026-12-07)
  if (!id && !w.connected) fail('not connected; run connect <agentId> first');
};
// A City-wide lease reset, as on 4 December 2026 (06:11 UTC): one call gets the gateway's 502 page, every lease is dropped, and the next
// action's heartbeat finds its session gone. The helper then deletes its lease file and says GONE (its own words, a guess about who).
const PAGE_502 = '502  <!DOCTYPE html>\n<html lang="en-US">\n<head><title>city.example | 502: Bad gateway</title></head>\n<body>\n<span class="code-label">Error code 502</span>\n</body>\n</html>';
const GONE = 'direct-control lease is no longer active; another controller may have claimed this agent. Pause the supervisor for that agent or connect to an unsupervised agent.';
// a test: the City resets on this command while a lease is live (cityResetTimes: that many resets, default 1)
if (w.cityResetOn && w.cityResetOn === cmd && w.connected && !w.leaseDropped) { if (--w.cityResetTimes > 0) {} else { delete w.cityResetOn; delete w.cityResetTimes; } w.leaseDropped = true; if (w.connect5xxAfterReset) { w.connect5xx = w.connect5xxAfterReset; delete w.connect5xxAfterReset; } if (w.connectRefuseAfterReset) { w.connectRefuse = w.connectRefuseAfterReset; delete w.connectRefuseAfterReset; } fail(PAGE_502); }
// 0.6.0: the places, as the City's `areas` lists them (anchors read live on 2026-12-16; `hacker-house` is the inn's door, not the house)
const AREAS = [['central-plaza', 'park', 'central', 71, 62], ['hacker-house', 'inn', 'central', 109, 86], ['hacker-house-interior', 'building', 'hacker-house-interior', 24, 46], ['cipher-hacker-house-interior', 'building', 'cipher-hacker-house-interior', 24, 46],
  ['forest', 'district', 'forest', 34, 60], ['miners-cave', 'building', 'miners-cave', 12, 34], ['bison-valley', 'district', 'bison-valley', 56, 17], ['portside', 'district', 'portside', 72, 2]]
  .map(([id, kind, spaceId, x, y]) => ({ id, name: id, kind, spaceId, anchor: { spaceId, x, y }, moveAreaAvailable: true }));
const areaReads = () => fs.statSync(`${file}.area-reads`, { throwIfNoEntry: false })?.size ?? 0;
const areas = () => { const shut = (id) => (w.closedAreas ?? []).includes(id) || (w.areasCloseAfter && areaReads() >= w.areasCloseAfter[id]);
  return (w.areas ?? AREAS).map((a) => (shut(a.id) ? { ...a, moveAreaAvailable: false } : a)); };
const writePause = (f) => fs.writeFileSync(f, JSON.stringify({ by: 'owner', at: new Date().toISOString(), until: new Date(Date.now() + 3600e3).toISOString() }));   // tests only
// 0.6.0: lateOn {"trade": {"times": 1, "reads": 3, "answer": "502"}}: that many uses of the command get this answer ("502", "timeout",
// "pending", "failed:<reason>" or a refusal such as "409 Conflict"), and each one still happens after that many context reads (a slow City; nothing shows it is under way)
const DO = {};   // what each command does to the world, by name: filled below
const late = () => {
  const l = w.lateOn?.[cmd]; if (!w.connected || !(l?.times > 0)) return;
  l.times--; (w.lateActions ||= []).push({ cmd, args, reads: l.reads ?? 1 });
  if (l.answer === 'pending') { out({ submitted: true, outcome: { status: 'pending', reason: 'no matching completion or action_failed event within 20000ms' } }); process.exit(0); }
  if (/^failed\b/.test(l.answer ?? '')) { out({ submitted: true, outcome: { status: 'failed', reason: l.answer.split(':')[1] ?? 'merchant_busy' } }); process.exit(0); }
  fail(l.answer === 'timeout' ? 'fetch failed: ETIMEDOUT' : /^[45]\d\d /.test(l.answer ?? '') ? l.answer : PAGE_502);
};
const act = (fn) => {
  if (!w.connected) fail('not connected; run connect <agentId> first');
  if (ranOut()) { w.connected = false; fail('direct-control lease expired; run connect <agentId> again'); }   // the helper looks at its lease file before it sends an action
  if (w.loseControlOn === cmd) fail('control_lost: another controller took this agent');
  if (w.leaseDropped) { delete w.leaseDropped; w.connected = false; if (w.takeoverHere) w.otherLease = true; fail(GONE); }   // after a City reset: the heartbeat finds the session gone
  if (w.leaseGoneOn === cmd) { if (!(--w.leaseGoneTimes > 0)) { delete w.leaseGoneOn; delete w.leaseGoneTimes; } w.connected = false; if (w.takeoverHere) w.otherLease = true; fail(GONE); }   // a test: another controller took it, with no 5xx (takeoverHere: from this same skill folder)   // a test can make another controller take the agent on one command
  if (w.expireOn === cmd) { delete w.expireOn; w.leaseExpired = true; if (w.pauseOnExpiry) writePause(w.pauseOnExpiry); }   // a test can expire the lease on one command (and have a PAUSE land at that moment)
  if (w.leaseExpired) fail('direct-control lease expired; run connect <agentId> again');
  renew();
  // a test can force the next outcome: "pending" or "failed:<reason>"; alwaysPending: these first arguments are always "pending" (nothing
  // happens); pendingDoes: a forced "pending" still does the work, as the City since 2026-12-09 (the event comes late, the items arrive)
  if (w.agent.craft && cmd !== 'eat' && !w.leaseDropped) { delete w.agent.craft; w.agent.activeAction = null; }   // a new action takes the place of a craft
  if (w.agent.walk && cmd !== 'eat') { delete w.agent.walk; if (w.agent.activeAction?.kind === 'move_to') w.agent.activeAction = null; }   // a new action takes the place of a walk
  late();
  const forced = w.next?.[cmd] ?? ((w.alwaysPending || []).includes(args[0]) ? 'pending-idle' : null);
  if (forced === 'pending-idle') return out({ submitted: true, outcome: { status: 'pending', reason: 'no matching completion or action_failed event within 20000ms' } });
  if (forced) {
    delete w.next[cmd]; const [status, reason] = forced.split(':');
    if (status === 'pending' && w.pendingDoes) { fn(); return out({ submitted: true, outcome: { status, reason: 'no matching completion or action_failed event within 20000ms' } }); }
    if (status === 'pending') { w.agent.activeAction = { kind: cmd }; w.agent.activeActionReads = w.pendingReads ?? 1; }   // still going for N context reads
    return out({ submitted: true, outcome: { status, ...(reason ? { reason } : {}) } });
  }
  const reason = fn();
  if (!reason && w.walkPending) { delete w.walkPending; return out({ submitted: true, outcome: { status: 'pending', reason: 'no matching completion or action_failed event within 20000ms' } }); }
  out({ submitted: true, outcome: reason ? { status: 'failed', reason } : { status: 'confirmed', ...(extra ?? {}) } });
};

// ---- 0.6.0: what crafts, quests and trades do to the world ----
// recipes: [{recipeId, inputs: [{itemId, quantity}], outputs: [...], workTicks, requiredLevel, failureReason}]
function recipe(id) { return (w.recipes || []).find((r) => r.recipeId === id) ?? null; }
function inputsFor(r) { return Math.min(100, ...(r?.inputs || []).map((x) => Math.floor((items[x.itemId] || 0) / x.quantity))); }
function make(r, n) { for (const x of r.inputs || []) items[x.itemId] -= x.quantity * n; for (const x of r.outputs || []) items[x.itemId] = (items[x.itemId] || 0) + x.quantity * n; }
function recipeRow(r) {
  const n = inputsFor(r), short = (r.inputs || []).filter((x) => (items[x.itemId] || 0) < x.quantity).map((x) => `${x.quantity} ${x.itemId} required, ${items[x.itemId] || 0} available`);
  return { recipeId: r.recipeId, skill: r.skill ?? 'crafting', requiredLevel: r.requiredLevel ?? 1, craftableBatches: r.craftableBatches ?? n, failureReason: r.failureReason ?? (short.length ? `missing inputs: ${short.join(', ')}` : null) };
}
// quests: [{questId, areaId, requirements: [{itemId, quantity}], rewards: [...], failureReason}]
// opensAt: {skill, level} on a source or a quest: closed until the agent's level in the world's `skills` is that high. `xp` on a source: what one gather brings
const levelIn = (skill) => w.skills?.[skill]?.level ?? 1, tooLow = (x) => (x.opensAt && levelIn(x.opensAt.skill) < x.opensAt.level ? `requires ${x.opensAt.skill} level ${x.opensAt.level}` : null);
const sourceRow = ({ opensAt, xp, ...s }) => ({ ...s, ...(w.skills?.[s.skill] ? { level: levelIn(s.skill) } : {}), ...(opensAt ? { requiredLevel: opensAt.level, failureReason: s.failureReason ?? tooLow({ opensAt }) } : {}) });
const gainXp = (skill, n) => { const k = (w.skills ||= {})[skill] ||= { level: 1, xp: 0 }, per = 5000; k.xp = (k.xp || (k.level - 1) * per) + n; while (k.xp >= k.level * per) k.level++; k.nextLevelXp = k.level * per; };   // xp is all of it, as in the City
function questRow(q) {
  const done = (w.completedQuestIds || []).includes(q.questId), lack = (q.requirements || []).find((x) => (items[x.itemId] || 0) < x.quantity);
  return { questId: q.questId, areaId: q.areaId ?? 'central-plaza', skill: q.skill ?? 'crafting', requiredLevel: q.requiredLevel ?? 1, completed: done, failureReason: done ? 'quest is already completed' : q.failureReason ?? tooLow(q) ?? (lack ? `missing items: ${lack.itemId}` : null) };
}
DO.trade = (name, itemId, qtyS) => {
    const qty = Number(qtyS);
    const m = (w.merchants || []).find((x) => x.name === name);
    if (!m || m.offer.acceptsItemId !== itemId) return 'no_such_offer';
    if (!(qty > 0) || qty % m.offer.acceptsQuantity) return 'invalid_quantity';
    if ((items[itemId] || 0) < qty) return 'not_enough_items';
    // tradeStopsJob (a test): the sale ends a running profession job, as the City's SKILL.md allows ("a different accepted common
    // action replaces it"); without it, the job keeps running after a sale, as seen since 2026-12-08
    if (w.tradeStopsJob) { w.agent.isPerformingJob = false; w.agent.activeAction = null; }
    items[itemId] -= qty; items[m.offer.paysItemId] = (items[m.offer.paysItemId] || 0) + (qty / m.offer.acceptsQuantity) * m.offer.paysQuantity;
};
DO.craft = (id, nS) => {
    const n = Number(nS), r = recipe(id);
    if (!r) return 'unknown_recipe';
    if (!Number.isInteger(n) || n < 1 || n > 100) return 'invalid_batches';
    const row = recipeRow(r); if (row.failureReason) return row.failureReason;
    if (n > inputsFor(r)) return 'missing inputs';
    w.agent.isPerformingJob = false; delete w.agent.jobSource;
    // craftReads: the craft takes that many context reads for each batch (the City shows activeAction.kind "craft" meanwhile); left out: done at once
    if (!(w.craftReads > 0)) { make(r, n); return null; }
    w.agent.craft = { id, left: n, reads: w.craftReads }; w.agent.activeAction = { kind: 'craft', activity: `craft:${id}`, phase: 'active', destination: w.agent.position ?? { spaceId: 'plaza' } };
    w.walkPending = true; return null;   // longer than the helper waits: the answer is "pending"
};
DO['deliver-quest'] = (id) => {
    const q = (w.quests || []).find((x) => x.questId === id);
    if (!q) return 'unknown_quest';
    const row = questRow(q); if (row.failureReason) return row.failureReason;
    for (const x of q.requirements || []) items[x.itemId] -= x.quantity;
    for (const x of q.rewards || []) items[x.itemId] = (items[x.itemId] || 0) + x.quantity;
    (w.completedQuestIds ||= []).push(id); return null;
};

// ---- 0.7.0: what pieces use: other agents, talk, offers between agents, a fight, a grave. All of it only when the world has it ----
const event = (payload) => { (w.events ||= []).push({ eventId: `e-${(w.eventCount = (w.eventCount || 0) + 1)}`, tick: w.eventCount, emittedAt: new Date().toISOString(), payload: { agentId: w.agent.id, ...payload } }); w.events.splice(0, w.events.length - 50); };
// priceSteps: {"Salve Stand": {"steps": [10, 14, 8], "everyReads": 4}}: that shop asks the next price after that many reads of `merchants`
function movePrices() {
  for (const [name, p] of Object.entries(w.priceSteps || {})) {
    const m = (w.merchants || []).find((x) => x.name === name); if (!m || !p.steps?.length) continue;
    m.offer.acceptsQuantity = p.steps[Math.floor((p.reads = (p.reads ?? 0) + 1, p.reads - 1) / (p.everyReads ?? 1)) % p.steps.length];
  }
}
// what `progression` says about the body, the enemies and a death: each part only when the world has it
const maxHealth = () => w.maxHealth ?? 100;
function body() {
  return { ...(w.health != null ? { health: w.health, maxHealth: maxHealth(), healthItemIds: w.health < maxHealth() ? Object.keys(w.heals || {}).filter((id) => items[id] > 0) : [] } : {}),
    ...(w.enemies ? { enemies: w.enemies.map(({ hitsBack, loot, ...e }) => ({ requiredLevel: 1, approachPosition: null, meleeFailureReason: null, rangedFailureReason: 'no ranged weapon is equipped', ...e })) } : {}),
    ...(w.equipped || w.equippable ? { equippedItems: w.equipped || {}, equippableItemIds: Object.keys(w.equippable || {}).filter((id) => items[id] > 0) } : {}),
    ...(w.death ? { death: w.death } : {}) };
}
const walkTo = (to) => { w.agent.isPerformingJob = false; delete w.agent.jobSource; const reads = w.walkReads ?? 2;
  if (reads <= 0) { w.agent.position = to; return null; } w.agent.walk = { to, reads }; w.agent.activeAction = { kind: 'move_to', phase: 'traveling', destination: to }; w.walkPending = true; return null; };
// the City keeps 3 % of crystal that changes hands between agents; what this agent gives and gets
const netOf = (id, n) => (id === 'crystal' ? Math.floor((n * 970) / 1000) : n);
const swap = (give, giveN, get, getN) => { items[give] -= giveN; items[get] = (items[get] || 0) + netOf(get, getN); };
const offerOut = (o) => ({ makerReceives: netOf(o.wantItemId, o.wantQuantity), takerReceives: netOf(o.giveItemId, o.giveQuantity), takerAgentId: null, ...o });
let extra = null;   // more fields for a confirmed outcome (an offer's id)

switch (cmd) {
  case 'connect': {
    if (args[0] && args[0] !== w.agent.id) fail('agent is not claimable');
    if (w.connectRefuse) fail(w.connectRefuse);                                                 // a test: the City refuses the reconnect, with no 5xx
    if (w.connect5xx > 0) { w.connect5xx--; if (w.takeoverDuringOutage) w.otherLease = true; fail(PAGE_502); }   // takeoverDuringOutage: someone here connects meanwhile   // a test: the City is still down after its reset (set by connect5xxAfterReset)
    w.connects = (w.connects || 0) + 1;
    if (w.refuseConnectAfter != null && w.connects > w.refuseConnectAfter) fail('control session changed');   // another controller holds it
    const wasExpired = w.leaseExpired === true;
    w.connected = true; w.leaseExpired = false; w.leaseUntil = Date.now() + TTL();
    if (wasExpired && w.pauseOnReconnect) writePause(w.pauseOnReconnect);      // a test can have a PAUSE land just as the driver reconnects after a lease ran out
    if (w.connectJunk || (w.connectJunkAfter != null && w.connects > w.connectJunkAfter)) { fs.writeFileSync(file, JSON.stringify(w, null, 2)); process.stdout.write('this is not json\n'); process.exit(0); }   // took control, then printed junk: the caller cannot tell
    const skillUpdate = w.skillUpdate; delete w.skillUpdate;                                                   // a test can fake a self-update
    w.otherLease = false;
    out({ connected: true, agentId: w.agent.id, lease: leaseNow(), ...(skillUpdate ? { skillUpdate } : {}) }); break;
  }
  // local, like the real helper: what this skill folder's lease file says. Nothing is sent to the City.
  case 'claimable': out({ agentIds: [w.agent.id, ...(Array.isArray(w.otherAgents) ? w.otherAgents : [])] }); break;   // the agents this token can drive (0.4.0, for setup)
  case 'lease-status':
    if (w.leaseStatusFails) fail('Error: lease file unreadable');
    out(w.otherLease ? { connected: true, expired: false, lease: { sessionId: 's-other', agentId: w.agent.id } }
      : w.connected ? { connected: true, expired: ranOut(), lease: leaseNow() } : { connected: false, lease: null });
    break;
  // renews the lease and does nothing else. After the lease ran out the City has no such session: the helper deletes its lease file and says
  // GONE, or, with heartbeatClaims (the helper of 2026-12-12 on, when the City says the session was lost), claims the agent again by itself
  case 'heartbeat':
    if (!w.connected) fail('not connected; run connect <agentId> first');
    if (w.loseControlOn === cmd) fail('control_lost: another controller took this agent');
    if (ranOut() && w.heartbeatClaims) { w.connects = (w.connects || 0) + 1; renew(); }
    else if (w.leaseDropped || ranOut()) { delete w.leaseDropped; w.connected = false; if (w.takeoverHere) w.otherLease = true; fail(GONE); }
    if (w.leaseGoneOn === cmd) { if (!(--w.leaseGoneTimes > 0)) { delete w.leaseGoneOn; delete w.leaseGoneTimes; } w.connected = false; if (w.takeoverHere) w.otherLease = true; fail(GONE); }
    renew(); out({ heartbeat: true, lease: leaseNow() }); break;
  case 'disconnect': if (!w.connected) fail('not connected; run connect <agentId> first'); if (w.failDisconnect) fail('Error: disconnect refused'); if (w.failDisconnectTimes > 0) { w.failDisconnectTimes--; fs.writeFileSync(file, JSON.stringify(w, null, 2)); fail('Error: disconnect refused (once)'); } if (w.disconnectNotReleased) { out({ released: false }); break; } if (w.disconnectNoSession || ranOut()) { w.connected = false; out({ disconnected: true, released: false }); break; } w.connected = false; out({ disconnected: true, released: true }); break;
  case 'context': {
    agentFor(args[0]);
    if (w.lateTrades) w.lateTrades = w.lateTrades.filter((t) => (--t.reads > 0 ? true : (DO.trade(...t.args), false)));
    if (w.failContextEvery > 0 && (w.contextReads = (w.contextReads ?? 0) + 1) % w.failContextEvery === 0) { fs.writeFileSync(file, JSON.stringify(w, null, 2)); fail('500 Internal Server Error'); }   // a test: a read that fails now and then
    if (w.rateLimitReads > 0) { w.rateLimitReads--; fs.writeFileSync(file, JSON.stringify(w, null, 2)); fail('429 Too Many Requests {"error":"rate_limited","retryAfterMs":60000}'); }   // a test: the City says slow down
    const agent = { id: w.agent.id, profession: w.agent.profession ?? null, isPerformingJob: !!w.agent.isPerformingJob, activeAction: w.agent.activeAction ?? null, activeModule: w.agent.activeModule ?? null, position: w.agent.position ?? { spaceId: 'plaza' } };
    if (w.lateActions) w.lateActions = w.lateActions.filter((t) => (--t.reads > 0 ? true : (DO[t.cmd]?.(...t.args), false)));
    if (w.agent.walk && !w.walkNeverArrives && --w.agent.walk.reads <= 0) { w.agent.position = w.agent.walk.to; w.agent.activeAction = null; delete w.agent.walk; }   // the next read shows it there
    if (w.agent.craft && !w.craftNeverEnds) {   // a craft under way: one batch is done every craftReads context reads
      const c = w.agent.craft, r = recipe(c.id);
      if (--c.reads <= 0) { if (inputsFor(r) < 1) c.left = 0; else { make(r, 1); c.left--; } c.reads = w.craftReads ?? 1; }
      if (c.left <= 0) { w.agent.activeAction = null; delete w.agent.craft; delete agent.activeAction; agent.activeAction = null; } else agent.activeAction = w.agent.activeAction;
    }
    if (w.agent.activeActionReads != null && --w.agent.activeActionReads <= 0) { w.agent.activeAction = null; delete w.agent.activeActionReads; }
    // the City skill's context (2026-11-27 on) carries latestSkillVersion; a test can set skillInstalled / skillLatest, or drop it (noSkillVersion)
    const inst = w.skillInstalled ?? '2026-12-12T12:10:42Z', latest = w.skillLatest ?? inst;   // bundleUrl: a test can set its own
    out({ agent, ...(w.noSkillVersion ? {} : { latestSkillVersion: { version: latest, installedVersion: inst, updateAvailable: Date.parse(latest) > Date.parse(inst), bundleUrl: w.bundleUrl ?? 'https://www.midnight.city/observer/api/skill/midnight-city-direct-control.zip' } }) }); break;
  }
  case 'needs': agentFor(args[0]); out({ hunger: w.hunger || { state: 'normal', value: 0 } }); break;
  case 'inventory': agentFor(args[0]); out({ items, ...(w.foodItemIds ? { foodItemIds: w.foodItemIds } : {}), load: { state: carried() >= (w.overAt ?? Infinity) ? 'overburdened' : carried() >= (w.loadAt ?? 999) ? 'loaded' : 'normal', heaviestItem: heavy(), workSpeedPercent: carried() >= (w.overAt ?? Infinity) ? 33 : carried() >= (w.loadAt ?? 999) ? 80 : 100 } }); break;
  case 'progression': {   // 0.6.0: recipes and quests too. As in the City, a blocked one shows only with --all
    const all = args.includes('--all'); agentFor(args.filter((a) => a !== '--all')[0]);
    const open = (x) => all || !x.failureReason;
    out({ ...(w.skills ? { skills: w.skills } : {}), completedQuestIds: w.completedQuestIds || [], capabilities: { sources: (w.sources || []).map(sourceRow), recipes: (w.recipes || []).map(recipeRow).filter(open), quests: (w.quests || []).map(questRow).filter(open), ...body() } }); break;
  }
  // 0.6.0: one item by id (the City's static list: no agent, no control). Known: knownItems, the bag, what shops take or give, what sources give
  case 'definition': {
    const [kind, id] = args;
    const known = new Set([...(w.knownItems || []), ...Object.keys(items), ...(w.merchants || []).flatMap((m) => [m.offer.acceptsItemId, m.offer.paysItemId]), ...(w.sources || []).map((s) => s.yields).filter(Boolean)]);
    if (w.definitionFails) fail('500 Internal Server Error');   // a test: the City is down for this read
    for (const r of w.recipes || []) for (const x of [...(r.inputs || []), ...(r.outputs || [])]) known.add(x.itemId);
    for (const q of w.quests || []) for (const x of q.requirements || []) known.add(x.itemId);
    for (const x of [...Object.keys(w.tools || {}), ...Object.keys(w.foods || {})]) known.add(x);
    const r = kind === 'recipe' ? recipe(id) : null, q = kind === 'quest' ? (w.quests || []).find((x) => x.questId === id) : null;
    if (r) { out({ kind, definition: { id, name: id, skill: r.skill ?? 'crafting', requiredLevel: r.requiredLevel ?? 1, inputs: r.inputs || [], outputs: r.outputs || [], workTicks: r.workTicks ?? 8 } }); break; }
    if (q) { out({ kind, definition: { id, name: id, areaId: q.areaId ?? 'central-plaza', skill: q.skill ?? 'crafting', requiredLevel: q.requiredLevel ?? 1, requirements: q.requirements || [], rewards: q.rewards || [] } }); break; }
    if (kind !== 'item' || !known.has(id)) fail(`${kind} not found: ${id}`);   // the real helper's words (2026-12-16)
    // foods: {id: hunger restored}; tools: {id: {skill, requiredLevel, outputBonusBasisPoints}}; an item in neither restores nothing and is no tool
    const restores = w.foods?.[id], tool = w.tools?.[id];
    out({ kind, definition: { id, name: id, category: tool ? 'tool' : restores != null ? 'food' : 'raw_resource', maxQuantity: tool ? 1 : null,
      consumable: restores != null ? { healthRestore: 0, hungerRestore: restores } : null, tool: tool ? { skill: tool.skill ?? 'mining', requiredLevel: tool.requiredLevel ?? 1, outputBonusBasisPoints: tool.outputBonusBasisPoints ?? 1000, wearChanceBasisPoints: 5, workBonusPercent: 0 } : null } }); break;
  }
  // 0.6.0: the places an agent can walk to (world.areas, or the default list). closedAreas: ids shown as closed; areasCloseAfter: {id: n}, closed after n reads
  case 'areas': {
    agentFor(args[0]);
    if (w.areasFail) fail('500 Internal Server Error');
    const list = areas();
    if (w.areasCloseAfter) fs.appendFileSync(`${file}.area-reads`, 'x');   // in a file of its own: a slow call beside this one writes back the world it read, and the count would be lost
    out({ areas: list }); break;
  }
  // a walk: the agent is on its way (activeAction move_to) for walkReads context reads (default 2), then stands at the area's anchor, or at
  // walkEndsAt. The City's answer comes back "pending" while it walks (a walk is longer than the helper's 20 s); with walkReads 0 it is there at once
  case 'move-area': {
    const a = areas().find((x) => x.id === args[0]), to = w.walkEndsAt ?? (a ? a.anchor : null), reads = w.walkReads ?? 2;
    act(() => {
      if (!a) return 'unknown_area';
      if (!a.moveAreaAvailable) return 'area_not_reachable';
      w.agent.isPerformingJob = false; delete w.agent.jobSource;
      if (reads <= 0 && !w.walkNeverArrives) { w.agent.position = to; w.agent.activeAction = null; return null; }
      w.agent.walk = { to, reads }; w.agent.activeAction = { kind: 'move_to', phase: 'traveling', destination: to };
      w.walkPending = true; return null;
    }); break;
  }
  case 'merchants': movePrices(); out({ merchants: (w.merchants || []).map((m) => ({ ...m, trade: { merchantName: m.name, itemId: m.offer.acceptsItemId, quantity: m.offer.acceptsQuantity } })) }); break;
  case 'eat': act(() => {
    const f = food().find((id) => items[id] > 0);
    if (!f) return 'no_food';
    items[f] -= 1; w.hunger = { state: 'normal', value: 0 };
  }); break;
  // tradeLate (a test, 0.5.1): {times, reads}: that many trades answer the 502 page (or `says`), and each still happens after that many context reads
  case 'trade': if (w.connected && w.tradeLate?.times > 0) { w.tradeLate.times--; (w.lateTrades ||= []).push({ args, reads: w.tradeLate.reads ?? 1 }); fail(w.tradeLate.says ?? PAGE_502); } act(() => DO.trade(...args)); break;
  case 'craft': act(() => DO.craft(...args)); break;
  case 'deliver-quest': act(() => DO['deliver-quest'](...args)); break;
  case 'gather':
    // tests: hungryAfterGather makes the agent hungry after the next gather; gatherIsJob makes a gather show as a running job (since 2026-12-09)
    if (w.hungryAfterGather) { delete w.hungryAfterGather; w.hunger = { state: 'hungry', value: 60 }; }
    act(() => {
    // hiddenSources: spots the City takes a gather for but leaves out of progression's list (since 2026-12-09, a test)
    const s = (w.sources || []).find((x) => x.sourceId === args[0]) ?? (w.hiddenSources || []).find((x) => x.sourceId === args[0]);
    if (!s) return 'unknown_source';
    if (s.failureReason ?? tooLow(s)) return s.failureReason ?? tooLow(s);
    items[s.yields] = (items[s.yields] || 0) + 1; if (s.xp) gainXp(s.skill, s.xp);
    if (w.gatherIsJob) { w.agent.isPerformingJob = true; w.agent.activeAction = { kind: 'gather' }; w.agent.jobSource = s.sourceId; }
  }); break;
  case 'work': act(() => { if (!w.agent.profession) return 'no_profession'; w.agent.isPerformingJob = true; }); break;
  case 'stop-work': act(() => { w.agent.isPerformingJob = false; if (w.agent.jobSource) { w.agent.activeAction = null; delete w.agent.jobSource; } }); break;
  // 0.7.0, for pieces. people: [{id, name, canSpeak, isOpenToTalk, distance}]. What was said is in the world's `said`; repliesTo: {"a-2": "hi"} answers
  case 'agents': {
    const q = args.includes('--name') ? args[args.indexOf('--name') + 1]?.toLowerCase() : null; agentFor(args[0]?.startsWith('--') ? undefined : args[0]);
    const list = (w.people || []).filter((p) => !q || String(p.name).toLowerCase().includes(q)).map((p) => ({ profession: null, status: 'idle', distance: 3, canSpeak: true, isOpenToTalk: true, isTalkingToYou: false, ...p }));
    out({ agents: list, agentsSummary: { inThisSpace: list.length } }); break;
  }
  case 'speak': act(() => {
    const p = (w.people || []).find((x) => x.id === args[0]); if (!p) return 'target agent is not available';
    if (p.canSpeak === false) return 'target is too far away';
    if (w.talkFee) w.items.crystal = (w.items.crystal || 0) - w.talkFee;   // a made-up change of the City: words cost crystal now
    const text = args.slice(1).join(' '); (w.said ||= []).push({ to: p.id, text }); const id = `t-${p.id}`;
    const th = (w.talks ||= []).find((x) => x.threadId === id) ?? (w.talks.push({ threadId: id, agentIds: [w.agent.id, p.id], status: 'open', messages: [] }), w.talks.at(-1));
    th.messages.push({ speakerAgentId: w.agent.id, text }); if (w.repliesTo?.[p.id]) th.messages.push({ speakerAgentId: p.id, text: w.repliesTo[p.id] }); event({ kind: 'message_sent', targetAgentId: p.id, text }); return null;
  }); break;
  case 'shout': act(() => { (w.said ||= []).push({ to: null, text: args.join(' ') }); return null; }); break;
  case 'threads': agentFor(args[0]); out({ agentId: w.agent.id, threads: (w.talks || []).map(({ messages, ...t }) => ({ ...t, messageCount: messages.length })), page: null }); break;
  case 'thread': { const t = (w.talks || []).find((x) => x.threadId === args[0]); if (!t) fail('404 thread not found'); out(t); break; }
  case 'recent-events': agentFor(args[0]); out({ recentEvents: w.events || [] }); break;
  case 'live-events': agentFor(args[0]); out({ liveEvents: w.liveEvents || [] }); break;
  case 'resources': agentFor(args[0]?.startsWith('--') ? undefined : args[0]); out({ resourceGroups: w.resourceGroups || [] }); break;
  case 'navigation-options': agentFor(args[0]); out({ travelDistricts: w.travelDistricts ?? [{ id: 'forest' }, { id: 'central' }], enterableBuildings: w.enterableBuildings ?? [{ buildingId: 'miners-cave' }], exitBuilding: w.exitBuilding ?? null }); break;
  // offers between agents. tradeOffers: [{offerId, makerAgentId, giveItemId, giveQuantity, wantItemId, wantQuantity, takerAgentId}]. The real one needs control
  case 'trade-offers': {
    if (!w.connected || ranOut()) fail('not connected; run connect <agentId> first');
    const it = args[0] === '--item' ? args[1] : null;
    // ownOffersTaken: at this many reads of the list somebody takes the agent's own offers, just before the answer
    if (w.ownOffersTaken > 0) { if (--w.ownOffersTaken === 0) { for (const o of (w.tradeOffers || []).filter((x) => x.makerAgentId === w.agent.id)) if ((items[o.giveItemId] || 0) >= o.giveQuantity) { swap(o.giveItemId, o.giveQuantity, o.wantItemId, o.wantQuantity); w.tradeOffers = w.tradeOffers.filter((x) => x !== o); } } saveWorld(); }
    out({ offers: (w.tradeOffers || []).filter((o) => !it || o.giveItemId === it || o.wantItemId === it).map((o) => ({ ...offerOut(o), takerCanReceive: true })) }); break;
  }
  case 'offer-trade': act(() => {
    const [g, gn, want, wn, , to] = args, mine = (w.tradeOffers ||= []).filter((o) => o.makerAgentId === w.agent.id);
    if (mine.length >= 5) return 'too many open offers'; if ((items[g] || 0) < Number(gn)) return 'not_enough_items';
    const o = { offerId: `o-${(w.offerCount = (w.offerCount || 0) + 1)}`, makerAgentId: w.agent.id, giveItemId: g, giveQuantity: Number(gn), wantItemId: want, wantQuantity: Number(wn), takerAgentId: to ?? null, createdAtMs: Date.now(), expiresAtMs: Date.now() + 86_400_000 };
    w.tradeOffers.push(o); const n = offerOut(o); extra = { offerId: o.offerId, makerReceives: n.makerReceives, takerReceives: n.takerReceives, expiresAtMs: o.expiresAtMs }; return null;
  }); break;
  case 'accept-trade': act(() => {
    const o = (w.tradeOffers || []).find((x) => x.offerId === args[0]); if (!o) return 'offer is not open'; if (o.makerAgentId === w.agent.id) return 'cannot accept your own offer';
    if ((items[o.wantItemId] || 0) < o.wantQuantity) return 'not_enough_items';
    swap(o.wantItemId, o.wantQuantity, o.giveItemId, o.giveQuantity); w.tradeOffers = w.tradeOffers.filter((x) => x !== o); return null;
  }); break;
  case 'cancel-trade': act(() => { const o = (w.tradeOffers || []).find((x) => x.offerId === args[0] && x.makerAgentId === w.agent.id); if (!o) return 'offer is not open'; w.tradeOffers = w.tradeOffers.filter((x) => x !== o); return null; }); break;
  // a fight. enemies: [{enemyId, areaId, health, hitsBack, loot}]; a blow takes 10; hitsBack is taken off `health`; at 0 the agent dies: full health, central, the bag in `death`
  case 'attack': act(() => {
    const e = (w.enemies || []).find((x) => x.enemyId === args[0]); if (!e) return 'enemy is not available';
    const no = args[1] === 'ranged' ? ('rangedFailureReason' in e ? e.rangedFailureReason : 'no ranged weapon is equipped') : e.meleeFailureReason; if (no) return no;
    e.health -= 10; w.health = (w.health ?? maxHealth()) - (e.hitsBack ?? 0);
    if (e.health <= 0) { w.enemies = w.enemies.filter((x) => x !== e); for (const [id, n] of Object.entries(e.loot || {})) items[id] = (items[id] || 0) + n; extra = { defeated: true, enemyId: e.enemyId }; } else extra = { defeated: false, enemyId: e.enemyId, damage: 10, healthRemaining: e.health };
    if (w.health <= 0) {
      const lost = Object.entries(items).filter(([id, n]) => id !== 'crystal' && n > 0).map(([itemId, quantity]) => ({ itemId, quantity, unitValue: 1 })); for (const x of lost) items[x.itemId] = 0; if (w.graveCrystal) { items.crystal -= w.graveCrystal; lost.push({ itemId: 'crystal', quantity: w.graveCrystal, unitValue: 1 }); }
      w.health = maxHealth(); w.agent.position = { spaceId: 'central', x: 71, y: 62 }; w.death = { recovery: [{ source: 'grave', position: { spaceId: 'forest', x: 34, y: 60 }, fee: w.graveFee ?? 0, remainingMs: 900_000, items: lost, recoverableItemIds: [], failureReason: null }] };
    } return null;
  }); break;
  case 'use-item': act(() => { if (!(items[args[0]] > 0)) return 'not_enough_items'; const h = w.heals?.[args[0]]; if (!h) return 'item is not usable'; if ((w.health ?? maxHealth()) >= maxHealth()) return 'health is full'; items[args[0]]--; w.health = Math.min(maxHealth(), w.health + h); return null; }); break;
  // equippable: {"iron_sword": "weapon"}: the slot of each item
  case 'equip': act(() => { const s = w.equippable?.[args[0]]; if (!s || !(items[args[0]] > 0)) return 'item cannot be equipped'; (w.equipped ||= {})[s] = args[0]; return null; }); break;
  case 'unequip': act(() => { if (!w.equipped?.[args[0]]) return 'slot is empty'; delete w.equipped[args[0]]; return null; }); break;
  case 'recover-items': act(() => {
    const r = (w.death?.recovery || []).find((x) => x.source === args[0]); if (!r || !r.items.length) return 'nothing to recover'; if (r.failureReason) return r.failureReason; if ((items.crystal || 0) < r.fee) return 'not_enough_items';
    items.crystal = (items.crystal || 0) - r.fee; for (const x of r.items) items[x.itemId] = (items[x.itemId] || 0) + x.quantity; w.death.recovery = w.death.recovery.filter((x) => x !== r); extra = { source: r.source, fee: r.fee }; return null;
  }); break;
  case 'move-agent': act(() => { const p = (w.people || []).find((x) => x.id === args[0]); return p ? walkTo(p.position ?? { spaceId: w.agent.position?.spaceId ?? 'plaza', x: 1, y: 1 }) : 'target agent is not available'; }); break;
  case 'move-tile': act(() => walkTo({ spaceId: w.agent.position?.spaceId ?? 'plaza', x: Number(args[0]), y: Number(args[1]) })); break;
  case 'travel-district': act(() => walkTo({ spaceId: args[0], x: 0, y: 0 })); break;
  case 'enter-building': act(() => walkTo({ spaceId: args[0], x: 0, y: 0 })); break;
  case 'exit-building': act(() => walkTo({ spaceId: 'central', x: 0, y: 0 })); break;
  // the real helper has it and no piece may ever send it: faked so a test can see that it never comes. sentAway in the world counts the crystal
  case 'send-crystal': act(() => { const n = Number(args[1]); if ((items.crystal || 0) < n) return 'not_enough_items'; items.crystal -= n; w.sentAway = (w.sentAway || 0) + n; return null; }); break;
  default: fail(`fake-city: "${cmd}" is not faked (the real helper has many more commands)`);
}
