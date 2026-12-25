# Making a page say how fresh it is

page-watch can only call a page stale if the page says when its data was refreshed. The pattern has three parts, and visitors get the same honesty page-watch does: a stale page says "Paused since ..." instead of showing old numbers as if they were live.

## 1. The job writes a heartbeat

Whatever refreshes the data (a cron job, a worker, a sync script) writes `/data-status.json` on the site **every time it runs**, even when nothing changed:

```json
{ "sources": {
    "orders": { "checkedAt": "2026-11-13T17:00:00Z" },
    "stock":  { "checkedAt": "2026-11-13T16:55:00Z" }
} }
```

`checkedAt` is when the job last confirmed the data, not when the data last changed. A job that runs but finds nothing new still updates it. A job that stops doesn't, and that's what you want to catch.

## 2. The page declares its sources and max age

```html
<meta name="data-sources" content="orders stock">
<meta name="data-max-age" content="60">
<script src="/fresh.js" defer></script>
```

Optional, for visitors:

```html
<p data-fresh="line"></p>              <!-- "Live data, checked Nov 13, 9:00 AM." -->
<div data-fresh="banner" hidden></div> <!-- shown only when stale: "Paused since ..." -->
```

## 3. fresh.js fills in `data-updated`

[`scripts/fresh.js`](../scripts/fresh.js) (about 70 lines, no dependencies) fetches `/data-status.json`, takes the **oldest** `checkedAt` among the page's sources, and sets `<meta name="data-updated" content="...">`. It also fills the visitor line and banner, in the visitor's own time zone. If the file can't be read or a source is missing, `data-updated` is left empty and the line says freshness is unknown.

Set `window.FRESH_STATUS_URL` before the script if your heartbeat lives elsewhere (another path, or a JSON your API serves).

## 4. The config says the same max age

```json
{ "url": "https://example.com/orders", "name": "Orders board", "source": "the orders sync, every 15 min", "maxAgeMinutes": 60 }
```

page-watch loads the page in a browser, lets fresh.js run, and reads the two meta tags:

| What it finds | Report |
|---|---|
| `data-updated` within `maxAgeMinutes` | ✓, "updated N min ago" |
| older | **stale**, dated from `data-updated`, so "since" is when the data stopped, not when page-watch noticed |
| empty or unreadable | **stale**: "the page shows no data time" |
| `data-max-age` differs from `maxAgeMinutes` | **config**: the page and the config disagree; fix one |

Choosing the max age: about three of the job's intervals plus how long a run takes. A job every 15 minutes gets 60; a daily job at 06:00 gets 26 hours (1560).

## A page made of parts

A page of cards, tiles or rows that refresh one by one can be fresh as a whole while one card still shows this morning's numbers. So each part carries its own time and its own max age (in minutes):

```html
<article data-fresh="part" data-updated="2026-12-25T09:00:00Z" data-max-age="90">
  <h2>Weather</h2> ...
  <small data-fresh="age"></small>      <!-- optional: "updated 12 min ago" -->
</article>
```

Write `data-updated` where you draw the part, from the time in its own data, not from the clock at that moment. For cards a script draws from JSON, that is one attribute each:

```js
box.innerHTML = data.cards.map((c) => `<article data-fresh="part" data-updated="${c.from}" data-max-age="40"> ... </article>`).join('');
```

If a source doesn't answer, keep its last entry **with its old time**: that time is how you find out. With fresh.js on the page (`<script src="/fresh.js" defer></script>`), a part that gets too old is hidden, also on a page that stays open, and comes back when its `data-updated` is new again. This works without the `<meta>` tags of steps 1 and 2. The age is counted on the visitor's own clock: a time more than 5 minutes ahead of it reads "age unknown", and a visitor whose clock runs far ahead sees parts disappear early.

In the config, `"parts": true` on that page. page-watch loads it and looks at every part a visitor can see:

| What it finds | Report |
|---|---|
| every visible part within its max age | ✓, and a note with how many show and how many are hidden |
| a visible part that is too old | **stale**: `an old part still shows as live: "Weather"`, dated from its own time |
| a hidden part that is too old | **stale**: `a part is hidden because it is too old: "Weather"`, dated from its own time. Visitors are spared, but its source has stopped. `"hiddenOld": "note"` if that is normal on your page |
| a visible part with no `data-updated` | **stale**: it doesn't say when it is from |
| a visible part with a time in the future | **stale**: a clock or time zone is wrong where it is written |
| no max age on the part, and none in the config | **config** |
| no visible part, or fewer than `atLeast` | **stale**: they are gone, or the selector finds nothing |

A run once a day finds a card that stops at 07:00 the next morning. If that is too late for you, run it every hour ([schedule.md](schedule.md)).

If the parts come from one JSON feed, add that feed as a service with `maxAgeMinutes` too ([config.md](config.md#a-service)). That catches the job behind the feed. It doesn't catch one dead source among several: the job still runs, so the feed's own time stays new. The parts do, as long as each carries its own source's time.

The self-test serves a page that uses this exact fresh.js against a `data-status.json` with one fresh source, one two hours old and one missing, and checks all three outcomes. It also serves pages made of parts: one that leaves an old card up, and one where fresh.js hides it.

## Pages that render data on the server

You don't need fresh.js if the server writes the tag itself: render `<meta name="data-updated" content="<ISO time>">` and `<meta name="data-max-age" content="60">` into the HTML. page-watch only reads the tags.
