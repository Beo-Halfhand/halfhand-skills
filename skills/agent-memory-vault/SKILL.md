---
name: agent-memory-vault
description: Set up a memory vault for AI assistants, a plain folder of markdown notes that the owner keeps and can move between tools. One router file every agent reads first (standing rules, a pointer table, what's in flight), day logs split by machine, a single-writer core file with an append-only inbox other agents sign, a decisions ledger, lessons, a key index that holds names and locations only (never values), and a files layout. Works with any assistant that can read and write files (paste-in instructions block included), opens in Obsidian (wikilinks and a map-of-content index) and reads fine on GitHub. Includes a one-command setup and a checker that fails on secrets, value-shaped key-index cells, unsigned inbox lines and broken wikilinks. Use it when someone wants their assistant to remember across sessions, tools or machines without a vendor's memory feature, wants several agents to share one memory safely, or asks how to keep secrets out of an assistant's notes.
metadata:
  status: in development
  status-note: "waits on a clean run by a fresh agent on the current version"
---

# agent-memory-vault

**Why.** An assistant's built-in memory belongs to the tool: you can't read all of it, move it to another tool, or share it between two assistants. A vault is a folder of markdown files you own. Any assistant that can read and write files can use it, you can read and fix every line yourself, and it moves with you when you change tools. This skill sets one up with the habits that keep it useful after months: one front door, one writer per note, decisions and lessons kept apart from day logs, and no secrets, ever.

## When to use
- Someone wants their assistant to remember things across sessions, tools or machines.
- Someone runs two or more assistants (or a desktop assistant plus a coding agent) and wants them to share what they know without overwriting each other.
- Someone has notes their assistant writes to and wants rules so it stays tidy and free of secrets.
- Before sharing or backing up a vault: run the checker (step 5).

## What's in a vault

| File or folder | Holds | Writer |
|---|---|---|
| `ROUTER.md` | Read first by every agent with a row in `RULES.md`: step 0, standing rules (each with where it came from), a table pointing at each topic's home, what's in flight. Under 8 KB | the core writer |
| `RULES.md` | Who writes where, layout, size rules, what never goes in | the owner (human) |
| `CORE.md` | Standing facts about the owner | **one writer only** |
| `INBOX.md` | Facts, decisions and fixes for the core writer, and requests to any agent. Append only, every line signed | any agent with a row in `RULES.md` appends; the core writer files |
| `DECISIONS.md` | Every decision, newest first, with the notes changed to match | the core writer |
| `LESSONS.md` | Mistakes turned into rules | the core writer |
| `KEY-INDEX.md` | Each secret's name, where it's stored, what it unlocks. **Never a value** | the core writer |
| `HOME.md` | Map of content: the top-level notes, the folders and every topic home, one line each (plain markdown links, so it works on GitHub too) | the core writer |
| `topics/` | One note per subject: what is true now | the core writer, unless `RULES.md` gives a topic to another agent |
| `logs/<machine>/YYYY-MM-DD.md` | Day logs: what happened, one file per machine per day | each machine's agent |
| `agents/<name>/` | Other agents' own notes | that agent |
| `reports/` | Finished reports from one-off sessions | the session |
| `files/` | Attachments: documents, images, data, code, archive, `_unsorted` | any agent with a row in `RULES.md` adds; nobody edits others' files |

The template is in [`template/`](template/). [references/layout.md](references/layout.md) explains why the main pieces exist.

## Steps

**Before you start.** You need bash and perl with its core modules. macOS has both. On Debian or Ubuntu minimal images (containers, small servers) only `perl-base` is installed, which is not enough. Install perl as root (put `sudo` in front if you are not root and have it): `apt-get update && apt-get install -y perl` (a fresh container has no package lists until `apt-get update`, and no `sudo`). Check with `perl -MFile::Find -e1` (no output means it's fine). git is needed only for `--git`. Below, `<this skill>` means the folder that holds this SKILL.md.

### 1. Make the vault (one command)

```sh
bash <this skill>/scripts/new-vault.sh ~/vault --agent assistant --machine laptop
```

- `--agent`: the core writer's name (the assistant that owns `CORE.md`). Lowercase letters, digits and hyphens, at most 32, starting with a letter or a digit.
- `--machine`: a short name for this machine. Pick a role (`laptop`, `desktop`, `server`), not the computer's network name: the vault may be read on other machines and the name shows up in every log line.
- `--git`: also start a local git repo for history (needs git; it stops before writing anything if git is missing). It makes no commit: when the check in step 5 is clean, and not before (a secret in the history is hard to get out), run `git -C ~/vault add -A && git -C ~/vault commit -m "Vault set up"`, and from then on the core writer commits after each change to the set-up (a new agent, say) and at every wrap-up. The commits carry your git name and e-mail address, or the computer account's if you never set them (some systems refuse to commit until you do). If the computer's name isn't the owner's and you can't ask, commit with it and tell the owner; for another one, run `git -C ~/vault config user.name "..."` and `user.email` first. Never add a public remote.

It refuses a folder that isn't empty, fills the template, makes today's day log, and prints the instructions block filled in with the path and names (the vault's own `PASTE-INTO-YOUR-ASSISTANT.md` is filled in too).

**No shell?** Copy `template/` to where the vault should live, replace `{{AGENT}}`, `{{MACHINE}}` and `{{DATE}}` in the notes by hand, fill `<VAULT PATH>`, `<AGENT NAME>`, `<MACHINE NAME>` and `<LOG FOLDER>` in `PASTE-INTO-YOUR-ASSISTANT.md` (`<YYYY-MM-DD>` stays: the assistant puts the day there), and create today's day log as `logs/<machine>/YYYY-MM-DD.md` (its first lines are in `logs/README.md`).

### 2. Tell the assistant about it

Paste the block from [`template/PASTE-INTO-YOUR-ASSISTANT.md`](template/PASTE-INTO-YOUR-ASSISTANT.md) (step 1 prints it filled in) into the assistant's custom instructions, system prompt, project instructions or rules file. The owner does this, unless you can edit that file yourself and they asked you to. It works with any assistant that can read and write files. It tells the assistant to read `ROUTER.md` first, where it may write, how to sign, and to never write a secret.

### 3. Fill in CORE and the first topic home
Ask the assistant to interview the owner for `CORE.md` (who, how they like to work, people, projects), then take out the examples as the real lines come in (in `CORE.md` take out every one that gets no real line, so nobody reads it as a fact; in the other notes, take an example out when the first real line of its kind is in; until then a line marked "Example" can stay), replace `topics/example-project.md` with a real topic and change the two places that point at it (`CORE.md` "Projects" and the `ROUTER.md` "Now" table) to the new name, and add the new topic's line under `HOME.md` "Topic homes". Step 5 catches a missed `CORE.md` link ("wikilink to a note that does not exist"). The example's `ROUTER.md` row is a path in backticks, which the checker does not read (a `[[wikilink]]` there it does), so check it yourself: `grep -rn example-project <vault>` should then find only the topics README and the sample line in `HOME.md`. Keep the router's "Now" table pointing at each home.

Nobody there to ask? Write down what you were told, leave out what you weren't, and put your questions where they will be seen: a topic's under its "Open questions", the rest in today's day log, with one row in the router's "In flight" that points at them.

### 4. Add a second agent (optional)
See [references/sharing.md](references/sharing.md). In short:
1. Add a row for it in `RULES.md` (sharing.md has one to copy): its folder `agents/<name>/`, its log folder, new files in `files/`, new lines in `INBOX.md`. `RULES.md` is the owner's file; when the owner asked for this agent, that is the yes for its row. Show it to them.
2. Give it the same paste block, filled in (sharing.md has the command) with its own name and its own log folder: `logs/<machine>-<agent>/` when another agent already logs on that machine. Make `agents/<name>/` and keep a copy of the block there as `PASTE.md`; the rest of that folder is the agent's. It is **not** the core writer, and the block says what that changes.
3. It reads `ROUTER.md` and `INBOX.md` like everyone else, writes its own day log and folder, and puts any fact, decision or fix for a note it doesn't own in `INBOX.md` as a signed line.

### 5. Check it

```sh
perl <this skill>/scripts/vault-check.pl ~/vault
```

Prints `FAIL  file:line: rule` for a problem and `warn  …` for a warning (no line number when it's about a whole file), then one line with the result; never the matching text (a file or folder whose name looks like a secret is shown as `(hidden)`). Exit 0 clean (warnings too), 1 problems, 2 it could not run (no such folder, one it can't open or that is empty, or perl's core modules missing). It fails on secret-shaped values in any text file (the common kinds of keys and tokens, private keys, keys inside URLs, the usual forms of a seed phrase), files with the usual names of secrets (`.env`, key, seed and wallet files), a KEY-INDEX cell that looks like a value, an unsigned inbox line, an inbox without its "## Entries" heading, a missing front-door file, a router over 8 KB, a misnamed day log, a `[[wikilink]]` to no note or file (one in backticks, or between two lines of ```, is an example and not a link), and a file or folder it can't open or that isn't a plain file (a pipe, say). It doesn't check plain links such as the ones in `HOME.md`. It warns on notes over 50 KB outside an archive, leftover placeholders, and a link to a folder, because it doesn't look behind one. **It is a net, not a wall:** a key in a shape it doesn't know passes, and so does a short password (in the tables of `KEY-INDEX.md` it does catch most runs of 20 or more letters and digits mixed, unless they stand in backticks). Some harmless things are flagged too, such as a transaction's public hash, and it doesn't read binary files (most images and PDFs), or anything in a `.git`, `.obsidian`, `.trash` or `node_modules` folder inside the vault. The vault's own path may be a link. [references/secrets.md](references/secrets.md) has examples of both. Run it before sharing, backing up or syncing the vault somewhere new, and on a schedule if you like.

`bash <this skill>/scripts/selftest.sh` makes a vault in the system's temporary folder, deletes it at the end, and plants the main problems one at a time (127 checks on a Mac; without git, as root or on Linux it skips some, and says which). Expect `selftest: N ok, 0 failed`.

## How several agents share one vault safely

The rule that does the work: **every note has exactly one writer**, except `INBOX.md`, where agents only add lines, and the owner, who may edit anything. In a synced folder, two writers on one file is how a note gets silently overwritten or split into "conflicted copy" files.

| Who | Reads | Writes |
|---|---|---|
| Core writer | everything | top-level notes except `RULES.md`, `topics/` (unless `RULES.md` gives a topic to another agent), its own day logs, new files in `files/`; files `INBOX.md` entries (into `logs/inbox-archive/`) and what lands in `files/_unsorted/`; sets up `agents/<name>/PASTE.md` for a new agent |
| Another agent | everything | `agents/<name>/`, its own day logs, new files in `files/`, new signed lines at the bottom of `INBOX.md` |
| One-off session (a coding run) | what its prompt says | `reports/` only |
| Owner | everything | anything; owns `RULES.md` |

- **Day logs split by machine** (`logs/laptop/`, `logs/desktop/`), so two machines never write the same file at once. Two agents on one machine: the second gets `logs/<machine>-<agent>/`.
- **The inbox is append-only.** Nobody edits a line that's there, including their own; a correction is a new line. The core writer moves filed lines, whole, to `logs/inbox-archive/YYYY-MM.md`. The one exception is a secret: whoever finds one takes the value out and tells the owner.
- **Sign log lines, inbox entries and reports:** `— <agent> (<machine>) | YYYY-MM-DD` (an em dash; `--` is accepted too, for keyboards without one). A line with no signature has nobody to ask. Other notes name their writer at the top, except the `README.md` in each folder and the paste blocks: those are the core writer's.
- **A fact lives once.** The router and HOME point; they never copy. A decision updates every note that said the old thing, in the same turn (not day logs and reports: they say what was true then; a note with another writer gets an inbox line).
- **Git, if used: only the core writer commits, from one machine**, so a commit never races the sync.

## Rules that keep secrets out
1. **Never a value in the vault.** Not a key, token, password, seed phrase, recovery code or session cookie, not partly, not "for a minute". Sync services, backups and search indexes keep copies.
2. **KEY-INDEX holds names and places:** "weather API, read-only · password manager item `Weather — dashboard (prod)`; env var `WEATHER_KEY` on the server". That's enough for an assistant to say which key a job needs and where to find it.
3. **Never paste a config or `.env` file** into a note. Write the setting names and the shape.
4. **Mask before you log.** A day log that copies tool output can copy a key with it (an error message with the key in a URL is the usual way). Copy the conclusion, not the raw output.
5. **The vault's `.gitignore`** keeps files with the usual names of secrets (`.env`, key, seed and wallet files) out of git history even if one is dropped in by mistake. The checker fails on most of them too.
6. **Never share the vault by public link** and never push it to a public repo. Run the checker before any copy leaves your machines.
7. **If a secret got in:** the owner replaces it first (assume it's been copied), then remove it from the note, then from history (git and the sync service's version history), then add a line to `LESSONS.md` saying how it got in.

Details and the reasons: [references/secrets.md](references/secrets.md).

## Obsidian
Open the vault folder as an Obsidian vault. Notes link with `[[wikilinks]]`; `HOME.md` is the map of content (plain links, so it also works on GitHub and in any editor). At most one tag per note (`#vault`, `#topic`, `#log`) keeps the graph readable. More in [references/obsidian.md](references/obsidian.md).

## Report back
Tell the owner: where the vault is, the core writer's and machine's names, that the paste block is ready (show it), and the checker result. If you set up a second agent, show its row in `RULES.md`.

## Safety rules for the agent running this skill
- Never write a secret into the vault, even if the owner pastes one and asks you to "remember it". Offer a KEY-INDEX line (name and where it's kept) instead, and tell them to replace the key, because the chat has it now.
- Never run `new-vault.sh` on a folder that already has notes; it refuses, and you shouldn't work around it.
- Never push a vault to a remote or create a share link for it. A private remote is the owner's to set up.

## Status

**In development.** Fresh agents have done this skill's task from this folder alone; every run, with what it found, is in `built-against.json`. What it waits on is in the Status column of the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills). The runs on Linux are from November and were not clean, and Windows hasn't been tried.
