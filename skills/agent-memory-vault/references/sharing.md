# Several agents, several machines, one vault

## The one rule
**Every file has exactly one writer.** File sync (and git across machines) handles "two people edited two files" well and "two people edited one file" badly: one edit wins silently, or you get a "conflicted copy" next to the note and nobody notices for a week.

## Roles

| Role | How many | Writes |
|---|---|---|
| Owner (human) | 1 | anything; owns `RULES.md` |
| Core writer | exactly 1 | `ROUTER.md`, `CORE.md`, `DECISIONS.md`, `LESSONS.md`, `KEY-INDEX.md`, `HOME.md`, `PASTE-INTO-YOUR-ASSISTANT.md`, `topics/` (unless `RULES.md` gives a topic to another agent), its day logs; files inbox entries |
| Other agent | any | `agents/<name>/`, its day logs, new files in `files/`, new lines at the bottom of `INBOX.md` |
| One-off session | any | `reports/` only |

Write each agent's row into `RULES.md` when it joins. An agent with no row writes only to `reports/`.

## Adding an agent
1. Pick a name (lowercase, hyphens) and add its row to `RULES.md`. That file is the owner's: when the owner asks you to set the agent up, that is the yes for its row. Show it to them.
2. Make `agents/<name>/`.
3. Give it the paste block from `PASTE-INTO-YOUR-ASSISTANT.md` with its own name, the machine and its own log folder. Keep the filled-in block in `agents/<name>/PASTE.md`. For an agent called `helper`, on a machine called `laptop` where another agent already logs, with the vault in `~/vault`:
   ```sh
   sed -e "s|<VAULT PATH>|$HOME/vault|g" -e "s|<AGENT NAME>|helper|g" -e "s|<MACHINE NAME>|laptop|g" -e "s|<LOG FOLDER>|logs/laptop-helper|g" \
     <this skill>/template/PASTE-INTO-YOUR-ASSISTANT.md > ~/vault/agents/helper/PASTE.md
   ```
   The block already says what an agent that isn't the core writer does differently: facts and decisions go to the inbox, and it reads the inbox for lines that name it.
4. Its log folder: on a machine where no agent logs yet, `logs/<machine>/`. On a machine where another agent already does, `logs/<machine>-<agent>/` (such as `logs/laptop-helper/`), because every file has one writer. It still signs as `<agent> (<machine>)`. The agent writes its own first line there when it first runs; nobody writes it for them. If it already has something to say to the others, whoever sets it up adds that to the inbox, signed with their own name.
5. If the vault keeps a git history, the core writer commits once the agent is set up.

## The inbox
- **Append only.** A new line at the bottom of "## Entries", signed `— <agent> (<machine>) | YYYY-MM-DD`. Never edit or delete a line, your own included; a correction is a new line ("corrects the 02-01 entry: ...").
- **Filing:** the core writer puts each fact where it belongs (CORE, a topic home, DECISIONS), then moves the filed lines, whole and unedited, to `logs/inbox-archive/YYYY-MM.md`.
- `vault-check.pl` fails on an unsigned entry.

Why an inbox and not "everyone edits CORE carefully": careful doesn't survive two sessions running at once. Appending one line at the end is the safest write a synced file can take; rewriting a section is the riskiest.

## Two machines
- Each machine writes its own day log: `logs/laptop/2026-02-01.md`, `logs/desktop/2026-02-01.md`.
- Any other file both machines might write gets the same split.
- With git: only the core writer commits, from one machine, at wrap-up or on a schedule, so a commit never races the sync on the other.
- The core writer can run on either machine, but not both at the same moment. If it does, the second session should only read until the first is done.

## Talking between agents
Agents don't edit each other's notes. To ask another agent for something, add an inbox line that names it ("for helper: ..."). Every agent reads the inbox at the start of a session, so the one named finds it. The core writer files the line once it's dealt with.

## When something gets overwritten anyway
1. Look for "conflicted copy" files next to the note, and in the sync service's version history.
2. Merge by hand, keeping both sides' lines.
3. Find which rule was broken (usually two writers on one file) and add a LESSONS line.
