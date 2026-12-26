// Held-out stand-ins for what `update` downloads, all on 127.0.0.1 (references/setup-and-update.md,
// "Trying update without the internet"): a fake GitHub API, fake raw files and the City's zip.
// Built only from that page: the URL shapes, `tag_name` / `published_at`, the contents lists of
// `{ name, type: "file", sha }`, git's blob id, and what the City's zip must hold.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { SCRIPTS } from './lib.mjs';

export const REPO = 'Beo-Halfhand/halfhand-skills';
export const CITY = 'midnight-city-direct-control';

// git's id for a file: sha1 of "blob <size>\0" and the bytes.
export function gitSha(buf) {
  buf = Buffer.from(buf);
  return crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf])).digest('hex');
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// A zip written by hand. entries: [{ name, data, method: 'store' | 'deflate', crc, mode, dir }]
// `crc` overrides the real CRC-32 (a damaged entry); `mode` is a unix mode put in the
// external attributes (0o120777 makes a symbolic link).
export function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const dosTime = 0x6000; // 12:00:00
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 9;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = Buffer.from(e.data ?? '');
    const method = e.method === 'deflate' ? 8 : 0;
    const body = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const crc = e.crc ?? crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, name, body);
    const mode = e.mode ?? (e.name.endsWith('/') ? 0o040755 : 0o100644);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10); ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(((mode & 0xffff) << 16) >>> 0, 38); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cd, end]);
}

// The front matter as the City writes it (a copy of the City's SKILL.md of 2026-10-15 has
// `version: "<date-time>"`, in quotes, after `name` and `description`).
export const skillMd = (version, name = CITY) => `---\nname: ${name}\ndescription: held-out stand-in for the City's direct-control skill\nversion: "${version}"\nmetadata: {"openclaw":{"requires":{"bins":["node"]}}}\n---\n\n# ${name}\n\n**Skill version:** \`${version}\`\n\nHeld-out test copy.\n`;
// Stand-in City helpers. If anything runs one (rather than only `node --check` on it), it
// appends its arguments to helper-ran.log two folders up from the skill folder's scripts/
// (the test's temp root), so a test can see whether update ever asked it to connect.
const helper = (tag) => `#!/usr/bin/env node\n// held-out stand-in helper, ${tag}\nimport fs from 'node:fs';\ntry { fs.appendFileSync(new URL('../../../helper-ran.log', import.meta.url), JSON.stringify({ tag: '${tag}', args: process.argv.slice(2) }) + '\\n'); } catch {}\nconsole.log(JSON.stringify({ ${tag}: true }));\n`;
export const HELPER_OLD = helper('old');
export const HELPER_NEW = helper('new');

// The City's download: SKILL.md deflated, the rest stored (both kinds the docs name).
export function cityFiles(version, over = {}) {
  return {
    'SKILL.md': skillMd(version),
    'scripts/mcity-control.mjs': HELPER_NEW,
    'references/commands.md': '# commands\n\nnew reference\n',
    '.env.example': 'MCITY_OBSERVER_URL=\nMCITY_API_TOKEN=\n',
    ...over,
  };
}
export function cityZip(files, extra = []) {
  const entries = Object.entries(files).filter(([, v]) => v != null).map(([n, data]) => ({ name: `${CITY}/${n}`, data, method: n === 'SKILL.md' ? 'deflate' : 'store' }));
  return makeZip([...entries, ...extra]);
}

