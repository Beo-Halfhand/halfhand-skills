// board.mjs, a finder: the City's public trade board, for the items in your rules.
// It only shows what fits ("upTo": watch). It needs no key and no agent. By itself:  node finders/board.mjs copper_wiring river_eel
import { isMain } from '../main.mjs';
import { isItem, offerFromCity } from '../shapes.mjs';

const PAGES = 5;
export const finder = {
  v: 1, name: 'board', version: '0.1.0', upTo: 'watch',
  about: 'the public trade board, for the items in your rules',
  async find({ agent, items, city }) {
    const found = new Map(), notes = [];
    for (const item of new Set([...items.buy, ...items.sell].map((x) => x.item))) {
      if (!isItem(item)) continue;
      let cursor = null, page = 0;
      do {
        const r = await city.board(item, cursor);
        if (!r.ok) return { ok: false, why: r.why, offers: [] };
        for (const raw of r.offers) { const o = offerFromCity(raw, { agent, by: 'board', how: 'on the public board' }); if (o?.to === 'public') found.set(o.offerId, o); }
        cursor = r.next;
      } while (cursor && ++page < PAGES);
      if (cursor) notes.push(`the board has more offers for ${item} than I read`);
    }
    return { ok: true, offers: [...found.values()], notes };
  },
};

if (isMain(import.meta.url)) {
  const { alone } = await import('../alone.mjs'); await alone(finder);
}
