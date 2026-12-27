# setup and update

Two commands for owners who don't edit code or JSON, added in 0.4.0. Both run from the driver's folder, the same way in Windows PowerShell and in macOS or Linux Terminal, and print plain ASCII. Neither one connects to your agent.

```sh
node driver.mjs setup             # a numbered menu that writes driver.json
node driver.mjs update --check    # is there a newer City skill, or a newer starter? Changes nothing
node driver.mjs update            # install whichever is newer
node driver.mjs update --undo     # put back the starter files of the last update
```

Both take `--config <file>` (default `driver.json` in the folder you are in). The folder that holds that file is "the driver's folder": backups go there.

## setup

### What it asks

You answer with a number and Enter. `q` quits at any question. Nothing is saved until you choose **Save** at the end.

| Step | Question | Where the choices come from |
|---|---|---|
| (first) | Only if `driver.json` can't be read: start from the example settings, or quit | It says where the file broke, never the text around it |
| 1 | The City's skill folder | Keep the one in `driver.json` if the City's helper (`scripts/mcity-control.mjs`) is there; otherwise paste the path. Quotes and `\` are fine (PowerShell's "Copy as path" adds quotes); a path to the City's `SKILL.md` or its `scripts` folder means the skill folder. It is saved with `/`. Skipped when `MCITY_HELPER` or `MCITY_SKILL_DIR` is set |
| 2 | Your agent | Keep it, pick from the agents your City token can drive (the helper's `claimable`), or type it |
| 3 | What the agent does | One job all the time (with an optional spare for when it is closed), a schedule that loops (blocks of a job or profession work, 1 to 1440 minutes each, up to 24 blocks; each block is named after its skill, like `mining`), profession work all the time, or keep what is set |
| 4 | Items never to sell | Keep the list, add (by number from what is in the bag, or by id), take off, or empty it. Crystal is never sold, and food only with a sell line and only above the last 20, but crystal is **spent** on food when the agent is hungry: the keep list doesn't stop that |
| 5 | Selling for crystal (0.5.0) | Keep it, sell anything over 100 (right for most agents), over a number you choose (2 to 1,000,000), or only when the bag is full (as before 0.5.0; also when the agent is hungry, has no food and can't buy any). Once an item passes the line, all of it is sold in whole batches: the line is when it sells, not what it keeps. A new `driver.json` gets over 100 |
| 6 | Food | Keep it, automatic (the City's own food list and whatever its food stalls sell), or only items you name. There is no "off": a hungry agent stops working, so the driver always eats and buys food |
| 7 | How long one run lasts | Keep it, or a number of hours from 0.5 to 720 (`maxRunHours`) |
| end | Save, start over, or quit | A summary in plain words, and the names of the settings that changed |

Before step 3 it says what the agent does now. `"jobs": []` (the example's) is said as "no job chosen: it takes the first open source each tick, so it can switch between spots". That is what made one owner's agent go back and forth between two gather spots on 2026-12-09: pick one job.

### Where the job list comes from

Setup reads `progression` for your agent by id, without taking control, the same read as `node driver.mjs sources`. Open sources are numbered, grouped by skill, highest level first; blocked ones are listed under "not now" with the City's reason and no number. If the City won't show your agent to a reader that doesn't hold it (it answered `404` to one outside user on 2026-12-07; see DRV-14), setup says so and uses, in order:

1. the sources your driver saw at its last live read, from `status.json` (a running or stopped driver writes them there each time it reads `progression`; "from your driver's last read, 3 min ago");
2. the source ids your driver sent `gather` for before, from the end of `log.jsonl`;
3. nothing: you type a source id.

### What it never does

- It never connects to your agent and never sends an action. The only helper commands it runs are `claimable`, `progression` and `inventory` (the last only when you add items to the keep list).
- It never saves a file the driver would refuse: what it saves passes the same check the driver runs at start (`checkConfig` in `driver.mjs`). A setting in your file that setup didn't ask about and that fails that check (say `"tickSeconds": "60"`, in quotes) is named, and setup offers to set it back to its default or quit.
- It keeps every setting it didn't ask about (`tickSeconds`, `words`, `takebackLog`, `logMaxMB`) as it was.

### How it saves

- The old `driver.json`, byte for byte, goes to `backups/driver.json.<time>` first (the newest 10 are kept). A broken file is kept the same way when you start fresh.
- The new file is written to a temporary file and renamed into place, so a driver reading it at that moment sees the old file or the new one, never half of each. Then setup reads it back and checks it.
- If `driver.json` changed while setup was open (another window, an editor, a second setup), nothing is saved: run setup again.
- If a driver is running from the folder, it reads the new settings at its next tick (`config_changed` in `log.jsonl`). `skillDir`, `agentId`, `maxRunHours`, `logMaxMB` and `takebackLog` are read at start only: setup says which of them changed, and that the driver needs a restart (Ctrl+C, then start it again).

### Going back

Every save keeps the file it replaced in `backups/driver.json.<time>` (the time is UTC, so the newest sorts last). To put one back, copy it over `driver.json`: `Copy-Item backups\driver.json.<time> driver.json` in PowerShell, `cp backups/driver.json.<time> driver.json` on macOS or Linux. A running driver reads it at its next tick.

The file setup saves for a schedule has no top-level `jobs`: the schedule's blocks say what to do.

Exit codes: 0 saved; 1 nothing saved (you quit, the input ended, five answers in a row weren't on the list, or the file changed meanwhile); 2 bad usage.

## jobs (0.5.0)

`node driver.mjs jobs` changes only what the agent does, and the sell line. It reads your agent's job list from the City (`progression`; it never connects or takes control), or from your driver's last live run when the City won't show it. Numbered menu, `q` quits. Nothing is saved until you choose **Save**: it is checked and saved the same way as setup, and the old file goes to `backups/`.

With one job (no schedule):

| Choice | What it does |
|---|---|
| 1 Add a job | Pick from the list (by skill) or type an id. It goes at the end, as a spare |
| 2 Make a job first | The driver tries the first job first |
| 3 Turn this into a schedule | The jobs become the first block; you give its minutes, then add blocks |
| 4 Take a job off | |
| 5 Sell line | As setup's step 5 |
| 6 Save / 7 Quit | |

With a schedule: 1 add a job to a block, 2 add a block, 3 change a block's minutes, 4 take a job or a block off, 5 sell line, 6 save, 7 quit.

If `driver.json` can't be read, `jobs` says where it broke (line and column) and to run `node driver.mjs setup`, and changes nothing (exit 1). A running driver picks up the saved file at its next tick (`config_changed` in the log).

## update

**On 0.3.x?** `update` is new in 0.4.0, so the first move to 0.4.0 is by hand: download the newest release, copy its `driver.mjs` and `pause.mjs` over yours (stop the driver first). The README's Windows steps show how.

### What it checks

**The City's skill.** The version is the `version:` line in the `SKILL.md` of the folder named by `skillDir` (the City's helper reads it the same way). The City's newest is the `version:` line in the `SKILL.md` inside the City's own download, `https://www.midnight.city/observer/api/skill/midnight-city-direct-control.zip`. The driver reads that zip itself, in memory: no `unzip` program is needed, which is why the City helper's own `update-skill` fails on Windows and this doesn't.

