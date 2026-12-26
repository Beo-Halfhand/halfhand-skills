---
name: prepublish-leak-check
description: Check anything for secrets and setup details before it leaves the machine, whether a git push, a repo going public, a post or a pasted log, with a checklist for screenshots. It finds API keys, private keys, tokens in URLs, seeds, home paths, private hostnames and IPs, scheduler labels, personal emails and real names in commit metadata, in the files and in git history. Use it for "is this safe to push/post", "scan for secrets", "redact this log", before flipping a repo public, before deploying a site's build output, or to add a leak gate to CI. Runs a small Node scanner plus gitleaks. Not for reading text inside images, or for replacing a key that has already leaked.
metadata:
  status: released
  status-date: "2026-11-30"
  status-note: "fresh runs of the new version finished on 2026-12-25 but found gaps, now closed; waits on a clean one"
---

# prepublish-leak-check

**What it does.** One pass for everything outbound. A secret scanner finds keys. This check also finds the quieter leaks that map your setup for a stranger: home paths, machine names, private IPs and tailnet hosts, scheduler labels, personal emails, and your real name in commit metadata. The goal isn't "no secrets in the repo". It's "nothing outbound that someone could use to find, copy or attack your setup".

Two tools, run together:

| Tool | Finds |
|---|---|
| [`scripts/leak-check.mjs`](scripts/leak-check.mjs) | 16 rules for keys, seed phrases **and** setup details (the key and seed shapes are safe-logs' own list), files that must never ship (`.env*`, `*.pem`, seed and wallet files, `*.plist`), commit authors that aren't a noreply address, and your own private terms. Prints `file:line: rule`, **never the matching text** |
| [gitleaks](https://github.com/gitleaks/gitleaks) | Several hundred known key formats, with entropy checks, in files and history |

The rules are listed with what they catch and miss in [references/patterns.md](references/patterns.md).

**Not covered:** rotating a secret after it leaked (do it; see step 6), who can access the repo, and images: a scanner can't read a screenshot.

## When to use

- Before `git push`, and always before a repo goes from private to public.
- Before pasting a log, an error, a config snippet or terminal output anywhere: an issue, a chat, a forum, a model.
- Before posting about something you built.
- When making a public copy of a private tool.
- Before a site goes live, on the folder its build made: a clean repo can still build a page that isn't.

## Steps

### 1. Set up

```sh
node --version        # 20 or newer
gitleaks version      # 8.x
```

No gitleaks? Debian 12 has no package for it. Download the release for your machine and check it against the release's own checksums. This needs only Node (which step 1 already asks for): no curl, no root. On macOS, `brew install gitleaks` instead. Paste the whole block: it runs in a subshell that stops at the first failure, so a download that fails or a checksum that doesn't match installs nothing.

```sh
(
set -eu
V=8.30.1
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) A=linux_x64;;  Linux-aarch64|Linux-arm64) A=linux_arm64;;
  Darwin-arm64) A=darwin_arm64;;  Darwin-x86_64) A=darwin_x64;;
  *) echo "no gitleaks $V build is listed here for $(uname -sm): pick one from the releases page" >&2; exit 1;;
esac
if command -v sha256sum >/dev/null; then SUM="sha256sum -c -"; else SUM="shasum -a 256 -c -"; fi
get() { node -e 'const [u,f]=process.argv.slice(1); fetch(u).then(r=>{if(!r.ok)throw new Error(r.status+" "+u);return r.arrayBuffer()}).then(b=>require("fs").writeFileSync(f,Buffer.from(b)))' "$1" "$2"; }
U="https://github.com/gitleaks/gitleaks/releases/download/v$V"; cd "$(mktemp -d)"
get "$U/gitleaks_${V}_${A}.tar.gz" "gitleaks_${V}_${A}.tar.gz"
get "$U/gitleaks_${V}_checksums.txt" checksums.txt
grep " gitleaks_${V}_${A}.tar.gz$" checksums.txt | $SUM     # expect: …: OK (anything else stops here)
tar -xzf "gitleaks_${V}_${A}.tar.gz" gitleaks
mkdir -p ~/.local/bin && mv gitleaks ~/.local/bin/
~/.local/bin/gitleaks version     # 8.30.1
)
```

Then put `~/.local/bin` on your `PATH` for good if it isn't (a Debian login shell has it already), so `gitleaks version` above finds it.

The scanner is `scripts/leak-check.mjs` in this skill's folder. It has no dependencies outside its folder: it reads its key and seed shapes from `scripts/redact.mjs` beside it (a byte-identical copy of safe-logs' rule list). Run it from where it is, or copy these three together somewhere **outside** the folder you're checking: `leak-check.mjs`, `redact.mjs` and `bip39-english.mjs` (the word list for seed phrases). Below, `<skill>` means this skill's folder. Run the self-test once: `node <skill>/scripts/selftest.mjs` plants fakes in a temporary repo, so it needs `git` (so do the repo checks below; `--served` alone doesn't). The line to read is `0 failed`. The ok count depends on where it runs: 268 in the repo on macOS, 267 on Linux (one check needs macOS's case-insensitive disk), and one fewer again when the folder is copied out without safe-logs beside it (one check compares its rule list with safe-logs').

### 2. Write your private terms file (once)

The generic rules can't know your name, your hostnames or your project codenames. Put them in a file **outside every repo**, one case-insensitive regex per line:

```sh
touch ~/.leakterms && chmod 600 ~/.leakterms
```

An empty file looks for nothing. Write a name so that every spelling is found, `first[^a-z]*last` and the last name alone, not just `first last`: a file name says `first-last`. If the person must not appear at all, add the first name too, plainly: `first`. (`\bfirst\b` misses `first_studio.jpg`.) What to put in it, and how to check it loads: [references/leakterms.md](references/leakterms.md).

### 3. Run all three checks

From the folder you're about to publish. A repo going from private to public: run them on a fresh mirror clone instead of your working copy ([references/ci.md](references/ci.md#before-a-repo-goes-public)), so you see what a stranger gets.

```sh
LEAK_TERMS=~/.leakterms node <skill>/scripts/leak-check.mjs . --history; echo "exit=$?"
gitleaks git . --redact --no-banner; echo "exit=$?"     # every commit
gitleaks dir . --redact --no-banner; echo "exit=$?"     # files as they are now, committed or not
```

In a folder that is no git repo, `gitleaks git` prints an error and still exits 0: its answer there means nothing. Once you copy the scanner into your repo for CI, run that copy, not this folder's: a second copy's own rules count as findings.

`leak-check.mjs` without `--history` checks the files git would publish (tracked, plus untracked files that aren't ignored), text in any encoding (a file holding a NUL byte is read too; UTF-16 is decoded); images, fonts, archives and compiled files are not read, and the summary counts them. With `--history` it also checks every line ever added on any branch, merges included (a conflict fix counts), whatever `.gitattributes` says, and every file name ever committed. A key deleted in the last commit is still in the repo. A tracked file you changed or deleted but haven't committed is read as committed too (`HEAD:<file>`), since that is what a push sends. Not read: commit and tag messages. If git can't show the history (no git on this machine, a missing object, an old git, a repo it refuses), the run stops with exit 2 rather than pass; in a folder that is no git repository the last line says there was no history to read; on a shallow clone `--history` warns that it sees only part of it. A bad line in your terms file stops it too, named by its line number, never its text.

**A built site or bundle: `--served`.** A site's build output (`dist/`, `public/` after a build step) is usually git-ignored, so git lists none of it. Point the check at it with `--served`: every file in the folder is read, whatever git says, with no commit or history checks (those belong to the repo run). A build also hides text that your source shows: it writes characters as codes, puts your whole source into a source map, and leaves a compressed copy next to a file. `--served` opens all three. It also stops on leftovers (backups, a `.git` folder, links that lead out of the folder) and on your private terms in file names. Without `--served`, a folder git ignores stops the run (exit 2: "git publishes none of the N file(s)…") instead of reading as clean with 0 files; so does a subfolder git mostly ignores (`dist/*` with one file kept). Put it last in the build that makes the folder, so a hit stops the deploy:

```sh
LEAK_TERMS=~/.leakterms node <skill>/scripts/leak-check.mjs dist --served --min-files 20; echo "exit=$?"
gitleaks dir dist --redact --no-banner; echo "exit=$?"     # its rules know more services
```

Set `--min-files` to what your build makes (count them once: `find dist -type f | wc -l`), or a little under if that changes from day to day: a build that broke halfway then stops (exit 2) instead of passing as clean. Empty files don't count. For that the folder must be emptied before each build, or the last build's files fill the gap. Pages that are there but cut off need one more line: [references/ci.md](references/ci.md#a-sites-deploy). A site shows some things on purpose, such as its contact address: name those, as exact text, in an allow file (`--allow <file>`). What it opens, the allow file, and what it can't see: [references/built-site.md](references/built-site.md).

Comments are where build notes leave names and folder paths: strip them from what you ship (a minifier does) and keep them in the repo. `--served` then checks what is left, including text a visitor sees.

**On a release branch, strict mode.** On a branch named `release/…`, `release-…`, `release_…`, `releases/…` or `rel/…`, at a version tag (`v1.2.3`, `1.2.3`, a package tag (its name, `@`, then the version)), or in CI when the push, the tag or the pull request's target is one of those (`GITHUB_REF_NAME`, `GITHUB_BASE_REF`, `GITHUB_HEAD_REF`), the check turns strict by itself and says so on its first line. Force it anywhere with `--strict` or `LEAK_STRICT=1`. It can't be turned off on a release branch. (`--served` has no strict mode, there or anywhere: a built folder has no history, and its seed-phrase check is on all the time.) Strict mode adds:

- seed phrases in any layout: each file is read as one stream of words, and 12 or more words in a row that are all on the BIP39 English list (`scripts/bip39-english.mjs`) are a phrase, whatever is between them: commas, numbers, capitals, one word per line, three to a row, a table, a JSON or YAML list;
- the git history: every commit on every branch and tag that isn't already in the version tag before this commit, so a release tagged at HEAD and unmerged branches are read in full (`--history`: every commit), with the same any-layout seed check on what each commit added;
- a shallow clone stops the run (exit 2): the history isn't there to read. In CI, check out with `fetch-depth: 0`;
- a `LEAK_TERMS` file inside the folder stops the run (exit 2) instead of a warning.

A test file that plants fakes on purpose can end a line with the comment `// leak-check: fake` (or `# leak-check: fake`, `<!-- leak-check: fake -->`). It counts only in a test file (a `test/`, `tests/`, `__tests__/`, `spec/` or `fixtures/` folder, or a `selftest`, `.test.` or `.spec.` file), never hides a private key or an API key (it does hide a name, an email or a phrase), and every marked line is listed in the output. Use it for test fakes only, one line at a time.

A real run always ends with a `leak-check:` summary line. Exit 0 is clean, 1 is findings, 2 means it could not check (a wrong option, a bad terms or allow file, a history or a build it can't trust). No summary line means the script didn't run (a wrong path also exits 1), so check for it.

In a git repo, files git **ignores** are skipped, the same way they'd be skipped by a push. That's right for a push but wrong for a zip or a paste. Not a git repo, or packaging the folder some other way? Run it on a copy without `.git` (`mkdir -p /tmp/out && cp -R <folder>/. /tmp/out/ && rm -rf /tmp/out/.git`; or `rsync -a --exclude .git <folder>/ /tmp/out/` where you have rsync): then it walks every file, ignored ones included, and `gitleaks dir` does the same.

### 4. Read every hit

Each line is `where: rule`. Open the line and decide. A count tells you nothing: in one sweep of about 9,500 files, nearly every hit was a public token address or a transaction hash, and three were live keys. The only way to tell them apart is to read each one.

| It's a real secret or setup detail | It's harmless |
|---|---|
| Remove it. Read it from the environment instead, with a neutral default. If it was ever committed, go to step 6 | Change the text so it no longer matches (a placeholder like `<your key>`, a shorter example), so the next run is clean. Don't add an allow-list entry for a whole file (one exception, for a built site's published hashes: [the allow file](references/built-site.md#what-you-publish-on-purpose-the-allow-file)) |

### 5. Check the bits a scanner can't

- **Commit metadata:** `git log --all --format='%an <%ae>' | sort -u`. Every line should be your public handle with the host's noreply address. `leak-check.mjs` flags any other address, but only you can tell whether a *name* is your real one.
- **Screenshots and images:** prompt, hostname, path, tab titles, a second window, a notification. Crop to the one thing and look at every row of pixels, or post text you've read instead.
- **Logs and errors:** connection errors print full URLs, keys included. Redact at the logger, not when you copy: [references/redact.md](references/redact.md).
- **The bytes you publish are the bytes you checked:** after any copy or sync step, compare checksums (`shasum -a 256 <file>` on both sides).

### 6. If something real leaked

1. **Rotate it first.** Make a new key, switch to it, revoke the old one. A recovery phrase can't be revoked: make a new wallet and move everything it holds. Removing the text does not un-leak it: history, forks, caches, sync-service version history and search engines may hold the old value.
2. Then remove it from the files and, if the repo isn't public yet, rewrite history (or publish a fresh snapshot with a clean history instead). On a site: fix the source, build again, upload, and empty the cache in front of it.
3. Run all three checks again.

### 7. Make it automatic

Add the same checks to CI so a push can't skip them: [references/ci.md](references/ci.md). The [halfhand-skills](https://github.com/Beo-Halfhand/halfhand-skills) repo this skill comes from runs these rules on every branch it pushes and on pull requests; it leaves out the scanner's own file, the licence and its own check script, and allows a few placeholders its owner approved by hand.

## Safety rules

1. **Never print a secret to check it.** Check that a variable is set, not what it holds: [references/redact.md](references/redact.md) has a name-only printer. Never paste a key into a chat or a model to ask whether it's valid.
2. **Never weaken the check to get a pass.** No deleting a rule, no skipping a folder, no "allow" for a whole file (except the published hashes of a built site), and no `leak-check: fake` marker on anything that isn't a planted test fake. Change the matching text, or remove it.
3. **Keep `~/.leakterms` out of every repo.** It's a list of exactly what you don't want published. `leak-check.mjs` warns if the file is inside the folder it's checking.
4. **A clean run isn't permission.** It means these patterns didn't match. Read the diff of what you're publishing anyway.
5. **Redaction isn't rotation.** Anything that was ever written in plain text somewhere you don't control needs a new value.

## Report back

Tell the user:
- what was checked (folder, history or not, strict or not and why, private terms or not, which lines were marked as test fakes) and the exit code of each of the three checks;
- every hit as `file:line: rule` with your decision (removed, rewritten, harmless and why). Never the matching text;
- the commit authors found;
- anything that needs rotating, said plainly at the top.

Tested on Node 26 and gitleaks 8.30.1, macOS arm64; and on Node 22 and gitleaks 8.30.1, Debian 12 arm64 (a fresh-agent run in a container).

## Status

**Released.** A fresh agent did this skill's task from this folder alone on 30 November 2026 and found nothing wrong or missing. That was the version before `--served`. Fresh agents have tried this one since; what they found is fixed, and is in `built-against.json`.