// An installed City skill folder (the old one), with the owner's .env and a file of their own.
export function installCity(parent, version) {
  const d = path.join(parent, CITY);
  fs.mkdirSync(path.join(d, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(d, 'references'), { recursive: true });
  fs.writeFileSync(path.join(d, 'SKILL.md'), skillMd(version));
  fs.writeFileSync(path.join(d, 'scripts', 'mcity-control.mjs'), HELPER_OLD);
  fs.writeFileSync(path.join(d, 'references', 'gone.md'), '# a reference the new skill no longer has\n');
  fs.writeFileSync(path.join(d, '.env'), 'MCITY_OBSERVER_URL=http://127.0.0.1:9/observer\nMCITY_API_TOKEN=heldout-placeholder-not-a-token\n');
  fs.writeFileSync(path.join(d, 'my-notes.txt'), 'the owner wrote this\n');
  return d;
}

const SHIPPED = (f) => fs.readFileSync(path.join(SCRIPTS, f));
// The shipped starter's version (CHANGELOG "0.7.0"; it was 0.6.0 until 2026-12-22, 0.5.0 until 2026-12-16, 0.4.0 until 2026-12-09).
export const SHIPPED_VERSION = '0.7.0';
export const NEXT_VERSION = '0.7.1';
// The one that a race runner refuses (PIG-09 `ec98c5`: it takes 0.3.x to 0.7.x).
export const REFUSED_VERSION = '0.8.0';
// A newer starter, made from the shipped files without reading them: every "0.7.0" in
// driver.mjs becomes "0.7.1" (blind byte replace), and pause.mjs / race-kit.mjs get one
// comment line at the end, so the new files differ from the old ones.
// A release also has the files of the slot: all that the README's copy commands name next to driver.mjs and pause.mjs.
// `update` takes of them what driver.mjs imports (references/setup-and-update.md). They are served as shipped.
const SLOT = () => Object.fromEntries(['pieces', 'piece-room', 'piece-prices', 'piece-update', 'piece-try', 'piece-bench', 'fake-city', 'made-up-city'].map((n) => [`${n}.mjs`, SHIPPED(`${n}.mjs`)]));
export function newerStarter(to = NEXT_VERSION) {
  const drv = Buffer.from(SHIPPED('driver.mjs').toString('latin1').split(SHIPPED_VERSION).join(to), 'latin1');
  return {
    'driver.mjs': drv,
    'pause.mjs': Buffer.concat([SHIPPED('pause.mjs'), Buffer.from('\n// held-out: newer release\n')]),
    'race-kit.mjs': Buffer.concat([SHIPPED('race-kit.mjs'), Buffer.from('\n// held-out: newer release\n')]),
    ...SLOT(),
  };
}
export const sameStarter = () => ({ 'driver.mjs': SHIPPED('driver.mjs'), 'pause.mjs': SHIPPED('pause.mjs'), 'race-kit.mjs': SHIPPED('race-kit.mjs'), ...SLOT() });
export const CHANGELOG_LEAD = `Held-out headline for ${NEXT_VERSION}`;
export const changelog = (to = NEXT_VERSION) => `# Changelog: city-driver-starter\n\n## ${to} (2026-12-10)\n\n- **${CHANGELOG_LEAD}**: words after the lead.\n\n## ${SHIPPED_VERSION} (2026-12-09)\n\n- **Old headline for ${SHIPPED_VERSION}**: not new to an owner on ${SHIPPED_VERSION}.\n`;

// The fake GitHub + raw + City zip server. rel: { tag, files: {name: Buffer}, sha: {name: override},
// raw: {name: Buffer served instead}, zip, hold: [names of raw files not answered until releaseHeld()] }. Everything it was asked is in `asked`.
export async function serve(rel) {
  const asked = [];
  const held = [];
  const base = `/repos/${REPO}`;
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p === `/api${base}/releases/latest`) {
      return json(res, 200, { tag_name: rel.tag, name: rel.tag, draft: false, prerelease: false, published_at: '2026-12-10T00:00:00Z', html_url: `https://github.com/${REPO}/releases/tag/${rel.tag}` });
    }
    const listOf = (names) => names.map((name) => ({ name, path: name, type: 'file', sha: rel.sha?.[name] ?? gitSha(rel.files[name]), size: rel.files[name].length }));
    // `rel.more`: files of the release below the folders that the starter's own update asks for (the pieces), by their path
    // in the skill folder. A folder of them is listed as GitHub lists one: its files with git's id, and the folders in it.
    const at = `/api${base}/contents/skills/city-driver-starter/`;
    if (rel.more && p.startsWith(at)) {
      const dir = p.slice(at.length).replace(/\/+$/, '');
      const below = Object.keys(rel.more).filter((n) => n.startsWith(`${dir}/`)).map((n) => n.slice(dir.length + 1));
      if (below.length && dir !== 'scripts') {
        if (u.searchParams.get('ref') !== rel.tag) return json(res, 404, { message: 'Not Found' });
        const entry = (n) => ({ name: n, path: `skills/city-driver-starter/${dir}/${n}`, type: 'file', sha: rel.sha?.[`${dir}/${n}`] ?? gitSha(rel.more[`${dir}/${n}`]), size: rel.more[`${dir}/${n}`].length });
        const dirs = [...new Set(below.filter((n) => n.includes('/')).map((n) => n.split('/')[0]))];
        return json(res, 200, [...below.filter((n) => !n.includes('/')).map(entry), ...dirs.map((n) => ({ name: n, path: `skills/city-driver-starter/${dir}/${n}`, type: 'dir', sha: '2'.repeat(40) }))]);
      }
    }
    // `rel.skills`: files of the release in the folders of other skills (`standing-orders/scripts/piece.mjs`), by their path below skills/.
    const inSkills = `/api${base}/contents/skills/`;
    if (rel.skills && p.startsWith(inSkills)) {
      const dir = p.slice(inSkills.length).replace(/\/+$/, ''); const below = Object.keys(rel.skills).filter((n) => n.startsWith(`${dir}/`)).map((n) => n.slice(dir.length + 1));
      if (below.length) {
        if (u.searchParams.get('ref') !== rel.tag) return json(res, 404, { message: 'Not Found' });
        const dirs = [...new Set(below.filter((n) => n.includes('/')).map((n) => n.split('/')[0]))];
        return json(res, 200, [...below.filter((n) => !n.includes('/')).map((n) => ({ name: n, path: `skills/${dir}/${n}`, type: 'file', sha: rel.sha?.[`${dir}/${n}`] ?? gitSha(rel.skills[`${dir}/${n}`]), size: rel.skills[`${dir}/${n}`].length })), ...dirs.map((n) => ({ name: n, path: `skills/${dir}/${n}`, type: 'dir', sha: '3'.repeat(40) }))]);
      }
    }
    if (p === `/api${base}/contents/skills/city-driver-starter/scripts`) {
      if (u.searchParams.get('ref') !== rel.tag) return json(res, 404, { message: 'Not Found' });
      const names = Object.keys(rel.files).filter((n) => n !== 'CHANGELOG.md');
      return json(res, 200, [...listOf(names), { name: 'selftest-data', path: 'selftest-data', type: 'dir', sha: '0'.repeat(40) }]);
    }
    if (p === `/api${base}/contents/skills/city-driver-starter`) {
      if (u.searchParams.get('ref') !== rel.tag) return json(res, 404, { message: 'Not Found' });
      const out = [{ name: 'scripts', path: 'scripts', type: 'dir', sha: '1'.repeat(40) }];
      if (rel.files['CHANGELOG.md']) out.push(...listOf(['CHANGELOG.md']));
      return json(res, 200, out);
    }
    const other = `/raw/${REPO}/${rel.tag}/skills/`; const theirs = p.startsWith(other) ? p.slice(other.length) : null;
    if (theirs && rel.skills?.[theirs]) {
      if (rel.hold?.includes(theirs)) { held.push({ res, name: theirs }); return; }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(rel.raw?.[theirs] ?? rel.skills[theirs]);
    }
    const rawPrefix = `/raw/${REPO}/${rel.tag}/skills/city-driver-starter/`;
    if (p.startsWith(rawPrefix)) {
      const rest = p.slice(rawPrefix.length);
      const name = rest.startsWith('scripts/') ? rest.slice('scripts/'.length) : rest;
      if (rel.hold?.includes(name)) { held.push({ res, name }); return; } // answered only by releaseHeld()
      if (rel.more?.[rest]) { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(rel.raw?.[rest] ?? rel.more[rest]); }
      const body = rel.raw?.[name] ?? rel.files[name];
      if (!body) { res.writeHead(404); return res.end('404: Not Found'); }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end(body);
    }
    if (p === '/city.zip') {
      if (!rel.zip) { res.writeHead(404); return res.end('no'); }
      res.writeHead(200, { 'content-type': 'application/zip' });
      return res.end(rel.zip);
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}`;
  return {
    asked, port,
    env: { CITY_STARTER_UPDATE_API: `${url}/api`, CITY_STARTER_UPDATE_RAW: `${url}/raw`, CITY_STARTER_UPDATE_CITY_ZIP: `${url}/city.zip` },
    // answer every held raw request now (with the file's bytes)
    releaseHeld: () => { rel.hold = []; for (const h of held.splice(0)) { h.res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); h.res.end(rel.raw?.[h.name] ?? rel.files[h.name] ?? rel.more?.[`scripts/${h.name}`] ?? rel.skills?.[h.name]); } },
    held,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}

// A 127.0.0.1 port nothing listens on: open one, note it, close it.
export async function deadPort() {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  await new Promise((r) => s.close(() => r()));
  return port;
}

// Every file under dir (relative path -> sha256 of its bytes), links named as links.
export function tree(dir, { skip = [] } = {}) {
  const out = {};
  const walk = (d, rel) => {
    let names = [];
    try { names = fs.readdirSync(d); } catch { return; }
    for (const n of names.sort()) {
      const r = rel ? `${rel}/${n}` : n;
      if (skip.some((s) => (typeof s === 'string' ? r === s || r.startsWith(s + '/') : s.test(r)))) continue;
      const f = path.join(d, n);
      const st = fs.lstatSync(f);
      if (st.isSymbolicLink()) out[r] = 'link:' + fs.readlinkSync(f);
      else if (st.isDirectory()) { out[r + '/'] = 'dir'; walk(f, r); }
      else out[r] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    }
  };
  walk(dir, '');
  return out;
}
export function treeDiff(a, b) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return keys.filter((k) => a[k] !== b[k]).map((k) => (k in a ? (k in b ? `changed ${k}` : `gone ${k}`) : `new ${k}`));
}

// A driver's folder for update: driver.mjs + pause.mjs (the shipped ones), optionally race-kit.mjs,
// a driver.json naming the City skill folder next to it, and the owner's files update must never touch.
export function updateFolder({ cityVersion = '2026-12-04T15:18:53Z', raceKit = false, owned = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-upd-')));
  const dir = path.join(root, 'my-driver');
  fs.mkdirSync(dir);
  for (const f of ['driver.mjs', 'pause.mjs', ...(raceKit ? ['race-kit.mjs'] : [])]) fs.copyFileSync(path.join(SCRIPTS, f), path.join(dir, f));
  const city = installCity(path.join(root, 'skills'), cityVersion);
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ skillDir: city, agentId: 'agent-test-1', mode: 'gather', jobs: ['pine_logs'], keep: [], food: [], tickSeconds: 60, maxRunHours: 24 }, null, 2) + '\n');
  if (owned) {
    fs.writeFileSync(path.join(dir, 'log.jsonl'), '{"t":"2026-12-09T00:00:00.000Z","event":"start","dryRun":false,"mode":"gather"}\n{"t":"2026-12-09T00:01:00.000Z","event":"stop","why":"signal"}\n');
    fs.writeFileSync(path.join(dir, 'log.jsonl.1'), '{"t":"2026-12-08T00:00:00.000Z","event":"start"}\n');
    // a status.json of a driver that stopped a day ago (no live process)
    fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ state: 'stopped', pid: 999999, at: '2026-12-08T00:00:00.000Z', t: '2026-12-08T00:00:00.000Z' }) + '\n');
    fs.writeFileSync(path.join(dir, 'PAUSE'), JSON.stringify({ by: 'owner', at: '2026-12-08T00:00:00.000Z', until: '2026-12-08T00:30:00.000Z' }) + '\n');
    fs.writeFileSync(path.join(dir, 'RELEASED'), JSON.stringify({ released: true, for: '2026-12-08T00:00:00.000Z' }) + '\n');
    fs.writeFileSync(path.join(dir, 'journal.md'), '- an old journal line\n');
  }
  return { root, dir, city };
}
