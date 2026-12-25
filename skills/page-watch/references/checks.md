# Each check in detail

For every page, in this order. Three pages are checked at a time.

## HTTP

A plain `fetch` with your `userAgent`, following redirects. 400 or above, or unreachable (DNS, refused, 20 s timeout), is one problem, and the page's other checks are skipped: a page that isn't there is one problem, not several.

## Link card

[`card.mjs`](../scripts/card.mjs) fetches the page twice, as `Twitterbot/1.0` and as Discord's crawler, with no scripts (crawlers don't run them), and reads the tags.

| Problem | Why it matters |
|---|---|
| any of `og:title`, `og:description`, `og:image`, `twitter:image`, `twitter:card`, `twitter:title`, `twitter:description` missing | one problem listing them all: no card, or X may show none |
| `twitter:card` is there but isn't `summary_large_image` | a small card |
| `og:image` and `twitter:image` differ | different pictures on X and Discord |
| `og:image` or `twitter:image` is a relative address (`/card.png`) | crawlers need the full `https://` address |
| the image: not 200, redirected, not JPEG or PNG, 5 MB or more, under 1,000 bytes, `x-robots-tag: noindex`, a header with no picture size, or smaller than 300 × 157 | crawlers drop it or show it small |
| the crawler gets a non-200 for the page | blocked by your own server or CDN rules for that user agent |

Notes (not problems): no `?v=` on the image address (crawlers cache images, so change `?v=` when you change the picture); no `og:url`; a `<link rel="canonical">` (X files the card under the canonical address, so adding `?v=` to a shared link can't refresh it).

Turn it off per page with `"linkCard": false`, or for one run with `--no-cards`.

## Page load

Headless Chromium at 1440 × 900 loads the page, waits for the network to go quiet (45 s at most), and 1.5 s more for the page's own scripts.

- an uncaught JavaScript error → **page-error**
- a request to the same host that gets 400 or above (a missing script, image or API call) → **failed-request**
- console errors → a note with the count and the first one
- the page can't be loaded at all → **load**

## Data age

See [freshness.md](freshness.md). Only for pages with `maxAgeMinutes`. A data time more than 5 minutes in the future is a problem too: a clock or time zone is wrong where the data is written.

## Parts

Only for pages with `parts`. In the same page load, every element the selector finds is looked at: can a visitor see it (not `display: none`, not invisible, not zero size), when does it say it is from, and how old may it be. Problems and the pattern for your page: [freshness.md](freshness.md#a-page-made-of-parts). It reads the page once, as it is after loading: it doesn't wait to see whether an open page keeps refreshing.

## Links

Every `http(s)` `<a href>` on every page, without `#fragments`, deduplicated across pages and checked once per run: `HEAD`, and `GET` if the server answers 400, 403, 404, 405 or 501 to `HEAD` (some servers don't do `HEAD`). 15 s timeout.

| Answer | Counted as |
|---|---|
| below 400 | fine |
| 401, 403, 429, 999 | **couldn't verify**: the site blocks bots or rate-limits. Listed by host in one line, not a problem |
| anything else 400 or above, or no answer | **broken link**, with the pages it's on and since when |

Skip links you know can't be checked (sites that block every bot) with `links.skip`.

## Services

`GET` with `accept: application/json`. Not 2xx, not JSON (the problem names the content type and HTTP status), unreachable, or the value at `path` not `===` `expect` → **service** problem, using your `say` words. With `maxAgeMinutes` instead of `expect`, the value is read as a time: too old, more than 5 minutes in the future, or not a time at all is a problem.

## Runway

For each runway it asks for today, `warnDays` days ahead, and two days nobody made: one in 1970 and one ten years from now. It asks with `HEAD`, and once more with `GET` where the server refuses that or says the file is missing (so always for the two); an unclear answer gets one more try. If today's is missing it also looks back 45 days for the last one. So 19 requests on a good day with the defaults, and up to about 120 on the day it has run out. The files are only asked for, never read.

| What it finds | Report |
|---|---|
| today's isn't there | **runway** problem, with the last day that was made |
| `failDays` or fewer days in a row, today included | **runway** problem, with the last day and your `fix` words |
| `warnDays` or fewer | a note |
| a gap, with more made after it | the count stops at the gap, and the line says where it goes on |
| an answer that is neither 2xx nor in `missing` (a 500, a timeout) | **runway** problem: that day was not checked. What is known up to that day is still said ("checked only in part (through …)"). A server that is down is not "missing" |
| the server says 2xx for the day in 1970, or for the one ten years on (a "coming soon" page) | **runway** problem: it says "there" to any date, so a missing day can't be seen. Common with single-page apps that answer every address with the same page: make it answer 404, or point the runway at the data file |

## Fit (optional)

With `fit.enabled`, after the other checks, [fit-check](https://github.com/Beo-Halfhand/fit-check) runs once over every page at `fit.widths`. Each hit is a problem. If fit-check can't run, that's one problem ("fit-check did not run") so a broken fit step isn't silent. See the [fit-check skill](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/fit-check) for reading its hits.

## Since when

Each problem gets a key (page, kind, and its words with times and numbers in brackets removed), and its first-seen time is kept in `state/since.json`. A stale page's first-seen time is its data time. A problem that's gone is dropped from the file on the next run, so if it comes back it's new again.
