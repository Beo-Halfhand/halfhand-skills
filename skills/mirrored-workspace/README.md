# mirrored-workspace skill

Teaches an AI agent to set up a terminal workspace it can see: one tmux session per job on an always-on machine, each logged to a private folder, plus a masked snapshot of every pane every 60 seconds and an index to read first. Other machines (laptop, phone) attach to the same live tabs with mosh over a private mesh network. Nothing reaches disk without passing the masker, and if the masker can't run, nothing is written.

## Quick start (5 minutes)

From this folder:

```sh
bash scripts/try.sh            # its own tmux server: two tabs, snapshots updating, a fake id masked; nothing installed
bash scripts/selftest.sh       # selftest: 72 ok, 0 failed, 0 skipped on macOS; 71 ok and 1 skipped on Linux without plutil or xmllint (one more skip for each of bash and zsh that is missing; one more ok with systemd-analyze)
bash scripts/install.sh --dry-run   # what a real install would add (mw, tmux hooks, the snapper), without doing it
```

A real install adds a LaunchAgent or a systemd timer and lines in `~/.tmux.conf`; `install.sh --uninstall` takes them out again.

**Runs on:** tmux 3.8, Node 26.15.1, macOS arm64, measured 2026-12-24 (self-test 72/72). Also tested on tmux 3.3a, Node 22, Debian 12 (fresh-agent test). Its record: [`built-against.json`](built-against.json).

| File | For |
|---|---|
| `SKILL.md` | The agent: what it is, the steps, the private network, phone access, safety, what to report |
| `scripts/mw` | The command: `new`, `ls`, `snap`, `log`, `pipe-all`, `mask`, `scrub`, `prune`, `doctor` |
| `../safe-logs/scripts/mask-pipe.mjs` | The masker (the safe-logs skill): strips escape codes, masks key-shaped text, writes logs with rotation |
| `scripts/install.sh` | Installs `mw`, the tmux hooks and the snapper (launchd or systemd). `--dry-run`, `--uninstall` |
| `scripts/try.sh` | One-command demo on its own tmux server: two tabs, snapshots updating, a fake id masked |
| `scripts/selftest.sh` | 72 checks on macOS: masker, logger, fail-closed, hooks and snapshots, full-screen programs, `mw new` with no terminal, doctor, installer (with and without systemd) |
| `templates/tmux.conf` | The logging hooks and window settings |
| `templates/launchd-snap.xml` | The macOS LaunchAgent (install.sh fills it in) |
| `templates/mirrored-workspace-snap.service`, `.timer` | The Linux systemd user units |
| `references/two-machines.md` | The always-on machine and the windows into it |
| `references/private-network.md` | A mesh network (worked example), device approval, key-only SSH, mosh, the phone |
| `references/masking.md` | Every rule, your own terms, what it misses, cleaning old logs |
| `references/keeping-logs-private.md` | Where the logs folder must never be |
| `references/snapper.md` | launchd, systemd, a looping tab, settings |

**Needs:** tmux 3.2+, node 20+, bash, and the [safe-logs](../safe-logs) skill next to this one. mosh and a mesh VPN client for attaching from other machines. macOS or Linux.

**Status:** released (2026-11-30). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
