#!/usr/bin/env bash
# tools/release.sh: release a branch in one go: land it, tag it, push the tag, delete the branch, update your main.
#
#   bash <(git show origin/main:tools/release.sh) <branch> <version>
#
# Run main's copy, as above, from a checkout of this repo: a branch could change the release.sh in your checkout. It asks
# before it changes anything, so it reads your answer from the terminal (RELEASE_CONFIRM_FROM, default /dev/tty).
#
# First it checks, changing nothing, and refuses when any of these fails:
#   - <version> is X.Y.Z and newer than every v* tag on the remote; v<version> isn't a tag yet (or already is one, on
#     exactly this commit: see "Again" below)
#   - the branch is pushed, a local branch of that name is the pushed one, and the branch is on top of origin/main
#   - the branch's .claude-plugin/plugin.json says <version>, and its CHANGELOG.md has a "## <version> (YYYY-MM-DD)"
#     section with text in it (read with main's tools/changelog-section.mjs)
#   - main's tools/commit-guard.mjs is clean over origin/main..branch: every commit that needs a spec-only review has its
#     "Reviewed-by-spec:" line
#   - main's tools/land.sh --dry-run passes: CI passed on that exact commit, and main's guard passed
#   - every CI job that was due passed: the latest run on that exact commit passed, and main's tools/ci-plan.mjs --proof
#     finds that every short job passed on that commit, and that every sweep passed there or isn't due (it passed on an
#     earlier commit and nothing it reads changed since). The plan names each job that was not run, and why: not run is
#     never counted as passed. If one is missing, the refusal prints the two lines that start a run of every job and wait
#     for it. This holds on a second run too, after main has moved. A branch that takes a job out of CI, or renames one,
#     never has the job main asks for: land it by itself with tools/land.sh first; then main's plan is the new one
# Then it prints every step it will take, with the shas, and the release notes, and waits for you to type yes. Anything
# else, or no terminal, stops it with nothing changed. After yes, it checks that main and the branch haven't moved, then:
#   1. lands the branch with main's tools/land.sh (fast-forward only; land.sh checks CI and the guard again) and reads
#      main back from the remote
#   2. tags v<version> on that commit, pushes the tag, and reads it back from the remote
#   3. deletes the branch on the remote and reads back that it's gone; deletes the local branch of that name too, unless a
#      worktree has it checked out (then it says so and keeps it)
#   4. fast-forwards your local main: in the worktree that has main checked out, else the ref main
# Steps 1 and 3 name the exact commit: land.sh lands only that one (LAND_EXPECT_SHA), and the remote branch is deleted only
# while it still points there (--force-with-lease). The tag push starts CI on the tag: every short
# job, and any sweep that is due (one that passed on this commit isn't run twice). When that run passes, its release job
# publishes the GitHub release with the same CHANGELOG section; a red run publishes nothing. The last lines say how to watch both.
#
# Halfway: each step is read back before the next. If one fails it stops there and says what's done and what isn't.
# Again: run it again with the same arguments to finish. A branch already on main isn't landed twice, and a tag already on
# the remote at that commit isn't made again. Once step 3 has run there's no branch left; then only step 4 can be left
# over, and the message says how to do it by hand.
# Settings (environment): RELEASE_REMOTE (origin), RELEASE_CONFIRM_FROM (/dev/tty), and land.sh's LAND_* settings, which
# it passes on (LAND_GH and LAND_REPO are also how it asks GitHub). The tests set them; when any of them, or
# RELEASE_CONFIRM_FROM, is set, the plan's first line says so. Needs git, node, and gh signed in (land.sh asks GitHub for the CI result).
# Exit 0 released (or nothing left to do), 1 refused or stopped, 2 usage error.
set -euo pipefail

