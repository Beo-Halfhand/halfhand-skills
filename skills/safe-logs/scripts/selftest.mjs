#!/usr/bin/env node
// selftest.mjs: checks every rule, both ways in (inside a process, and as a pipe), the log files, the import
// contract and count-copies. No network. Every fake secret is built at run time, so secret scanners have nothing
// to flag in this file.
//   node selftest.mjs        expect "selftest: N ok, 0 failed"
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { redact, redactDeep, makeRedactor, loadExtra, stripAnsi } from './redact.mjs';
import { maskPipe, createMaskTransform } from './mask-pipe.mjs';
import { countIn } from './count-copies.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PIPE = path.join(HERE, 'mask-pipe.mjs'), STDIO = path.join(HERE, 'mask-stdio.mjs'), COUNT = path.join(HERE, 'count-copies.mjs');
const TEMPS = []; const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-logs-')); TEMPS.push(d); return d; };
let ok = 0, failed = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || !extra ? '' : `  (${shown(extra)})`}`); };
const rep = (s, n) => s.repeat(n);
const shown = (s) => String(s).replace(/[A-Za-z0-9]{12,}/g, '<long>').slice(0, 200);   // a failure never prints a fake key whole
const pipe = (input, args = [], env = {}) => spawnSync(process.execPath, [PIPE, ...args], { input, encoding: 'utf8', env: { ...process.env, ...env } });
const node = (code, env = {}, input) => spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, ...env }, input });

// fakes, built here
const PID = ['pre', 'prod'].join('') + rep('Zq7', 10) + 'Ab';              // network-prefixed project id (32 after the network)
const PID2 = 'xy' + ['pre', 'view'].join('') + rep('Q7', 16);              // with a short service prefix
const GH = ['gh', 'p_'].join('') + rep('Zx9', 12);
const AI = ['sk', 'ant', 'api03', rep('A', 24)].join('-');
const PAY = ['sk', 'live', 'ABCDEFGHIJKLMNOP1234'].join('_');
const JWT = ['ey' + 'JhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'c2lnbmF0dXJlMTIz'].join('.');
const HEX = rep('a1b2c3d4', 8);
const GEN = rep('Kp4m', 7);                                                // 28 chars, upper+lower+digit, no prefix
const LONGQ = rep('z9', 10);                                               // 20-char value under an ordinary query name
const NM = ['API', 'KEY'].join('_');
const PW = 'hunter22x9';
const HOME_EX = ['', 'Users', 'someone'].join('/') + '/projects/app.log';
const WORDS = ['abandon ability able about above absent', 'absorb abstract absurd abuse access accident'].join(' ');   // built at run time so the repo's leak gate stays quiet   // leak-check: fake
const SECRETS = [PID, PID2, GH, AI, PAY, JWT, HEX, GEN, LONGQ, PW, 'someone'];
const leaks = (s) => SECRETS.filter((v) => s.includes(v));

// ── the rules, one by one ──
const cases = [
  ['url-query: a key in a websocket URL, host kept', `RPC-CORE: disconnected from wss://rpc.example.com/?project_id=${PID}: 1000:: Normal Closure`, `RPC-CORE: disconnected from wss://rpc.example.com/?project_id=<masked>: 1000:: Normal Closure`],
  ['url-query: any query name with a long value', `https://h.example.com/x?a=1&sig=${LONGQ}#frag`, `https://h.example.com/x?a=1&sig=<masked>#frag`],
  ['url-query: percent-encoded', `https://h.example.com/x%3Fproject_id%3D${LONGQ}%26a%3D1`, `https://h.example.com/x%3Fproject_id%3D<masked>%26a%3D1`],
  ['url-query: a short value under a secret name', 'GET /v0?token=abc&page=2', 'GET /v0?token=<masked>&page=2'],
  ['url-password', `https://deploy:${PW}@git.example.com/repo`, 'https://deploy:<masked>@git.example.com/repo'],
  ['name-value: JSON', `{"project_id": "${LONGQ}", "ok": false}`, '{"project_id": "<masked>", "ok": false}'],
  ['name-value: an env line', `${NM}=${GEN}`, `${NM}=<masked>`],
  ['name-value: MY_SERVICE_TOKEN: value', 'MY_SERVICE_TOKEN: hunter22x9', 'MY_SERVICE_TOKEN: <masked>'],
  ['name-value + auth header: Authorization: Bearer …', `Authorization: Bearer ${GH}`, 'Authorization: <masked>'],
  ['auth-header alone', `curl -H "X: Bearer ${LONGQ}x"`, 'curl -H "X: Bearer <masked>"'],
  ['known-shape: code host token by its prefix', `pushed with ${GH} ok`, 'pushed with <masked> ok'],
  ['known-shape: AI provider key', `key ${AI}`, 'key <masked>'],
  ['known-shape: payment-style key', `Error: 401 for ${PAY}`, 'Error: 401 for <masked>'],
  ['known-shape: JSON web token', `jwt ${JWT} end`, 'jwt <masked> end'],
  ['known-shape: 64 hex (a private key or seed)', `key 0x${HEX} loaded`, 'key <masked> loaded'],
  ['known-shape: a bare network-prefixed project id', `Error: invalid project token ${PID}`, 'Error: invalid project token <masked>'],
  ['known-shape: with a short service prefix', `id ${PID2}.`, 'id <masked>.'],
  ['catch-all: a long mixed token with no known shape', `using ${GEN} for this run`, 'using <masked> for this run'],
  ['seed-words: 12 short words in a row', `restore: ${WORDS}`, 'restore: <masked> (words)'],
  ['home-path: whose machine this is', `wrote ${HOME_EX}`, 'wrote ~/projects/app.log'],
  ['home-path: Windows', 'C:\\Users\\someone\\app\\x.log', '~\\app\\x.log'],
];
for (const [name, input, want] of cases) { const got = redact(input); check(name, got === want, got); }

