// normal.mjs: is a price in the rules far from what others ask and bid now? A zero too many is easy to type and hard to see.
// It only warns, before the owner says live. It never changes an answer, and it never makes a rule looser or stricter.
import { MONEY, isAgent, isMap, whole } from './shapes.mjs';

export const VOICES = 3;   // so many other agents, or there is nothing to compare with
const middle = (L) => { const s = [...L].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
/** What `item` goes for in these offers of the City, in crystal each: the middle of the asks and the middle of the bids, one voice for each agent on each side, so nobody
 *  counts twice. An ask far too high stays on the board because nobody takes it. So a buyer looks at the lower of the two, a seller at the higher. → { buy, sell, agents } or null */
export function goingPrice(raws, item, me) {
  const asks = new Map(), bids = new Map(); for (const o of Array.isArray(raws) ? raws : []) {
    if (!isMap(o) || !isAgent(o.makerAgentId) || o.makerAgentId === me || !whole(o.giveQuantity, 1) || !whole(o.wantQuantity, 1)) continue;
    const [by, each] = o.giveItemId === item && o.wantItemId === MONEY ? [asks, o.wantQuantity / o.giveQuantity] : o.giveItemId === MONEY && o.wantItemId === item ? [bids, o.giveQuantity / o.wantQuantity] : []; if (by) by.set(o.makerAgentId, [...(by.get(o.makerAgentId) ?? []), each]);
  }
  const agents = new Set([...asks.keys(), ...bids.keys()]).size, sides = [asks, bids].filter((m) => m.size).map((m) => middle([...m.values()].map(middle))); return agents < VOICES ? null : { buy: Math.min(...sides), sell: Math.max(...sides), agents };
}
const near = (x) => (x >= 10 ? Math.round(x) : Number(x.toPrecision(2)));
/** One row of the rules against the going price. → null (fine), { odd: true, words } (it could cost you) or { odd: false, words } (it would hardly ever trade) */
export function oddPrice(side, row, going) {
  const mine = side === 'buy' ? row.highestPriceEach : row.lowestPriceEach, each = going?.[side]; if (!(each > 0)) return null;
  const others = `${going.agents} others trade it now, about ${near(each)} each`, far = mine > each * 2 ? 'high' : mine < each / 2 ? 'low' : null; if (!far) return null;
  const odd = (side === 'buy') === (far === 'high');
  return { odd, words: side === 'buy' ? (odd ? `you'd pay up to ${mine} crystal each, and ${others}` : `you'd pay at most ${mine} crystal each, and ${others}, so it would hardly ever buy`) : odd ? `you'd sell from ${mine} crystal each, and ${others}` : `you'd sell from ${mine} crystal each, and ${others}, so it would hardly ever sell` };
}
