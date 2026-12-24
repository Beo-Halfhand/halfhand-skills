#!/usr/bin/env node
// fleet-dashboard: one page that shows every agent you run. No dependencies, Node 20+.
//
//   node deck.mjs --demo                    a made-up fleet in a temp folder; nothing to set up (Ctrl-C ends it).
//                                           --agents 1 to --agents 10 shows it with that many
//   node deck.mjs --config fleet.json       your agents: the web page and the sampler in one process
//   node deck.mjs --config fleet.json --check   check the config and read each agent once; writes nothing
//   node deck.mjs --config fleet.json --once    one sampling round into the history, then exit
// Options: --port N (overrides the config), --no-sampler (page only; run the sampler elsewhere with --once)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADAPTERS, sampleOne } from './adapters/index.mjs';
import { loadConfig } from './lib/config.mjs';
import { makeReader } from './lib/history.mjs';
import { round, startSampler } from './lib/sampler.mjs';
import { createServer } from './lib/server.mjs';
import { buildDemo, keepLogsMoving, DEMO_AGENTS, DEMO_MOST } from './lib/demo.mjs';
import { activeAgents } from './lib/fleet.mjs';
import { retiredOf, jobsFileReport } from './lib/jobs.mjs';
import { logFacts } from './lib/logs.mjs';
import { routeFor, routesFileReport } from './lib/route.mjs';
import { board } from './lib/tabs.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;

function args(argv) {
  const o = { demo: false, config: null, check: false, once: false, sampler: true, port: null, agents: null, keep: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--demo') o.demo = true;
    else if (a === '--config') o.config = argv[++i];
    else if (a === '--check') o.check = true;
    else if (a === '--once') o.once = true;
    else if (a === '--no-sampler') o.sampler = false;
    else if (a === '--keep') o.keep = true;
    else if (a === '--port') o.port = Number(argv[++i]);
    else if (a === '--agents') o.agents = Number(argv[++i]);
    else if (a === '-h' || a === '--help') o.help = true;
    else { console.error(`unknown option ${a} (try --help)`); process.exit(2); }
  }
  return o;
}

function usage() {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 9).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
}

