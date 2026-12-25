# The config file

One JSON file. `watch.mjs` finds it with `--config <file>`, else `$PAGE_WATCH_CONFIG`, else `./page-watch.config.json`. Relative paths inside it are relative to the config file, and a leading `~` is your home folder. `--check-config` validates it and exits.

Unknown fields are refused at every level (top, `report`, `state`, `fit`, `links`, each page and its `parts`, each service and each runway), and so are values of the wrong type, so a typo can't silently turn a check off. Every problem is listed at once, with exit 2.

```json
{
  "about": "any text, ignored",
  "report": { "dir": "./page-watch-report", "staleAfterHours": 26, "dayStarts": "05:00", "footer": "", "retryHint": "" },
  "state":  { "dir": "./.page-watch-state" },
  "userAgent": "page-watch/0.3 (+https://example.com/contact)",
  "fit":    { "enabled": false, "widths": [390, 1440], "command": null },
  "links":  { "concurrency": 6, "skip": [] },
  "pages":    [ { "url": "https://example.com/status", "name": "Status board", "source": "the status job", "maxAgeMinutes": 30, "parts": true } ],
  "services": [ { "url": "https://example.com/api/health", "name": "API health", "path": "status", "expect": "ok", "say": "API not healthy", "whyPath": "reason" },
                { "url": "https://example.com/today.json", "name": "Today feed", "path": "updatedAt", "maxAgeMinutes": 60, "say": "the Today feed has stopped" } ],
  "runways":  [ { "url": "https://example.com/puzzles/{date}.json", "name": "Daily puzzle", "warnDays": 14, "failDays": 3, "fix": "run make-puzzles, then deploy" } ]
}
```

## Top level

| Field | Default | Meaning |
|---|---|---|
| `report.dir` | `./page-watch-report` | where `latest.md` and `YYYY-MM-DD.md` go. `PAGE_WATCH_OUT` overrides it |
| `report.staleAfterHours` | 26 | the self-check flags a last full run older than this. Set it a little over your schedule's gap. From 24 up, `--auto` does one full run a day. Under 24 it does one when the last is ¾ of this old, so hourly schedules work too ([schedule.md](schedule.md)) |
| `report.dayStarts` | `"00:00"` | when a new day's full run is due, in `report.timeZone`. Set it a little before your first slot |
| `report.timeZone` | the machine's | how times are written, and whose day `--auto` goes by. Any IANA name. Schedulers use the machine's own time, so leave this out unless you need another zone; `--check-config` then says when the day starts on this machine |
| `report.footer` | empty | a line added at the end of every report, e.g. who owns the site or where to report a problem |
| `report.retryHint` | `node watch.mjs --now --config <file>` | the command a failed report tells the reader to run |
| `state.dir` | `./.page-watch-state` | `since.json` (first-seen times), `watch.log`, fit-check's files. `PAGE_WATCH_STATE` overrides it. Keep it out of any web root |
| `userAgent` | `page-watch/<version>` | sent on every page, link and service request |
| `fit.enabled` | `false` | run fit-check on every page after the other checks. fit-check uses its own browser revision, not page-watch's: install it once with `npx --yes playwright-core@1.64.1 install chromium-headless-shell` |
| `fit.widths` | `[390, 1440]` | widths in px |
| `fit.command` | `["npx", "--yes", "https://github.com/Beo-Halfhand/fit-check/archive/19e69f791765249e002d45c2b7aa361fb0ec5cfc.tar.gz"]` | the fit-check command as an array, if you have it installed elsewhere, e.g. `["node", "/path/to/fit-check/bin/fit-check.mjs"]` |
| `links.concurrency` | 6 | link checks at a time, 1 to 32 |
| `links.skip` | `[]` | regular expressions; matching links aren't checked (e.g. `"^https://x\\.com/"`). An empty entry is refused: it would match every link |

## A page

| Field | Required | Meaning |
|---|---|---|
| `url` | yes | `https://...`. Plain `http://` only for `localhost` and `127.0.0.1` |
| `name` | yes | how the report names it |
| `source` | no | where its data comes from, in words. For the people reading the config |
| `maxAgeMinutes` | no | for a live-data page: the oldest its data may be. The page must declare the same number in `<meta name="data-max-age">` ([freshness.md](freshness.md)). Leave out or `null` for static pages |
| `parts` | no | for a page made of cards, tiles or rows that refresh one by one: `true`, or an object (below) |
| `linkCard` | no | `false` to skip the link card check for this page (a page nobody shares as a link) |
| `note` | no | free text, ignored |

### `parts`

`true` means: every `[data-fresh="part"]` on the page, each with its own `data-updated` and `data-max-age`, and at least one to be seen. To change that:

| Field | Default | Meaning |
|---|---|---|
| `selector` | `[data-fresh="part"]` | a CSS selector for the parts. They still need a `data-updated` attribute with an ISO time |
| `maxAgeMinutes` | none | the max age of a part that has no `data-max-age` of its own |
| `atLeast` | 1 | fewer visible parts than this is a problem. `0` when an empty page is fine (nothing on today). Set it to the number of cards if your own code leaves a dead one out of the page: page-watch can only see what is there |
| `hiddenOld` | `"problem"` | a part that is hidden and too old: its source has probably stopped, so it is reported by name. `"note"` when old parts are meant to stay in the page, hidden (a list of past events) |

## A service

A JSON address whose value at a path must equal something, or is a time that must be recent. Use it for a backend that has no page of its own: a health route, a worker's status, a feature flag that should be on.

| Field | Required | Meaning |
|---|---|---|
| `url` | yes | as for pages |
| `name` | yes | how the report names it |
| `path` | yes | dot path into the JSON, e.g. `features.search.state` |
| `expect` | this or `maxAgeMinutes` | the value it must equal (string, number, boolean or null; compared with `===`) |
| `maxAgeMinutes` | this or `expect` | the value is a time, and may be this old at most: ISO text, or seconds or milliseconds since 1970. Use it for the feed behind a page that refreshes itself |
| `say` | yes | the problem's words when it doesn't, e.g. `"search offline"` |
| `whyPath` | no | a dot path whose value is added in brackets, e.g. a `reason` field |
| `source` | no | for people |

A service's links aren't checked and it has no link card or fit check.

## A runway

Content that is made ahead, one file or page per day: a puzzle, a menu, a reading, a schedule. page-watch asks whether today's is there and how many days in a row are made after it.

| Field | Required | Meaning |
|---|---|---|
| `url` | yes | the address with `{date}` where the day goes (`2026-12-25`), or `{yyyy}`, `{mm}` and `{dd}` for addresses such as `/2026/12/25/` |
| `name` | yes | how the report names it |
| `timeZone` | no | whose day it is: the time zone your site uses to pick today's file. `"UTC"` when left out |
| `warnDays` | no | 14. This many days left or fewer: a note with the last day |
| `failDays` | no | 3. This many or fewer: a problem. Must be less than `warnDays`. Set it to the time you need to make the next batch. If you only do that at weekends, 8, so there is always one in time |
| `missing` | no | `[404, 410]`. The answers that mean "not made". Some file stores answer 403 for a file that isn't there: then `[403, 404]` |
| `fix` | no | your own words on how to make more, added to the note and the problem |
| `source`, `note` | no | for people |

Both counts include today. It is for content that is made ahead and already online. For something published each morning, use a page or a service with `maxAgeMinutes`.
