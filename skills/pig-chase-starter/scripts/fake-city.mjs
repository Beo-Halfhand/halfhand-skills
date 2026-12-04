#!/usr/bin/env node
// fake-city.mjs: a stand-in for the City's direct-control helper (mcity-control.mjs), for tests. It
// understands connect, disconnect, context and move-tile, prints JSON like the real one, and keeps the
// agent's place in the same world file the fake race feed reads. Use it with MCITY_HELPER=<this file>.
import fs from 'node:fs';
import { load, save, lock, unlock, FILE } from './fake-world.mjs';

const [cmd, ...args] = process.argv.slice(2);
const out = (o) => console.log(JSON.stringify(o));
const fail = (msg) => { save(w); process.stderr.write(msg + '\n'); process.exit(1); };   // like the real helper: errors go to stderr, exit 1
lock(); process.on('exit', unlock);   // the whole command is one read and one write of the world
const w = load();
const note = (c) => { w.calls.push(c); };
note([cmd, ...args].join(' '));
if (cmd === 'connect') { w.connects = (w.connects || 0) + 1; if (w.refuseConnect || (w.refuseConnectAfter != null && w.connects > w.refuseConnectAfter)) { fail('control refused: another controller has this agent'); } if (w.connectFailAfter != null && w.connects > w.connectFailAfter) { fail('the City answered HTTP 503'); } w.me.connected = true; save(w); if (w.connectJunk || (w.connectJunkAfter != null && w.connects > w.connectJunkAfter)) { process.stdout.write('this is not json\n'); process.exit(0); } out({ connected: true }); }
else if (cmd === 'disconnect') { if (w.disconnectSilent) { w.me.connected = false; save(w); out({ disconnected: true }); process.exit(0); } if (w.failDisconnect) { save(w); fail('Error: disconnect refused'); } if (w.disconnectNoSession) { w.me.connected = false; save(w); out({ disconnected: true, released: false }); } else if (w.disconnectNotReleased) { save(w); out({ released: false }); } else { w.me.connected = false; save(w); out({ disconnected: true, released: true }); } }
else if (cmd === 'context') {
  w.contexts = (w.contexts || 0) + 1;
  if (w.ctxNull) { save(w); process.stdout.write('null\n'); process.exit(0); }
  if (w.ctxErrorText) { save(w); fail(w.ctxErrorText); }
  if (w.ctxControlLostAfter != null && w.contexts > w.ctxControlLostAfter) { save(w); fail('control_lost: another controller took this agent'); }
  if (w.ctxLeaseLostAt != null && w.contexts === w.ctxLeaseLostAt) { w.me.connected = false; save(w); fail('direct-control lease expired; run connect again'); }
  out({ agent: { id: w.me.id, isPerformingJob: false, activeAction: w.me.target ? { kind: 'move-tile' } : null, activeModule: null, ...(w.ctxNoPosition ? {} : { position: { spaceId: w.ctxSpace ?? w.me.space } }) } });
} else if (cmd === 'move-tile') {
  if (w.loseControlOn === 'move-tile') { save(w); fail('control_lost: another controller took this agent'); }
  if (w.expireOn === 'move-tile') { w.expireOn = null; w.me.connected = false; save(w); fail('direct-control lease expired; run connect again'); }
  if (!w.me.connected) { fail('not connected'); }
  const [x, y] = [Number(args[0]), Number(args[1])];
  if (!Number.isFinite(x) || !Number.isFinite(y)) { fail('move-tile needs x and y'); }
  w.me.target = { x, y }; save(w); unlock();
  // moveAnswerMs: like the real helper, answer only after a while (it waits for the walk's outcome)
  if (w.moveAnswerMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(10_000, w.moveAnswerMs));
  out({ submitted: true, outcome: { status: 'pending' } });
} else { fail(`fake helper does not know "${cmd}"`); }
if (!['connect', 'disconnect', 'move-tile'].includes(cmd)) save(w);