const kept = [
  'commit 3f2a9c1e5b7d4f6a8c0e2b4d6f8a0c2e4b6d8f0a done', 'pip install requests==2.31.0', 'Password: ',
  'GET https://example.com/a/b?page=2&sort=asc 200', '13:05:55 build step 41 done', '~/projects/app/src/index.ts:42:7',
  'prove "clean>=10 disputes=0 active>=30"', 'tx 0087cb60 · block 3461175 · SucceedEntirely', 'job 6f1c2a9e-3b4d-4e5f-8a7b-9c0d1e2f3a4b finished',
  'the agent went to the market to buy some fish and sold it later today', 'mailto someone@example.com', 'tokens: 5 used', '',
  `already masked: ?project_id=<masked> and ${NM}=<masked>`,
];
check('ordinary lines come back unchanged (git sha, package, prompt, plain URL, time, path, uuid, prose, a count, masked text)', kept.every((l) => redact(l) === l), kept.find((l) => redact(l) !== l));
check('masking twice changes nothing more', cases.every(([, i]) => redact(redact(i)) === redact(i)));
check('every fake value is gone after masking', cases.every(([, i]) => !leaks(redact(i)).length || i.includes('someone') && !redact(i).includes('someone')));

// ── colours, carriage returns, private keys ──
check('colours kept on a line with nothing to mask', redact('\x1b[32mok\x1b[0m build done') === '\x1b[32mok\x1b[0m build done');
check('a key split by a colour code is still caught (that line loses its colours)', redact(`id=\x1b[1m${PID.slice(0, 3)}\x1b[0m${PID.slice(3)}`) === 'id=<masked>');
check('ansi: strip removes escape codes everywhere', makeRedactor({ ansi: 'strip' }).text('\x1b[31mred\x1b[0m') === 'red' && stripAnsi('\x1b]0;title\x07x') === 'x');
check('\\r redraws: each piece masked, line endings kept', redact(`connecting…\rfailed ?key=${PID}\r\n`) === 'connecting…\rfailed ?key=<masked>\r\n');
const pem = ['-----BEGIN OPENSSH ', 'PRIVATE', ' KEY-----'].join('') + '\nAAAAB3Nza\nmore\n' + ['-----END OPENSSH ', 'PRIVATE', ' KEY-----'].join('') + '\nafter';
check('private-key: every line of the block, text after it kept', redact(pem) === '<masked> (private key)\n<masked> (private key)\n<masked> (private key)\n<masked> (private key)\nafter', redact(pem));
check('makeRedactor counts the lines it changed and names the rules', (() => { const r = makeRedactor(); r.text(`a ?token=${PID}\nb\nc ${GH}`); return r.changed === 2 && r.hits['url-query'] === 1 && r.hits['known-shape'] === 1; })());

// ── options ──
check('generic: false turns the catch-all off', redact(`using ${GEN}`, { generic: false }) === `using ${GEN}`);
check('homePaths: false keeps paths', redact(`x ${HOME_EX}`, { homePaths: false }) === `x ${HOME_EX}`);
check('seedWords: false keeps word runs', redact(WORDS, { seedWords: false }) === WORDS);
check('seed-words: a repeated word is not a phrase', redact(rep('word ', 30).trim()) === rep('word ', 30).trim());
check('mark: your own placeholder', redact(`?token=${PID}`, { mark: '***' }) === '?token=***');
check('exact: a secret with no shape and no name is masked when you name it', redact('the password is tulip4242', { secrets: ['tulip4242'] }) === 'the password is <masked>');
check('exact: values under 6 characters are ignored (too risky to mask everywhere)', redact('a b c abc', { secrets: ['abc'] }) === 'a b c abc');
check('extra: your own terms, case-insensitive', redact('ssh my-desk-box and BUILD-7.corp', { extra: loadExtra('# hosts\nmy-desk-box\nbuild-\\d+\\.corp\n') }) === 'ssh <masked> and <masked>');
check('extra: a bad line says which line, not what it says', (() => { try { loadExtra('ok\n(unclosed secretword\n'); return false; } catch (e) { return /line 2/.test(e.message) && !e.message.includes('secretword'); } })());
check('redactDeep: strings inside objects and arrays', JSON.stringify(redactDeep({ a: [`?token=${PID}`, 3], b: { c: GH }, d: null })) === JSON.stringify({ a: ['?token=<masked>', 3], b: { c: '<masked>' }, d: null }));

