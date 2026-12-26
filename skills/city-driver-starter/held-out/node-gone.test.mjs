// Held-out tests: the Node that runs the driver is removed while it runs, as an upgrade does (0.7.0, DRV-55).
//
// Written from README DRV-55, with DRV-03, DRV-04 and DRV-47 where they meet. No script source was read. The driver is
// started with a copy of this computer's Node in a folder of its own (`v1/bin/node`), and the test deletes that folder.
// A second copy (`v2/bin/node`) is the new version. The City helper the driver gets writes down which Node runs it, then
// passes the call on to wrap-helper.mjs. "None there" needs a computer without a Node in the usual places: on macOS the
// driver runs in a sandbox that hides every other `bin/node` from it; elsewhere that test passes at once. Windows lets
// nobody delete a program that runs, so there all of them pass at once.
// covers: DRV-55@6812a9
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { env as libEnv, assert, waitFor, sleep, logOf, readJsonl, readReleased, writePause, WRAP } from './lib.mjs';
import { show, short, type, since, sentIn, gathers, end, LOOP } from './request-helpers.mjs';
import { folder } from './spend-helpers.mjs';
import { panel, FAST, put, saw, reached } from './piece-helpers.mjs';

export const tests = [];
const MAC = process.platform === 'darwin';
const t = (name, fn) => tests.push({ ids: ['DRV-55'], name, fn: process.platform === 'win32' ? async () => {} : fn });

const REAL_NODE = fs.realpathSync(process.execPath);
const LIBS = path.join(path.dirname(REAL_NODE), '..', 'lib'); // a Node that was built with a library next to it finds it here
// A Node of its own at root/<name>/bin/node. Removing root/<name> takes it away, as `brew upgrade` does.
function nodeAt(root, name) {
  const bin = path.join(root, name, 'bin'); fs.mkdirSync(bin, { recursive: true }); fs.copyFileSync(REAL_NODE, path.join(bin, 'node')); fs.chmodSync(path.join(bin, 'node'), 0o755);
  if (fs.existsSync(LIBS)) fs.symlinkSync(fs.realpathSync(LIBS), path.join(root, name, 'lib')); return path.join(bin, 'node');
}
const remove = (root, name) => fs.rmSync(path.join(root, name), { recursive: true, force: true });
const script = (f, body) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`); fs.chmodSync(f, 0o755); };

const newRoot = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-node-')));
// A driver started with `node` (a path), called `name` (argv[0], as a shell hands it over), with this PATH. `hidden`: no Node outside `root` can be seen.
function run55(dir, root, node, { name = node, PATH = '/usr/bin:/bin', hidden = false, env = {} } = {}) {
  const helper = path.join(root, 'who-helper.mjs'); const keep = nodeAt(root, 'keep'); // what the test itself needs never goes away
  fs.writeFileSync(helper, `import fs from 'node:fs'; import { spawnSync } from 'node:child_process';
