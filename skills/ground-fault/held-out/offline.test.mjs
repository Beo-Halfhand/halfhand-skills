// Held-out tests: the offline guarantee, checked from outside the checker.
// covers: GF-14@96ca31
// Fifteenth review: GF-14 (96ca31) adds "in a folder given with --contract, the .compact files in it", so there are runs with
// --contract too. The folder also holds files that must not be opened, and folders that must not be entered.
//
// 1. It runs with an empty environment and gives the same answer.
// 2. Run from an empty working directory, it leaves that directory (and the design's folder) empty
//    apart from the files given.
// 3. Under a preload (--import) that records every fs open/write, network, DNS, fetch, child-process
//    and worker call, it reads only the files given, writes none, and calls none of the others.
import { readdirSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmp, run, base, ok, finish, GF } from './_lib.mjs';

const design = base({ ledger_fields: { riceTotal: 'total' }, ids: 'per_contract' });
const shieldDoc = { tool: 'midnight-shield', disclosures: [{ file: 'r.compact', circuit: 'deposit', loc: { line: 4, column: 1 },
  via: 'ledger write', target: 'lastSack', sources: ['param:sacks'], protection: 'raw', snippet: '', findings: [] }] };
const cardDoc = ['# SPEC — Offline card', '', '## Public ledger fields', '', '| Field | Type | Written by | Why public |', '|---|---|---|---|',
  '| `tally` | `Counter` | `store` | needed |', '', '## Circuits', '', '| Circuit | Caller | Args | Effect | Asserts |', '|---|---|---|---|---|',
  '| `store` | anyone | `n: Uint<16>` | adds | — |', '', '## Accepted leaks', '', '- None.', ''].join('\n');

const work = tmp();                       // the design files live here
const dPath = join(work, 'design.json'); writeFileSync(dPath, JSON.stringify(design));
const sPath = join(work, 'shield.json'); writeFileSync(sPath, JSON.stringify(shieldDoc));
const cPath = join(work, 'SPEC.md'); writeFileSync(cPath, cardDoc);
const given = new Set([dPath, sPath, cPath]);
// the contract folder: two .compact files to read, and beside them what is not to be read
const code = join(tmp(), 'contracts');
const RICE = 'pragma language_version >= 0.28;\nimport CompactStandardLibrary;\nexport ledger c: Bytes<32>;\n';
const codeFiles = ['r.compact', 'more/s.compact'], leftAlone = ['notes.txt', 'r.compact.bak', 'keys.json', 'node_modules/dep/d.compact', '.hidden/h.compact', 'more/node_modules/e.compact'];
for (const p of [...codeFiles, ...leftAlone]) { mkdirSync(dirname(join(code, p)), { recursive: true }); writeFileSync(join(code, p), RICE); }
for (const p of ['', ...codeFiles, 'more']) given.add(join(code, p));

const invocations = [
  ['text', dPath, []],
  ['json', dPath, ['--format', 'json']],
  ['spec', dPath, ['--format', 'spec']],
  ['shield', dPath, ['--shield', sPath, '--format', 'json']],
  ['shield and contract folder', dPath, ['--shield', sPath, '--contract', code, '--format', 'json']],
  ['shield and contract file', dPath, ['--shield', sPath, '--contract', join(code, 'r.compact')]],
  ['card', cPath, ['--format', 'json']],
  ['bad input', join(work, 'missing.json'), []],
];

// ---- 1. empty environment: same stdout and exit code as with the normal environment
for (const [label, p, a] of invocations.slice(0, -1)) {
  const normal = run(p, a);
  const empty = run(p, a, { env: {} });
  ok(empty.code === normal.code && empty.stdout === normal.stdout, `GF-14 empty environment gives the same result (${label})`,
    { normal: normal.code, empty: empty.code, stderr: empty.stderr.slice(0, 300) });
}

// ---- 2. empty working directory stays empty; the design folder gains nothing
{
  const cwd = tmp();
  for (const [, p, a] of invocations) run(p, a, { cwd, env: {} });
  ok(readdirSync(cwd).length === 0, 'GF-14 working directory still empty after every kind of run', readdirSync(cwd));
  ok(readdirSync(code, { recursive: true }).filter(p => !/^(more|node_modules|node_modules\/dep|\.hidden|more\/node_modules)$/.test(p)).sort().join() === [...codeFiles, ...leftAlone].sort().join(), 'GF-14 the contract folder holds what it held', readdirSync(code, { recursive: true }));
  ok(readdirSync(work).sort().join(',') === 'SPEC.md,design.json,shield.json', 'GF-14 design folder holds only the given files', readdirSync(work));
}

