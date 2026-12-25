---
name: page-watch
description: Set up a scheduled check of a site's public pages that reports what is stale or broken and since when. For each page in a JSON config it checks data age against the page's declared max (via meta tags a small fresh.js fills from a /data-status.json heartbeat), old cards or tiles on a page that refreshes itself, HTTP status, broken links, JavaScript page errors and failed requests, the link card (og/twitter tags and the image as X and Discord fetch it), optional fit-check, JSON "services" that must read a given value or hold a recent time, and "runways" (content made ahead, one file a day, that is about to run out). Writes latest.md plus one file per day, never fails silently (a self-check flags a missed run, a crash writes status failed). Use it when someone wants to know before visitors do that a page went stale, a link broke, a feed stopped or the daily content ran out, or asks for uptime, freshness or link monitoring of their own pages without a hosted service.
metadata:
  status: released
  status-date: "2026-11-30"
  status-note: "fresh runs of the new version finished on 2026-12-25 but found gaps, now closed; waits on a clean one"
---

# page-watch

**What it does.** Pages with live data go stale quietly: a sync job stops, the page keeps showing yesterday's numbers, and nobody notices. Links rot, a script throws, a share card stops loading. page-watch checks every page you list, on a schedule you set, and writes one markdown report: "✅ All fresh", or each problem with **since when**.

[`scripts/watch.mjs`](scripts/watch.mjs) does the run. It reads one config file and writes to folders you name. It has no account, no keys and no server: it only reads public pages.

| Check | A problem when |
|---|---|
| **Data age** | a page with `maxAgeMinutes` shows `<meta name="data-updated">` older than that, or none, or declares a different `data-max-age` |
| **Parts** | on a page made of cards or tiles that refresh themselves, one that is too old still shows, is hidden because its source stopped, or doesn't say when it is from ([references/freshness.md](references/freshness.md#a-page-made-of-parts)) |
| **Runway** | content made ahead, one file a day: today's is missing, or only a few days are left ([references/checks.md](references/checks.md#runway)) |
| **HTTP** | 400 or above, or unreachable |
| **Page errors** | an uncaught JavaScript error, or a same-site request that fails (console errors are notes) |
| **Links** | any `<a href>` on the page answers 404, 410, 5xx or nothing. 401, 403 and 429 are "couldn't verify", not broken |
| **Link card** | og/twitter tags missing, the two images differ, or the image doesn't load for X's or Discord's crawler ([references/checks.md](references/checks.md)) |
| **Services** | a JSON address doesn't have the value you expect at a path (`status` = `"ok"`), or the time at that path is too old (`updatedAt`, at most 60 minutes) |
| **Fit** (optional) | [fit-check](https://github.com/Beo-Halfhand/fit-check) finds split words, overflow, clipping or sideways scroll |

**Not covered:** pages behind a login, uptime every minute (this is a daily or hourly report, not a pager), and what a crawler's own servers get through your firewall (a fetch with a crawler's user agent proves the tags, not the network path).

## When to use

- Someone has public pages that show data from a job, feed or API, and wants to hear when one stops updating.
- Someone wants a daily "is everything on my site still working" report: links, errors, share cards.
- Before handing out links (a launch, a post), to check every page has a working card.

## Steps

### 1. Check the setup

```sh
node --version     # 20 or newer
```

### 2. Install

Copy [`scripts/`](scripts/) into a new folder of its own (outside your site's web root, and not this skill's own folder), install, and get a browser for it:

```sh
mkdir -p ~/page-watch-run && cp -R <this skill>/scripts/. ~/page-watch-run/ && cd ~/page-watch-run
# on Linux, first the line under this block
npm ci --ignore-scripts                              # playwright-core 1.65.1, exactly as in package-lock.json
npx playwright-core install chromium-headless-shell  # once; or set PAGE_WATCH_CHROMIUM to a Chromium you have
node selftest.mjs                                    # expect: selftest: 134 ok, 0 failed
```

**On Linux**, the browser also needs system libraries the first time. In that folder, before the browser line, run as root (put `sudo` in front if you are not root and have it): `npx playwright-core install-deps chromium-headless-shell`. Without them the browser can't start, and the self-test fails one check with a "won't start" line.

`node selftest.mjs --offline` runs the 93 checks that need no browser. If you skipped the install, the full self-test stops with "playwright-core is not installed" and exit 2 instead of passing. The full self-test serves a small site on 127.0.0.1 and runs page-watch against it.

The browser goes into Playwright's shared cache in your home folder. To keep it inside this folder instead, set `PLAYWRIGHT_BROWSERS_PATH=$PWD/browsers` for the install **and** in the scheduler's environment (step 6). If the version playwright-core expects isn't installed, page-watch falls back to the newest headless shell it finds there or in the shared cache, and names it in the report's footer ("Browser: a fallback ..."); install the matching one to get rid of that.