const args = process.argv.slice(2); fs.appendFileSync(${show(path.join(root, 'who.jsonl'))}, JSON.stringify({ t: Date.now(), by: process.execPath, cmd: args[0] }) + '\\n');
const r = spawnSync(${show(keep)}, [${show(WRAP)}, ...args], { encoding: 'utf8', env: process.env }); process.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || (r.error ? String(r.error) : '')); process.exitCode = r.status ?? 1;
`);
  const e = { ...libEnv(dir, { extra: { ...env, MCITY_HELPER: helper } }), PATH, HOME: root }; const args = ['driver.mjs', ...LOOP];
  const rules = `(version 1)(allow default)(deny file-read* file-test-existence process-exec (regex #"/bin/node(js)?$"))(allow file-read* file-test-existence process-exec (subpath ${show(root)}))`;
  const child = hidden ? spawn('/usr/bin/sandbox-exec', ['-p', rules, node, ...args], { cwd: dir, env: e, stdio: ['ignore', 'pipe', 'pipe'] }) : spawn(node, args, { cwd: dir, env: e, argv0: name, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d)); const timer = setTimeout(() => child.kill('SIGKILL'), 280000);
  return { child, done: new Promise((res) => child.on('close', (code, signal) => { clearTimeout(timer); res({ code, signal, out }); })) };
}
const who = (root, t0 = 0) => readJsonl(path.join(root, 'who.jsonl')).filter((l) => l.t > t0);
async function going(dir, p, fn) {
  try { await waitFor(() => gathers(dir).length >= 1, 60000, 'the driver to get going'); return await fn(); } catch (e) {
    throw new Error(`${e.message}\n       log: ${logOf(dir).slice(-8).map((l) => `${l.event} ${short(l.error ?? l.note ?? l.why ?? '', 160)}`).join(' / ')}${p.child.exitCode !== null ? `\n       the driver had ended, exit ${p.child.exitCode}: ${short((await p.done).out)}` : ''}`);
  } finally { await end(p); }
}
// It works on: a gather reaches the City after `t0`.
const worksOn = (dir, t0, what) => waitFor(() => gathers(dir, null, t0).length >= 2, 60000, `two more gathers ${what}`);
// Log lines that speak of Node, without the failed calls themselves.
const told = (dir, t0) => logOf(dir).filter((l) => Date.parse(l.t) > t0 && !['act', 'read_failed', 'wait', 'heartbeat_failed'].includes(l.event) && /\bnode\b/i.test(show(l)));

t('an upgrade behind the name it was started by (bin/node leads to v1, then to v2, and v1 is gone): the helper runs with v2, the agent works on, the driver was not started again, and the log says it once; started by its full name, and as "node" from PATH', async () => {
  for (const asWord of [false, true]) {
    const root = newRoot(); const dir = folder({}); nodeAt(root, 'v1'); const v2 = nodeAt(root, 'v2'); const name = path.join(root, 'bin/node'); fs.mkdirSync(path.dirname(name)); fs.symlinkSync('../v1/bin/node', name);
    const p = run55(dir, root, name, asWord ? { name: 'node', PATH: `${path.dirname(name)}:/usr/bin:/bin` } : {}); const what = asWord ? 'started as "node"' : 'started by its full name';
    await going(dir, p, async () => {
      fs.rmSync(name); fs.symlinkSync('../v2/bin/node', name); remove(root, 'v1'); const n = Date.now(); await worksOn(dir, n + 500, `after the upgrade (${what})`); await sleep(4000);
      const l = who(root, n + 1500); assert(l.length > 5 && l.every((x) => fs.realpathSync(x.by) === v2), `${what}: the helper ran with ${[...new Set(l.map((x) => x.by))].join(', ')}, want ${v2}`);
      assert(told(dir, n).length === 1, `${what}: the log speaks of Node ${told(dir, n).length} times, want once: ${short(show(told(dir, n)), 700)}`); assert(p.child.exitCode === null, 'the driver ended');
    });
  }
});
t('started by a path that is gone for good: it takes the first Node in PATH; not one that is older than 20, no folder and no plain file with that name, and nothing from the folder it runs in', async () => {
  const root = newRoot(); const dir = folder({}); const v1 = nodeAt(root, 'v1'); const v2 = nodeAt(root, 'v2'); const oldLog = path.join(root, 'old.log'); const P = (n) => path.join(root, n);
  script(P('old/node'), `echo "$@" >> '${oldLog}'\necho v18.19.0`); script(P('broken/node'), 'exit 1'); fs.mkdirSync(P('folder/node'), { recursive: true }); fs.mkdirSync(P('plain')); fs.writeFileSync(P('plain/node'), 'not a program\n'); script(path.join(dir, 'node'), `echo "$@" >> '${oldLog}'\necho v18.19.0`);
  const p = run55(dir, root, v1, { PATH: ['', P('not-there'), P('folder'), P('plain'), P('broken'), P('old'), path.dirname(v2), '/usr/bin', '/bin'].join(':') });
  await going(dir, p, async () => {
    remove(root, 'v1'); const n = Date.now(); await worksOn(dir, n + 500, 'after the upgrade'); await sleep(3000);
    const l = who(root, n + 1500); assert(l.length > 3 && l.every((x) => fs.realpathSync(x.by) !== v1), `the helper ran with ${[...new Set(l.map((x) => x.by))].join(', ')}`);
    const old = fs.existsSync(oldLog) ? fs.readFileSync(oldLog, 'utf8') : ''; assert(!/who-helper/.test(old), `the City's helper was started with Node 18: ${short(old)}`); assert(told(dir, n).length === 1, `the log speaks of Node ${told(dir, n).length} times: ${short(show(told(dir, n)), 700)}`);
  });
  const root2 = newRoot(); const dir2 = folder({}); const a = nodeAt(root2, 'v1'); const b = nodeAt(root2, 'v2'); const q = run55(dir2, root2, a, { PATH: `${path.dirname(b)}:/usr/bin:/bin` });
  await going(dir2, q, async () => { remove(root2, 'v1'); const n = Date.now(); await worksOn(dir2, n + 500, 'after the upgrade'); await sleep(1500); const l = who(root2, n + 1500); assert(l.length && l.every((x) => fs.realpathSync(x.by) === b), `the helper ran with ${[...new Set(l.map((x) => x.by))].join(', ')}, want the first in PATH, ${b}`); });
});
t('nothing under its name and no Node in PATH: it takes one from the usual places, when this computer has one there', async () => {
  if (!['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'].some((f) => fs.existsSync(f))) return;
  const root = newRoot(); const dir = folder({}); const p = run55(dir, root, nodeAt(root, 'v1'), { PATH: path.join(root, 'not-there') });
  await going(dir, p, async () => { remove(root, 'v1'); const n = Date.now(); await worksOn(dir, n + 500, 'after the upgrade'); });
});
t('no Node anywhere (macOS, in a sandbox): the driver stays, sends nothing, status says that Node is gone; after 12 s one is back under the old name, and it goes on by itself; the log does not fill up', async () => {
  if (!MAC) return;
  const root = newRoot(); const dir = folder({}); const p = run55(dir, root, nodeAt(root, 'v1'), { hidden: true, PATH: path.join(root, 'not-there') });
  await going(dir, p, async () => {
    remove(root, 'v1'); await sleep(1500); const n = Date.now(); const lines = logOf(dir).length; await sleep(9000); assert(who(root, n).length === 0, `setup: a helper ran, with ${who(root, n)[0]?.by}`); assert(sentIn(since(dir, n)).length === 0, 'something was sent');
    assert(p.child.exitCode === null, `the driver ended, exit ${p.child.exitCode}`); const s = (await type(dir, 'status')).out; assert(/\bNode\b/.test(s) && /\b(gone|missing|removed|not there|no Node|can't find|cannot find|not found)\b/i.test(s), `status does not say that Node is gone: ${short(s, 900)}`);
    assert(told(dir, n - 1500).length <= 2, `the log speaks of Node ${told(dir, n - 1500).length} times`); const more = logOf(dir).length - lines; assert(more < 400, `${more} lines in the log in 10 s`);
    nodeAt(root, 'v1'); const b = Date.now(); await worksOn(dir, b, 'after Node was back'); const s2 = (await type(dir, 'status')).out; assert(/\bruns\b|\brunning\b/i.test(s2), `status after it: ${short(s2)}`);
  });
});
t('Ctrl-C and a PAUSE after the upgrade: the agent is handed back with the new Node (exit 0; RELEASED says released: true)', async () => {
  const make = () => { const root = newRoot(); const dir = folder({}); const v1 = nodeAt(root, 'v1'); const v2 = nodeAt(root, 'v2'); return { root, dir, p: run55(dir, root, v1, { PATH: path.dirname(v2) }) }; }; const back = (dir, n) => since(dir, n).filter((c) => c.cmd === 'disconnect' && c.code === 0).length;
  const a = make(); let n = 0; await going(a.dir, a.p, async () => { remove(a.root, 'v1'); n = Date.now(); a.p.child.kill('SIGINT'); const r = await Promise.race([a.p.done, sleep(40000)]); assert(r, 'it did not end in 40 s'); assert(r.code === 0 && back(a.dir, n - 1) === 1, `Ctrl-C: exit ${r.code}, ${back(a.dir, n - 1)} hand-backs: ${short(r.out)}`); });
  const b = make(); await going(b.dir, b.p, async () => { remove(b.root, 'v1'); const at = new Date().toISOString(); writePause(b.dir, { by: 'bob', at, until: new Date(Date.now() + 600000).toISOString() }); await waitFor(() => readReleased(b.dir)?.for === at && readReleased(b.dir).released === true, 40000, 'RELEASED with released: true'); });
});
t('Ctrl-C while no Node is there (macOS, in a sandbox): it can\'t hand the agent back, so it ends with exit 1 (DRV-04) and does not hang', async () => {
  if (!MAC) return;
  const root = newRoot(); const dir = folder({}); const p = run55(dir, root, nodeAt(root, 'v1'), { hidden: true, PATH: path.join(root, 'not-there') });
  await going(dir, p, async () => { remove(root, 'v1'); await sleep(3000); p.child.kill('SIGINT'); const r = await Promise.race([p.done, sleep(60000)]); assert(r, 'it did not end in 60 s'); assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`); });
});
t('a piece that is on goes on after the upgrade: its turn starts, and its commands reach the City', async () => {
  const dir = panel({ pieces: { stocker: { ask: "if (!flag('go') || wrote('start')) return null; return { v: 1, may: ['trade'], seconds: 60, why: 'x', goodUntil: eyes.now() + 300000 };", calls: ["'trade', 'Salve Stand', 'crystal', 10"] } } }); const root = newRoot(); const v1 = nodeAt(root, 'v1'); const v2 = nodeAt(root, 'v2');
  await going(dir, run55(dir, root, v1, { PATH: path.dirname(v2), env: FAST }), async () => { await saw(dir, 'stocker', 'look'); remove(root, 'v1'); await sleep(1000); put(dir, 'go'); await saw(dir, 'stocker', 'end', { ms: 90000 }); assert(reached(dir, 'trade').some((c) => c.code === 0), 'its trade did not reach the City'); });
});
