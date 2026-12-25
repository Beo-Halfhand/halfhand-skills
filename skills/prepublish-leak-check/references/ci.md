# Running it on every push

## GitHub Actions

Put `leak-check.mjs`, `redact.mjs` (its rule list, shared with safe-logs) and `bip39-english.mjs` (the word list for seed phrases) side by side in your repo, for example in `tools/`. The copy that runs doesn't check itself or its word list. Keep one copy in the repo: a second one is checked like any other file, and its own rules match in it. Then:

```yaml
name: leak-check
on: [push, pull_request]
permissions:
  contents: read
jobs:
  leaks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09   # v5.1.0
        with: { fetch-depth: 0 }          # full history, or --history and gitleaks git see one commit
      - uses: actions/setup-node@a0853c24544627f65ddf259abe73b1d18a591444   # v5.0.0
        with: { node-version: 22 }
      - name: leak-check (files, history, commit authors)
        run: node tools/leak-check.mjs . --history
      - name: gitleaks
        run: |
          curl -sSfL -o gitleaks.tar.gz https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz
          # sha256 from the release's gitleaks_8.30.1_checksums.txt (two halves so the 64-hex rule stays quiet)
          echo "551f6fc83ea457d62a0d98237cbad105""af8d557003051f41f3e7ca7b3f2470eb  gitleaks.tar.gz" | sha256sum -c -
          tar -xzf gitleaks.tar.gz gitleaks && rm gitleaks.tar.gz
          ./gitleaks git . --redact --no-banner
          ./gitleaks dir . --redact --no-banner
```

A push of a version tag, a push to a `release/…` branch, or a pull request into or from one runs the check in strict mode by itself (it reads `GITHUB_REF_NAME`, `GITHUB_BASE_REF` and `GITHUB_HEAD_REF`). Strict mode needs the full history: keep `fetch-depth: 0` as above, or a shallow checkout stops it with exit 2.

Pin the gitleaks version and its checksum, and the actions by commit, as above, so a new release or a moved tag can't change your gate without you noticing. When you move to a new gitleaks, take the sha256 for `linux_x64.tar.gz` from that release's `checksums.txt`. The halfhand-skills repo runs the same rules in its own CI (its `tools/check.mjs` imports them and adds skill linting); it does not run strict mode.

Your private terms file doesn't belong in CI: CI logs and repo secrets are the wrong place for a list of what you're hiding. Run the private-terms pass locally, before you push.

## A site's deploy

Run it on the folder the build made, as the last step before the upload, on the machine that deploys (your private terms file is there and shouldn't be in CI). Put the three files in `tools/` as above, and make it part of the deploy itself, so nobody can forget it:

```json
{
  "scripts": {
    "build": "rm -rf dist && <your build>",
    "check:pages": "node tools/check-files.mjs && ! grep -rLi '</html>' dist --include='*.html' | grep .",
    "check:dist": "npm run check:pages && gitleaks dir dist --redact --no-banner && LEAK_TERMS=$HOME/.leakterms node tools/leak-check.mjs dist --served --min-files 20 --allow $HOME/.leak-allow.json",
    "deploy": "npm run build && npm run check:dist && <your upload>"
  }
}
```

gitleaks has to be on the `PATH` of the shell that deploys; without it the deploy stops (exit 127). `&&` is what stops the deploy: exit 1 is a finding, exit 2 means it could not check. The build starts from an empty folder: over an old `dist` a broken build looks complete. `20` stands for the number of files your build makes, counted after you have cleaned up, or a little under it if that changes from day to day: every file under it is one that can go missing unseen. `check-files.mjs`, below, holds the files you can't do without. The `grep` after it names every page that has no `</html>` and stops there: such a page was cut off (leave it out if your build drops that tag, as some do). The leak check itself only counts files; it doesn't know which ones matter or whether one is whole. Leave `--allow` out if you have nothing to allow. More: [built-site.md](built-site.md).

`tools/check-files.mjs` is yours to fill in: one line for each file that has to be there, with a text only the whole file has, best one near its end. An ending alone isn't enough: `<html></html>` has one too. It says only the file's name, never what is in it.

```js
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const read = (f) => fs.readFileSync(f, 'utf8');
const parses = (code, type) => spawnSync(process.execPath, ['--check', `--input-type=${type}`, '-'], { input: code }).status === 0;
const page = (text) => (f) => read(f).includes(text) && /<\/html>/i.test(read(f));
const script = (text) => (f) => read(f).includes(text) && (parses(read(f), 'module') || parses(read(f), 'commonjs'));   // cut off mid-way, it is neither
const list = (least) => (f) => JSON.parse(read(f)).length >= least;   // a JSON file that holds a list
const some = (f) => fs.statSync(f).size > 0;

const MUST = {
  'index.html': page('Opening hours'),
  'app.js': script('addEventListener'),
  'data/prices.json': list(10),
  'img/logo.png': some,
};

let bad = 0;
for (const [name, whole] of Object.entries(MUST)) {
  let ok = false; try { ok = whole(`dist/${name}`); } catch { /* missing, or not readable as what it should be */ }
  if (!ok) { bad++; console.error(`missing, empty or cut off: dist/${name}`); }
}
process.exit(bad ? 1 : 0);
```

## A pre-push hook

```sh
cat > .git/hooks/pre-push <<'EOF'
#!/bin/sh
LEAK_TERMS="$HOME/.leakterms" node tools/leak-check.mjs . --history || exit 1
gitleaks git . --redact --no-banner || exit 1
EOF
chmod +x .git/hooks/pre-push
```

Hooks live in `.git/` and aren't pushed, so each clone sets this up once.

## Before a repo goes public

Run the three checks on a **fresh clone**, not your working copy: untracked and ignored files in your working copy hide what a stranger would actually get, and a fresh clone shows exactly what's published.

```sh
git clone --mirror <repo url> /tmp/check.git && git clone /tmp/check.git /tmp/check
cd /tmp/check
LEAK_TERMS=~/.leakterms node <path>/leak-check.mjs . --history; echo "leak-check exit=$?"
gitleaks git . --redact --no-banner; echo "gitleaks git exit=$?"
gitleaks dir . --redact --no-banner; echo "gitleaks dir exit=$?"
```

Each line runs even when the one before found something, so you see all three answers.

The mirror clone includes every branch and tag, so you also see branches you forgot.
