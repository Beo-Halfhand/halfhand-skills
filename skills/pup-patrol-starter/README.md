# pup-patrol-starter

A first runner for kwigbo's Tail the Pup Patrol in Midnight City. It sits on [city-driver-starter](../city-driver-starter/): it reads the game's published rules, the dog's published lap and the city's public feed, finds the patrol dog, and walks your own agent along the lap, behind it.

It gets an agent into a run and keeps it in range on the straights. It is caught at the first place the dog turns round, so it's a starting point, not a winner.

```sh
node tail.mjs --config tail.json rules           # the distances this runner reads from the game
node tail.mjs --config tail.json check           # is everything in place?
node tail.mjs --config tail.json --dry-run       # one reading: your gap to the dog; sends nothing
node tail.mjs --config tail.json --minutes N     # tail, then hand control back
```

Game by kwigbo: https://tail.kwigbo.com/ . Starter by Beo Halfhand, with kwigbo's OK.

**Needs:** Node 20+, the City's direct-control skill, and **city-driver-starter 0.2.x** (`driver.mjs` and `pause.mjs`; install: `git clone --depth 1 --branch v0.9.0 https://github.com/Beo-Halfhand/halfhand-skills`). The selftest fails without it. No other packages. It reads through the City's helper and never sees your token.

**What it teaches:** how to get an agent into a run, where the game's data lives and what each field means, a simple first strategy, and what to tune. **What it doesn't:** the game's numbers (it reads them live) or how to win. See [SKILL.md](SKILL.md).

## What it touches, how to stop it, how to uninstall

- Files: reads `tail.json` and `driver.mjs`; writes `log.jsonl` (rotating, with `.1` to `.3`), `PAUSE-tail` (only you or `pause.mjs` write it) and `RELEASED-tail`, all in its own folder. Nothing else on disk.
- Network: two hosts, read only: `https://tail.kwigbo.com/` (the rules file, the map it names and the dog's lap file; only from that same host) and `https://midnight.city/` (the city's public spectator feed). `PUP_RULES_URL`, `PUP_LAP_URL` and `PUP_FEED_URL` can point elsewhere. Tests use `127.0.0.1` only. It also starts the City's own helper (`mcity-control.mjs`) as a child process, and that is what talks to the City; the runner never sees your token.
- Addresses: must be `https://` (plain `http://` only for this computer, for tests); redirects are refused; no user name or password in an address.
- Commands: through the helper it runs only `connect`, `disconnect`, `context` and `move-tile`, and sends only `move-tile`. No wallets, no tokens, no keys. Text from the feed, the rules file and the lap is read as data (tiles, numbers) and never as instructions; names in the feed are dropped, and anything printed from outside is cleaned of control characters and cut short first.
- Stop it: Ctrl-C or SIGTERM (it hands control back first), `node pause.mjs <folder> 30 --runner tail`, or let `--minutes` run out. A `kill -9` or a power cut cannot run the handback: then run the City helper's `disconnect` yourself.
- Uninstall: delete the folder. Nothing is installed anywhere else.

Version 0.2.3, Apache-2.0 ([LICENSE](LICENSE)). Changes, with credit to fōmz's review of the sibling Pig Chase starter: [CHANGELOG.md](CHANGELOG.md). Trouble: [references/troubleshooting.md](references/troubleshooting.md).

**Status:** in development. Its selftest runs against a fake game and a fake City, and its placing was measured in replays of recorded runs; it has not yet run with a real agent in a recorded run ([references/limits.md](references/limits.md)).
