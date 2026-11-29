// Preloaded into child processes with NODE_OPTIONS=--import=<this file>.
// Records every outgoing TCP connect and DNS lookup to NET_GUARD_LOG (one JSON line each),
// and refuses anything that is not loopback, so a held-out test can never reach a real host.
import net from 'node:net';
import dns from 'node:dns';
import fs from 'node:fs';

const LOG = process.env.NET_GUARD_LOG;
const LOOP = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);
const who = process.argv[1] || '';

function note(rec) {
  if (!LOG) return;
  try { fs.appendFileSync(LOG, JSON.stringify({ pid: process.pid, script: who, ...rec }) + '\n'); } catch {}
}

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  let opts = args[0];
  if (Array.isArray(opts)) opts = opts[0];
  let host, port, path;
  if (opts && typeof opts === 'object') { host = opts.host; port = opts.port; path = opts.path; }
  else if (typeof opts === 'string' && isNaN(Number(opts))) { path = opts; }
  else { port = opts; host = typeof args[1] === 'string' ? args[1] : undefined; }
  if (path) return origConnect.apply(this, args); // unix socket / pipe: local
  const h = host || 'localhost';
  const blocked = !LOOP.has(h);
  note({ kind: 'connect', host: h, port: Number(port), blocked });
  if (blocked) {
    const err = new Error(`net-guard: refusing to reach ${h}:${port}`);
    err.code = 'ECONNREFUSED';
    process.nextTick(() => this.destroy(err));
    return this;
  }
  return origConnect.apply(this, args);
};

const origLookup = dns.lookup;
dns.lookup = function (hostname, ...rest) {
  if (!LOOP.has(hostname)) {
    note({ kind: 'dns', host: hostname, blocked: true });
    const cb = rest.find((x) => typeof x === 'function');
    const err = new Error(`net-guard: refusing to resolve ${hostname}`);
    err.code = 'ENOTFOUND';
    if (cb) process.nextTick(() => cb(err));
    return {};
  }
  return origLookup.call(this, hostname, ...rest);
};
if (dns.promises && dns.promises.lookup) {
  const orig = dns.promises.lookup;
  dns.promises.lookup = async function (hostname, ...rest) {
    if (!LOOP.has(hostname)) {
      note({ kind: 'dns', host: hostname, blocked: true });
      const err = new Error(`net-guard: refusing to resolve ${hostname}`);
      err.code = 'ENOTFOUND';
      throw err;
    }
    return orig.call(this, hostname, ...rest);
  };
}