usage() { echo "usage: bash <(git show origin/main:tools/release.sh) <branch> <version>"; exit 2; }
[ "$#" = 2 ] || usage
BRANCH="$1"; VERSION="$2"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || usage
git check-ref-format --branch "$BRANCH" >/dev/null 2>&1 && ! printf '%s' "$BRANCH" | grep -q '[:+]' || { echo "refused: \"$BRANCH\" is not a plain branch name"; exit 1; }
[ "$BRANCH" != "main" ] || { echo "refused: main can't be released onto itself"; exit 1; }
# read before this script sets anything itself (it sets LAND_REMOTE and LAND_REPO for land.sh below)
SETTINGS="$(env | grep -oE '^(LAND_(GH|REPO|CHECK|WORKFLOW|FIRST_GUARD|REMOTE)|RELEASE_CONFIRM_FROM|RELEASE_REMOTE)=' | tr -d = | tr '\n' ' ' || true)"
REMOTE="${RELEASE_REMOTE:-origin}"; CONFIRM_FROM="${RELEASE_CONFIRM_FROM:-/dev/tty}"; TAG="v$VERSION"
export LAND_REMOTE="$REMOTE"
refuse() { echo "refused: $*"; echo "nothing was changed"; exit 1; }
GH="${LAND_GH:-gh}"; WORKFLOW="${LAND_WORKFLOW:-.github/workflows/check.yml}"
stop() { echo "STOPPED: $*"; exit 1; }
short() { printf '%s' "${1:0:7}"; }
git rev-parse --git-dir >/dev/null 2>&1 || refuse "run it in a checkout of this repo"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# ---- read the state; change nothing ----
git fetch --quiet "$REMOTE" main 2>/dev/null || refuse "could not fetch main from $REMOTE"
MAIN="$(git rev-parse --verify "refs/remotes/$REMOTE/main^{commit}")"
git fetch --quiet "$REMOTE" "$BRANCH" 2>/dev/null || refuse "$REMOTE has no branch $BRANCH (is it pushed? if this release already ran to step 3, only your local main is left: git pull --ff-only in it)"
SHA="$(git rev-parse --verify --quiet "refs/remotes/$REMOTE/$BRANCH^{commit}")" || refuse "$REMOTE has no branch $BRANCH"
if LOCAL="$(git rev-parse --verify --quiet "refs/heads/$BRANCH^{commit}")" && [ "$LOCAL" != "$SHA" ]; then
  refuse "your local $BRANCH ($(short "$LOCAL")) is not the pushed one ($(short "$SHA")): push it and let CI run, or reset it"
fi
git merge-base --is-ancestor "$MAIN" "$SHA" || refuse "$BRANCH is not on top of $REMOTE/main ($(short "$MAIN")): rebase it, push, let CI run, then release"
LANDED=0; [ "$SHA" = "$MAIN" ] && LANDED=1
N="$(git rev-list --count "$MAIN..$SHA")"

for f in land.sh commit-guard.mjs changelog-section.mjs ci-plan.mjs; do
  git show "$MAIN:tools/$f" > "$TMP/$f" 2>/dev/null || refuse "main ($(short "$MAIN")) has no tools/$f"
done

# tags: v<version> is new, or already on the remote at exactly this commit; and it's newer than every other v* tag
TAGS="$(git ls-remote --tags "$REMOTE" 2>/dev/null)" || refuse "could not list the tags on $REMOTE"
peeled() { printf '%s\n' "$TAGS" | awk -v t="refs/tags/$1" '$2==t"^{}"{p=$1} $2==t{l=$1} END{print (p!=""?p:l)}'; }
RTAG="$(peeled "$TAG")"; TAGGED=0
if [ -n "$RTAG" ]; then
  [ "$RTAG" = "$SHA" ] || refuse "$TAG is already on $REMOTE, at $(short "$RTAG"), not at $BRANCH's $(short "$SHA")"
  [ "$LANDED" = 1 ] || refuse "$TAG is already on $REMOTE at $(short "$SHA"), but main isn't there yet: that tag's CI run could not publish a release (its commit wasn't on main). Delete the remote tag (git push $REMOTE :refs/tags/$TAG), then run this again"
  TAGGED=1
fi
if LTAG="$(git rev-parse --verify --quiet "refs/tags/$TAG^{commit}")" && [ "$LTAG" != "$SHA" ]; then
  refuse "you have a local tag $TAG at $(short "$LTAG"), not at $(short "$SHA"): look at it, then git tag -d $TAG"
fi
NEWER="$(TAGS="$TAGS" V="$VERSION" node -e '
  const v = process.env.V.split(".").map(Number), cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const others = [...process.env.TAGS.matchAll(/refs\/tags\/v(\d+)\.(\d+)\.(\d+)$/gm)].map((m) => m.slice(1).map(Number)).filter((t) => cmp(t, v) !== 0);
  const top = others.sort(cmp).pop();
  console.log(!top || cmp(v, top) > 0 ? "ok" : `v${top.join(".")}`);
