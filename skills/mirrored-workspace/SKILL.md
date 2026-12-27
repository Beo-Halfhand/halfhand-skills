---
name: mirrored-workspace
description: Set up a terminal workspace an AI can see. One tmux session per job ("tab") on an always-on machine, each logged to a private folder, plus a masked snapshot of every pane refreshed every 60 seconds by launchd (macOS) or a systemd timer (Linux), with an INDEX the AI reads first. Any other machine (laptop, phone) attaches over a private mesh network with mosh and `tmux new -A -s` plus the tab's name, so it is a window into the same live tabs. Everything passes through a masker before it reaches disk (API keys, tokens, keys in URLs, project ids, private keys, your own terms), and if the masker can't run, nothing is written. Logs rotate by day and size and are pruned. Use it when someone wants an assistant to read what their terminals are doing, wants to reach long-running jobs from another machine or a phone, or has had a secret show up in a terminal log. Not for sharing a screen with people, or for storing secrets.
metadata:
  status: released
  status-date: "2026-11-30"
---

# mirrored-workspace

**What it is.** Long jobs run in tmux sessions on one machine that stays on. Each session ("tab") is one job. Every pane is logged to a folder, and a snapshot of each pane's screen is rewritten every minute. An assistant that can read files reads `snapshots/INDEX.md` and the snapshots to see where every job stands, without screenshots or copy-paste. From a laptop or phone you attach to the same tabs over a private network: one workspace, seen from anywhere, by you and your assistant.

**Why the masker.** A terminal log keeps everything that crosses the screen, including things you never typed. A real case: a client lost its connection and printed its reconnect URL, with the service's project id in the query string, on every retry, more than a hundred times in one day's log. Here nothing reaches disk without passing through the masker, [safe-logs](../safe-logs/SKILL.md)' `mask-pipe.mjs`, and if the masker can't start, nothing is written at all.

```text
always-on machine                               laptop / phone
┌─────────────────────────────────────┐          ┌──────────────────────────────┐
│ tmux: build │ chat │ deploy │ ...   │◀─ mosh ──│ mosh always-on --            │
│   │ pipe-pane      │ capture (60 s) │  private │   tmux new -A -s build       │
│   ▼                ▼                │  network └──────────────────────────────┘
│ safe-logs (masks keys, or nothing   │
│   is written)                       │          assistant (any machine with the folder)
│   ▼                ▼                │          reads snapshots/INDEX.md first,
│ logs/<tab>-YYYYMMDD.log             │─────────▶ then snapshots/<tab>-w0p0.txt
│ snapshots/<tab>-w0p0.txt, INDEX.md  │
└─────────────────────────────────────┘
```

## When to use
- Someone runs several long jobs (agents, builds, servers) and wants an assistant to see their state.
- Someone wants to reach those jobs from a laptop or phone, and have them survive Wi-Fi drops and a closed lid.
- A secret showed up in a terminal log or a screenshot, and they want it to be impossible next time (step 6 cleans the old logs).

## Steps

### 1. Try it (one command, touches nothing of yours)

