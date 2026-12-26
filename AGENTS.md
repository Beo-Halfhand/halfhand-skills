# For an AI working in this repo

Here to use a skill, not to change one? Go to [README.md](README.md) and leave this page.

This page only has what you can't guess. The rules themselves are in [CONTRIBUTING.md](CONTRIBUTING.md).

- Before you say you're done, commit on a branch and run `bash tools/quick-check.sh`. It has to end with `quick-check: clean`. It takes seconds and needs [gitleaks](https://github.com/gitleaks/gitleaks).
- Don't touch `held-out/` folders. Those tests are written by somebody who hasn't seen the code. If one fails, the code is wrong or the promise has changed, so tell the person you work for.
- Don't edit an existing test, or the checks in `tools/` and `.github/`, to get a pass. Such a commit needs a `Reviewed-by-spec:` line from a person. Never write that line yourself.
- A skill's status stands in its `SKILL.md` and again in the README table. Change `SKILL.md` first, then copy it to the table. "Tested" and "released" need a real run by a fresh agent, on record in `built-against.json`.
- A line under "What it guarantees" carries a hash of its own text. After a change to the text, `node tools/requirements.mjs --print` shows the new hash.
- Keep out keys, home paths, computer names, private addresses and people's names. That goes for commit messages too.
- Leave the long mutant sweeps to GitHub. They run by themselves when they're due.
- Don't push to `main`, don't make tags, and don't run `tools/land.sh` or `tools/release.sh` unless the owner asks for it.
