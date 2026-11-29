// PUP-06 (distances come from the rules file at run time), PUP-07 (an unreadable rules file stops it before connecting)
import * as L from './lib.mjs';

const { assert } = L;

async function rulesVariant(game, change) {
  const base = await L.getJson(`${game.base}/rules.json`);
  const r = JSON.parse(JSON.stringify(base));
  change(r);
  return { base, rules: r };
}

export const tests = [
  {
    name: '[PUP-06] `rules` prints the numbers of the rules file it was served, not built-in ones',
    async fn() {
      const d = L.tmpDir('p06r'); const g = await L.startGame(d); L.writeConfig(d);
      const { base, rules } = await rulesVariant(g, (r) => { r.idealDistance = 9; r.lostDistance = 21; r.spot.minDistance = 3; r.spot.frontDistance = 11; r.entrySeconds = 47; });
      assert(base.idealDistance !== 9 && base.lostDistance !== 21, 'the fake game already uses the test numbers');
      const px = await L.startProxy(g, { '/rules.json': rules });
      const env = L.fakeEnv(d, g, { PUP_RULES_URL: `${px.base}/rules.json`, PUP_FEED_URL: `${px.base}/bootstrap` });
      const r = await L.run(['--config', 'tail.json', 'rules'], { cwd: d, env });
      assert(r.code === 0, `rules exited ${r.code}: ${r.err.slice(0, 300)}`);
      const text = r.out;
      let j = null; try { j = JSON.parse(text); } catch {}
      const want = { idealDistance: 9, lostDistance: 21, minDistance: 3, frontDistance: 11, entrySeconds: 47 };
      for (const [k, v] of Object.entries(want)) {
        const got = j ? j[k] : undefined;
        assert(got === v || new RegExp(`"?${k}"?\\s*[:=]\\s*${v}\\b`).test(text), `rules did not print ${k} ${v} (printed: ${text.slice(0, 400)})`);
      }
      // and the run itself uses them
      const r2 = await L.run(['--config', 'tail.json', '--dry-run'], { cwd: d, env });
      const start = L.logLines(d).find((l) => l.event === 'start' && l.mode === 'dry');
      assert(start && start.rulesRead && start.rulesRead.ideal === 9 && start.rulesRead.lost === 21, `the dry run's start line read ${L.fmt(start && start.rulesRead)} (exit ${r2.code})`);
    },
  },
  {
    name: '[PUP-06] a rules file with another idealDistance gives other move targets for the same dog',
    async fn() {
      // Two fresh fake worlds walk the same dog; one runner reads the shipped rules, the other a copy with
      // another idealDistance. Ticks where both saw the dog on the same two tiles are compared.
      const one = async (ideal) => {
        const d = L.tmpDir('p06t'); const g = await L.startGame(d); L.writeConfig(d);
        const { rules } = await rulesVariant(g, (r) => { if (ideal !== null) r.idealDistance = ideal; });
        const px = await L.startProxy(g, { '/rules.json': rules });
        const env = L.fakeEnv(d, g, { PUP_RULES_URL: `${px.base}/rules.json`, PUP_FEED_URL: `${px.base}/bootstrap` });
        return { d, g, env };
      };
      const A = await one(null), B = await one(2);
      const baseIdeal = (await L.getJson(`${A.g.base}/rules.json`)).idealDistance;
      assert(baseIdeal !== 2, 'the shipped fake rules already use idealDistance 2');
      const a = ['--config', 'tail.json', '--minutes', '0.15', '--fast'];
      await Promise.all([L.run(a, { cwd: A.d, env: A.env }), L.run(a, { cwd: B.d, env: B.env })]);
      const pairs = (d) => {
        const out = new Map(); let prev = null, last = null;
        for (const l of L.logLines(d)) {
          if (l.event === 'tick') { prev = last; last = l.dog; }
          if (l.event === 'act' && Array.isArray(l.act) && prev && last) out.set(`${prev}|${last}`, `${l.act[1]},${l.act[2]}`);
        }
        return out;
      };
      const pa = pairs(A.d), pb = pairs(B.d);
      let same = 0, diff = 0;
      for (const [k, t] of pa) if (pb.has(k)) { if (pb.get(k) === t) same++; else diff++; }
      assert(pa.size > 0 && pb.size > 0, `no moves to compare (A ${pa.size}, B ${pb.size})`);
      assert(same + diff >= 3, `only ${same + diff} comparable ticks`);
      assert(diff > same, `with idealDistance ${baseIdeal} vs 2 the targets were the same on ${same} of ${same + diff} comparable ticks`);
    },
  },
  {
    name: '[PUP-07] a rules file that cannot be read (404, not JSON, nothing listening) stops it before it connects',
    async fn() {
      const d0 = L.tmpDir('p07'); const g = await L.startGame(d0);
      const px = await L.startProxy(g, { '/bad-rules.json': '{ this is not json', '/gone-rules.json': { status: 404, body: 'not found' } });
      const dead = await L.freePort();
      const cases = [
        ['404', `${px.base}/gone-rules.json`],
        ['not JSON', `${px.base}/bad-rules.json`],
        ['nothing listening', `http://127.0.0.1:${dead}/rules.json`],
      ];
      for (const [label, url] of cases) {
        const d = L.tmpDir('p07c'); L.writeConfig(d);
        const g2 = await L.startGame(d);
        const env = L.fakeEnv(d, g2, { PUP_RULES_URL: url });
        const r = await L.run(['--config', 'tail.json', '--minutes', '0.1', '--fast'], { cwd: d, env, timeoutMs: 45000 });
        assert(!r.timedOut, `${label}: it did not stop`);
        assert(r.code !== 0, `${label}: exit 0 with an unreadable rules file`);
        const v = L.verbs(L.calls(g2.world));
        assert(!v.includes('connect') && !v.includes('move-tile'), `${label}: sent ${v.join(' ')}`);
        const probed = L.helperCalls(d).map((c) => c.args.join(' '));
        assert(!probed.some((a) => /(^|\s)connect(\s|$)/.test(a)), `${label}: the helper was run with connect`);
      }
    },
  },
];
