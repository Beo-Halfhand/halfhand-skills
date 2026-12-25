# prepublish-leak-check skill

Teaches an AI agent to check anything for secrets **and** setup details before it leaves the machine: keys and tokens, but also home paths, hostnames, private IPs, scheduler labels, personal emails and real names in commit metadata, in the files, in git history, and in what a site's build really puts out.

## Quick start (5 minutes)

From this folder:

```sh
node scripts/selftest.mjs                       # selftest: 263 ok, 0 failed on macOS in the repo (262 on Linux; one fewer without safe-logs beside it)
node scripts/leak-check.mjs ~/my-project        # what git would publish; prints file:line: rule, never the secret
node scripts/leak-check.mjs ~/my-project --history   # also every line ever committed
node scripts/leak-check.mjs ~/my-project --strict    # release mode: seed phrases in any layout, stricter rules
node scripts/leak-check.mjs ~/my-site/dist --served  # a site's build output, as a visitor gets it
gitleaks git ~/my-project --redact --no-banner  # the other half: hundreds of known key formats
```

Exit 0 is clean, 1 is findings, 2 means it could not check. Read every finding: most are harmless, a few are not. On a release branch (`release/…`) or a version tag the check turns strict by itself (a repo check; a built folder has no strict mode, see below).

**Runs on:** Node 26.15.1, gitleaks 8.30.1, macOS arm64, measured 2026-12-25 (self-test 263/263); Node 22.23.5, Debian 12 as a normal user, 262/262. Its record: [`built-against.json`](built-against.json).

## What it guarantees

- **LC-01** `e420a2` It never prints the text that matched: only the file, the line and the rule.
- **LC-02** `cf11f4` On a release branch, at a version tag, or when CI names one, it runs in strict mode by itself, and nothing turns that off.
- **LC-03** `b4379d` A history git cannot show (a missing object, an old git, a repository git refuses, a shallow clone in strict mode) stops the run with exit 2; it is never reported clean.

LC-02 and LC-03 are about a repo. `--served` looks at a built folder, which has no branch and no history: it takes no `--strict`, and a release branch changes nothing for it. It always looks for seed phrases in any layout, and asks for their checksum.

Each line is checked by the self-test (`covers:` comments in `scripts/selftest.mjs`); see the repo's CONTRIBUTING.md for how the ids work.

## Files

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, safety rules, what to report |
| `scripts/leak-check.mjs` | The scanner: 16 rules, forbidden file names, commit identities, your private terms, strict mode for release branches. No dependencies outside this folder. Prints `file:line: rule`, never the match |
| `scripts/bip39-english.mjs` | The BIP39 English word list, for the seed-phrase check in strict mode and on a built site |
| `scripts/redact.mjs` | The key and seed shapes: a byte-identical copy of safe-logs' rule list, so both tools find the same things. The repo's CI fails if the copies differ |
| `built-against.json` | What it was last measured on (tools/freshness.mjs reads it) |
| `scripts/selftest.mjs` | Plants fakes in a temporary repo and checks each is found (263 checks on macOS in the repo; one needs macOS's case-insensitive disk, so 262 on Linux; one fewer again when the folder is copied out alone, since the check that its `redact.mjs` matches safe-logs' needs safe-logs beside it) |
| `references/patterns.md` | Each rule: what it catches, false positives, what it misses |
| `references/built-site.md` | `--served`: what a build puts out beyond your source, the allow file, where it goes in a deploy |
| `references/leakterms.md` | Your private terms file: what goes in it and how to check it loads |
| `references/redact.md` | Printing names not values; masking a process's output |
| `references/ci.md` | GitHub Actions job, pre-push hook, the fresh-clone check before going public |

## Where it plugs in

It works alone, on any folder, and needs no Midnight at all. It is the last look before something leaves your machine.

- **Takes in:** a folder, or a repo with its history.
- **Hands on:** exit 0, 1 or 2, one line per hit (`file:line: rule`, never the text), and a summary line that shows it ran.
- **Doesn't cover:** what a contract makes public on chain, and pictures.

## If your AI works with it

- **What the settings change.** *`--history`:* also every line ever committed. *`--strict`:* stricter rules and seed phrases in any layout; on by itself on a release branch. *`--served`:* a built site, whatever git ignores, with character codes, source maps and compressed copies opened. *`--min-files`:* a broken, near-empty build stops instead of passing; empty files don't count. *`--allow`:* your public contact address and published hashes, as exact text; never a key, a seed, a password or a private term. *`LEAK_TERMS`:* your own names and hosts, which no general rule can know.
- **Better from worse:** better is every hit read and settled, not fewer hits. A clean run with no terms file has not looked for your name.
- **Never loosen these to get a pass:** no rule taken out, no folder skipped, nothing in the allow file but what you publish on purpose, and no "fake" mark on anything but a planted test fake. Change the text instead.

**Needs:** Node 20+, git (not for `--served`) and [gitleaks](https://github.com/gitleaks/gitleaks) 8.x. Nothing leaves your machine.

The [halfhand-skills](https://github.com/Beo-Halfhand/halfhand-skills) repo's own CI runs the same rules (its checker imports them from `scripts/leak-check.mjs`).

**Status:** released (2026-11-30). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
