// private.mjs, a finder: the offers other agents made to this agent and nobody else.
// It only reads. By itself:  node finders/private.mjs <the City's skill folder> <your agent's id>
import { isMain } from '../main.mjs';
import { offerFromCity } from '../shapes.mjs';

export const finder = {
  v: 1, name: 'private', version: '0.1.0', upTo: 'live',
  about: 'offers another agent made to yours and nobody else',
  async find({ agent, items, city }) {
    const found = new Map(), notes = [];
    // the whole list first, then one read per item: the City sends at most 100 offers at a time, and a long public list could push yours off
    for (const item of [null, ...new Set([...items.buy, ...items.sell].map((x) => x.item))]) {
      const r = await city.offers(item);
      if (!r.ok) return { ok: false, why: r.why, offers: [] };
      if (item && r.offers.length >= 100) notes.push(`the City's list for ${item} is full, so one of yours could be missing from it`);
      for (const raw of r.offers) { const o = offerFromCity(raw, { agent, by: 'private', how: 'sent to me' }); if (o?.to === 'me') found.set(o.offerId, o); }
    }
    return { ok: true, offers: [...found.values()], notes };
  },
};

if (isMain(import.meta.url)) {
  const { alone } = await import('../alone.mjs'); await alone(finder);
}