async function main() {
  const o = args(process.argv.slice(2));
  if (o.help || (!o.demo && !o.config)) { usage(); process.exit(o.help ? 0 : 2); }
  if (o.port !== null && !(Number.isInteger(o.port) && o.port >= 1024 && o.port <= 65535)) { console.error('--port must be 1024 to 65535'); process.exit(2); }

  if (o.agents !== null && (!o.demo || !(Number.isInteger(o.agents) && o.agents >= 1 && o.agents <= DEMO_MOST))) { console.error(`--agents goes with --demo and is a number from 1 to ${DEMO_MOST}`); process.exit(2); }

  let config, stopLogs = () => {}, demoDir = null;
  if (o.demo) {
    demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-dashboard-demo-'));
    const n = o.agents ?? DEMO_AGENTS;
    process.stdout.write(`building a made-up fleet (${n} agent${n === 1 ? '' : 's'}, 26 h of history)… `);
    ({ config } = await buildDemo(demoDir, { port: o.port ?? 7700, agents: n }));
    console.log('done');
    stopLogs = keepLogsMoving(config);
  } else {
    const file = path.resolve(o.config);
    const r = loadConfig(file, ADAPTERS);
    if (r.errors.length) { console.error(`${path.basename(file)} has ${r.errors.length} problem(s):\n- ${r.errors.join('\n- ')}`); process.exit(2); }
    config = r.config;
    if (o.port !== null) config.port = o.port;
  }

  if (o.check) {
    console.log(`config ok: ${config.agents.length} agent(s), data in ${config.dataDir}`);
    let bad = 0;
    const jr = jobsFileReport(config.jobsFile);
    if (jr) {
      console.log(`  jobs file ${path.basename(config.jobsFile)}: ${Object.keys(jr.jobs).length} job(s)${jr.errors.length ? ` · PROBLEMS: ${jr.errors.join('; ')}` : ''}`);
      if (jr.errors.length) bad++;
      for (const k of Object.keys(jr.jobs)) if (!config.agents.some((a) => a.key === k)) console.log(`    note: "${k}" in the jobs file is not an agent in the config`);
    }
    const rr = routesFileReport(config.routesFile);
    if (rr) {
      console.log(`  routes file ${path.basename(config.routesFile)}: ${Object.keys(rr.routes).length} route(s)${rr.errors.length ? ` · PROBLEMS: ${rr.errors.join('; ')}` : ''}`);
      if (rr.errors.length) bad++;
      for (const k of Object.keys(rr.routes)) if (!config.agents.some((a) => a.key === k)) console.log(`    note: "${k}" in the routes file is not an agent in the config`);
    }
    if (config.tabs) {
      const b = await board(config.tabs); if (b.error) bad++;
      console.log(b.error ? `  ✗ Tab Board: ${b.error}` : `  ✓ Tab Board: ${b.tabs.length} tab(s)${b.note ? ` (${b.note})` : ''}`);
    }
    for (const a of config.agents) {
      const r = retiredOf(a);
      if (r) { console.log(`  – ${a.key} (${a.adapter}): retired${r.note ? ` (${r.note})` : ''}, not read`); continue; }
      const s = await sampleOne(a, { now: Date.now() });
      if (s.err) { bad++; console.log(`  ✗ ${a.key} (${a.adapter}): ${s.err}`); continue; }
      const xp = Object.keys(s.xp ?? {}).length, where = s.act?.name ?? s.act?.space;
      const job = jr?.jobs[a.key] ?? a.job, from = jr?.jobs[a.key] ? ' (from the jobs file)' : '';
      console.log(`  ✓ ${a.key} (${a.adapter}): ${xp} skill(s)${s.act?.label ? `, doing "${s.act.label}"` : ''}${where ? `, at ${where}` : ''}${a.log ? (fs.existsSync(a.log) ? ', log found' : ', LOG NOT FOUND') : ''}${job ? `, job "${job.title}"${from}` : ''}${a.lastDid.length ? `, ${a.lastDid.length} lastDid rule(s)` : ''}`);
      const missing = [...new Set((routeFor(a, config.routesFile) ?? []).map((x) => x.skill))].filter((k) => !(k in (s.xp ?? {})));
      if (missing.length) console.log(`    ! route: no skill ${missing.map((k) => `"${k}"`).join(', ')} in this reading yet (skills: ${Object.keys(s.xp ?? {}).join(', ') || 'none'})`);
      else if ((routeFor(a, config.routesFile) ?? []).length) console.log(`    ✓ route: ${routeFor(a, config.routesFile).length} stop(s)`);
      if (a.commands) { const there = fs.existsSync(a.commands.dir); if (!there) bad++; console.log(`    ${there ? '✓' : '✗'} ${a.commands.buttons.length} button(s): ${a.commands.buttons.map((b) => b.label).join(', ')}${there ? '' : ' · the request folder does not exist (make it, or start the agent once)'}`); }
      if (s.xp && !a.xpGuard && !config.xpGuard && !ADAPTERS[a.adapter].sharedLevels) console.log(`    note: no "xpGuard", so a false jump in these totals would count as work (references/config.md: False XP jumps)`);
      // a number naming a skill or counter this reading doesn't have would say "not read yet" forever
      const n = job?.number, counters = { ...(s.c ?? {}), ...(logFacts(a).counters ?? {}) };
      if (n?.xp !== undefined && !(n.xp in (s.xp ?? {}))) console.log(`    ! job number: no skill "${n.xp}" in this reading (skills: ${Object.keys(s.xp ?? {}).join(', ') || 'none'})`);
      if (n?.counter !== undefined && !(n.counter in counters)) console.log(`    ! job number: no counter "${n.counter}" in this reading or the log (counters: ${Object.keys(counters).join(', ') || 'none'})`);
    }
    process.exit(bad ? 1 : 0);
  }

  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const logFile = path.join(config.dataDir, 'deck.log');
  const log = (m) => { const line = `[${new Date().toISOString()}] ${m}`; try { fs.appendFileSync(logFile, line + '\n', { mode: 0o600 }); } catch { /* read-only */ } if (process.stdout.isTTY) console.log(line); };

  if (o.once) { await round(config, { log }); console.log('one reading of every agent added to the history'); process.exit(0); }

  if (config.asksDir) fs.mkdirSync(config.asksDir, { recursive: true, mode: 0o700 });   // agents write here; make it before they try
  const records = makeReader(config.dataDir);
  const server = createServer({ config, records, version: VERSION, log });
  let sampler = null;
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `port ${config.port} is in use: pick another with --port or "port" in the config` : `server: ${e.message}`);
    process.exit(1);
  });
  server.listen(config.port, '127.0.0.1', () => {
    log(`fleet-dashboard v${VERSION} on http://127.0.0.1:${config.port} · ${activeAgents(config).length} agent(s)${config.agents.length > activeAgents(config).length ? ` + ${config.agents.length - activeAgents(config).length} retired` : ''} · sampler ${o.sampler ? `every ${config.sampleMinutes} min` : 'off'}${o.demo ? ' · DEMO (made-up data)' : ''}`);
    if (!process.stdout.isTTY) { console.log(`open http://localhost:${config.port} (phone layout: /m) · check: curl -s http://localhost:${config.port}/api/health`); return; }
    console.log(`\n  open  http://localhost:${config.port}        phone layout  http://localhost:${config.port}/m`);
    if (o.demo) console.log(`  demo files: ${o.keep ? demoDir : 'a temporary folder, removed when you press Ctrl-C (--keep keeps it)'}\n`);
  });
  if (o.sampler) sampler = startSampler(config, { log });

  const stop = () => {
    sampler?.stop(); stopLogs(); server.close();
    if (demoDir && !o.keep) fs.rmSync(demoDir, { recursive: true, force: true });
    process.exit(0);
  };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}

// Run only when started directly. Node resolves symlinks for the module (/tmp on macOS, a linked folder) but not
// in argv[1], so compare real paths, or a linked path would silently do nothing.
const startedDirectly = () => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && startedDirectly()) main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
