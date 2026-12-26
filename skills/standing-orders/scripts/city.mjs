// city.mjs: the only file here that talks to the City. It runs the City's own skill (scripts/mcity-control.mjs) and reads the public board.
// A driver with its own City calls can hand over an object with the same functions and not use this file: references/driver.md, "Your own City object".
//
// Of all the City's commands it knows eight, and only one of them trades: accept-trade.
//   trade-offers · inventory · context · definition · lease-status · accept-trade, and with "driver": "none" also connect · disconnect
// From mcity-signup.mjs it runs crystal-transfers, which only reads your weekly crystal limit.
import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMap, isOfferId } from './shapes.mjs';

export const BOARD_URL = 'https://midnight.city/observer/api/trade-offers';
// Texts of the City's helper from before it sends anything (checked in its source for accept-trade). At the start only: an error from the City itself starts with its number.
const NOBODY = /^(?:Error: )?(?:not connected|direct-control lease expired|direct-control lease is no longer active|control session changed)/i;
const NO_CONFIG = /^(?:Error: )?missing required config/i;

/** The node program for the City's skill: the one that runs this, or after an upgrade removed it, another one that is Node 20 or newer. */
let other = null;
export function nodeNow({ own = process.execPath, from = process.argv0, PATH = process.env.PATH ?? '', there = fs.existsSync, ask = (f) => execFileSync(f, ['-p', 'process.versions.node'], { encoding: 'utf8', timeout: 10_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }) } = {}) {
  if (there(own)) return own; if (other && there(other)) return other; other = null; const name = process.platform === 'win32' ? 'node.exe' : 'node';
  for (const f of new Set([from ?? '', ...PATH.split(path.delimiter).map((d) => path.join(d, name)), ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'])])) { if (!path.isAbsolute(f) || !there(f)) continue; try { if (Number(String(ask(f)).trim().split('.')[0]) >= 20) { other = f; break; } } catch { /* the next one */ } }
  return other;
}
export function makeCity({ folder, agent, driver = 'beside', boardUrl = BOARD_URL, timeoutMs = 60_000, whenBusy = 'wait', node = null, mark = null }) {
  const run = (script, args, ms = timeoutMs) => new Promise((done) => {
    const program = node ?? nodeNow(); if (!program) return done({ ok: false, timedOut: false, text: 'not connected: no node', why: 'the program "node" is gone from this computer (an upgrade?). Install Node.js 20 or newer again' });   // nothing left this machine
    execFile(program, [path.join(folder, 'scripts', script), ...args], { cwd: folder, timeout: ms, maxBuffer: 32 << 20, windowsHide: true }, (err, stdout, stderr) => {
      let json = null; try { json = JSON.parse(stdout); } catch { /* not JSON: an error below */ }
      const text = String(stderr || '').trim();
      done(err || json === null ? { ok: false, timedOut: err?.killed === true, text, why: plain(text, err) } : { ok: true, json });
    });
  });
  const plain = (t, err) => (NOBODY.test(t) ? 'nobody has hold of the agent right now (its driver is paused or not running)'
    : NO_CONFIG.test(t) ? 'the City\'s skill has no API token yet (its .env file)'
      : err?.killed ? 'the City took too long to answer' : err?.code === 'ENOENT' ? 'the City\'s skill is not in that folder'
        : /^(?:Error: )?(\d{3})\b/.test(t) ? `the City answered with an error (${/(\d{3})/.exec(t)[1]})` : 'the City\'s skill gave an error');
  let mine = false;   // true = this program connected, so this program lets go

  const city = {
    /** Take hold of the agent for one look, only when the owner said no driver runs it. → { ok } or { ok: false, why } */
    async begin() {
      const s = await run('mcity-control.mjs', ['lease-status']);
      if (!s.ok) return s;
      const l = s.json, there = l.connected === true && l.expired !== true;
      if (there && l.lease?.agentId !== agent) return { ok: false, why: 'the City\'s skill folder is holding another agent, not the one in your rules' };
      const name = (x) => (typeof x?.sessionId === 'string' ? crypto.createHash('sha256').update(x.sessionId).digest('hex').slice(0, 16) : null);
      const ours = () => { if (driver !== 'none' || mark === null) return false; try { const m = fs.readFileSync(mark, 'utf8').trim(); return m !== '' && m === name(l.lease); } catch { return false; } };   // this very connection, not one the owner made since
      if (there) { mine = ours(); return { ok: true }; }   // a look that was killed left it: this one lets go
      if (driver !== 'none') return { ok: false, why: 'nobody has hold of the agent right now (its driver is paused or not running)' };
      const c = await run('mcity-control.mjs', ['connect', agent]);
      if (!c.ok || c.json.connected !== true) return { ok: false, why: `could not connect to your agent: ${c.why ?? 'no clear answer'}` };
      mine = true; if (mark && name(c.json.lease)) fs.writeFileSync(mark, `${name(c.json.lease)}\n`);
      return { ok: true };
    },
    async end() { if (!mine) return; mine = false; const r = await run('mcity-control.mjs', ['disconnect']); if (mark && (r.ok || NOBODY.test(r.text))) fs.rmSync(mark, { force: true }); },

    async offers(item = null) {
      const r = await run('mcity-control.mjs', ['trade-offers', ...(item ? ['--item', item] : [])]);
      return !r.ok ? { ok: false, why: r.why } : Array.isArray(r.json.offers) ? { ok: true, offers: r.json.offers } : { ok: false, why: 'the City\'s list of offers looks different than expected' };
    },
    async bag() {
      const r = await run('mcity-control.mjs', ['inventory', agent]); if (!r.ok) return { ok: false, why: r.why };
      const items = isMap(r.json.inventory) ? r.json.inventory : isMap(r.json.items) ? r.json.items : null;
      return items ? { ok: true, items } : { ok: false, why: 'the bag looks different than expected' };
    },
    /** One accept. `sent: false` only when it is sure that nothing left this machine.
     *  "failed" is never proof that it didn't happen: the event names no offer, and the helper can end with a 4xx after the accept went out. */
    async accept(offerId) {
      if (!isOfferId(offerId)) return { sent: false, status: 'failed', reason: 'bad offer id' };
      const r = await run('mcity-control.mjs', ['accept-trade', offerId], 90_000);
      if (!r.ok) {
        if (NOBODY.test(r.text) || NO_CONFIG.test(r.text)) return { sent: false, status: 'failed', reason: r.why };
        const code = Number(/^(?:Error: )?(\d{3})\b/.exec(r.text)?.[1]);
        if (code >= 400 && code < 500 && code !== 408 && code !== 429) return { sent: true, status: 'failed', reason: /"(?:error|reason|code)"\s*:\s*"([A-Za-z0-9_ .-]{1,60})"/.exec(r.text)?.[1] ?? `error ${code}` };
        return { sent: true, status: 'unknown', reason: r.why };
      }
      const o = r.json.outcome;
      if (o?.status === 'confirmed' && o.confirmed === true && o.offerId === offerId) return { sent: true, status: 'confirmed', received: { item: o.receivedItemId, qty: o.receivedQuantity } };
      if (o?.status === 'failed' && o.resolved === true) return { sent: true, status: 'failed', reason: typeof o.reason === 'string' ? o.reason : 'no reason given' };
      return { sent: true, status: 'unknown', reason: 'the City gave no clear answer' };
    },
    /** null = free, else why the agent should be left alone for now. */
    async free() {
      const r = await run('mcity-control.mjs', ['context', agent]); if (!r.ok) return r.why;
      const a = r.json.agent; if (!isMap(a)) return 'what the agent is doing can\'t be read';
      if (a.activeModule?.locksCommonActions) return 'the agent is in a live event';
      return whenBusy !== 'go' && (a.activeAction || a.isPerformingJob) ? 'the agent is busy with a job' : null;
    },
    /** Does the City know this item? true, false, or null = can't say. */
    async knows(item) { const r = await run('mcity-control.mjs', ['definition', 'item', item]); return r.ok ? true : /\b404\b|not found|unknown/i.test(r.text) ? false : null; },
    /** The City's own weekly crystal limit, read with the owner's saved login. null = it can't be seen from here. */
    async allowance() {
      if (!fs.existsSync(path.join(folder, 'scripts', 'mcity-signup.mjs'))) return null;
      const r = await run('mcity-signup.mjs', ['crystal-transfers'], 30_000); if (!r.ok) return null;
      const j = r.json; if (j.agentId !== agent || typeof j.allowed !== 'boolean' || !Number.isSafeInteger(j.weeklyCrystalLimit) || !Number.isSafeInteger(j.usedLastSevenDays)) return null;
      return { allowed: j.allowed, limit: j.weeklyCrystalLimit, used: j.usedLastSevenDays, left: j.allowed ? Math.max(0, j.weeklyCrystalLimit - j.usedLastSevenDays) : 0 };
    },
    board: (item, cursor) => readBoard(boardUrl, item, cursor),
  };
  return city;
}

/** One page of the public board for one item. No key, no agent. */
export async function readBoard(url, item, cursor = null) {
  try {
    let j;
    if (url.startsWith('file:')) { j = JSON.parse(fs.readFileSync(fileURLToPath(url), 'utf8')); }
    else {
      const u = new URL(url); u.searchParams.set('itemId', item); if (cursor) u.searchParams.set('cursor', cursor);
      const r = await fetch(u, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'standing-orders (reads the public board)', accept: 'application/json' } });
      if (!r.ok) return { ok: false, why: `the public board answered with an error (${r.status})` };
      j = await r.json();
    }
    if (!Array.isArray(j?.offers)) return { ok: false, why: 'the public board looks different than expected' };
    return { ok: true, offers: j.offers.filter((o) => o?.giveItemId === item || o?.wantItemId === item), next: typeof j.nextCursor === 'string' ? j.nextCursor : null };
  } catch { return { ok: false, why: 'the public board could not be read' }; }
}