')" || refuse "could not compare versions (is node installed?)"
[ "$NEWER" = ok ] || refuse "$VERSION is not newer than $NEWER, already tagged on $REMOTE"

# the branch's version and its CHANGELOG section (the notes CI will publish)
git show "$SHA:.claude-plugin/plugin.json" > "$TMP/plugin.json" 2>/dev/null || refuse "$BRANCH has no .claude-plugin/plugin.json"
git show "$SHA:CHANGELOG.md" 2>/dev/null | node "$TMP/changelog-section.mjs" "$VERSION" --file - --plugin "$TMP/plugin.json" > "$TMP/notes.md" 2> "$TMP/notes.err" \
  || refuse "$(cat "$TMP/notes.err")"

# the latest run on this exact commit green, and every job that was due passed
if [ -z "${LAND_REPO:-}" ]; then
  LAND_REPO="$(git remote get-url "$REMOTE" 2>/dev/null | sed -E 's#^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)##; s#\.git$##')"
fi
printf '%s' "$LAND_REPO" | grep -Eq '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$' || refuse "can't tell the GitHub repo from the remote; set LAND_REPO=owner/repo"; export LAND_REPO
WF_JSON="$("$GH" api "repos/$LAND_REPO/actions/runs?head_sha=$SHA&per_page=100" 2>/dev/null)" || refuse "could not ask GitHub for the CI runs of $(short "$SHA") (is gh signed in?)"
IDS="$(WF_JSON="$WF_JSON" SHA="$SHA" WORKFLOW="$WORKFLOW" node -e '
  const { WF_JSON, SHA, WORKFLOW } = process.env;
  let wf; try { wf = JSON.parse(WF_JSON).workflow_runs; } catch { console.log("bad"); process.exit(); }
  if (!Array.isArray(wf)) { console.log("bad"); process.exit(); }
  const mine = wf.filter((r) => r.head_sha === SHA && r.path === WORKFLOW).sort((a, b) => (b.run_number - a.run_number) || (b.run_attempt - a.run_attempt));
  if (!mine.length) { console.log("none"); process.exit(); }
  if (!(mine[0].status === "completed" && mine[0].conclusion === "success")) { console.log(`latest:${mine[0].status === "completed" ? mine[0].conclusion : mine[0].status}`); process.exit(); }
  console.log("ok");
')" || refuse "could not read GitHub's reply (is node installed?)"
case "$IDS" in
  bad) refuse "GitHub's reply about the runs of $(short "$SHA") didn't read" ;;
  none) refuse "no CI run of $WORKFLOW on $(short "$SHA") yet: push the branch and let CI run" ;;
  latest:queued|latest:in_progress|latest:waiting|latest:pending|latest:requested) refuse "the latest CI run on $(short "$SHA") is still running (${IDS#latest:}): wait for it, then run this again" ;;
  latest:*) refuse "the latest CI run on $(short "$SHA") is ${IDS#latest:}: fix it, or re-run it, first" ;;
esac
# main's copy of the plan, never the branch's: a branch could change what it calls due, or leave a job out
CI_SAYS="every job that was due passed on $(short "$SHA")"
PROOF="$(CI_PLAN_GH="$GH" GITHUB_REPOSITORY="$LAND_REPO" node "$TMP/ci-plan.mjs" --proof "$SHA" --repo "$PWD" 2>&1)" || true
NOTRUN="$(printf '%s\n' "$PROOF" | grep '^not run ' || true)"
if [ "$(printf '%s\n' "$PROOF" | tail -1)" != 'ci-plan proof: every job that was due passed' ]; then
  printf '%s\n' "$PROOF"
  refuse "a CI job that $(short "$SHA") needs has not passed (MISSING, above). Start a run of every job, wait for it, then run this again:
  gh workflow run check.yml -R $LAND_REPO --ref $BRANCH
  gh run watch \$(gh run list -R $LAND_REPO --workflow check.yml --branch $BRANCH --event workflow_dispatch -L 1 --json databaseId --jq '.[0].databaseId') --exit-status
  (a job this branch takes out of CI or renames: land that change by itself first, with tools/land.sh)"
fi

