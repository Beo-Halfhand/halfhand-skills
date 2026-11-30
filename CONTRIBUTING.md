# Contributing

## A skill misled your agent

That's the report we most want. Open an issue with:

- the skill and the commit or tag you used;
- the agent and model;
- what you asked for;
- what the agent did, and the step where it went wrong;
- the versions involved (Node, the tool's tag, OS).

Please leave out keys, tokens, seeds, private URLs and anything from your own machine you wouldn't post publicly.

## Pull requests

Small fixes (a wrong command, a stale version, a broken link) are welcome. Before you open one:

```sh
node tools/check.mjs
gitleaks git . --redact
```

Both must be clean. A change to a skill's steps needs to say how you tested it: which agent ran the changed skill, on what task, and what happened.

## Tests that get weaker need a spec-only review

`node tools/commit-guard.mjs` fails a commit (merges too, against their first parent) that:

- changes anything under a skill's `held-out/` folder, or moves a file into or out of one. Held-out tests are written by a reviewer who did not build the skill, and the people building it never edit them;
- deletes a test file, moves one to a path that isn't a test, or turns one into something else, such as a link. A test file is a `selftest`, `.test.` or `.spec.` file, anything under `test/`, `tests/`, `spec/` or `held-out/`, and any file the CI workflow runs (`node <file>`, `bash <file>`, as dust-wallet's `dust-wallet.mjs self-test`);
- changes an existing test file in any way, added lines included: a test can be switched off by only adding lines (a comment opened around the checks, `failed = 0` before the exit, a helper redefined). A **new** test file needs no review;
- changes a gate: the guard itself, its test, the land gate, a CI workflow, `tools/check.mjs`, `tools/requirements.mjs`, `tools/freshness.mjs`, or the leak scanner and its rules; or adds a gitleaks config or ignore file.

A merge that takes a file exactly as its other parent changed it (main merged into a branch) is not asked again: that change was checked on its own commit. A merge that brings back an older copy is a change like any other.

Such a commit passes only with a line in its message:

```text
Reviewed-by-spec: <who>
```

and only after that reviewer approved it having seen the README or spec and the test change, **not** the code diff. A test should get weaker because the promise changed, never because the code stopped meeting it.

CI runs the copy of the guard **from the base commit** (a pull request's base; for a push to main, the commit before it; for a push to any other branch, its merge-base with main, so a change can't be split over two pushes). A branch can still change its own CI to skip that step, so `tools/land.sh` runs **main's** copy of the guard again over everything it is about to land, and refuses if it says no. What the guard can't see: the review line is free text (nothing proves who the reviewer was). That is for whoever lands.

## Requirement ids

A skill's README can list what it guarantees under a heading of its own (`## What it guarantees`; the section runs to the next heading), one promise per line, each with an id and the first six hex characters of the sha256 of its text:

```md
## What it guarantees

- **LC-01** `3f9a1c` It never prints the text that matched, only the file, line and rule.
```

A promise can wrap onto indented lines; they are part of its text and its hash. A test names the promises it checks in a comment, `// covers: LC-01@3f9a1c` (in a `.mjs`, `.js`, `.cjs`, `.ts`, `.sh`, `.py`, `.json` or reference `.md` file; a citation that is almost right is reported). `node tools/requirements.mjs --print` gives each id's current hash. `node tools/check.mjs` fails when a README hash doesn't match its text, and when a test names a hash the promise no longer has: the promise changed after the test was written, so read the test against the new text, then update the reference. A promise no test names is listed, not refused. The hash is short (24 bits): it catches an edit, not someone hunting for a different sentence with the same six characters.

## Landing on main

Branches reach `main` only by fast-forward, and only when the `check` CI job passed on that exact commit:

```sh
git fetch origin
git show origin/main:tools/land.sh | bash -s -- <branch> --dry-run     # what would happen
git show origin/main:tools/land.sh | bash -s -- <branch>               # fast-forward main to the branch's pushed commit
```

Run **main's** copy, as above, never the one in your checkout: a branch could change its own `land.sh`.

It looks the CI result up by the commit's sha and needs both: every latest `check` run that GitHub Actions made for that sha passed (GitHub's `filter=latest`, the first 100) (another app's run or a queued re-run can't stand in), and the latest run of `.github/workflows/check.yml` for that sha passed. Then it runs main's own `tools/commit-guard.mjs` over every commit it would land. It refuses anything that isn't a plain branch name, isn't pushed as it is locally, isn't a fast-forward, isn't green, or that main's guard refuses; it never force-pushes, and it reads `main` back afterwards. It needs `gh` (signed in) and `node`. The first landing of the guard itself can't be checked by a guard main doesn't have yet: `LAND_FIRST_GUARD=<that exact sha> tools/land.sh <branch>` lands it once. On GitHub, branch protection on `main` should require the `check` job and refuse direct and force pushes (set once, in the repository's settings; not set on 2026-11-29).

## Release reports

A release report starts with a `PREDICT:` line written before CI and the reviews run (for example `PREDICT: CI green in about 20 minutes; outside review 0 High, at most 2 Medium`) and ends with `RESULT:` saying, for each part, met or missed and what really happened.

By contributing you agree that your contribution is licensed under the Apache License, Version 2.0.
