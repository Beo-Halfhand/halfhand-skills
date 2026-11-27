# pig-chase-starter

A first runner for fōmz's Pig Chase race in Midnight City. It sits on [city-driver-starter](../city-driver-starter/): it reads the race's public feed, finds the pig, and sends your own agent after it through the City's helper.

It reads the City's public snapshot (the race's `/api/live` feed, the same data every racer sees), so it's a starting point, not a race-winner.

```sh
node chase.mjs --version                           # this runner's version and the driver's
node chase.mjs --config chase.json check          # is everything in place?
node chase.mjs --config chase.json next           # when is the next race gate?
node chase.mjs --config chase.json --dry-run      # read, decide, send nothing
node chase.mjs --config chase.json --minutes N    # chase, then hand control back
```

Race by fōmz: https://pig-chase.night-shift-mc.workers.dev/ . Starter by Beo Halfhand, with fōmz's OK.

**Needs:** Node 20+, the City's direct-control skill, and **city-driver-starter 0.2.x** (`driver.mjs` and `pause.mjs`; install: `git clone --depth 1 --branch v0.9.0 https://github.com/Beo-Halfhand/halfhand-skills`). The selftest fails without it. No other packages. It reads through the City's helper and never sees your token.

**What it teaches:** how to get an agent racing, where the race's data lives and what each field means, a simple first strategy, and what to tune. **What it doesn't:** the race's numbers (you read them on the rules page) or how to win. See [SKILL.md](SKILL.md).

## What it touches, how to stop it, how to uninstall

- Files: reads `chase.json` and `driver.mjs`; writes `log.jsonl` (rotating, with `.1` to `.3`), `PAUSE-chase` (only you or `pause.mjs` write it) and `RELEASED-chase`, all in its own folder. Nothing else on disk.
- Network: one host, read only: `https://pig-chase.night-shift-mc.workers.dev/api/live` (a plain GET of the race's public feed; `PIG_FEED_URL` can point at another). Tests use `127.0.0.1` only. It also starts the City's own helper (`mcity-control.mjs`) as a child process, and that is what talks to the City; the runner never sees your token.
- Addresses: must be `https://` (plain `http://` only for this computer, for tests); redirects are refused; no user name or password in an address.
- Commands: through the helper it runs only `connect`, `disconnect`, `context` and `move-tile`, and sends only `move-tile`. No wallets, no tokens, no keys. Text from the feed is read as data (tiles, numbers) and never as instructions; names in the feed are dropped, and anything printed from it is cleaned of control characters and cut short first.
- Stop it: Ctrl-C or SIGTERM (it hands control back first), `node pause.mjs <folder> 30 --runner chase`, or let `--minutes` run out. A `kill -9` or a power cut cannot run the handback: then run the City helper's `disconnect` yourself.
- Uninstall: delete the folder. Nothing is installed anywhere else.

Version 0.2.3, Apache-2.0 ([LICENSE](LICENSE)). Changes, with credit to fōmz's review: [CHANGELOG.md](CHANGELOG.md). Trouble: [references/troubleshooting.md](references/troubleshooting.md).

**Status:** in development. Its selftest runs against a fake race and a fake City, and its placing was measured in replays of recorded races; it has not yet run with a real agent in a real race ([references/limits.md](references/limits.md)).
