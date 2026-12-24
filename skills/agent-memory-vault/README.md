# agent-memory-vault skill

Teaches an AI agent to set up a memory vault: a folder of markdown notes the owner keeps, which any assistant that can read and write files can use as its long-term memory. One router every agent reads first, day logs per machine, a single-writer core file with an append-only signed inbox, decisions, lessons, a key index with names and locations only, and a files layout. Obsidian-friendly; reads fine on GitHub.

| File | For |
|---|---|
| `SKILL.md` | The agent: why, the steps, how several agents share one vault, the secrets rules |
| `template/` | The empty vault: `ROUTER.md`, `RULES.md`, `CORE.md`, `INBOX.md`, `DECISIONS.md`, `LESSONS.md`, `KEY-INDEX.md`, `HOME.md`, `topics/`, `logs/`, `agents/`, `reports/`, `files/`, `.gitignore` |
| `template/PASTE-INTO-YOUR-ASSISTANT.md` | The instructions block for any assistant |
| `scripts/new-vault.sh` | One-command setup: copies the template, fills names and date, makes today's day log, prints the paste block |
| `scripts/vault-check.pl` | Fails on secrets, forbidden files, value-shaped key-index cells, unsigned inbox lines, broken wikilinks, a router over 8 KB, files it can't open or read. Prints the file, the line and the rule, never the match |
| `scripts/selftest.sh` | Makes a vault in a temporary folder and plants the main problems one at a time (127 checks on a Mac; without git, as root or on Linux it skips some, and says which) |
| `references/layout.md` | Why the main pieces exist |
| `references/sharing.md` | Several agents and machines on one vault |
| `references/secrets.md` | Keeping secrets out, and what to do when one gets in |
| `references/obsidian.md` | Opening the vault in Obsidian |

**Needs:** bash and perl with its core modules (macOS has both; on Debian/Ubuntu minimal images run `apt-get update && apt-get install -y perl` as root (with `sudo` if you aren't root), since `perl-base` alone lacks `File::Find`). git only for `--git`. No account, no network.

**Status:** tested (2026-12-24). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
