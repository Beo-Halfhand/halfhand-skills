# The Tab Board: which terminal tab is waiting for you

Off unless you set it up. For people who run several terminal tabs (coding agents, long jobs) and lose track of which one has a question. `/tabs` shows one card per tab, in four groups:

| Group | Meaning |
|---|---|
| **Waiting on you** | A permission question, a menu, a `(y/n)`, a password prompt, "press enter", a last line that ends with a question mark while a program or a script is open, or a last answer that ends with a question |
| **Ready when you are** | It finished within the last hour: a turn is over, or the shell prompt is back |
| **Running** | Working now, or a program or a script is open. "Nothing new for 40 min" is said when it is quiet |
| **Idle** | Finished more than an hour ago, or an empty screen |

A card is named after its tmux session. With more than one window or pane there, the window's number and name follow, and the pane's number: `main · 2 invoices`, `main · 2.1 invoices`. Name a window with `tmux rename-window invoices`.

It **only looks**. It asks for a list and reads screens; there is no code in it that types into a tab. Nothing is read while nobody has the page open, and nothing it reads is stored.

## Set it up

With [tmux](https://github.com/tmux/tmux), as the same user:

```json
"tabs": { "from": "tmux" }
```

Or from the masked snapshots that the [mirrored-workspace](../../mirrored-workspace/) skill keeps, with its folder (the one with `snapshots/` and `logs/` in it):

```json
"tabs": { "from": "~/mirrored-workspace" }
```

| Option | What it does |
|---|---|
| `skip` | Session names to leave out, such as `["private", "mail"]` |
| `showText` | `false` shows the state and the reason, and no words from the screen |
| `waiting` | Your own signs that a tab waits for you: regular expressions tried on its last 15 lines, such as `["^Folder name:\\s*$"]`. End it with `\\s*$`, or the line still matches after you answered |
| `socket` | The name of another tmux server (`tmux -L name`) |
| `tmux` | The full path to tmux, when it is in an unusual place (`command -v tmux` prints it) |

If you turn the board on **after** you made the Linux service, run `install.mjs --systemd … --start` again: the service had a private `/tmp`, where it can't see tmux.

`node deck.mjs --config fleet.json --check` says how many tabs it can read, or why it can't. A board that can't be read says so on the page. It is never shown as "no tabs".

## What to know

- **It reads words on a screen.** It knows Claude Code's screens (as of December 2026) and plain shells. Another program's question is seen only when it looks like one of the prompts above, so add its words to `waiting`. When that program changes its screen, the board can be wrong: a red card is a hint, not a fact.
- **A running shell script** is told from a bare prompt with `ps`. Where there is no `ps` (some containers), a tab with a running script looks finished.
- **From snapshots** it doesn't know which program is open, so a finished shell is recognised by its prompt. A snapshot older than 4 minutes counts as closed and goes last.
- **What is shown** is one line per tab, cut to 160 characters, with keys, passwords after a flag, e-mail addresses, IP addresses and home folder names masked. That is a net, not a guarantee. Anyone who may open your dashboard may read it, so use `skip` or `showText: false` for tabs with private words in them.