// ---- 3. a preload that records what the process touches
const hookDir = tmp();
const logPath = join(hookDir, 'log.jsonl');
const hook = `
import fs from 'node:fs'; import fsp from 'node:fs/promises'; import net from 'node:net'; import tls from 'node:tls';
import http from 'node:http'; import https from 'node:https'; import dns from 'node:dns'; import cp from 'node:child_process';
import wt from 'node:worker_threads'; import dgram from 'node:dgram'; import { syncBuiltinESMExports } from 'node:module';
const LOG = ${JSON.stringify(logPath)};
const logFd = fs.openSync(LOG, 'a'); const writeSync = fs.writeSync;
let busy = false;
const log = (kind, what) => { if (busy) return; busy = true; try { writeSync(logFd, JSON.stringify({ kind, what: String(what) }) + '\\n'); } catch {} busy = false; };
const wrap = (obj, name, kind, pick = a => a[0]) => { const orig = obj[name]; if (typeof orig !== 'function') return;
  obj[name] = function (...a) { log(kind + ':' + name, pick(a)); return orig.apply(this, a); }; };
const writeish = f => typeof f === 'string' && /[wa+]/.test(f) || typeof f === 'number' && (f & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND));
for (const n of ['readFileSync', 'readFile', 'createReadStream', 'readdirSync', 'readdir', 'opendirSync']) wrap(fs, n, 'read');
for (const n of ['readFile', 'readdir', 'opendir']) wrap(fsp, n, 'read');
for (const n of ['writeFileSync', 'writeFile', 'appendFileSync', 'appendFile', 'createWriteStream', 'mkdirSync', 'mkdir', 'mkdtempSync', 'mkdtemp',
  'renameSync', 'rename', 'unlinkSync', 'unlink', 'rmSync', 'rm', 'copyFileSync', 'copyFile', 'symlinkSync', 'truncateSync', 'cpSync']) wrap(fs, n, 'write');
for (const n of ['writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'rename', 'unlink', 'rm', 'copyFile', 'cp', 'truncate']) wrap(fsp, n, 'write');
for (const [obj, n] of [[fs, 'openSync'], [fs, 'open'], [fsp, 'open']]) { const orig = obj[n];
  obj[n] = function (p, f, ...r) { log(writeish(f) ? 'write:' + n : 'read:' + n, p); return orig.call(this, p, f, ...r); }; }
for (const n of ['connect', 'createConnection', 'createServer']) wrap(net, n, 'net');
const sc = net.Socket.prototype.connect; net.Socket.prototype.connect = function (...a) { log('net:Socket.connect', JSON.stringify(a[0])); return sc.apply(this, a); };
wrap(tls, 'connect', 'net'); for (const m of [http, https]) { wrap(m, 'request', 'net'); wrap(m, 'get', 'net'); wrap(m, 'createServer', 'net'); }
for (const n of ['lookup', 'resolve', 'resolve4', 'resolve6']) wrap(dns, n, 'net');
wrap(dgram, 'createSocket', 'net');
if (typeof globalThis.fetch === 'function') { const f = globalThis.fetch; globalThis.fetch = (...a) => { log('net:fetch', a[0]); return f(...a); }; }
if (typeof globalThis.WebSocket === 'function') { const W = globalThis.WebSocket; globalThis.WebSocket = function (...a) { log('net:WebSocket', a[0]); return new W(...a); }; }
for (const n of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) wrap(cp, n, 'proc');
const W = wt.Worker; wt.Worker = class extends W { constructor(...a) { log('proc:Worker', a[0]); super(...a); } };
syncBuiltinESMExports();
`;
const hookPath = join(hookDir, 'record.mjs');
writeFileSync(hookPath, hook);

// the recorder itself must notice a write, a read, a child process and a (local, refused) connection
{
  writeFileSync(logPath, '');
  const canary = join(hookDir, 'canary.mjs');
  writeFileSync(canary, `import { writeFileSync, readFileSync } from 'node:fs'; import { spawnSync } from 'node:child_process'; import net from 'node:net';
writeFileSync(${JSON.stringify(join(hookDir, 'canary-out.txt'))}, 'x'); readFileSync(${JSON.stringify(join(hookDir, 'canary-out.txt'))});
spawnSync(process.execPath, ['-e', '0']); const s = net.connect(1, '127.0.0.1'); s.on('error', () => {});`);
  spawnSync(process.execPath, ['--import', pathToFileURL(hookPath).href, canary], { env: {}, encoding: 'utf8' });
  const kinds = readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).kind);
  ok(['write:', 'read:', 'proc:', 'net:'].every(k => kinds.some(x => x.startsWith(k))), 'GF-14 (setup) the recorder catches writes, reads, processes and connections', kinds);
}

for (const [label, p, a] of invocations) {
  writeFileSync(logPath, '');
  const cwd = tmp();
  const r = run(p, a, { cwd, env: {}, nodeArgs: ['--import', pathToFileURL(hookPath).href] });
  const events = existsSync(logPath) ? readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const expectCode = label === 'bad input' ? 2 : 1;
  ok(r.code === expectCode, `GF-14 (setup) ${label} runs under the recording preload, exit ${expectCode}`, { code: r.code, stderr: r.stderr.slice(0, 400) });
  const net = events.filter(e => e.kind.startsWith('net:'));
  const proc = events.filter(e => e.kind.startsWith('proc:'));
  const writes = events.filter(e => e.kind.startsWith('write:'));
  const reads = events.filter(e => e.kind.startsWith('read:')).map(e => e.what)
    .filter(w => !given.has(w) && w !== join(work, 'missing.json'))
    // Node's ESM loader reads the checker's own modules through fs; that is loading code, not input.
    .filter(w => !(w.startsWith(pathToFileURL(dirname(GF)).href + '/') && w.endsWith('.mjs')));
  ok(net.length === 0, `GF-14 ${label}: no connection, DNS lookup or fetch`, net);
  ok(proc.length === 0, `GF-14 ${label}: no child process or worker`, proc);
  ok(writes.length === 0, `GF-14 ${label}: no file written, created, moved or removed`, writes);
  ok(reads.length === 0, `GF-14 ${label}: reads only the files it is given`, reads);
  if (label === 'shield and contract folder') ok(codeFiles.every(f => events.some(e => e.kind.startsWith('read:') && e.what === join(code, f))), 'GF-14 (setup) the recorder sees both .compact files being read', events);
}

finish('offline');