### 3. Write the config

```sh
cp example.page-watch.config.json page-watch.config.json
```

List your pages. The whole format is in [references/config.md](references/config.md). The parts people get wrong:

- `maxAgeMinutes` only for pages that show data from a job, and only after step 4. Leave it out (or `null`) for static pages.
- `parts` for a page made of cards or tiles that refresh one by one. A page can be fresh as a whole while one card is from this morning.
- `runways` for content you make ahead, one file or page per day (a puzzle, a menu, a reading). It warns while there is still time to make more.
- `report.dir` is where the report goes. Point it where you'll read it: a notes folder, a synced folder, a repo that a dashboard reads. Relative paths are relative to the config file.
- `report.timeZone` is how times are written, and whose day counts for the daily run (the machine's own zone if you leave it out, as the example does; any IANA name such as `"Europe/Berlin"`).
- `userAgent`: say who you are, with a contact URL, so site owners whose links you check can reach you.

```sh
node watch.mjs --check-config      # "config ok: N page(s) ..." or each problem, exit 2
```

### 4. (Live-data pages) Make each page say how fresh it is

A page can't be checked for staleness unless it says when its data was last refreshed. Add three lines to its `<head>`, copy [`scripts/fresh.js`](scripts/fresh.js) to the site, and have the job that refreshes the data write `/data-status.json`. If the job already writes its heartbeat somewhere else (another file name or an API), set `window.FRESH_STATUS_URL` to that address before fresh.js loads instead of moving it. Visitors then see "Paused since ..." on a stale page, and page-watch reads the same tag.

**A page made of parts** (cards, tiles, rows that each refresh on their own) needs a time on each part: `data-fresh="part" data-updated="<ISO time>" data-max-age="90"`. fresh.js hides a part that is too old, and `"parts": true` in the config makes page-watch report one that still shows, and one that is hidden because its source has stopped. How: [references/freshness.md](references/freshness.md#a-page-made-of-parts).

Max age: about three of the job's intervals plus how long a run takes. A job every 10 minutes gets 40; every 15 minutes, 60; a daily job, 26 hours (1560). Details and the JSON shape: [references/freshness.md](references/freshness.md).

### 5. Run it once by hand

```sh
node watch.mjs --now --print                 # full run, report printed too
node watch.mjs --now --only /status          # just the pages whose URL contains /status
node watch.mjs --now --no-links --no-cards   # quicker while you set up
node watch.mjs --now --only daily-           # a runway alone (by a piece of its address, not its name): needs no browser
```

A run with `--only`, `--no-links` or `--no-cards` (or `--no-fit` when fit is on) is a **partial run**: it writes `partial.md` and leaves `latest.md`, the daily file and the "since" times alone, so setting up never resets your real report.

Exit 0 = all fresh, 1 = problems (or a failed run), 2 = bad arguments or config. Read the report as in [references/report.md](references/report.md). Fix or accept each problem before scheduling, or the first scheduled report will be noise.

### 6. Schedule it

`--auto` is meant for a scheduler that fires twice a day, for example at 05:40 and 12:40. The first slot does the day's full run. The second does it only if the first failed or never happened, and otherwise just checks that page-watch is still running. Set `report.dayStarts` a little before the first slot (`"05:00"`): a run you do by hand the evening before then never takes the place of the morning's. `node watch.mjs --auto --plan` says what it would do now, and why, without doing it. "Failed" means the check itself broke; a run that found problems is done, and is not repeated that day. How somebody hears about it, how to turn it off, and ready-made entries for cron, launchd, systemd and GitHub Actions: [references/schedule.md](references/schedule.md).

## Safety rules

- **Your pages, or pages you're allowed to check.** It fetches every link on every listed page once per run (6 at a time by default). Don't point it at someone else's site at high frequency.
- **No secrets in the config.** It's for public pages. Don't put tokens in page URLs or service URLs; the URLs are written into the report.
- **Make sure the report reaches somebody.** page-watch writes a file; it sends nothing. A report nobody opens is the silent failure this tool exists to prevent. Have the scheduler mail it when the exit code isn't 0: [references/schedule.md](references/schedule.md#so-that-somebody-hears-about-it).
- **Don't edit `since.json` by hand** to make a problem look new. Fix the problem; it drops off on the next run.

## What to report

1. The config: how many pages, which have `maxAgeMinutes`, where the report goes, the time zone.
2. The self-test line (`selftest: N ok, 0 failed`).
3. The first full run's summary line and each problem with what you did about it.
4. The schedule you installed, how to check it's loaded, who hears about a problem, and how to turn it off.

Errors and what to do: [references/errors.md](references/errors.md).

## Status

**Released.** A fresh agent did this skill's task from this folder alone on 30 November 2026 and found nothing wrong or missing. That was 0.2.0. Fresh agents have tried this one since; what they found is fixed, and is in `built-against.json`.
