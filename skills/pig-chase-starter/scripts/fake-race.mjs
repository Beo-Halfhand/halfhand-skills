#!/usr/bin/env node
// fake-race.mjs: serves a made-up pig race feed on localhost, in the same shape as the real /api/live.
//   node fake-race.mjs --port 8799 [--world /tmp/w.json] [--reset] [--no-race] [--space central]
// Point chase.json "feedUrl" (or PIG_FEED_URL) at http://127.0.0.1:8799/api/live. The world moves one step
// per read. Pair it with fake-city.mjs (MCITY_HELPER) and the same FAKE_WORLD file.
import http from 'node:http';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FILE, fresh, load, save, advance, feedJson, lock, unlock } from './fake-world.mjs';

export function serve({ port = 0, reset = false, noRace = false, space } = {}) {
  if (reset || !fs.existsSync(FILE())) save(fresh({ noRace, space }));
  const server = http.createServer(async (req, res) => {
    if (req.url?.startsWith('/api/live')) {
      lock(); let w, r; try { w = load(); w.feedReads = (w.feedReads ?? 0) + 1; r = advance(w); save(w); } finally { unlock(); }   // feedReads: tests count how often the race is read
      if (w.feedDelayMs && w.step >= (w.delayFromStep ?? 0)) await new Promise((o) => setTimeout(o, w.feedDelayMs));      // tests only: a slow feed, so a stop or a deadline can arrive mid-read
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(feedJson(w, r)));
    }
    res.writeHead(404); res.end('not found');
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => ok(server)); });
}
let isMain = false;
try { isMain = !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { /* */ }
if (isMain) {
  const a = process.argv.slice(2), get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  if (get('--world')) process.env.FAKE_WORLD = get('--world');
  serve({ port: Number(get('--port') || 8799), reset: a.includes('--reset'), noRace: a.includes('--no-race'), space: get('--space') })
    .then((s) => console.error(`fake pig race on http://127.0.0.1:${s.address().port}/api/live (world file ${FILE()})`))
    .catch((e) => { console.error(e.code === 'EADDRINUSE' ? `port ${a.includes('--port') ? a[a.indexOf('--port') + 1] : 'default'} is already in use: stop the other fake server or pick another --port` : e.message); process.exit(1); });
}