# main's guard: the spec-only review lines
if [ "$LANDED" = 0 ]; then
  GOUT="$(node "$TMP/commit-guard.mjs" --range "$MAIN..$SHA" 2>&1)" || { printf '%s\n' "$GOUT" | tail -20; refuse "main's commit guard says the commits above need a spec-only review and a \"Reviewed-by-spec:\" line"; }
  printf '%s' "$GOUT" | grep -q '^commit-guard: clean' || refuse "main's commit guard gave no verdict: ${GOUT:0:200}"
  GUARD="main's commit guard: clean ($N commit(s))"
  # CI on that exact commit, and the guard again, as land.sh sees them
  LOUT="$(LAND_EXPECT_SHA="$SHA" bash "$TMP/land.sh" "$BRANCH" --dry-run 2>&1)" || { printf '%s\n' "$LOUT"; refuse "land.sh --dry-run said no (above)"; }
  printf '%s' "$LOUT" | grep -q "^dry run: would fast-forward $REMOTE/main $(short "$MAIN") → $(short "$SHA") " || refuse "land.sh --dry-run said something else: ${LOUT:0:300}"
else
  GUARD="already on main"
fi

# local branch and main, for steps 3 and 4
WT_BRANCH="$(git worktree list --porcelain | awk -v b="branch refs/heads/$BRANCH" '$1=="worktree"{w=substr($0,10)} $0==b{print w}')"
WT_MAIN="$(git worktree list --porcelain | awk '$1=="worktree"{w=substr($0,10)} $0=="branch refs/heads/main"{print w}')"

# ---- the plan ----
echo "release.sh: $TAG from $BRANCH"
[ -z "$SETTINGS" ] || echo "  NOTE      test settings in use: $SETTINGS(they change how CI and your answer are read)"
echo "  CI        $CI_SAYS, and the latest run there passed"
[ -z "$NOTRUN" ] || printf '%s\n' "$NOTRUN" | sed 's/^/            /'
echo "  now       $REMOTE/main $(short "$MAIN"); $BRANCH $(short "$SHA") ($N commit(s) not on main); $GUARD"
if [ "$LANDED" = 0 ]; then
  echo "  1. land   fast-forward $REMOTE/main $(short "$MAIN") → $(short "$SHA") with main's tools/land.sh ($(printf '%s' "$LOUT" | sed -E 's/^dry run: would fast-forward [^(]*\((.*)\)$/\1/'))"
else
  echo "  1. land   skipped: $REMOTE/main is already $(short "$SHA")"
fi
if [ "$TAGGED" = 0 ]; then echo "  2. tag    $TAG → $(short "$SHA") ($SHA), pushed to $REMOTE"
else echo "  2. tag    skipped: $TAG is already on $REMOTE at $(short "$SHA")"; fi
if [ -n "$WT_BRANCH" ]; then echo "  3. delete $BRANCH on $REMOTE; the local $BRANCH stays (checked out in $WT_BRANCH)"
elif git rev-parse --verify --quiet "refs/heads/$BRANCH" >/dev/null; then echo "  3. delete $BRANCH on $REMOTE, and the local $BRANCH ($(short "$SHA"), on main by then)"
else echo "  3. delete $BRANCH on $REMOTE (there is no local $BRANCH)"; fi
if [ -n "$WT_MAIN" ]; then echo "  4. update main in $WT_MAIN (git merge --ff-only $REMOTE/main)"
else echo "  4. update the local ref main (git fetch $REMOTE main:main)"; fi
echo "  then      CI runs on $TAG: every short job, and any sweep that is due; when it passes, its release job publishes \"halfhand-skills $VERSION\" with these notes"
echo "----- release notes: CHANGELOG.md, $VERSION ($(wc -l < "$TMP/notes.md" | tr -d ' ') lines) -----"
cat "$TMP/notes.md"
echo "----- end of notes -----"
printf 'Type yes to do steps 1 to 4 (anything else stops, with nothing changed): '
ANSWER=""
{ IFS= read -r ANSWER < "$CONFIRM_FROM"; } 2>/dev/null || { echo; refuse "no answer could be read from $CONFIRM_FROM (run it in a terminal)"; }
[ "$ANSWER" = yes ] || { echo; echo "not yes: nothing was changed"; exit 1; }

