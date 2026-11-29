// Preloaded into every child (NODE_OPTIONS=--import). Records every outgoing
// connection attempt to $HELDOUT_NET_LOG and refuses anything not on loopback.
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns';
import fs from 'node:fs';

const LOG = process.env.HELDOUT_NET_LOG;
const loop = (h) => h === undefined || h === null || h === '' || h === '127.0.0.1' || h === 'localhost' || h === '::1';
function note(kind, host, port) {
  if (!LOG) return;
  try { fs.appendFileSync(LOG, JSON.stringify({ pid: process.pid, kind, host: String(host), port: port == null ? null : String(port), argv: process.argv.slice(1).join(' ') }) + '\n'); } catch {}
}
function target(args) {
  const a = args[0];
  if (Array.isArray(a)) return target(a);
  if (a && typeof a === 'object') return { host: a.host ?? a.hostname ?? (a.path ? 'ipc' : undefined), port: a.port, path: a.path };
  if (typeof a === 'number' || /^\d+$/.test(String(a))) return { host: typeof args[1] === 'string' ? args[1] : '127.0.0.1', port: a };
  if (typeof a === 'string') return { host: 'ipc', path: a };
  return {};
}
function wrap(obj, name, kind) {
  const orig = obj[name];
  if (typeof orig !== 'function') return;
  obj[name] = function (...args) {
    const t = target(args);
    if (t.host === 'ipc') return orig.apply(this, args);
    note(kind, t.host, t.port);
    if (!loop(t.host)) throw new Error(`held-out net guard: refused ${kind} to ${t.host}:${t.port}`);
    return orig.apply(this, args);
  };
}
wrap(net.Socket.prototype, 'connect', 'net');
wrap(net, 'connect', 'net');
wrap(net, 'createConnection', 'net');
wrap(tls, 'connect', 'tls');
const origLookup = dns.lookup;
dns.lookup = function (host, ...rest) {
  if (!loop(host)) { note('dns', host, null); const cb = rest[rest.length - 1]; const e = new Error(`held-out net guard: refused dns ${host}`); e.code = 'ENOTFOUND'; if (typeof cb === 'function') return process.nextTick(cb, e); throw e; }
  return origLookup.call(this, host, ...rest);
};
if (dns.promises) { const o = dns.promises.lookup; dns.promises.lookup = async (h, ...r) => { if (!loop(h)) { note('dns', h, null); const e = new Error('held-out net guard: refused dns ' + h); e.code = 'ENOTFOUND'; throw e; } return o.call(dns.promises, h, ...r); }; }
