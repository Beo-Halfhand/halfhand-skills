#!/usr/bin/env bash
# tools/land.sh: land a branch on main, only by fast-forward, and only when CI passed on that exact commit.
#
#   git show origin/main:tools/land.sh | bash -s -- <branch> --dry-run    say what would happen; change nothing
#   git show origin/main:tools/land.sh | bash -s -- <branch>              fast-forward main to the branch's pushed commit
# Run main's copy, as above: a branch could change the land.sh in your checkout.
#
# It refuses when: the branch name isn't a plain branch name; the branch isn't pushed, or your local copy differs
# from the pushed one; main is not an ancestor of the branch (that would not be a fast-forward); or CI didn't pass on
# that exact commit. Passing means both: the latest run of the workflow .github/workflows/check.yml for that sha
# completed with success, and every check run named "check" that GitHub Actions made for that sha completed with
# success (another app's or a queued re-run's result can't stand in). Both are looked up by the commit's sha (gh api
# .../commits/<sha>/check-runs and .../actions/runs?head_sha=<sha>), never by branch name.
# Before pushing it runs main's own copy of tools/commit-guard.mjs over every commit it would land (main..sha), so a
# branch that changed its CI to skip the guard, or split a change over two pushes, is still checked. When main has
# no guard yet (the first landing of it), it refuses unless LAND_FIRST_GUARD is set to that exact sha.
# It never force-pushes. After the push it reads main back from the remote and says whether it moved.
#
# Settings (environment): LAND_REMOTE (origin), LAND_CHECK (check), LAND_REPO (owner/repo, read from the remote's
# URL), LAND_GH (gh), LAND_WORKFLOW (.github/workflows/check.yml), LAND_EXPECT_SHA (refuse unless the pushed branch is
# exactly this commit: tools/release.sh sets it to the one it showed you). Needs node (it reads GitHub's JSON with it).
# Exit 0 landed (or would land), 1 refused, 2 usage error.
set -euo pipefail

usage() { echo "usage: tools/land.sh <branch> [--dry-run]"; exit 2; }
BRANCH=""; DRY=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    -*) usage ;;
    *) [ -z "$BRANCH" ] || usage; BRANCH="$a" ;;
  esac
done
[ -n "$BRANCH" ] || usage
git check-ref-format --branch "$BRANCH" >/dev/null 2>&1 && ! printf '%s' "$BRANCH" | grep -q '[:+]' || { echo "refused: \"$BRANCH\" is not a plain branch name"; exit 1; }
[ "$BRANCH" != "main" ] || { echo "refused: main can't be landed on itself"; exit 1; }
REMOTE="${LAND_REMOTE:-origin}"; CHECK="${LAND_CHECK:-check}"; GH="${LAND_GH:-gh}"; WORKFLOW="${LAND_WORKFLOW:-.github/workflows/check.yml}"
refuse() { echo "refused: $*"; exit 1; }

if [ -z "${LAND_REPO:-}" ]; then
  url="$(git remote get-url "$REMOTE" 2>/dev/null)" || refuse "no remote named $REMOTE"
  LAND_REPO="$(printf '%s' "$url" | sed -E 's#^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)##; s#\.git$##')"
fi
printf '%s' "$LAND_REPO" | grep -Eq '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$' || refuse "can't tell the GitHub repo from the remote; set LAND_REPO=owner/repo"

git fetch --quiet "$REMOTE" main "$BRANCH" 2>/dev/null || refuse "could not fetch main and $BRANCH from $REMOTE (is the branch pushed?)"
SHA="$(git rev-parse --verify --quiet "refs/remotes/$REMOTE/$BRANCH^{commit}")" || refuse "$REMOTE has no branch $BRANCH"
if [ -n "${LAND_EXPECT_SHA:-}" ] && [ "$SHA" != "$LAND_EXPECT_SHA" ]; then
  refuse "$BRANCH on $REMOTE is ${SHA:0:7}, not the ${LAND_EXPECT_SHA:0:7} expected (it moved, or the sha is wrong); nothing landed"
fi
MAIN="$(git rev-parse --verify "refs/remotes/$REMOTE/main^{commit}")"
if LOCAL="$(git rev-parse --verify --quiet "refs/heads/$BRANCH^{commit}")" && [ "$LOCAL" != "$SHA" ]; then
  refuse "your local $BRANCH (${LOCAL:0:7}) is not the pushed one (${SHA:0:7}); CI checked the pushed commit, so push or reset first"
fi
[ "$SHA" != "$MAIN" ] || { echo "nothing to land: $REMOTE/main is already ${SHA:0:7}"; exit 0; }
git merge-base --is-ancestor "$MAIN" "$SHA" || refuse "$BRANCH is not on top of $REMOTE/main (${MAIN:0:7}): rebase it, push, let CI run, then land"

