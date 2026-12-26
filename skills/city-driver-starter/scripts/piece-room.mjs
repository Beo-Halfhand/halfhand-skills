// piece-room.mjs: the room a piece runs in (0.7.0). One worker for each piece. The piece gets `eyes` and `turn`; every call becomes a
// message to the driver, which decides. Only plain data (JSON) goes in and out. A piece that throws, hangs or fills its memory ends here,
// and the driver goes on. It is not a fence: a piece is a program on your computer.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

/** Imported by pieces.mjs by name, so `update` knows this file belongs to the driver. */
export const ROOM = 'agent-piece/0';

if (!isMainThread && workerData?.room === ROOM) {
  const { file, clock } = workerData;
  const flags = new Int32Array(clock, 0, 2), offset = new Float64Array(clock, 8, 1);   // flags[0]: the number of the session that is over
  const waiting = new Map(); let calls = 0, piece = null, mod = null;
  const send = (o) => parentPort.postMessage(JSON.stringify(o));
  const words = (e) => { try { return String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200) || 'no message'; } catch { return 'something that is not an error'; } };
  const call = (session, op, a) => new Promise((ok) => { const id = ++calls; const plain = (x) => { try { return JSON.parse(JSON.stringify(x) ?? 'null'); } catch { return null; } };   // what is not plain data goes as null, and the driver refuses it
    waiting.set(id, ok); send({ op, id, session, a: a.map(plain) }); });
  const now = () => Date.now() + offset[0];
  /** What `wantsTurn` and `takeTurn` get. `s`: { session, me, settings, watch, memory, has } and, for a turn, { until, may, about }. */
  const hands = (s, turn) => {
    const has = new Set(s.has), io = {
      now, me: s.me, settings: s.settings, watch: s.watch, memory: s.memory ?? {},
      read: (cmd, ...args) => call(s.session, 'read', [cmd, ...args]),
      remember: async (o) => { const r = await call(s.session, 'remember', [o]); if (r?.ok) io.memory = JSON.parse(JSON.stringify(o)); return r; },
      keep: (items, until) => call(s.session, 'keep', [items, until]),
      latest: (note) => call(s.session, 'latest', [note]),
      has: (name) => has.has(name),
      left: () => call(s.session, 'left', []),
      log: (line) => { try { send({ op: 'log', session: s.session, a: [String(line).slice(0, 500)] }); } catch { /* a line that can't be made */ } },
    };
    if (turn) Object.assign(io, { until: s.until, may: s.may, about: s.about ?? null, over: () => Atomics.load(flags, 0) >= s.session,
      wait: (seconds) => call(s.session, 'wait', [seconds]), do: (cmd, ...args) => call(s.session, 'do', [cmd, ...args]) });
    return io;
  };
  const work = async (op, fn) => {
    let r; try { r = await fn(); } catch (e) { send({ op: 'threw', in: op, why: words(e) }); return; }
    let text; try { text = JSON.stringify({ op, result: r === undefined ? null : r }); } catch (e) { send({ op: 'threw', in: op, why: `it handed back something that is not plain data (${words(e)})` }); return; }
    parentPort.postMessage(text);
  };
  // whatever nobody catches is the piece's own break, also when it comes from a timer or a promise it forgot
  process.on('uncaughtException', (e) => send({ op: 'threw', in: 'its own code', why: words(e) }));
  process.on('unhandledRejection', (e) => send({ op: 'threw', in: 'its own code', why: words(e) }));
  parentPort.on('message', (text) => {
    const m = JSON.parse(text);
    if (m.op === 'answer') { waiting.get(m.id)?.(m.result); waiting.delete(m.id); return; }
    if (m.op === 'settings') void work('settings', async () => (typeof mod.checkSettings === 'function' ? (await mod.checkSettings(m.settings)) ?? null : null));
    if (m.op === 'look') void work('look', () => mod.wantsTurn(hands(m, false)));
    if (m.op === 'turn') void work('turn', () => mod.takeTurn(hands(m, true)));
  });
  void (async () => {
    try { mod = await import(pathToFileURL(file).href); piece = mod.piece; } catch (e) { send({ op: 'unloaded', why: words(e) }); return; }
    let card = null; try { card = JSON.parse(JSON.stringify(piece ?? null)); } catch { /* not a card */ }
    send({ op: 'card', card, asks: typeof mod.wantsTurn === 'function', turns: typeof mod.takeTurn === 'function' });
  })();
}