// ── the pipe, as a command ──
let r = pipe(`one ?token=${PID}\nplain\npartial ${GH}`, ['--count']);
check('pipe: masks stdin to stdout, keeps a last line with no newline', r.status === 0 && r.stdout === 'one ?token=<masked>\nplain\npartial <masked>', r.stdout);
check('pipe: --count prints masked-lines=N on stderr, never a value', r.stderr.trim() === 'masked-lines=2' && !leaks(r.stderr).length);
check('pipe: --cr-to-nl turns redraws into lines', pipe('connecting…\rfailed ?key=' + 'abc' + '123\n', ['--cr-to-nl']).stdout === 'connecting…\nfailed ?key=<masked>\n');
check('pipe: --strip-ansi', pipe('\x1b[31mred\x1b[0m\n', ['--strip-ansi']).stdout === 'red\n');
const d0 = tmp(); fs.writeFileSync(path.join(d0, 'extra'), 'my-desk-box\n'); fs.writeFileSync(path.join(d0, 'bad'), '(unclosed\n');
check('pipe: --extra and SAFE_LOGS_EXTRA', pipe('ssh my-desk-box\n', ['--extra', path.join(d0, 'extra')]).stdout === 'ssh <masked>\n' && pipe('ssh my-desk-box\n', [], { SAFE_LOGS_EXTRA: path.join(d0, 'extra') }).stdout === 'ssh <masked>\n');
r = pipe(`x ?token=${PID}\n`, ['--extra', path.join(d0, 'bad')]);
check('pipe: a bad extra-terms file stops it before anything is written (exit 2)', r.status === 2 && r.stdout === '' && /line 1/.test(r.stderr));
check('pipe: a missing extra-terms file stops it too', pipe('x\n', [], { SAFE_LOGS_EXTRA: path.join(d0, 'nope') }).status === 2);
r = pipe('login with tulip4242 now\n', ['--secret-vars', 'FAKE_PW,FAKE_SHORT,FAKE_MISSING'], { FAKE_PW: 'tulip4242', FAKE_SHORT: 'abc' });
check('pipe: --secret-vars masks those values; names it couldn\'t use are listed, values never', r.stdout === 'login with <masked> now\n' && /FAKE_SHORT, FAKE_MISSING/.test(r.stderr) && !r.stderr.includes('abc') && !r.stderr.includes('tulip'));
check('pipe: SAFE_LOGS_GENERIC=0 and --no-generic', pipe(`${GEN}\n`, [], { SAFE_LOGS_GENERIC: '0' }).stdout === `${GEN}\n` && pipe(`${GEN}\n`, ['--no-generic']).stdout === `${GEN}\n`);
check('pipe: an unknown option exits 2 and writes nothing', (() => { const x = pipe('a\n', ['--bogus']); return x.status === 2 && x.stdout === ''; })());
const split = spawnSync('sh', ['-c', `printf 'a ?project_id=${PID.slice(0, 14)}'; sleep 0.3; printf '${PID.slice(14)} b\\n'; sleep 0.3; printf 'c ${GH.slice(0, 9)}'; sleep 0.3; printf '${GH.slice(9)}\\n' | cat`], { encoding: 'utf8' });
r = spawnSync('sh', ['-c', `{ printf 'a ?project_id=${PID.slice(0, 14)}'; sleep 0.3; printf '${PID.slice(14)} b\\n'; sleep 0.3; printf 'c ${GH.slice(0, 9)}'; sleep 0.3; printf '${GH.slice(9)}\\n'; } | "${process.execPath}" "${PIPE}"`], { encoding: 'utf8' });
check('pipe: a key split across two reads is joined before matching', split.status === 0 && r.stdout === 'a ?project_id=<masked> b\nc <masked>\n', r.stdout);
r = pipe(rep('word ', 20000) + `?token=${PID} end\n`);
check('pipe: a line over 64 KB with no newline still gets masked', !r.stdout.includes(PID) && r.stdout.endsWith('?token=<masked> end\n') && r.stdout.length > 100000);
check('pipe: a private key block across reads', (() => { const x = spawnSync('sh', ['-c', `{ printf '%s\\n' '${pem.split('\n').slice(0, 2).join("' '")}'; sleep 0.3; printf '%s\\n' '${pem.split('\n').slice(2).join("' '")}'; } | "${process.execPath}" "${PIPE}"`], { encoding: 'utf8' }); return x.stdout.split('\n').filter((l) => l === '<masked> (private key)').length === 4 && x.stdout.includes('after'); })());
r = spawnSync('sh', ['-c', `yes 'line ?token=abcdef' | head -n 200000 | "${process.execPath}" "${PIPE}" | head -n 2`], { encoding: 'utf8' });
check('pipe: a reader that stops early (| head) is not an error', r.status === 0 && r.stdout === 'line ?token=<masked>\nline ?token=<masked>\n' && !/EPIPE|Error/.test(r.stderr), r.stderr);
// Limits on speed below are in seconds of processor time (ulimit -t stops the program there), so a busy machine changes nothing. A program that
// only sits and waits uses none, so the clock on the wall counts too: longer than the limit three times in a row fails as well
const within = (s, args, opts) => { for (let i = 1; ; i++) { const x = spawnSync('sh', ['-c', `ulimit -t ${s}; exec "$0" "$@"`, process.execPath, ...args], { ...opts, timeout: s * 1000, killSignal: 'SIGKILL' }); if (x.error?.code !== 'ETIMEDOUT' || i === 3) return x; } };
const big = Buffer.alloc(5 * 1024 * 1024, 'build output line 42 ok\n');
r = within(20, [PIPE], { input: big, maxBuffer: 20 * 1024 * 1024 });
check('pipe: 5 MB within 20 s, byte for byte when nothing needs masking', r.status === 0 && Buffer.compare(r.stdout, big) === 0, `${r.error?.code ?? r.status ?? r.signal}`);

