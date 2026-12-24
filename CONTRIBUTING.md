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
bash tools/quick-check.sh
```

It must end `quick-check: clean`. It runs `node tools/check.mjs`, the requirement ids, main's commit guard over your commits and `gitleaks` (history and tree), in seconds, and says which CI jobs your push will run. The self-tests, held-out tests and mutant sweeps run in CI. A change to a skill's steps needs to say how you tested it: which agent ran the changed skill, on what task, and what happened.

## Tests that get weaker need a spec-only review

`node tools/commit-guard.mjs` fails a commit (merges too, against their first parent) that:

- changes anything under a skill's `held-out/` folder, or moves a file into or out of one. Held-out tests are written by a reviewer who did not build the skill, and the people building it never edit them;
- deletes a test file, moves one to a path that isn't a test, or turns one into something else, such as a link. A test file is a `selftest`, `.test.` or `.spec.` file, anything under `test/`, `tests/`, `spec/` or `held-out/`, and any file the CI workflow runs (`node <file>`, `bash <file>`, as dust-wallet's `dust-wallet.mjs self-test`);
- changes an existing test file in any way, added lines included: a test can be switched off by only adding lines (a comment opened around the checks, `failed = 0` before the exit, a helper redefined). A **new** test file needs no review;
- changes a gate: the guard itself, its test, the land gate, the release script, a CI workflow, `tools/check.mjs`, `tools/requirements.mjs`, `tools/freshness.mjs`, `tools/ci-plan.mjs` (which CI jobs are due, and whether they passed), `tools/sweep-shard.mjs` (how the mutant sweeps are split), or the leak scanner and its rules; or adds a gitleaks config or ignore file.

A merge that takes a file exactly as its other parent changed it (main merged into a branch) is not asked again: that change was checked on its own commit. A merge that brings back an older copy is a change like any other.

Such a commit passes only with a line in its message:

```text
Reviewed-by-spec: <who>
```

and only after that reviewer approved it having seen the README or spec and the test change, **not** the code diff. A test should get weaker because the promise changed, never because the code stopped meeting it.

CI runs the copy of the guard **from the base commit** (a pull request's base; for a push to a branch, its merge-base with main, so a change can't be split over two pushes). A push to main doesn't run CI: main moves only by `tools/land.sh`, to a commit already checked on its branch. A branch can still change its own CI to skip that step, so `tools/land.sh` runs **main's** copy of the guard again over everything it is about to land, and refuses if it says no. What the guard can't see: the review line is free text (nothing proves who the reviewer was). That is for whoever lands.

## Requirement ids

A skill's README can list what it guarantees under a heading of its own (`## What it guarantees`; the section runs to the next heading), one promise per line, each with an id and the first six hex characters of the sha256 of its text:

```md
## What it guarantees

- **LC-01** `3f9a1c` It never prints the text that matched, only the file, line and rule.
```

A promise can wrap onto indented lines; they are part of its text and its hash. A test names the promises it checks in a comment, `// covers: LC-01@3f9a1c` (in a `.mjs`, `.js`, `.cjs`, `.ts`, `.sh`, `.py`, `.json` or reference `.md` file; a citation that is almost right is reported). `node tools/requirements.mjs --print` gives each id's current hash. `node tools/check.mjs` fails when a README hash doesn't match its text, and when a test names a hash the promise no longer has: the promise changed after the test was written, so read the test against the new text, then update the reference. A promise no test names is listed, not refused. The hash is short (24 bits): it catches an edit, not someone hunting for a different sentence with the same six characters.

## What CI runs

`.github/workflows/check.yml` runs on every push to a branch other than main, on pull requests, on tags `v*`, once a week (Sundays 10:23 UTC, on main) and by hand (Actions → check → Run workflow). Its jobs run side by side:

- **the short jobs** run every time, for every change: **shared** (`tools/check.mjs` and its self-test, the requirement ids, the commit guard, the tools' self-tests, the plan's self-check and gitleaks) and every self-test and held-out test of the skills that is in CI (breaker-box and fit-check have none there).
- **the long jobs**, three mutant sweeps (ground-fault's, capped-cage's `allowance`, sealed-count-proof's `goal`), run when they are due. **plan** decides that (`tools/ci-plan.mjs`; run `node tools/ci-plan.mjs` in your branch to see the same list). A sweep is due unless its newest result, on this commit or one it is built on, is a pass at most 15 days old, and nothing it reads changed since. What counts is when the parts of the sweep ran: a pass is as old as its oldest part, a failure as new as its newest failed part, and a failure stands while it is being run again. It reads everything in its skill and in the skills that one uses, but their words (`README.md`, `SKILL.md`, `CHANGELOG.md`, any `.md` under `references/`, `built-against.json`); everything under `tools/` and `.github/` (not the issue forms); and any file the plan doesn't know. When git or GitHub can't answer, the sweep is due.
- before a sweep starts, CI deletes from its checkout every file the plan says it doesn't read. So a sweep that needs one of those files fails, and the list has to be put right.
- the long mutant sweeps run in parts (`tools/sweep-shard.mjs`, and ground-fault's own `mutants.mjs --shard i/n`: part *i* of *n* takes every *n*th mutant, so the parts together are the whole list).
- **check**, last, passes only when plan, every short job and every due sweep passed, and every other sweep was skipped. It names each sweep that was not run, with the reason: not run is never counted as passed. It's the job `tools/land.sh` and branch protection read. It is `if: always()`, so in a cancelled run it ends "cancelled", never "skipped" (branch protection would count "skipped" as passed).
- **release**, on a tag only, after **check** passed on that tag (also when a sweep that wasn't due was skipped; a run by hand on the tag does it too): publishes the GitHub release from that version's CHANGELOG section (`tools/changelog-section.mjs`).

The weekly run and a run by hand run every job. A tag is treated like a push: a sweep that passed on that same commit isn't run twice. A sweep that fails in the weekly run is due on every branch that has that commit of main, until it passes; a release has to be on top of main. A newer push to the same branch cancels the older push run (never a run by hand that has started). The plan's self-check also holds the list of uses to the code: a reference from one skill's files into another skill's folder, as a path segment, must be a listed use. GitHub turns off the weekly run of a public repo after 60 days without a commit; from the 16th day without a pass every sweep is due again. Downloads are kept between runs (the Compact tool and compiler, gitleaks, npm's cache, page-watch's Chromium, the proving parameters), each keyed on the file that names its version; the Compact files and gitleaks are checked against their sha256 on every run, kept or not.

## Landing on main

Branches reach `main` only by fast-forward, and only when the `check` CI job passed on that exact commit:

```sh
git fetch origin
git show origin/main:tools/land.sh | bash -s -- <branch> --dry-run     # what would happen
git show origin/main:tools/land.sh | bash -s -- <branch>               # fast-forward main to the branch's pushed commit
```

Run **main's** copy, as above, never the one in your checkout: a branch could change its own `land.sh`.

It looks the CI result up by the commit's sha and needs both: every latest `check` run that GitHub Actions made for that sha passed (GitHub's `filter=latest`, the first 100) (another app's run or a queued re-run can't stand in), and the latest run of `.github/workflows/check.yml` for that sha passed. Then it runs main's own `tools/commit-guard.mjs` over every commit it would land. It refuses anything that isn't a plain branch name, isn't pushed as it is locally, isn't a fast-forward, isn't green, or that main's guard refuses; it never force-pushes, and it reads `main` back afterwards. It needs `gh` (signed in) and `node`. The first landing of the guard itself can't be checked by a guard main doesn't have yet: `LAND_FIRST_GUARD=<that exact sha> tools/land.sh <branch>` lands it once. On GitHub, branch protection on `main` should require the `check` job and refuse direct and force pushes (set once, in the repository's settings; not set on 2026-12-20).

## Releasing

A release branch carries the version in `.claude-plugin/plugin.json` and its section in `CHANGELOG.md` (`## X.Y.Z (YYYY-MM-DD)`). Push it, and wait for its run:

```sh
git push -u origin <branch>
```

Once that is green and every commit the guard flags has its `Reviewed-by-spec:` line:

```sh
git fetch origin
bash <(git show origin/main:tools/release.sh) <branch> <version>
```

It checks everything first and changes nothing: the version is new and newer than every tag, the branch is pushed and on top of main, plugin.json and the CHANGELOG agree with the version, the latest run on that exact commit passed, every job that was due passed (asked of main's own copy of `tools/ci-plan.mjs`, so a branch can't call its own sweeps not due; a branch that takes a job out of CI lands by itself first), main's guard is clean, and `land.sh --dry-run` passes. Then it prints each step with its shas, each job that was not run and why, and the release notes, and waits for `yes`. After `yes` it lands that exact commit with main's `land.sh` (`LAND_EXPECT_SHA`), tags `v<version>` and pushes the tag, deletes the branch (only while it still points at that commit), and fast-forwards your local main, reading each one back. CI then runs on the tag, and its release job publishes the release when it passes. To run every job whatever changed: `gh workflow run check.yml --ref <branch>`. Run it again with the same arguments to finish a release that stopped halfway.


## Skill status

A skill's status is kept in its own `SKILL.md`, in the frontmatter, under `metadata`:

```yaml
metadata:
  status: released
  status-date: "2026-11-30"
```

`status` is `in development`, `tested`, `released` or `retired`. `status-date` is the day a fresh agent, given only the skill's folder, last did the skill's task and found nothing wrong. `tested` and `released` need that date, and need the run written in the skill's `built-against.json`:

```json
"freshAgentRun": { "date": "2026-11-30", "result": "clean", "where": "Debian 12, Node 22", "task": "what the agent was asked to do" }
```

All four fields must be there. A date that is not a real day, or lies in the future, is refused.

`in development` takes no date. It needs a `status-note`, one line a visitor can read that says what the skill waits on. A `tested` or `released` may carry a note too, after its date.

The check reads one shape and no other: `metadata:` on a line of its own, and under it lines of two spaces, a key and a value in double quotes (`status` alone may be plain words). Single quotes, a tab, a bare date or a key given twice are refused, so a status the check can't read is never guessed at. A note is plain words, 160 characters at most, with no `|` and no brackets. To link some of its words, put the link in the README cell: a link there counts as its words.

A run is clean when the agent finished the task and met no step it could not get past, no statement or command in the docs that was wrong, and nothing it needed that the docs didn't give. Notes on wording don't count against it. A run that was not clean goes in the record too, with `"result": "not clean"` and what it found. `freshAgentRun` is the run the status rests on (for a skill in development, the latest run). A run made after it that did not change the status goes in a list next to it, `laterRuns`, in the same form: all four fields, and the check refuses an entry without them. When a later run was not clean, a `tested` or `released` has to say so in its note, also when a clean run followed. An entry dated before the status day is not a later run and is not counted. Runs made before the one the status rests on go in `earlierRuns`, oldest first, in the same form; the check doesn't read them. A run that could not finish for a reason outside the skill (the test harness refused a step) is recorded with `"result": "incomplete"` and says why.

**What may hold a label** (Beo, 2026-12-23). Only a test that needs a person's hands can keep a skill waiting for a person. Any test an agent can do by itself gets run, and is never the reason a label stays. For a skill that connects a wallet, the person's part is one full run with a real 1AM and a real Lace, once per skill. After that only what changed is run with real wallets again, and only if it touches the wallet part. For any other skill where one step needs a person (a faucet, a key), the fresh agent does everything up to that step, the person's part is done once, and the record says who did what. None of this makes a run count that didn't happen, or makes one clean that wasn't.

**Every skill's README ends with an invitation**: one short line that asks people to try it and say what broke, with a link to the issue form (`.github/ISSUE_TEMPLATE/tried-a-skill.yml`). Copy it from any skill.

**Retired** (Beo, 2026-12-24). `retired` is for a skill whose reason has gone: the race it was for ended, or the service it needs closed. It stays in the repo to read. It needs no fresh run and takes no date, and nobody keeps it up to date: `tools/freshness.mjs` lists it as retired and doesn't compare it, so it never makes that check fail (a `built-against.json` that is there and can't be read is still reported; without one it is only listed). It needs a `status-note` that says why, and its SKILL.md and README say it near the top, kindly, with what it did reach and that anybody is welcome to pick it up. If the reason comes back, the label goes back to `in development`, with a note on what it waits for.

**Race skills** (Beo, 2026-12-04). For a skill whose task is a race (pig-chase-starter, pup-patrol-starter), the fresh agent's task for `tested` is a practice run: it gets its agent in, the run finishes, and the race's own practice board posts it as a finished run. That posted run is the score. An official race is the later, higher label: `released` for a race skill also needs a run of the skill in an official race, written in `built-against.json` like the fresh-agent run.

What the check can't see, and whoever lands the commit has to, the same as the review line above:

- The record is written by hand. Nothing proves a run happened or went as the record says.
- A status is not tied to the folder as it is today. A skill that changed after its run keeps its date until someone changes it.
- What a note says. A later run that was not clean needs a note; the check does not read whether the note mentions it.
- For a skill in development or a retired one, the run on record is not read at all.
- Whether a retired skill's README says, near the top, that it is retired and why, and whether a README ends with the invitation.
- Status written in another form than the two bold ones below (a plain `Status: released`, a heading), in a SKILL.md or a skill's README.

The Status column in the README repeats the SKILL.md (`released (2026-11-30)`, `in development; waits on a run on Preprod`). `node tools/check.mjs` fails when a cell and its SKILL.md disagree, when a skill has no row or two rows, when a row names a skill with no folder or has a cell too many, and when a `tested` or `released` has no clean run on record for that day. A row has to start with `|` at the left edge and end with one, in a table whose header names `Skill` and `Status`, and its first cell is a link to the skill's folder with the folder's name as its text, as in `[fit-check](skills/fit-check/)`; a row anywhere else (indented, in a comment or a code block, in another table) is refused, and so are an HTML link into `skills/` and a README with no such table. Change the SKILL.md first, then the cell.

The text of every SKILL.md has to state the status as well, where a person reads it: a line that starts `**Status:**` followed by the word, or a `## Status` section whose first line starts `**In development.**`, `**Tested.**`, `**Released.**` or `**Retired.**`. A skill's README may carry such a line too. The check refuses a SKILL.md with none, and holds every such line (a quoted one, after `>`, included) to the word in the frontmatter, or to "see the table".

The same check holds every frontmatter line to `key: value` on one line, each key once, and each value to a plain string as YAML readers take it (checked against PyYAML and Ruby's Psych): no tab or control character anywhere in the line, no colon followed by a space or at the end, no space followed by `#`, no quote or YAML sign at the start (``- [ ] { } | * & ! % @ ` # , ?``), and not a bare word, number or date YAML reads as something else (`true`, `2026`, `0x1F`, `2026-11-30`). A strict skill loader refuses the whole file for some of those and reads another value for the rest.

## Release reports

A release report starts with a `PREDICT:` line written before CI and the reviews run (for example `PREDICT: CI green in about 20 minutes; outside review 0 High, at most 2 Medium`) and ends with `RESULT:` saying, for each part, met or missed and what really happened.

By contributing you agree that your contribution is licensed under the Apache License, Version 2.0.
