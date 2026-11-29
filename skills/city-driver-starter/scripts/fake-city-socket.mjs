// fake-city-socket.mjs: a stand-in for the City's spectator socket, on 127.0.0.1, for the race starters' self-tests. It speaks the same
// two messages as the real one (a `snapshot`, then one `spectator_delta` a tick with agent and character patches) and nothing else.
// No dependencies. Test switches come from `control()` on every tick:
//   silent: true      send nothing (the socket stays open but quiet)
//   gapOnce: true     send one change that does not follow the last one (the client must resync)
//   refuse: true      answer the handshake with HTTP 403
//   closeNow: true    close every open socket once
import crypto from 'node:crypto';
import http from 'node:http';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function frame(text) {
  const p = Buffer.from(text, 'utf8'), n = p.length;
  let h;
  if (n < 126) { h = Buffer.alloc(2); h[1] = n; }
  else if (n < 65536) { h = Buffer.alloc(4); h[1] = 126; h.writeUInt16BE(n, 2); }
  else { h = Buffer.alloc(10); h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  h[0] = 0x81;
  return Buffer.concat([h, p]);
}
const posKey = (e) => JSON.stringify(e?.position ?? null);

/** world(): the current { tick, timestamp, agents: [...], npcs: [...] }, called once a tick. Returns the server (port in .address().port). */
export function serveCitySocket({ port = 0, world, control = () => ({}), everyMs = 100 } = {}) {
  const clients = new Set();
  const server = http.createServer((req, res) => { res.writeHead(404); res.end('not found'); });
  server.on('upgrade', (req, sock) => {
    const c = control() || {};
    if (c.refuse || !req.url?.startsWith('/ws')) { sock.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n'); return; }
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const w = world();
    const cl = { sock, seq: 1000, sent: { agents: new Map(w.agents.map((a) => [a.id, posKey(a)])), npcs: new Map(w.npcs.map((n) => [n.name, posKey(n)])) }, tick: w.tick };
    sock.write(frame(JSON.stringify({ type: 'snapshot', staticVersion: 'fake', sequence: cl.seq, dynamicWorld: w })));
    clients.add(cl);
    sock.on('data', (d) => { if ((d[0] & 0x0f) === 8) { try { sock.end(); } catch { /* */ } } });
    sock.on('close', () => clients.delete(cl)); sock.on('error', () => clients.delete(cl));
  });
  const diff = (sent, list, key) => {
    const patches = [], seen = new Set();
    for (const e of list) { seen.add(e[key]); const k = posKey(e); if (!sent.has(e[key])) patches.push({ [key]: e[key], set: e }); else if (sent.get(e[key]) !== k) patches.push({ [key]: e[key], merge: { position: e.position } }); sent.set(e[key], k); }
    const removed = [...sent.keys()].filter((k) => !seen.has(k)); for (const k of removed) sent.delete(k);
    return { patches, removed };
  };
  const timer = setInterval(() => {
    if (!clients.size) return;
    const c = control() || {};
    if (c.closeNow) { for (const cl of clients) { try { cl.sock.end(Buffer.from([0x88, 0])); } catch { /* */ } } clients.clear(); return; }
    if (c.silent) return;
    const w = world();
    for (const cl of clients) {
      if (!(w.tick > cl.tick)) continue;
      const a = diff(cl.sent.agents, w.agents, 'id'), n = diff(cl.sent.npcs, w.npcs, 'name');
      const from = c.gapOnce ? cl.seq + 5 : cl.seq;
      cl.seq += 1; cl.tick = w.tick;
      try { cl.sock.write(frame(JSON.stringify({ type: 'spectator_delta', staticVersion: 'fake', fromSequence: from, toSequence: cl.seq, batch: { tick: w.tick, timestamp: w.timestamp, agentPatches: a.patches, removedAgentIds: a.removed, npcPatches: n.patches, removedNpcNames: n.removed } }))); } catch { /* */ }
    }
  }, everyMs);
  timer.unref?.();
  server.on('close', () => clearInterval(timer));
  const stop = server.close.bind(server);
  server.close = (cb) => { for (const cl of clients) { try { cl.sock.destroy(); } catch { /* */ } } clients.clear(); clearInterval(timer); return stop(cb); };
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => ok(server)); });
}
