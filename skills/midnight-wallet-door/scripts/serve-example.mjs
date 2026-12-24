#!/usr/bin/env node
// Serves the skill folder on localhost (127.0.0.1 only) so the example page can load its modules. No dependencies.
//   node scripts/serve-example.mjs [port]     then open http://127.0.0.1:8080/example/?pretend
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

export function serve(port = 8080, root = ROOT) {
  const server = http.createServer((req, res) => {
    let p;
    try { p = path.normalize(path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))); } catch { res.writeHead(400).end('bad address'); return; }
    if (!p.startsWith(root + path.sep) && p !== root) { res.writeHead(403).end('no'); return; }
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    if (!/\.(html|js|css)$/.test(p) || !fs.existsSync(p)) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)], 'cache-control': 'no-store' });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => ok(server)); });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 8080);
  try { await serve(port); } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    console.error(`Port ${port} is taken by something else. Try another: node scripts/serve-example.mjs ${port + 1}`); process.exit(1);
  }
  console.log(`serving on http://127.0.0.1:${port}/example/?pretend  (Ctrl+C to stop)`);
  console.log(`with your own wallets (references/wallet-checklist.md): http://127.0.0.1:${port}/example/sends.html?real&net=preview`);
}
