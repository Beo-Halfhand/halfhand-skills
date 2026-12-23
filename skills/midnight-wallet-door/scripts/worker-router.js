// midnight-wallet-door, the server side (optional): one address for every network. Use it only when each network is its own
// deployment (its own Cloudflare Worker, contracts, house wallet, indexer) and you want people to keep one URL. If your page
// holds a table of contract addresses per network and uses the indexer the wallet gives it, you don't need this.
//
// The front Worker is one network's deployment (`here`) and holds a service binding to each other network's Worker. A request
// for another network goes to that Worker with the same URL and origin, so saves, CSP 'self' and same-origin checks all hold.
// Everything else is answered by the front Worker as before.
//
//   import { routeByNetwork } from './worker-router.js';
//   const r = await routeByNetwork(request, env, { here: 'preprod', bindings: { preview: 'NET_PREVIEW' }, keep: [/^\/admin(\/|$)/] });
//   if (r) return r;
//
// Which network a request is for, in this order:
//   1. the header x-mn-net, which your page's own fetches should send (`headers: { 'x-mn-net': here }`). Two tabs share one
//      cookie: without the header, a tab still on Preview would have its calls answered by Preprod after the other tab moved.
//      A header naming a network that isn't served here gets 421, never another network's answer.
//      A browser can't put a header on a WebSocket: a socket names its network in its address instead (?net=preview), and gets
//      421 if it doesn't. EventSource, images and forms can't send the header either: use fetch() for what differs per network.
//   2. the mn_net cookie, which wallet-net.js sets when the page moves. That is how a page load finds its network.
//   3. neither: the front Worker answers.
// ?net=<id> on a GET sets the cookie and redirects to the same page without it (a link that opens the page on a network).
// Your own answers that differ per network need the same marks, or a browser that moved shows the old network's saved copy:
//   return perNetwork(await myAnswer(request));
// `keep`: paths the front always answers itself, ?net= and all. Mainnet is never routed to, whatever the bindings say.
import { NETWORKS } from '../door/networks.js';

export const COOKIE = 'mn_net';
export const HEADER = 'x-mn-net';
const FORWARDED = 'x-mn-net-front';
const known = (id) => Object.hasOwn(NETWORKS, id) && NETWORKS[id].test === true;

export function cookieNetwork(request) {
  const m = /(?:^|;\s*)mn_net=([a-z0-9-]{1,32})(?:;|$)/.exec(request.headers.get('cookie') ?? '');
  return m && known(m[1]) ? m[1] : null;
}

const REFUSED = () => new Response('This address does not serve that network.', { status: 421, headers: { 'cache-control': 'no-store' } });

/** Marks an answer that differs per network, so no cache hands it to the other one. An answer already private or no-store keeps its own rule. */
export function perNetwork(res) {
  if (res.status === 101 || res.webSocket) return res; // a socket is not cached, and can't be wrapped
  const out = new Response(res.body, res);
  const vary = (out.headers.get('vary') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const h of ['Cookie', HEADER]) if (!vary.some((x) => x === '*' || x.toLowerCase() === h.toLowerCase())) vary.push(h);
  out.headers.set('vary', vary.join(', '));
  if (!/\b(private|no-store)\b/i.test(out.headers.get('cache-control') ?? '')) out.headers.set('cache-control', 'private, no-cache');
  return out;
}

export async function routeByNetwork(request, env, { here, bindings = {}, keep = [] } = {}) {
  const url = new URL(request.url);
  const bound = (id) => { const b = known(id) && Object.hasOwn(bindings, id) ? env?.[bindings[id]] : null; return typeof b?.fetch === 'function' ? b : null; };
  if (keep.some((re) => re.test(url.pathname))) return null;
  const socket = /^websocket$/i.test(request.headers.get('upgrade') ?? '');
  const page = (request.headers.get(HEADER) || (socket && url.searchParams.get('net')) || '').trim().toLowerCase(); // the network the page itself says it is on
  if (socket && !page) return REFUSED(); // two tabs share the cookie, so it can't say which one is asking
  const asked = url.searchParams.get('net');
  if (asked !== null && !page && request.method === 'GET') { // a page's own call may have a `net` of its own
    const id = asked.trim().toLowerCase();
    if ((id === here && known(id)) || bound(id)) {
      url.searchParams.delete('net');
      // The whole address, not only its path: a path that starts with // would send the browser to another site.
      return new Response(null, { status: 302, headers: { location: url.href, 'set-cookie': `${COOKIE}=${id}; Path=/; Max-Age=31536000; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`, 'cache-control': 'no-store' } });
    }
  }
  if (request.headers.get(FORWARDED)) return page && page !== here ? REFUSED() : null; // already forwarded once: never a loop
  const want = page || cookieNetwork(request);
  if (!want || want === here) return null;
  const to = bound(want);
  if (!to) return page ? REFUSED() : null; // a cookie for a network that isn't here: the front answers, and the page says so
  const fwd = new Request(request);
  fwd.headers.set(FORWARDED, here);
  return perNetwork(await to.fetch(fwd));
}