# What GitHub says about exactly this sha: the check runs named "$CHECK", and the runs of the CI workflow.
RUNS_JSON="$("$GH" api "repos/$LAND_REPO/commits/$SHA/check-runs?check_name=$CHECK&per_page=100" 2>/dev/null)" || refuse "could not ask GitHub for the check runs of ${SHA:0:7} (is gh signed in?)"
WF_JSON="$("$GH" api "repos/$LAND_REPO/actions/runs?head_sha=$SHA&per_page=100" 2>/dev/null)" || refuse "could not ask GitHub for the workflow runs of ${SHA:0:7}"
VERDICT="$(RUNS_JSON="$RUNS_JSON" WF_JSON="$WF_JSON" SHA="$SHA" CHECK="$CHECK" WORKFLOW="$WORKFLOW" node -e '
  const { RUNS_JSON, WF_JSON, SHA, CHECK, WORKFLOW } = process.env;
  let runs, wf; try { runs = JSON.parse(RUNS_JSON).check_runs; wf = JSON.parse(WF_JSON).workflow_runs; } catch { console.log("bad GitHub reply"); process.exit(); }
  if (!Array.isArray(runs) || !Array.isArray(wf)) { console.log("bad GitHub reply"); process.exit(); }
  const mine = runs.filter((r) => r.head_sha === SHA && r.name === CHECK && r.app?.slug === "github-actions");
  if (!mine.length) { console.log(`no "${CHECK}" run by GitHub Actions`); process.exit(); }
  const notOk = mine.filter((r) => !(r.status === "completed" && r.conclusion === "success"));
  if (notOk.length) { console.log(`a "${CHECK}" run is ${notOk[0].status === "completed" ? `${notOk[0].conclusion}` : `not finished (${notOk[0].status})`}`); process.exit(); }
  const w = wf.filter((r) => r.head_sha === SHA && r.path === WORKFLOW).sort((a, b) => (b.run_number - a.run_number) || (b.run_attempt - a.run_attempt))[0];
  if (!w) { console.log(`no run of ${WORKFLOW}`); process.exit(); }
  if (!(w.status === "completed" && w.conclusion === "success")) { console.log(`the latest run of ${WORKFLOW} is ${w.status === "completed" ? w.conclusion : `not finished (${w.status})`}`); process.exit(); }
  console.log("ok");
')" || refuse "could not read GitHub's reply (is node installed?)"
[ "$VERDICT" = ok ] || refuse "CI on ${SHA:0:7}: $VERDICT; push the branch and wait for CI, or fix it"

# main's guard, over everything this would land
GUARD_TMP="$(mktemp -d)"; trap 'rm -rf "$GUARD_TMP"' EXIT
if git cat-file -e "$MAIN:tools/commit-guard.mjs" 2>/dev/null; then
  git show "$MAIN:tools/commit-guard.mjs" > "$GUARD_TMP/commit-guard.mjs"
  GOUT="$(node "$GUARD_TMP/commit-guard.mjs" --range "$MAIN..$SHA" 2>&1)" || { printf '%s\n' "$GOUT" | tail -20; refuse "main's commit guard refused ${MAIN:0:7}..${SHA:0:7} (above); each such commit needs a spec-only review and a Reviewed-by-spec: line"; }
  printf '%s' "$GOUT" | grep -q '^commit-guard: clean' || refuse "main's commit guard gave no verdict (it printed: ${GOUT:0:200}); nothing was landed"
  GUARD="main's commit guard passed"
elif [ "${LAND_FIRST_GUARD:-}" = "$SHA" ]; then
  GUARD="no commit guard on main yet: landed once without one (LAND_FIRST_GUARD)"
else
  refuse "main has no commit guard yet, so nothing can check these commits; to land this first one anyway, set LAND_FIRST_GUARD=$SHA"
fi

N="$(git rev-list --count "$MAIN..$SHA")"
if [ "$DRY" = 1 ]; then
  echo "dry run: would fast-forward $REMOTE/main ${MAIN:0:7} → ${SHA:0:7} ($N commit(s), CI passed on ${SHA:0:7}: every \"$CHECK\" run and $WORKFLOW; $GUARD)"
  exit 0
fi
git push --quiet "$REMOTE" "$SHA:refs/heads/main" || refuse "the push was refused (main moved, or branch protection said no); nothing changed"
NOW="$(git ls-remote "$REMOTE" refs/heads/main | cut -f1)"
[ "$NOW" = "$SHA" ] || refuse "pushed, but $REMOTE/main reads ${NOW:0:7}, not ${SHA:0:7}: look before doing anything else"
echo "landed: $REMOTE/main ${MAIN:0:7} → ${SHA:0:7} ($N commit(s); $GUARD), checked on the remote"
