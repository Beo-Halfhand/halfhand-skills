# Add a finder

A finder brings offers in. It never decides and can't accept: all it gets of the City is reading offers. Add **one file** in `scripts/finders/`, named like the finder. No other file changes. It stays off until the owner names it in `rules.json`.

```js
// scripts/finders/poster.mjs
import { offerFromCity } from '../shapes.mjs';

export const finder = {
  v: 1, name: 'poster', version: '0.0.1',
  upTo: 'watch',                      // the furthest the owner may switch it: 'watch' or 'live'
  about: 'offers pinned to a wall',   // shown by `finders`
  checkSettings: (s) => (typeof s.wall === 'string' ? [] : ['"poster" needs a "wall"']),   // may be left out
  async find({ agent, items, city, settings, notes, now }) {
    const r = await city.offers(items.buy[0]?.item ?? null);
    if (!r.ok) return { ok: false, why: r.why };
    return { ok: true, offers: r.offers.map((o) => offerFromCity(o, { agent, by: 'poster', how: `on the ${settings.wall}` })).filter(Boolean) };
  },
};
```

```json
"poster": { "step": "watch", "who": "anyone", "mostCrystalPerDay": 50, "settings": { "wall": "north wall" } }
```

| `find` gets | |
|---|---|
| `agent` | your agent's id |
| `items` | `{ buy: [{ item, upTo }], sell: [{ item, upTo }] }`: how many there is room for now. Never a price, so a finder can't give one away |
| `city` | `offers(item or null)` and `board(item, cursor)` |
| `settings`, `notes` | from the rules file; `notes.get()` and `notes.set(x)` keep something for next time |

- `by` must be the finder's own name. `how` is shown to the owner: say where the offer came from.
- The same offer from two finders is one offer. One finder with a yes is enough, and the trade counts under that one.
- A finder that throws, hangs for longer than its time or hands over rubbish is skipped, and the others go on.

## A finder that walks or talks

It names what it needs: `turn: ['move', 'talk']`, and two more functions. `wantsTurn({ items, settings, notes, now })` returns null or `{ may: ['move'], seconds: 60, why: 'ask around', goodUntil: <time in ms> }`. `useTurn({ turn, settings, notes })` gets `turn.hands.move`, `turn.hands.say`, `turn.hands.look`, `turn.until` and `turn.over()`. Without a driver that lends turns it stays off and says so. The offer that comes of it is found by `find`, like any other. None ships in this version.