# ---- act ----
git fetch --quiet "$REMOTE" main "$BRANCH" 2>/dev/null || refuse "could not fetch $REMOTE again"
[ "$(git rev-parse "refs/remotes/$REMOTE/$BRANCH^{commit}")" = "$SHA" ] || refuse "$BRANCH moved on $REMOTE after the plan was printed: run it again and read the new plan"
NOWMAIN="$(git rev-parse "refs/remotes/$REMOTE/main^{commit}")"
[ "$NOWMAIN" = "$MAIN" ] || refuse "$REMOTE/main moved after the plan was printed (now $(short "$NOWMAIN")): run it again"

if [ "$LANDED" = 0 ]; then
  echo "1. land"
  LAND_EXPECT_SHA="$SHA" bash "$TMP/land.sh" "$BRANCH" || stop "step 1 (land) failed, see land.sh's words above; nothing was tagged or deleted"
  NOW="$(git ls-remote "$REMOTE" refs/heads/main | cut -f1)"
  [ "$NOW" = "$SHA" ] || stop "after step 1, $REMOTE/main reads $(short "$NOW"), not $(short "$SHA"): look before doing anything else"
fi
echo "   $REMOTE/main = $(short "$SHA") (read back)"

if [ "$TAGGED" = 0 ]; then
  echo "2. tag"
  git rev-parse --verify --quiet "refs/tags/$TAG" >/dev/null || git tag "$TAG" "$SHA" || stop "step 2: git tag failed; main is landed. Run release.sh again to finish"
  git push --quiet "$REMOTE" "refs/tags/$TAG" || stop "step 2: the tag push failed; main is landed, $TAG is only local. Run release.sh again to finish"
  RT="$(git ls-remote --tags "$REMOTE" "refs/tags/$TAG" "refs/tags/$TAG^{}" | awk -v t="refs/tags/$TAG" '$2==t"^{}"{p=$1} $2==t{l=$1} END{print (p!=""?p:l)}')"
  [ "$RT" = "$SHA" ] || stop "step 2: $REMOTE's $TAG reads '$(short "$RT")', not $(short "$SHA"): look before doing anything else"
fi
echo "   $TAG = $(short "$SHA") on $REMOTE (read back)"

echo "3. delete $BRANCH"
git push --quiet --force-with-lease="refs/heads/$BRANCH:$SHA" "$REMOTE" ":refs/heads/$BRANCH" 2>"$TMP/del.err" \
  || stop "step 3: $BRANCH on $REMOTE was not deleted ($(head -1 "$TMP/del.err")); it may have moved past $(short "$SHA") since the release: look at it. $TAG is out and main is landed"
[ -z "$(git ls-remote "$REMOTE" "refs/heads/$BRANCH")" ] || stop "step 3: $REMOTE still has $BRANCH after the delete"
echo "   $BRANCH is gone from $REMOTE (read back)"
if [ -n "$WT_BRANCH" ]; then echo "   the local $BRANCH stays: it's checked out in $WT_BRANCH"
elif git rev-parse --verify --quiet "refs/heads/$BRANCH" >/dev/null; then
  if [ "$(git rev-parse "refs/heads/$BRANCH")" = "$SHA" ]; then git branch -q -D "$BRANCH" && echo "   the local $BRANCH is deleted (it was $(short "$SHA"), now on main)"
  else echo "   the local $BRANCH moved since the plan; kept"; fi
fi

echo "4. update main"
if [ -n "$WT_MAIN" ]; then
  if git -C "$WT_MAIN" merge --quiet --ff-only "refs/remotes/$REMOTE/main" 2>"$TMP/ff.err"; then echo "   main in $WT_MAIN is $(short "$(git -C "$WT_MAIN" rev-parse HEAD)")"
  else echo "   could not fast-forward main in $WT_MAIN ($(head -1 "$TMP/ff.err")): do it there with git pull --ff-only"; fi
else
  if git fetch --quiet "$REMOTE" main:main 2>"$TMP/ff.err"; then echo "   the local ref main is $(short "$(git rev-parse main)")"
  else echo "   could not move the local ref main ($(head -1 "$TMP/ff.err")): git fetch $REMOTE main:main"; fi
fi

URL="$(git remote get-url "$REMOTE" 2>/dev/null | sed -E 's#^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)##; s#\.git$##')"
echo "released: $TAG at $(short "$SHA"), main moved, $BRANCH deleted."
echo "  CI's run on the tag:  gh run list -R $URL --workflow check.yml --branch $TAG -L 1"
echo "  the GitHub release (it appears when that run passes):  gh release view $TAG -R $URL"
