# page-watch skill

Teaches an AI agent to set up a scheduled check of a site's public pages: data age against each page's declared max, old parts on a page that refreshes itself, daily content that is about to run out, HTTP status, broken links, page errors, link cards, optional fit-check, and JSON services. It writes one markdown report that says "All fresh" or what is broken **and since when**, and never fails silently.

## Quick start (5 minutes)

From this folder, into a new one of its own:

```sh
mkdir -p ~/page-watch-run && cp -R scripts/. ~/page-watch-run/ && cd ~/page-watch-run
npm ci --ignore-scripts                               # playwright-core 1.65.1, exactly as locked
npx playwright-core install chromium-headless-shell   # once (on Linux, first `npx playwright-core install-deps chromium-headless-shell` as root)
node selftest.mjs                                     # selftest: 134 ok, 0 failed (a small site on 127.0.0.1)
cp example.page-watch.config.json page-watch.config.json   # then put your pages in it
node watch.mjs --check-config && node watch.mjs --now --print
```

Skip `npm ci` and it says "run npm install" instead of crashing. Scheduling (cron, launchd, systemd, GitHub Actions) is in `references/schedule.md`.

**Runs on:** playwright-core 1.65.1 with Chrome Headless Shell 159 (revision 1255), Node 26.15.1, macOS arm64, measured 2026-12-25 (self-test 134/134). Its record: [`built-against.json`](built-against.json).

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, the safety rules, what to report |
| `scripts/watch.mjs` | The run: `--now`, `--auto` (for a scheduler; `--auto --plan` says what it would do), `--self-check`, `--check-config` |
| `scripts/schedule.mjs` | The one rule for the daily run and its retry |
| `scripts/parts.mjs` | A page made of parts, each with its own age |
| `scripts/runway.mjs` | Content made ahead, one a day: how many days are left |
| `scripts/card.mjs` | The link card check |
| `scripts/fresh.js` | For your site: makes a live-data page say how fresh it is, and hides a part that is too old |
| `scripts/example.page-watch.config.json` | A config to copy |
| `scripts/selftest.mjs` | 134 checks, a third of them against a small site it serves on 127.0.0.1 (`--offline`: 93 without a browser) |
| `scripts/package.json` | The pinned playwright-core |
| `references/config.md` | Every config field |
| `references/freshness.md` | The heartbeat, the meta tags and fresh.js |
| `references/checks.md` | What each check does and counts as a problem |
| `references/report.md` | Reading the report, statuses, exit codes |
| `references/schedule.md` | cron, launchd, systemd, GitHub Actions |
| `references/errors.md` | Errors and what to do |

**Needs:** Node 20+, and Chromium for playwright-core (one command installs it; on Linux a second, as root, installs the system libraries it needs). No account, no keys.

**Status:** released (2026-12-25). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