// ── the pipe, as a log file ──
{
  const d = tmp(), logs = path.join(d, 'logs');
  // the log file is named by the local date. In this time zone the date is another one than in UTC, so a mix-up of the two shows, and midnight
  // is at least two hours away, so the date stays the same. The pipes below get it too
  const TZ0 = process.env.TZ; process.env.TZ = new Date().getUTCHours() < 10 ? 'Etc/GMT+12' : 'Etc/GMT-14';
  pipe(`one ?token=${PID}\n\x1b[31mtwo\x1b[0m\n\nthree\rfour\n`, ['--log', logs, 'tabA']);
  const day = (() => { const x = new Date(); return `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`; })();
  const f = path.join(logs, `tabA-${day}.log`);
  check('log: <dir>/<name>-YYYYMMDD.log (local date)', fs.existsSync(f));
  check('log: masked, colours and blank lines dropped, \\r split', fs.existsSync(f) && fs.readFileSync(f, 'utf8') === 'one ?token=<masked>\ntwo\nthree\nfour\n', fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  const mode = (p) => fs.statSync(p).mode & 0o777;
  check('log: file 600, folder 700', fs.existsSync(f) && mode(f) === 0o600 && mode(logs) === 0o700);
  pipe('more\n', ['--log', logs, 'tabA']);
  check('log: appends', fs.readFileSync(f, 'utf8').endsWith('four\nmore\n'));
  pipe('x\n', ['--log', logs, '../we/ird name']);
  check('log: a name can\'t leave the folder', fs.existsSync(path.join(logs, `___we_ird_name-${day}.log`)) && fs.readdirSync(d).length === 1);
  pipe(rep('line of build output here\n', 6000), ['--log', logs, 'big', '--max-mb', '0.05']);
  const parts = fs.readdirSync(logs).filter((x) => x.startsWith(`big-${day}`));
  check(`log: past --max-mb it rolls (${parts.length} parts), every part 600`, parts.length >= 2 && parts.every((x) => mode(path.join(logs, x)) === 0o600) && parts.includes(`big-${day}.2.log`));
  r = pipe(`x ?token=${PID}\n`, ['--log', path.join(d, 'bad'), 'b', '--extra', path.join(d0, 'bad')]);
  check('log: bad options → exit 2 and no file at all', r.status === 2 && !fs.existsSync(path.join(d, 'bad')));
  r = pipe('x\n', ['--log', '/dev/null/nope', 'b']);
  check('log: a folder it can\'t make → exit 2, nothing written', r.status === 2);
  if (TZ0 === undefined) delete process.env.TZ; else process.env.TZ = TZ0;
}

// ── the pipe, imported ──
{
  const chunks = [`a ?token=${PID.slice(0, 10)}`, `${PID.slice(10)}\nb `, `${GH}\n`];
  let out = ''; const w = new Writable({ write(c, _e, cb) { out += c; cb(); } });
  const res = await maskPipe(Readable.from(chunks), w);
  check('import: maskPipe(readable, writable) masks across chunks and reports a count', out === 'a ?token=<masked>\nb <masked>\n' && res.masked === 2, out);
  const t = createMaskTransform({ crToNl: true }); let o2 = ''; t.on('data', (c) => { o2 += c; });
  await new Promise((res2) => { t.on('end', res2); t.end(`x\ry ?key=${PID}`); });
  check('import: createMaskTransform with options', o2 === 'x\ny ?key=<masked>');
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import ${JSON.stringify(PIPE)}; console.log('imported');`], { stdio: ['pipe', 'pipe', 'pipe'] });
  let co = ''; child.stdout.on('data', (c) => { co += c; });
  const code = await new Promise((res3) => { const tm = setTimeout(() => { child.kill(); res3('hung'); }, 5000); child.on('close', (c) => { clearTimeout(tm); res3(c); }); });
  check('import: importing mask-pipe.mjs runs nothing and leaves stdin alone (no hang)', code === 0 && co === 'imported\n', String(code));
}

// ── inside a process: mask-stdio ──
{
  const lib = path.join(tmp(), 'chatty-lib.mjs');   // a library that logs on its own
  fs.writeFileSync(lib, `export function connect() { console.error('RPC-CORE: disconnected from wss://rpc.example.com/?project_id=' + process.env.FAKE_PID + ': 1006'); }\n`);
  r = node(`import ${JSON.stringify(STDIO)}; const { connect } = await import(${JSON.stringify(lib)}); connect(); console.log('token=' + process.env.FAKE_PID); process.stdout.write(Buffer.from('buf ${GH}\\n'));`, { FAKE_PID: PID });
  check('stdio: a library\'s console.error, console.log and Buffer writes are masked', r.status === 0 && !leaks(r.stdout + r.stderr).length && r.stderr.includes('wss://rpc.example.com/?project_id=<masked>') && r.stdout.includes('buf <masked>'), r.stdout + r.stderr);
  r = node(`import ${JSON.stringify(STDIO)}; process.stdout.write(Buffer.from([0xff, 0x0f, 0x80, 0xc3]));`);
  check('stdio: bytes that aren\'t text go through untouched', r.status === 0 && Buffer.compare(Buffer.from(r.stdout, 'latin1'), Buffer.from([0xff, 0x0f, 0x80, 0xc3])) === 0 || spawnSync(process.execPath, ['--input-type=module', '-e', `import ${JSON.stringify(STDIO)}; process.stdout.write(Buffer.from([0xff, 0x0f, 0x80, 0xc3]));`]).stdout.equals(Buffer.from([0xff, 0x0f, 0x80, 0xc3])));
  const direct = `import fs from 'node:fs'; import ${JSON.stringify(STDIO)}; fs.writeSync(1, 'direct ?token=' + process.env.FAKE_PID + '\\n');`;
  r = node(direct, { FAKE_PID: PID });
  check('stdio: a write straight to fd 1 is NOT caught (the documented limit)', r.stdout.includes(PID));
  r = spawnSync('sh', ['-c', `"${process.execPath}" --input-type=module -e "$CODE" | "${process.execPath}" "${PIPE}"`], { encoding: 'utf8', env: { ...process.env, CODE: direct, FAKE_PID: PID } });
  check('stdio: …and the pipe catches it', r.stdout === 'direct ?token=<masked>\n', r.stdout);
  r = node(`import { safeDestination } from ${JSON.stringify(STDIO)}; const log = { dest: safeDestination() }; log.dest.write('{"level":30,"msg":"url ?token=' + process.env.FAKE_PID + '"}\\n');`, { FAKE_PID: PID });
  check('stdio: safeDestination() routes a logger through the mask', r.stdout === '{"level":30,"msg":"url ?token=<masked>"}\n', r.stdout);
  r = node(`import ${JSON.stringify(STDIO)}; console.log('pw tulip4242 and ?token=' + process.env.FAKE_PID);`, { FAKE_PID: PID, SAFE_LOGS_SECRET_VARS: 'FAKE_TULIP', FAKE_TULIP: 'tulip4242' });
  check('stdio: SAFE_LOGS_SECRET_VARS', r.stdout === 'pw <masked> and ?token=<masked>\n', r.stdout);
  r = node(`import ${JSON.stringify(STDIO)}; console.log('?token=' + process.env.FAKE_PID);`, { FAKE_PID: PID, SAFE_LOGS_EXTRA: path.join(d0, 'bad') });
  check('stdio: broken options → default rules still on, one note on stderr', r.stdout === '?token=<masked>\n' && /your own terms are not loaded/.test(r.stderr));
  r = node(`import ${JSON.stringify(STDIO)}; import ${JSON.stringify(path.join(HERE, 'mask-stdio.mjs?again'))}; console.log('?token=x1y2z3');`);
  check('stdio: importing twice wraps once', r.stdout === '?token=<masked>\n', r.stdout);
}

// ── shell: run a whole script through the pipe, keeping its exit code (references/shell.md, as written there) ──
{
  const d = tmp(), proj = path.join(d, 'proj'), sh = path.join(proj, 'job.sh');
  fs.mkdirSync(path.join(proj, 'tools'), { recursive: true });
  fs.symlinkSync(HERE, path.join(proj, 'tools', 'safe-logs'));
  const recipe = fs.readFileSync(path.join(HERE, '..', 'references', 'shell.md'), 'utf8').match(/```bash\n(#!\/usr\/bin\/env bash\nif \[ -z "\$\{SAFE_LOGS_PIPED[\s\S]*?\nfi\n)/)[1];
  fs.writeFileSync(sh, `${recipe}echo "connecting to wss://rpc.example.com/?project_id=$FAKE_PID"
echo "oops ?token=$FAKE_PID" >&2
exit 7
`, { mode: 0o644 });   // not executable, started as "bash job.sh"
  const env = { ...process.env, FAKE_PID: PID, PATH: `${path.dirname(process.execPath)}:${process.env.PATH}` };
  delete env.SAFE_LOGS_PIPED; delete env.SAFE_LOGS_EXTRA;
  r = spawnSync('bash', [sh], { encoding: 'utf8', env, cwd: d });
  check('shell: rerun-through-the-pipe (bash job.sh, not executable) keeps the exit code and masks stdout and stderr', r.status === 7 && !r.stdout.includes(PID) && r.stdout.includes('?project_id=<masked>') && r.stdout.includes('oops ?token=<masked>'), `${r.status} ${r.stdout}${r.stderr}`);
  r = spawnSync('bash', [sh], { encoding: 'utf8', env: { ...env, SAFE_LOGS_EXTRA: path.join(d, 'no-such-terms') } });
  check('shell: when the mask fails, the script exits with the mask\'s error (2), and nothing unmasked is printed', r.status === 2 && !r.stdout.includes(PID), `${r.status}`);
  fs.rmSync(path.join(proj, 'tools', 'safe-logs'));
  r = spawnSync('bash', [sh], { encoding: 'utf8', env });
  check('shell: mask-pipe.mjs missing -> exit 2, the script never runs unmasked', r.status === 2 && !r.stdout.includes(PID) && /not found; not running unmasked/.test(r.stderr), `${r.status}`);
  // the in-place clean from references/for-tools.md: a failing mask must leave the original file alone
  const f = path.join(d, 'old.log'); fs.writeFileSync(f, `x ?token=${PID}\n`, { mode: 0o600 });
  const clean = (extra) => spawnSync('bash', ['-c', `mask() { "${process.execPath}" "${PIPE}" "$@"; }; f="$1"; n="$(set -o pipefail; umask 077; mask --count ${extra} <"$f" 2>&1 >"$f.tmp" | sed -n 's/^masked-lines=//p')" && mv -f "$f.tmp" "$f" || rm -f "$f.tmp"; echo "n=$n"`, '_', f], { encoding: 'utf8', env });
  r = clean(`--extra ${path.join(d, 'nope')}`);
  check('for-tools clean recipe: a failing mask keeps the original file (no 0-byte overwrite), no temp left', fs.readFileSync(f, 'utf8').includes(PID) && !fs.existsSync(`${f}.tmp`));
  r = clean('');
  check('for-tools clean recipe: masks in place, counts 1, keeps the file owner-only', r.stdout.includes('n=1') && !fs.readFileSync(f, 'utf8').includes(PID) && (fs.statSync(f).mode & 0o777) === 0o600, r.stdout);
}

// ── count-copies ──
{
  const d = tmp(); fs.mkdirSync(path.join(d, 'logs')); fs.mkdirSync(path.join(d, '.git'));
  fs.writeFileSync(path.join(d, 'logs', 'a.log'), `x ${PID}\ny ${PID}\nz ${PID.slice(0, 15)}…\n`);
  fs.writeFileSync(path.join(d, 'logs', 'clean.log'), 'nothing here\n');
  fs.writeFileSync(path.join(d, '.git', 'objects'), PID);
  const envDir = tmp(); fs.writeFileSync(path.join(envDir, 'app.env'), `# app\nexport FAKE_PID="${PID}"\n`);
  r = spawnSync(process.execPath, [COUNT, '--var', 'FAKE_PID', d], { encoding: 'utf8', env: { ...process.env, FAKE_PID: PID } });
  check('count-copies: counts whole and cut-off copies, exit 1', r.status === 1 && /2 whole ·\s+3 first-12 .*a\.log/.test(r.stdout) && /2 whole cop/.test(r.stdout), r.stdout);
  check('count-copies: never prints the value or a line of the file; skips .git', !r.stdout.includes(PID.slice(0, 12)) && !r.stderr.includes(PID.slice(0, 12)) && !r.stdout.includes('objects') && !r.stdout.includes('clean.log'));
  r = spawnSync(process.execPath, [COUNT, '--var', 'FAKE_PID', '--env-file', path.join(envDir, 'app.env'), path.join(d, 'logs')], { encoding: 'utf8', env: { ...process.env, FAKE_PID: '' } });
  check('count-copies: reads the value from an env file (export, quotes)', r.status === 1 && /2 whole cop/.test(r.stdout));
  check('count-copies: no copies → exit 0', spawnSync(process.execPath, [COUNT, '--var', 'FAKE_PID', path.join(d, 'logs', 'clean.log')], { encoding: 'utf8', env: { ...process.env, FAKE_PID: PID } }).status === 0);
  check('count-copies: an unset or short value → exit 2', spawnSync(process.execPath, [COUNT, '--var', 'NOPE_NOT_SET', d], { encoding: 'utf8' }).status === 2 && spawnSync(process.execPath, [COUNT, '--var', 'FAKE_S', d], { encoding: 'utf8', env: { ...process.env, FAKE_S: 'short' } }).status === 2);
  check('count-copies: countIn on a Buffer', JSON.stringify(countIn(Buffer.from(`${PID}${PID}`), PID)) === '{"whole":2,"head":2}');
}

// ── 0.12.1: the gaps found on 30 November 2026. Each check below failed on 0.12.0 unless it says "guard". ──
{
  // A seeded generator, so every run tests the same keys (test data, not crypto).
  let st = 0x9e3779b9;
  const rnd = () => { st ^= st << 13; st >>>= 0; st ^= st >>> 17; st ^= st << 5; st >>>= 0; return st; };
  const bytes = (n) => Buffer.from(Array.from({ length: n }, () => rnd() & 255));
  // a leak = any 8 characters of the key, in order, still in the output
  const leaked = (out, k) => { for (let i = 0; i + 8 <= k.length; i++) if (out.includes(k.slice(i, i + 8))) return true; return false; };
  const forms = (k) => [`FOO=${k}`, `key ${k} end`, `"${k}"`, `x=${k}&y=1`, `${k}`];

  // 1. a token next to = or + (base64 padding, + and / inside standard base64)
  const std = Array.from({ length: 500 }, () => bytes(32).toString('base64'));
  const url = Array.from({ length: 500 }, () => bytes(32).toString('base64url'));
  const missStd = std.filter((k) => forms(k).some((f) => leaked(redact(f), k))).length;
  const missUrl = url.filter((k) => forms(k).some((f) => leaked(redact(f), k))).length;
  check(`base64 keys: 500 random 32-byte keys, standard form, five ways of printing each (${missStd} left in clear)`, missStd === 0);
  check(`base64 keys: 500 random 32-byte keys, base64url form (${missUrl} left in clear)`, missUrl === 0);
  const kn = [16, 24, 64].map((n) => bytes(n).toString('base64'));
  check('base64 keys: 16, 24 and 64 bytes, after =', kn.every((k) => !leaked(redact(`SOME_ID=${k}`), k)));
  check('a long token right after = under a name that does not sound secret', redact(`FOO=${GEN}`) === 'FOO=<masked>' && redact(`--opt=${GEN}`) === '--opt=<masked>');
  check('a long token right after .', redact(`x.${GEN} y`) === 'x.<masked> y');
  check('guard: NAME=value where only the long name is mixed is kept', redact('MySuperLongConfigName2026Value=1') === 'MySuperLongConfigName2026Value=1');
  const keptPaths = ['~/Documents/WorkNotes/Archive2026/reports/2026-11-30-1250-build.md', 'https://github.com/Some-Org/some-repo/blob/main/skills/safe-logs/SKILL.md',
    'src/components/Header2Navigation/index.tsx', 'see src/App/Components2/Navigation/Header', 'a+b=c and x == y and C++20', 'echo $((A+B))', 'node_modules/.pnpm/@scure+bip39@2.4.0/node_modules'];
  check('guard: paths, URLs, small sums and C++ are kept', keptPaths.every((l) => redact(l) === l), keptPaths.find((l) => redact(l) !== l));

  // 2. a typed line longer than the pane, as tmux pipe-pane sends it (bash: "<last column> \r<rest>"; zsh: "<last column> \r\e[K<c>\r<c><rest>")
  const KEY = 'Wq3' + bytes(18).toString('base64url').slice(0, 24) + 'Tz9';   // 30 characters: whole, the catch-all masks it; either half alone is too short
  // bash 5.2 with the whole line at once (a paste): "<last column>\r<the same character><rest>", no space
  const typed = (cmd, cut, shell) => { const a = cmd.slice(0, cut), b = cmd.slice(cut);
    return shell === 'bash' ? `$ ${a} \r${b}\r\n` : shell === 'bash 5.2, pasted' ? `$ ${a}\r${a.slice(-1)}${b}\r\n\x1b[?2004l\r` : `$ ${a} \r\x1b[K${b[0]}\r${b}\x1b[?2004l\r\r\n`; };
  const throughLog = async (raw, perChar) => { const t = createMaskTransform({ crToNl: true, stripAnsi: true, skipBlank: true }); let o = ''; t.on('data', (c) => { o += c; });
    const done = new Promise((res2) => t.on('end', res2)); if (Array.isArray(raw)) for (const c of raw) t.write(c); else if (perChar) for (const ch of raw) t.write(ch); else t.write(raw); t.end(); await done; return o; };
  const PHRASE = `${WORDS} ${WORDS.split(' ').reverse().join(' ')}`;   // 24 words
  const runOf5 = /\b[a-z]{3,8}(?: [a-z]{3,8}){4,}/;
  for (const shell of ['bash', 'zsh', 'bash 5.2, pasted']) {
    for (const [label, cmd, secret, cut] of [
      ['a 30-character token cut 15/15', `echo ${KEY}`, KEY, 5 + 15],
      ['a known-shape key cut 9 characters in', `curl -H 'x-api: ${AI}'`, AI, 16 + 9],
      ['a 24-word phrase cut inside word 14', `echo ${PHRASE}`, PHRASE, 5 + PHRASE.split(' ').slice(0, 14).join(' ').length - 2],
    ]) {
      for (const perChar of [false, true]) {
        const out = await throughLog(typed(cmd, cut, shell), perChar);
        check(`wrapped typed line, ${shell}: ${label}${perChar ? ', echoed one key at a time' : ''}`, (secret.includes(' ') ? !runOf5.test(out) : !leaked(out, secret)) && out.includes('<masked>') && out.startsWith('$ '), out);
      }
    }
  }
  check('wrapped typed line: the command is still in the log, masked', (await throughLog(typed(`echo ${KEY}`, 20, 'bash'), true)).startsWith('$ echo <masked>'));
  // a program that never ends its line (a full-screen one): after 64 KB the line goes on in pieces. Wherever that cut falls, each piece is masked as in the whole
  { const secrets = [['a labelled password', `pass${'word'}: hunter22x9`], ['a bearer header', `Authorization: Bearer ${GH}`], ['a password in quotes', `"pass${'word'}" : "hunter22x9"`], ['a 24-word phrase', `seed phrase: ${PHRASE}`], ['a key', `?token=${PID}`]], bad = [];
    for (const [name, text] of secrets) for (let after = 1024 - text.length - 3; after < 1024 + 8; after += Math.max(1, Math.floor(text.length / 24))) {
      const line = `${rep('some words. ', 5600)}${text} ${rep('y ', Math.ceil(after / 2)).slice(0, after)}`, o = await throughLog([line, 'end\n'], false);
      if (o.replace(/\n/g, '') !== redact(`${line}end`)) bad.push(`${name}, ${after} characters before the end`); }
    check('pipe: a line cut after 64 KB: no label loses its value, wherever the cut falls', bad.length === 0, bad.slice(0, 3).join('; ')); }
  check('guard: a progress line redrawn with \\r (no wrap) still becomes one line per redraw', (await throughLog('build 10%\rbuild 50%\rbuild 100%\n', true)) === 'build 10%\nbuild 50%\nbuild 100%\n');

  // 3. the import: named secrets are still masked when the terms file is missing or broken
  for (const [why, extra] of [['missing', path.join(d0, 'nope')], ['broken', path.join(d0, 'bad')]]) {
    r = node(`import ${JSON.stringify(STDIO)}; console.log('pw tulip4242 and ?token=' + process.env.FAKE_PID);`, { FAKE_PID: PID, SAFE_LOGS_SECRET_VARS: 'FAKE_TULIP', FAKE_TULIP: 'tulip4242', SAFE_LOGS_EXTRA: extra });
    check(`stdio: terms file ${why} → SAFE_LOGS_SECRET_VARS values still masked, one note, no value in it`, r.stdout === 'pw <masked> and ?token=<masked>\n' && /your own terms are not loaded/.test(r.stderr) && r.stderr.trim().split('\n').length === 1 && !r.stderr.includes('tulip'), r.stdout);
  }

  // 5. from the outside review: a path whose last part is NAME=value, a slow path part, a named phrase, a progress bar
  const TOK = 'Wq3AbCdEfGh7JkLmNpQrStUvWx9Yz';
  const pathEq = [`ls /srv/keys/${TOK}/v=2`, `GET /v1/${TOK}/items=5`, `./${TOK}/a=b`, `x ${TOK}/x/y=1`];
  check('a token inside a path that ends in NAME=value is masked (0.12.0 masked it)', pathEq.every((l) => !leaked(redact(l), TOK)), pathEq.map((l) => redact(l)).join(' | '));
  { const code = `import { redact } from ${JSON.stringify(path.join(HERE, 'redact.mjs'))}; for (const n of [30, 200, 5000]) redact('built docs/' + 'a'.repeat(n) + 'Z and ' + '9'.repeat(n) + 'Z/x ok'); console.log('done');`;
    const x = within(5, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    check('a path part built to make a regex backtrack: done within 5 s (it hung before)', x.status === 0 && x.stdout === 'done\n', `${x.error?.code ?? x.status ?? x.signal}`); }
  const named = `MNEMONIC="${WORDS}"`;
  check('a named 12-word phrase: no run of its words is left (name-value took only the first word before)', !runOf5.test(redact(named)) && !runOf5.test(redact(`seed: ${WORDS}`)), redact(named));
  const HT = ['', 'home', 'someone', TOK].join('/');
  check('a home folder then a token keeps its slash: ~/<masked>', redact(HT) === '~/<masked>', redact(HT));
  { let raw = ''; for (let i = 0; i < 20000; i++) raw += `Downloading ${i % 100}% \r`; raw += 'done\n';
    let ms, out; for (let i = 0; i < 3 && !(ms < 3000); i++) { const t0 = performance.now(); out = await throughLog(raw.match(/[\s\S]{1,64}/g), false); ms = Math.round(performance.now() - t0); }   // a busy machine gets three tries
    check(`guard: a progress bar padded with a space before \r (20,000 frames) passes in ${ms} ms (under 3000), every frame kept`, ms < 3000 && out.split('\n').length >= 20000, ms); }

  // 4. seed phrases (guard): 500 random 12-word and 500 random 24-word phrases from a 2048-word list made here
  const abc = 'abcdefghijklmnopqrstuvwxyz';
  const vocab = [...new Set(Array.from({ length: 2600 }, () => Array.from({ length: 3 + (rnd() % 6) }, () => abc[rnd() % 26]).join('')))].slice(0, 2048);
  const phrase = (n) => Array.from({ length: n }, () => vocab[rnd() % vocab.length]).join(' ');
  const seeds = [...Array.from({ length: 500 }, () => phrase(12)), ...Array.from({ length: 500 }, () => phrase(24))];
  const seedMiss = seeds.filter((p) => runOf5.test(redact(`restore with: ${p} then sync`).replace(' then sync', ''))).length;
  check(`guard: seed phrases, 500 of 12 words and 500 of 24 words (${seedMiss} left in clear)`, seedMiss === 0);
}

for (const d of TEMPS) fs.rmSync(d, { recursive: true, force: true });
console.log(`\nselftest: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
