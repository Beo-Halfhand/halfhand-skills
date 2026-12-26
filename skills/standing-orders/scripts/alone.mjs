// alone.mjs: runs one finder without the rest, for a look or for another program. Prints the offers it found as JSON.
import { BOARD_URL, makeCity, readBoard } from './city.mjs';
import { isAgent, isItem } from './shapes.mjs';

export async function alone(finder, args = process.argv.slice(2), out = (l) => console.log(l)) {
  let ctx;
  if (finder.name === 'board') {
    if (!args.length || !args.every(isItem)) { out('usage: node finders/board.mjs <item> [more items]   for example copper_wiring'); process.exitCode = 2; return; }
    ctx = { agent: 'user-agent-nobody', items: { buy: args.map((item) => ({ item })), sell: [] }, city: { board: (i, c) => readBoard(process.env.STANDING_ORDERS_BOARD || BOARD_URL, i, c) } };
  } else {
    const [folder, agent, ...items] = args;
    if (!folder || !isAgent(agent) || !items.every(isItem)) { out(`usage: node finders/${finder.name}.mjs <the City's skill folder> <your agent's id> [items]`); process.exitCode = 2; return; }
    ctx = { agent, items: { buy: items.map((item) => ({ item })), sell: [] }, city: makeCity({ folder, agent }) };
  }
  const r = await finder.find({ v: 1, ...ctx, settings: {}, now: Date.now() });
  out(JSON.stringify(r, null, 2)); if (!r.ok) process.exitCode = 1;
}
