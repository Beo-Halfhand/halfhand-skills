// PUP-08 (stale feed), PUP-09 (a test feed never opens the real City socket), PUP-12 (another space: no move, says why)
import net from 'node:net';
import * as L from './lib.mjs';

const { assert } = L;
const LIVE = ['--config', 'tail.json', '--minutes', '0.1', '--fast'];

async function liveWith(patch, cfg = {}) {
  const d = L.tmpDir('feed'); const g = await L.startGame(d); L.writeConfig(d, cfg);
  if (patch) L.patchWorld(g.world, patch);
  const r = await L.run(LIVE, { cwd: d, env: L.fakeEnv(d, g) });
  assert(!r.timedOut, 'did not end');
  return { d, g, r, v: L.verbs(L.calls(g.world)), log: L.logLines(d) };
}

const REAL_CITY = /(^|\.)midnight\.city$/i;

export const tests = [
  {
    name: '[PUP-08] a feed snapshot older than the default maxFeedAgeSeconds (10 min old vs 120 s) sends nothing and logs `stale feed`',
    async fn() {
      const { v, log } = await liveWith({ staleMs: 600000 });
      assert(!v.includes('move-tile'), `sent move-tile on a stale feed: ${v.join(' ')}`);
      assert(log.some((l) => /stale feed/.test(JSON.stringify(l))), 'no log line says "stale feed"');
    },
  },
  {
    name: '[PUP-08] the limit is maxFeedAgeSeconds from the config: a 5-minute-old feed is stale at 240 s, and acted on at 3600 s',
    async fn() {
      const [tight, loose] = await Promise.all([
        liveWith({ staleMs: 300000 }, { maxFeedAgeSeconds: 240 }),
        liveWith({ staleMs: 300000 }, { maxFeedAgeSeconds: 3600 }),
      ]);
      assert(!tight.v.includes('move-tile'), `maxFeedAgeSeconds 240, feed 300 s old: sent move-tile`);
      assert(tight.log.some((l) => /stale feed/.test(JSON.stringify(l))), 'maxFeedAgeSeconds 240, feed 300 s old: no "stale feed" line');
      assert(!loose.log.some((l) => /stale feed/.test(JSON.stringify(l))), 'maxFeedAgeSeconds 3600, feed 300 s old: still says "stale feed"');
      assert(loose.v.includes('move-tile'), `maxFeedAgeSeconds 3600, feed 300 s old: no move-tile (sent ${loose.v.join(' ')})`);
    },
  },
  {
    name: '[PUP-09] with PUP_FEED_URL set and no CITY_SOCKET_URL (test mode off), check, rules, --dry-run and --watch never open the real City socket',
    async fn() {
      const d = L.tmpDir('p09'); const g = await L.startGame(d); L.writeConfig(d); // citySocket left at its default (the real socket)
      const env = L.fakeEnv(d, g);
      delete env.CITY_STARTER_TEST; // so the test-mode refusal of real hosts cannot be what keeps it away
      const runs = [
        ['check'], ['rules'], ['--dry-run'],
        ['--dry-run', '--minutes', '0.1'],
        ['--watch', '--minutes', '0.1'],
      ];
      await Promise.all(runs.map((a) => L.run(['--config', 'tail.json', ...a], { cwd: d, env, timeoutMs: 60000 })));
      const real = L.netLog(d).filter((r) => REAL_CITY.test(r.host || ''));
      assert(real.length === 0, `the runner tried to reach the real City: ${L.fmt(real)}`);
      const sock = L.logLines(d).filter((l) => (l.event === 'feed_source' && l.source === 'city-socket') || (l.event === 'start' && l.socket === true));
      assert(sock.length === 0, `the log shows the socket on: ${L.fmt(sock)}`);
      assert(L.logLines(d).some((l) => l.event === 'start'), 'no run started (nothing was tested)');
    },
  },
  {
    name: '[PUP-09] control: with CITY_SOCKET_URL set to a local listener the runner does open that socket (so the check above can see one)',
    async fn() {
      let hits = 0;
      const srv = net.createServer((s) => { hits++; s.on('error', () => {}); setTimeout(() => s.destroy(), 200); });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      L.onCleanup(() => new Promise((r) => srv.close(() => r())));
      const d = L.tmpDir('p09c'); const g = await L.startGame(d); L.writeConfig(d);
      const env = L.fakeEnv(d, g, { CITY_SOCKET_URL: `ws://127.0.0.1:${srv.address().port}/observer/ws?space=central` });
      await L.run(['--config', 'tail.json', '--watch', '--minutes', '0.1', '--fast'], { cwd: d, env });
      assert(hits > 0, 'the runner never opened the socket named in CITY_SOCKET_URL');
    },
  },
  {
    name: '[PUP-12] the City puts the agent in another space (ctxSpace forest): no move, and the log says why',
    async fn() {
      const { v, log } = await liveWith({ ctxSpace: 'forest' });
      assert(!v.includes('move-tile'), `sent move-tile: ${v.join(' ')}`);
      const why = log.filter((l) => (l.event === 'wait' || l.event === 'note') && /forest/.test(JSON.stringify(l)));
      assert(why.length > 0, `no wait/note line names the other space (lines: ${L.fmt([...new Set(log.map((l) => l.why || l.note).filter(Boolean))])})`);
    },
  },
  {
    name: '[PUP-12] the dog is in another space than the agent (dogSpace forest): no move, and the log says why',
    async fn() {
      const { v, log } = await liveWith({ dogSpace: 'forest' });
      assert(!v.includes('move-tile'), `sent move-tile: ${v.join(' ')}`);
      const why = log.filter((l) => (l.event === 'wait' || l.event === 'note') && /forest|space/.test(JSON.stringify(l)));
      assert(why.length > 0, `no wait/note line says the spaces differ (lines: ${L.fmt([...new Set(log.map((l) => l.why || l.note).filter(Boolean))])})`);
    },
  },
];
