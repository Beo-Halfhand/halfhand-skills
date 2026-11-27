#!/usr/bin/env node
// fake-game.mjs: serves a made-up patrol-dog game on localhost: /rules.json, /grid.json, /dog-lap.json, the city feed
// at /bootstrap, and /status (how the made-up judge sees your agent).
//   node fake-game.mjs --port 8798 [--world /tmp/w.json] [--reset] [--space central] [--gate-step N]
// Point tail.json at it: "rulesUrl": "http://127.0.0.1:8798/rules.json", "feedUrl": "http://127.0.0.1:8798/bootstrap".
import http from 'node:http';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FILE, RULES, GRID, LAP, fresh, load, save, advance, bootstrap, status } from './fake-world.mjs';

export function serve({ port = 0, reset = false, space, gateStep } = {}) {
  if (reset || !fs.existsSync(FILE())) save(fresh({ space, gateStep }));
  const server = http.createServer(async (req, res) => {
    const u = req.url || '', send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.startsWith('/rules-nomap.json')) { const { map, ...r } = RULES; return send(r); }
    if (u.startsWith('/rules.json')) return send(RULES);
    if (u.startsWith('/grid.json')) return send(GRID);
    if (u.startsWith('/dog-lap.json')) { if (load().noLap) { res.writeHead(404); return res.end('not found'); } return send(LAP); }
    if (u.startsWith('/status')) return send(status(load()));
    if (u.startsWith('/bootstrap')) { const w = load(), r = advance(w); save(w); if (w.feedDelayMs && w.step >= (w.delayFromStep ?? 0)) await new Promise((o) => setTimeout(o, w.feedDelayMs)); return send(bootstrap(w, r)); }   // feedDelayMs: tests only, a slow feed
    res.writeHead(404); res.end('not found');
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => ok(server)); });
}
let isMain = false;
try { isMain = !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { /* */ }
if (isMain) {
  const a = process.argv.slice(2), get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  if (get('--world')) process.env.FAKE_WORLD = get('--world');
  serve({ port: Number(get('--port') || 8798), reset: a.includes('--reset'), space: get('--space'), gateStep: get('--gate-step') ? Number(get('--gate-step')) : undefined })
    .then((s) => console.error(`fake patrol game on http://127.0.0.1:${s.address().port} (world file ${FILE()})`))
    .catch((e) => { console.error(e.code === 'EADDRINUSE' ? `port ${a.includes('--port') ? a[a.indexOf('--port') + 1] : 'default'} is already in use: stop the other fake server or pick another --port` : e.message); process.exit(1); });
}