**This starter.** The version is `DRIVER_VERSION` in the `driver.mjs` you ran. The newest is the `DRIVER_VERSION` in `skills/city-driver-starter/scripts/driver.mjs` of the newest release of `Beo-Halfhand/halfhand-skills` on GitHub (`releases/latest`: not a draft or a pre-release). When it is newer, update prints the bold lead of each change in the starter's `CHANGELOG.md` for the versions after yours, and the link to the full notes.

`--check` stops there and changes nothing on disk.

### What "verified" means

Nothing is installed until all of these pass; if one fails, nothing is changed and the reason is printed.

| | The City's skill | This starter |
|---|---|---|
| Where from | `https://www.midnight.city/...zip`, a fixed address | `api.github.com` (which release, and git's id for each file in it) and `raw.githubusercontent.com` (the files) |
| Checked | every file's size and CRC-32 in the zip; no file outside `midnight-city-direct-control/`, no `..`, no link, no `.env`; a `SKILL.md` with `name: midnight-city-direct-control` and a date-time `version`; `scripts/mcity-control.mjs` present and `node --check` passes on it; newer than yours | each file's git id (sha1 of `blob <size>\0` and the bytes) equals the id GitHub's API gives for that file at that release tag; `node --check` passes on each; the new `driver.mjs --version` says the release's version; newer than yours |
| After the swap | the folder's `SKILL.md` says the new version, and the helper is there | each file reads back with the expected id, and `node driver.mjs --version` says the new version |

The City publishes no checksum or signature of its own, so "verified" for the City's skill means: it is what `www.midnight.city` served, intact, in the City's layout. For the starter it means: the bytes are the ones in that GitHub release.

### What it changes, and what it never touches

- **The City's skill folder** is swapped whole, the way the City helper's own `update-skill` does it: the new files go into a temporary folder next to it (a dot folder, `.<name>-update-…`), everything at the top of your folder that isn't the City's (your `.env`, `notes.txt`, a folder of your own) is copied across, then the old folder is renamed out and the new one renamed in. The City's names are `SKILL.md`, `.env.example`, `.gitignore`, `references`, `scripts` and any other name at the top of the City's download: a file of yours **inside** `scripts/` or `references/` is not carried across (it is in the backup). The City's old files, without `.env`, are copied to `backups/<time>/city-skill/` before anything moves. If the second rename fails, the old folder is put back. Ctrl+C is held off between the two renames; if the computer stops there anyway, the next `update` finds the old folder (in the dot folder next to it) and puts it back. A linked skill folder is updated where it really is; the link stays. Files the new skill no longer has are gone.
- **This starter**: `driver.mjs` and `pause.mjs`, `race-kit.mjs` only if it is already in the folder (the race starters use it), and any file of the release that those import from their own folder (today `pieces.mjs`, `piece-room.mjs`, `piece-prices.mjs` and `piece-update.mjs`). They are replaced in the folder that holds the `driver.mjs` you ran. The old ones go to `backups/<time>/starter/`. If a replace fails halfway, the files already replaced are put back.
- **Never touched:** `driver.json`, `log.jsonl` (and its rotated copies), `status.json`, `PAUSE`, `RELEASED`, `journal.md`, the City skill's `.env`.
- `backups/<time>/update.json` records what was updated. The newest 5 update folders are kept.

### When it refuses

- **Your driver's folder is inside the City's skill folder** (say `driver.json` next to `mcity-control.mjs`, with `"skillDir": ".."`): a City update replaces that folder, and your `driver.json`, logs and `driver.mjs` with it. The City helper's own update does the same. Make a folder of its own next to the skill folder, move `driver.mjs`, `pause.mjs`, `driver.json` and the logs there, and run update from there. Nothing is changed until you do.
- **A race runner beside the driver doesn't take the newer starter** (`chase.mjs` or `tail.mjs` in the folder, and the new version is outside what its `REQUIRES` says): update that race starter first. The City part still goes ahead.
- **A driver is running from this folder** (its `driver.lock` names a live process, or its `status.json` names a live process that wrote in the last few ticks): stop it first (Ctrl+C, and wait for it to hand the agent back). `--check` still works. This sees only a real run from this folder: a `--dry-run` writes no `status.json`, and a driver (or a race runner) in another folder that uses the same City skill folder is not seen, so stop those too. The other way round, a driver won't start while an update runs in its folder.
- **Another update is running here** (a `.update.lock` file names a live process, less than 30 minutes old). If you are sure none is (Windows can give a stopped process's number to a new one), delete `.update.lock`.
- **The `driver.mjs` you ran is inside a git copy of halfhand-skills** (`skills/city-driver-starter/scripts`, with `.git` above it): update that copy with git instead. A driver folder of your own is never that.
- **Windows won't move the City's skill folder** because something has it open (a PowerShell window whose current folder is inside it, an editor, or an AI agent using the skill): close it and run update again. Nothing is changed.

### From 0.5.x to 0.6.0

1. Stop the driver: `node driver.mjs stop` does not exist in 0.5.x, so press `Ctrl+C` in its window and wait until it has handed the agent back.
2. Type `node driver.mjs update`. It keeps `driver.json`, the logs and `status.json`.
3. Start the driver again. 0.6.0 reads a 0.5.x `driver.json` as it is. With nothing new set, it spends as 0.5.x did, with two new limits: at most 10 pieces of food a day, and at most 200 crystal for one meal. It buys no tool and hands in no quest until you say so.
4. Type `node driver.mjs help` to see the new commands.

A race runner in the same folder (`chase.mjs`, `tail.mjs`) must take the new driver first. For 0.7.x that is pig-chase-starter 0.3.5 or later and pup-patrol-starter 0.3.4 or later; for 0.6.x, 0.3.4 and 0.3.3. `update` brings the newest driver, so take the newest runner. Copy the new `chase.mjs` or `tail.mjs` in by hand, then run `update`. With an older runner, `update` leaves the driver as it is and says so.

### Pieces

`update` never touches the folder `pieces/`. Each piece has its own number and its own command: `node driver.mjs piece <name> update`, and `undo` to go back ([pieces.md](pieces.md#a-piece-has-its-own-number)).

### After an update

- The City's helper still updates its own skill on a `connect` when the City has a newer one, as before (the driver then stops with exit 3, `skill_updated`). On Windows that never works (no `unzip`), so run `node driver.mjs update` again from time to time, or when the driver's start note says the City has a newer skill.
- Then look before a real run: `node driver.mjs --config driver.json --dry-run --once`.

### --undo

`node driver.mjs update --undo` puts back the starter files of the newest update in `backups/` that changed them, and marks that update as undone (a second `--undo` goes one further back, if there is one). It refuses if those files were changed again after that update, or if that update was for a `driver.mjs` in another folder. It doesn't put back the City's skill: the City's helper would update it again on its next connect. The old City files stay in `backups/<time>/city-skill/` to read.

**Going back to a version before 0.6.0.** An older driver does not know some 0.6.0 settings. `--undo` refuses while one of them is set, changes nothing, and says what to type first:

- `keepAtLeast` (`keep 20 fish`): it would sell below your floor and say nothing. Type `node driver.mjs keep all <item>`.
- `"sell": "never"`: it would not start. Type `node driver.mjs sell full`.
- a craft block: it would not start. Type `node driver.mjs block off <number>`.
- a hold in `holds/` (`hold race 30`): it would not wait for it. Type `node driver.mjs release <name>`, or wait until it ends.
- `"takeback": false`: it would take the agent back after a lost lease. Take that line out of `driver.json`.

Spending limits (`spend`), `tools`, `quests` and `focus/` are not read by an older driver. It buys no tool and hands in no quest, and a meal has no highest price there. If you copy old files back by hand, do the steps above yourself first.

`--undo` is a command of 0.4.0 and later. After an update to an older version (which the update never does on its own: it only installs a newer one), copy the files from `backups/<time>/starter/` by hand.

Exit codes: 0 every part it was asked to do worked, or there was nothing to do; 1 a part couldn't be checked (offline, GitHub's rate limit: 60 asks an hour per computer) or was refused, and nothing in that part was changed; 2 bad usage.

## Trying update without the internet (the self-test does this)

With `CITY_STARTER_TEST=1` set, and only then, three variables move where update looks, to `https://` or to `http://127.0.0.1:<port>`:

| Variable | Instead of | Asked for |
|---|---|---|
| `CITY_STARTER_UPDATE_API` | `https://api.github.com` | `<api>/repos/Beo-Halfhand/halfhand-skills/releases/latest` (JSON with `tag_name` like `v0.16.0`, and `published_at`); `<api>/repos/Beo-Halfhand/halfhand-skills/contents/skills/city-driver-starter/scripts?ref=<tag>` and `.../contents/skills/city-driver-starter?ref=<tag>` (JSON lists of `{ "name", "type": "file", "sha" }`, `sha` being git's 40-hex id of the file) |
| `CITY_STARTER_UPDATE_RAW` | `https://raw.githubusercontent.com` | `<raw>/Beo-Halfhand/halfhand-skills/<tag>/skills/city-driver-starter/scripts/<file>` and `.../city-driver-starter/CHANGELOG.md` |
| `CITY_STARTER_UPDATE_CITY_ZIP` | the City's download address | the zip itself |

A port nothing listens on is "offline". Without `CITY_STARTER_TEST=1` these variables are ignored.