`<this skill>` is the folder that holds this SKILL.md. It needs tmux 3.2+ and node 20+ (how to install them: step 2), and the [safe-logs](../safe-logs/) skill next to this one (the plugin installs them together). Copied this folder by hand? Copy `skills/safe-logs` from the same download of [halfhand-skills](https://github.com/Beo-Halfhand/halfhand-skills) so the two folders sit side by side; without it the installer stops before writing anything, and `try.sh` fails (exit 1) without writing anything unmasked.

```sh
bash <this skill>/scripts/try.sh
```

It starts its own tmux server on a separate socket, writes to a temporary folder, makes two demo tabs (one counting, one printing a reconnect error with a fake key-shaped id), takes three rounds of snapshots 5 seconds apart, shows them changing, and checks the fake id reached disk 0 times. `--keep` leaves the folder to look at.

### 2. Check the setup on the always-on machine

```sh
tmux -V            # 3.2 or newer
node --version     # 20 or newer (the masker)
```

macOS: `brew install tmux mosh`. Debian/Ubuntu, as root (put `sudo` in front if you are not root and have it): `apt-get update && apt-get install -y tmux mosh`. Keep the machine from sleeping (macOS: System Settings → Energy, "prevent automatic sleeping"; Linux servers usually don't sleep).

### 3. Install (dry run first)

```sh
bash <this skill>/scripts/install.sh --dry-run    # shows every file and command; changes nothing
bash <this skill>/scripts/install.sh
```

It copies `mw` and `safe-logs/` (the masker) to `~/.local/bin`, writes `~/.config/mirrored-workspace/config`, makes `~/mirrored-workspace/` (mode 700; if that path is already taken, for example by this skill's own folder, pass `--home DIR`, because the Undo step deletes the home folder), adds one `source-file` line to `~/.tmux.conf` (hooks that log every new session, window and split), and installs the snapper: a launchd agent on macOS or a systemd user timer on Linux, running `mw snap` every 60 s. Options: `--home DIR`, `--every SECONDS`, `--snapper launchd|systemd|loop|none`, `--uninstall`. Details: [references/snapper.md](references/snapper.md).

**No systemd user manager** (a container, WSL, a minimal VM): use `--snapper loop`, which starts a `snap` tab that refreshes the snapshots. The installer checks for systemd first: the dry run warns, and the real run stops before writing anything. The config records the snapper you chose, and `mw doctor` checks that it's running.

It doesn't touch sessions that are already running. To log them too: `mw pipe-all` (it only turns logging **on**; it never toggles a pipe off).

### 4. Make tabs

```sh
mw new build       # attach if "build" exists, else create it with logging on
mw new -d build    # create it without attaching (what happens anyway with no terminal: a script, an agent)
mw ls              # tabs, panes, logging on/off, snapshot age
mw doctor          # tools, folder safety, panes not logging, snapshot freshness, masker test
```

From a script or an agent, start a job in a new tab with `MW_NEW_CMD='npm run build' mw new -d build`. The tab closes when its command ends (its log stays); to keep it open, end the command with `; exec bash`. If the command ends at once, `mw new -d` prints tmux's `can't find session` although the command ran. Name each tab after the one job it owns (`build`, `chat`, `deploy`), and keep a short map of tab → job where your assistant reads it (a `TABS` note in your notes; the agent-memory-vault skill in this repo has a place for it). Tab names are letters, digits, `_` and `-`.

### 5. Attach from another machine
See [references/two-machines.md](references/two-machines.md). The whole idea:

```sh
mosh always-on -- tmux new -A -s build     # attach to "build", or create it
```

`always-on` is an SSH alias for the always-on machine's private network name (next section). `new -A` attaches if the tab exists and creates it if not, so the same command works every time. Both machines see the same tabs live; `set -g window-size latest` (in the installed tmux config) fits the window to whichever screen you used last. Detach with `Ctrl-b d`; the job keeps running.

### 6. Clean up logs that may already hold secrets

```sh
mw scrub ~/old-terminal-logs      # masks .log, .txt and .md files in place; prints counts, never values
```

Then rotate any key that was ever in a log. Masking the file doesn't un-leak a key that was synced, backed up or shared.

## The private network (reach it from anywhere, no ports open)

Put the always-on machine and every client (laptop, phone) on one private mesh network. Each device gets a private address and a **name**; you connect by name, and nothing listens on the public internet: no router port forwarding, no public IP.

Step by step, with a worked example (Tailscale), device approval, key-only SSH, access rules and the phone: [references/private-network.md](references/private-network.md). WireGuard on its own, Headscale, ZeroTier and Nebula work the same way: private addresses plus a name you connect to. The machine's network name is a setup detail: keep your real one out of anything public, and use a placeholder in examples.

Then one SSH alias on each client (`~/.ssh/config`):

```text
Host always-on
  HostName <always-on's name on your private network>
  User <your user on always-on>
  IdentityFile ~/.ssh/id_ed25519
```

## Phone access
- **Reading:** if the logs or your notes sync to a folder you own, read them in the sync provider's phone app or a markdown app. Read-only is enough to check a job.
- **Attaching (optional):** an SSH client on the phone (one that speaks mosh is best), joined to the same private network, with its **own** key. Then `mosh always-on -- tmux new -A -s build`.

| Exposed | Not exposed |
|---|---|
| SSH (port 22) and mosh (UDP 60000–61000) on the always-on machine, **only to devices you approved on your private network** | Nothing on the public internet: no open ports, no port forwarding, no public IP needed |
| Device names and keys, to the mesh network's coordination service (traffic itself is encrypted end to end) | The tabs themselves: reachable only after SSH key login over the private network |
| Whatever you put in a synced folder, to that sync provider | Logs and snapshots, unless you choose to sync them. Nothing serves them |
| | Passwords: SSH is key-only, so there is no password to guess |

## Safety built in
- **Mask before disk.** The masker (the [safe-logs](../safe-logs/SKILL.md) skill, one rule list shared with your other tools) strips terminal escape codes first (a key split by colour codes is still a key), then masks: keys inside URLs (`?project_id=`, `?token=`, `?key=` ...), `name: value` and `"name": "value"` pairs for secret-sounding names, `NAME=value` env lines where the name sounds secret, bearer and basic auth headers, known key prefixes (cloud, code host, chat, payment, AI providers), network-prefixed project ids, JSON web tokens, 64-hex keys, private key blocks, seed phrases, home folder names, `user:password@` in URLs, **your own terms** (`MW_MASK_EXTRA`: hostnames, ids, one regex per line), and a catch-all for long tokens mixing upper case, lower case and digits, standard base64 keys included. A command you type that is longer than the pane is joined back together before it is masked (bash and zsh). [references/masking.md](references/masking.md) points to the full list and what it misses.
- **Fail closed.** Logs and snapshots are written only by the masker. Masker missing, a bad regex in your terms file, or node not installed: no log line and no snapshot is written (the self-test checks all three).
- **Private by default.** `MW_HOME` is mode 700; logs and snapshots are 600.
- **Full-screen programs** (an editor, an AI coding tool) move the cursor and never end a line, so their own output leaves nothing readable in the log. Each `mw snap` round adds the masked rows that are new on their screen, under a line `--- on screen <time> (<program>, full screen)`. That is for programs on tmux's alternate screen, as most are.
  - **A log that stays empty while a program draws.** Some programs draw without the alternate screen, and `alternate-screen off` in a tmux config turns it off for all. Their rows are in the snapshot, and reach the log only when they end. `MW_LOG_SCREEN=all` logs their rows with each round too; a shell's own prompt is left alone. It is off at first, because the net below is all that stands between such a screen and a log that is kept for days: a program that writes over half of a row, deletes a label such as `Bearer`, or draws a private key line by line can leave a piece there.
  - **A secret on several rows.** Such a program wraps long lines itself. Rows that look like a secret when joined with their neighbours are left out, and so are a row that seems to go on from a masked one, and the rows after a label like `seed:`. They stay out for as long as they stand there, also when the other half scrolls away.
  - **A secret that is only half written.** Half a key is too short to be known as one. So every round looks twice, two seconds apart, and only rows that are the same in both count. The row the cursor is on waits until the cursor has gone on. A row that ends in something like a piece of a key (a digit, mixed capitals, 12 characters, or one word alone), and six or more small words in a run, have to be there in the next round too (at least half of `MW_SNAP_EVERY` later).
  - **What that costs.** Some harmless rows come a round later or not at all, such as those right above the cursor, and what comes and goes between two rounds is not logged. They are in the snapshot.
  - **It is a net, not a promise.** A word list with one word per row, the first five words of one, a short scrap of a long value, or half a key that stands still for longer than a round can still get through. The log keeps rows for days where a snapshot is replaced each minute, so for a tab with private things on its screen use `MW_SNAP_SKIP`, or turn these rows off everywhere with `MW_LOG_SCREEN=0`.
- **Rotation.** One log per tab per day (`<tab>-YYYYMMDD.log`); past `MW_LOG_MAX_MB` (20) a day rolls to `.2.log`, `.3.log`; every snapshot run deletes logs and stale snapshots older than `MW_LOG_KEEP_DAYS` (14).
- **Keep the folder out of public places.** [references/keeping-logs-private.md](references/keeping-logs-private.md). Never in a git repo that gets pushed, never in a shared or team folder, never behind an "anyone with the link" share. A log folder holds everything that crossed your terminal: commands, paths, machine names, and whatever slipped past the masker. `mw doctor` warns if `MW_HOME` sits in a synced folder, and fails if it's in a git repo that doesn't ignore it.

## For the assistant reading the tabs
- Start at `snapshots/INDEX.md`: every pane, what it's running, whether it's logging, when it was captured.
- Read a tab's snapshot before saying a job is ready or done. The header line says when it was captured; older than 3 minutes means the snapper has stopped.
- Text on an AI coding tool's input line may be the tool's own suggestion (ghost text), not something the person typed.
- `<masked>` means the masker replaced something. Never ask for the value; ask which key, and where it's stored.

## Undo

```sh
bash <this skill>/scripts/install.sh --uninstall     # removes mw, the hooks line, the snapper it recorded (launchd, systemd or the snap tab)
# only if you also want the logs, snapshots and config gone: the folder the uninstaller named after "Kept:"
# (your MW_HOME; ~/mirrored-workspace unless you chose --home), then the config
rm -rf "<the folder after Kept:>" ~/.config/mirrored-workspace
```

A tmux server that's already running keeps its logging hooks until it restarts; the uninstaller prints the three `tmux set-hook -gu` lines that drop them now.

## Check it
`bash <this skill>/scripts/selftest.sh` runs 93 checks on macOS, in a minute or two. On Linux without plutil or xmllint the plist lint skips: `92 ok, 0 failed, 1 skipped` (and one more skip for each of bash and zsh that isn't installed), one more ok with systemd-analyze installed. The line to read is `0 failed`. It covers the masker, 7 on the logger (rotation, pruning, modes, scrub), fail-closed cases, hooks and snapshots on a private tmux server (including a scheduler's bare environment, full-screen programs with and without the alternate screen, and secrets that are only half written), `mw new` with no terminal, the doctor's synced-folder warning and snapper line, and the installer in a fake home folder (dry run, idempotent, uninstall, plist and systemd units, stopping cleanly with no systemd). It never touches your own tmux server, `~/.tmux.conf` or scheduler.

## Report back
Tell the person: where `MW_HOME` is, which snapper was installed (`mw doctor` output), the tabs and whether each is logging (`mw ls`), and the SSH alias line for their other machines. Never paste a log or snapshot line that contains `<masked>` context they didn't ask for.

## Safety rules for the agent running this skill
- Run `install.sh --dry-run` and show it before installing. Installing adds a scheduler job and changes `~/.tmux.conf`; get the person's OK.
- Never kill, rename or attach to the person's existing tmux sessions to test. `try.sh` and `selftest.sh` use their own tmux server.
- Never write a real hostname, private network name, IP address or key into an example, test or screenshot. Use `always-on` and the placeholders in references/private-network.md.
- Never move `MW_HOME` into a shared folder or a repo, and never make a share link to it.

## Status

**Released.** A fresh agent did this skill's task from this folder alone on 30 November 2026 (Debian 12, Node 22, in a `node:22-slim` container) and found nothing wrong or missing in these steps; its record is in `built-against.json`.
