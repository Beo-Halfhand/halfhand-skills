# Several agents, several machines, one vault

## The one rule
**Every note has exactly one writer**, except `INBOX.md`, where agents only add lines, and the owner, who may edit anything. File sync (and git across machines) handles "two people edited two files" well and "two people edited one file" badly: one edit wins silently, or you get a "conflicted copy" next to the note and nobody notices for a week.

## Roles

| Role | How many | Writes |
|---|---|---|
| Owner (human) | 1 | anything; owns `RULES.md` |
| Core writer | exactly 1 | `ROUTER.md`, `CORE.md`, `DECISIONS.md`, `LESSONS.md`, `KEY-INDEX.md`, `HOME.md`, `PASTE-INTO-YOUR-ASSISTANT.md`, `topics/` (unless `RULES.md` gives a topic to another agent), its day logs, new files in `files/`; files inbox entries (into `logs/inbox-archive/`) and what lands in `files/_unsorted/`; sets up `agents/<name>/PASTE.md` for a new agent |
| Other agent | any | `agents/<name>/`, its day logs, new files in `files/`, new lines at the bottom of `INBOX.md` |
| One-off session | any | `reports/` only |

Write each agent's row into `RULES.md` when it joins. An agent with no row writes only to `reports/`.

## Adding an agent
1. Pick a name (lowercase, hyphens) and add its row to `RULES.md`, above "One-off sessions". That file is the owner's: when the owner asks you to set the agent up, that is the yes for its row. Show it to them. A row for `helper`, on a machine called `laptop` where another agent already logs:
   ```text
   | **helper** | [[ROUTER]] | `agents/helper/`, `logs/laptop-helper/`, new files in `files/`, new lines at the bottom of [[INBOX]] | No |
   ```
2. Make `agents/<name>/`. From then on the folder is the agent's.
3. Give it the paste block from `PASTE-INTO-YOUR-ASSISTANT.md` with its own name, the machine and its own log folder. Keep the filled-in block in `agents/<name>/PASTE.md`. For an agent called `helper`, on a machine called `laptop` where another agent already logs, with the vault in `~/vault`:
   ```sh
   sed -e "s|<VAULT PATH>|$HOME/vault|g" -e "s|<AGENT NAME>|helper|g" -e "s|<MACHINE NAME>|laptop|g" -e "s|<LOG FOLDER>|logs/laptop-helper|g" \
     <this skill>/template/PASTE-INTO-YOUR-ASSISTANT.md > ~/vault/agents/helper/PASTE.md
   ```
   If the vault's path has a `&`, `|` or `\` in it, fill the block in by hand: `sed` reads those as commands.
   Only the part between the two ``` lines is for the new agent; the text above it is about the core writer's block.
   The block already says what an agent that isn't the core writer does differently: facts and decisions go to the inbox, and it reads the inbox for lines that name it.
4. Its log folder: on a machine where no agent logs yet, `logs/<machine>/`. On a machine where another agent already does, `logs/<machine>-<agent>/` (such as `logs/laptop-helper/`), because every note has one writer. It still signs as `<agent> (<machine>)`. The agent makes the folder and writes its own first line there when it first runs; nobody writes it for them. If it already has something to say to the others, or the owner has a message from it, whoever sets it up adds that to the inbox and signs with the name of who wrote the line (in a new vault that is the core writer), not the new agent's. The owner gave no text? Say that the agent is set up and where it logs. The line stays in the inbox for the core writer's next session.
5. If the vault keeps a git history, the core writer commits once the agent is set up.

## The inbox
- **Append only.** A new line at the bottom of "## Entries", signed `— <agent> (<machine>) | YYYY-MM-DD`. Never edit or delete a line, your own included; a correction is a new line ("corrects the 02-01 entry: ..."). Only a secret is taken out, by whoever finds it.
- **Filing:** the core writer puts each fact where it belongs (CORE, a topic home, DECISIONS, LESSONS, KEY-INDEX), then moves the filed lines, whole and unedited, to `logs/inbox-archive/YYYY-MM.md`. A line for another agent stays until that agent has answered in a new line.
- `vault-check.pl` fails on an unsigned line under "## Entries".

Why an inbox and not "everyone edits CORE carefully": careful doesn't survive two sessions running at once. Adding one line at the end is much safer in a synced file than rewriting a section.

## Two machines
- Each machine writes its own day log: `logs/laptop/2026-02-01.md`, `logs/desktop/2026-02-01.md`.
- Any other file both machines might write gets the same split.
- With git: only the core writer commits, from one machine, after a change to the set-up and at every wrap-up, so a commit never races the sync on the other.
- The core writer can run on either machine, but not both at the same moment. Make it a block for each, with that machine's name, path and log folder. If it does run on both, the second session should only read until the first is done.

## Talking between agents
Agents don't edit each other's notes. To ask another agent for something, add an inbox line that names it ("for helper: ..."). Every agent reads the inbox at the start of a session, so the one named finds it. The one named answers with a new line, and then the core writer files both.

## When something gets overwritten anyway
1. Look for "conflicted copy" files next to the note, and in the sync service's version history.
2. Merge by hand, keeping both sides' lines.
3. Find which rule was broken (usually two writers on one file) and add a LESSONS line.
