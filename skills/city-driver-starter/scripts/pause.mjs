#!/usr/bin/env node
// pause.mjs: take the agent from the driver for a while, safely.
//   node pause.mjs <driver folder> <minutes> [--by <name>] [--runner <name>]   write PAUSE, wait until the driver says RELEASED
//   node pause.mjs <driver folder> off [--runner <name>]                       remove PAUSE; the driver takes the agent back
// Each program has its own pair of files: the base driver PAUSE / RELEASED, a runner on top of it (such as the chase)
// PAUSE-chase / RELEASED-chase. Pausing one never pauses or resumes another; name the one you mean with --runner.
// A PAUSE always gets an end time here, so a crashed script can't strand the agent: when it passes,
// the driver resumes on its own. Exit 0 released (or removed), 1 the driver didn't answer in time, 2 usage,
// 3 the driver answered but could NOT hand back control (don't connect: you would fight it).
import fs from 'node:fs';
import path from 'node:path';

import { pauseNames, parseCliNumber, renameRetry } from './driver.mjs';

const argv = process.argv.slice(2);
let runner = '';
const ri = argv.indexOf('--runner');
if (ri >= 0) { runner = argv[ri + 1] ?? ''; if (!runner) { console.error('--runner needs a name, for example --runner chase'); process.exit(2); } argv.splice(ri, 2); }
let force = false; { const fi = argv.indexOf('--force'); if (fi >= 0) { force = true; argv.splice(fi, 1); } }
const [dir, what, ...rest] = argv;
const usage = () => { console.error('usage: node pause.mjs <driver folder> <minutes> [--by <name>] [--runner <name>] [--force] | node pause.mjs <driver folder> off [--by <name>] [--runner <name>] [--force]'); process.exit(2); };
if (!dir || !what || !fs.existsSync(dir)) usage();
let names; try { names = pauseNames(runner); } catch (e) { console.error(e.message); process.exit(2); }
const P = path.join(dir, names.pause), R = path.join(dir, names.released);
const label = runner ? `PAUSE-${runner}` : 'PAUSE', who = runner ? `The ${runner} program` : 'The driver';
// whose pause is it? A second person's pause.mjs must not cancel or shorten the first one's; --force says "I mean it"
const owner = () => { try { const t = fs.readFileSync(P, 'utf8'); if (!t.trim()) return 'owner'; const j = JSON.parse(t); return typeof j?.by === 'string' && j.by ? j.by : (j && typeof j === 'object' && !Array.isArray(j) ? 'owner' : 'unknown'); } catch (e) { return e.code === 'ENOENT' ? null : 'unknown'; } };
if (what === 'off') {
  const o = owner();
  if (o === null) { console.log(`there was no ${label}; nothing to do`); process.exit(0); }
  const me = rest[0] === '--by' && rest[1] ? rest[1] : 'owner';
  if (o !== me && !force) { console.error(`${label} belongs to "${o}", not "${me}"${rest[0] === '--by' ? '' : ' (the name used when you give no --by)'}. Ask them, or say it is you with --by ${o}, or take it off anyway with --force.`); process.exit(2); }
  fs.rmSync(P, { force: true }); console.log(`${label} removed; ${who.toLowerCase()} connects again within a few seconds. If you are still connected to the agent yourself, disconnect now.`); process.exit(0);
}
let mins;
try { mins = parseCliNumber('minutes', what, { min: 0, max: 24 * 60, exclusiveMin: true }); } catch (e) { console.error(e.message); usage(); }
if (rest.length && (rest[0] !== '--by' || !rest[1] || rest.length > 2)) usage();
const by = rest[1] || 'owner';
// every usage error is found BEFORE anything is written or removed: a typo must never lift or replace a live pause
let waitMs; try { waitMs = parseCliNumber('PAUSE_WAIT_SECONDS', process.env.PAUSE_WAIT_SECONDS ?? '120', { min: 0, max: 3600 }) * 1000; } catch (e) { console.error(e.message); process.exit(2); }
{ const o = owner(); let live = false; try { const j = JSON.parse(fs.readFileSync(P, 'utf8')); live = !(j?.until && Date.now() > Date.parse(j.until)); } catch { live = o !== null; }
  if (o !== null && live && o !== by && !force) { console.error(`${label} is already in place and belongs to "${o}". Not overwriting it (it could shorten or take over their pause). Use --by ${o} to extend it as them, or --force.`); process.exit(2); } }
const at = new Date().toISOString(), until = new Date(Date.now() + mins * 60_000).toISOString(), clock = new Date(until).toTimeString().slice(0, 5);
fs.writeFileSync(P + '.tmp', JSON.stringify({ by, at, until }) + '\n'); renameRetry(P + '.tmp', P);   // written whole, then moved into place: nobody reads half a PAUSE
console.log(`${label} written (by ${by}, until ${until}); waiting for ${who.toLowerCase()} to let go…`);
const start = Date.now();
let sawFailed = false;
while (Date.now() - start < waitMs) {
  try {
    const r = JSON.parse(fs.readFileSync(R, 'utf8'));
    if (r.for === at) {
      if (r.dryRun) { console.log(`RELEASED: the driver is in a dry run and holds no control. The agent is yours until ${until}.`); process.exit(0); }
      if (r.released !== true) { sawFailed = true; }   // its disconnect failed; it keeps retrying, so keep waiting for released:true
      else {
      console.log(`RELEASED: ${r.stoppedWork ? 'work stopped, ' : ''}control handed back. The agent is yours until ${clock} on this computer's clock (${until}); at that time the driver takes it back, even mid-play. A plan with blocks keeps its clock: the driver may come back in another block.`);
      process.exit(0);
      }
    }
  } catch {}
  await new Promise((ok) => setTimeout(ok, 1000));
}
if (sawFailed) { console.error(`the program paused but could NOT hand back control (its disconnect failed and kept failing). Don't connect yet; see its log.jsonl. PAUSE stays until ${until}.`); process.exit(3); }
console.error(`no ${names.released} from ${who.toLowerCase()} after ${waitMs / 1000} s. Is it running?${runner ? '' : ' (A program built on the driver, such as the chase, reads its own file: did you mean --runner <name>?)'} ${label} stays until ${until}; remove it with: node pause.mjs ${dir} off${runner ? ` --runner ${runner}` : ''}${by === 'owner' ? '' : ` --by ${by}`}`);
process.exit(1);
