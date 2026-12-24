#!/usr/bin/env bash
# tools/release.test.sh: tools/release.sh against a local bare repo, a stand-in gh and an answer file. No network, never GitHub.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; REL="$HERE/release.sh"
T="$(mktemp -d "${TMPDIR:-/tmp}/release-test-XXXXXX")"; T="$(cd "$T" && pwd -P)"; trap 'rm -rf "$T"' EXIT
ok=0; failed=0
t() { if [ "$2" = 0 ]; then ok=$((ok+1)); echo "  ok   $1"; else failed=$((failed+1)); echo "  FAIL $1 :: $3"; fi; }
git init -q --bare -b main "$T/remote.git"
git init -q -b main "$T/w"; cd "$T/w"
git config user.name T; git config user.email 1+t@users.noreply.github.com
git remote add origin "$T/remote.git"
mkdir -p tools .claude-plugin skills/safe-logs/scripts
cp "$HERE/land.sh" "$HERE/commit-guard.mjs" "$HERE/changelog-section.mjs" "$HERE/ci-plan.mjs" tools/
mkdir -p .github/workflows; cp "$HERE/../.github/workflows/check.yml" .github/workflows/   # the plan reads how many parts each sweep has
printf '{\n  "name": "x",\n  "version": "0.1.0"\n}\n' > .claude-plugin/plugin.json
printf '# Changelog\n\n## 0.1.0 (2026-12-01)\n\nFirst.\n' > CHANGELOG.md
printf "t('a', 1);\nt('b', 2);\n" > skills/safe-logs/scripts/selftest.mjs
git add -A; git commit -qm "0.1.0"; git push -q origin main; git tag v0.1.0; git push -q origin v0.1.0
git checkout -q -b rel0
# main is also checked out in a second worktree (a -main worktree beside the branch's)
git worktree add -q "$T/main-wt" main
# a release branch: a new file, the version, its CHANGELOG section
mkdir -p skills/safe-logs/scripts; echo 'export const x = 1;' > skills/safe-logs/scripts/x.mjs
printf '{\n  "name": "x",\n  "version": "0.2.0"\n}\n' > .claude-plugin/plugin.json
printf '# Changelog\n\n## 0.2.0 (2026-12-20)\n\n**x 0.2.0** adds x.\n\n### Added\n\n- x.\n\n## 0.1.0 (2026-12-01)\n\nFirst.\n' > CHANGELOG.md
git add -A; git commit -qm "Release 0.2.0"; git push -q origin rel0
SHA="$(git rev-parse HEAD)"; MAIN0="$(git rev-parse origin/main)"
# the stand-in gh, as in land.test.sh
cat > "$T/gh" <<'GH'
#!/usr/bin/env bash
case "$2" in
  */check-runs*) sha="$(printf '%s' "$2" | sed -E 's#.*/commits/([0-9a-f]+)/check-runs.*#\1#')"
    grep "^$sha " "$FAKE_RUNS" 2>/dev/null | awk 'BEGIN{printf "{\"check_runs\":["} {printf "%s{\"head_sha\":\"%s\",\"name\":\"%s\",\"app\":{\"slug\":\"%s\"},\"status\":\"%s\",\"conclusion\":%s}", (n++?",":""), $1, $2, $3, $4, ($5=="null"?"null":"\"" $5 "\"")} END{print "]}"}' ;;
  */actions/workflows/check.yml/runs*) [ -z "${FAKE_LIST_DOWN:-}" ] || exit 1; case "$2" in *event=push*) ev=push ;; *event=schedule*) ev=schedule ;; *) ev=workflow_dispatch ;; esac
    awk -v p='.github/workflows/check.yml' -v ev="$ev" 'BEGIN{printf "{\"workflow_runs\":["} $3==ev {printf "%s{\"head_sha\":\"%s\",\"id\":%s,\"event\":\"%s\",\"status\":\"completed\",\"updated_at\":\"%s\",\"path\":\"%s\",\"head_repository\":{\"full_name\":\"o/r\"}}", (n++?",":""), $1, $2, $3, $4, p} END{printf "],\"total_count\":%d}\n", n}' "$FAKE_LIST" ;;
  */actions/runs/*/jobs*) id="$(printf '%s' "$2" | sed -E 's#.*/actions/runs/([0-9]+)/jobs.*#\1#')"
    at="$(awk -v i="$id" '$2==i {print $4}' "$FAKE_LIST")"; grep "^$id " "$FAKE_JOBS" 2>/dev/null | sed 's/_(/ (/' | awk -v at="$at" 'BEGIN{printf "{\"jobs\":["} {c=$NF; sub(/^[0-9]+ /,""); sub(/ [a-z_]+$/,""); printf "%s{\"name\":\"%s\",\"run_attempt\":1,\"started_at\":\"%s\",\"status\":\"completed\",\"conclusion\":\"%s\"}", (n++?",":""), $0, at, c} END{printf "],\"total_count\":%d}\n", n}' ;;
  */actions/runs*) sha="$(printf '%s' "$2" | sed -E 's#.*head_sha=([0-9a-f]+).*#\1#')"
    grep "^$sha " "$FAKE_WF" 2>/dev/null | awk 'BEGIN{printf "{\"workflow_runs\":["} {printf "%s{\"head_sha\":\"%s\",\"path\":\"%s\",\"id\":%s,\"run_number\":%s,\"run_attempt\":1,\"event\":\"%s\",\"status\":\"%s\",\"conclusion\":%s}", (n++?",":""), $1, $2, $3, $3, ($6==""?"push":$6), $4, ($5=="null"?"null":"\"" $5 "\"")} END{print "]}"}' ;;
  *) exit 1 ;;
esac
GH
chmod +x "$T/gh"
export LAND_GH="$T/gh" LAND_REPO="o/r" FAKE_RUNS="$T/runs" FAKE_WF="$T/wf" FAKE_JOBS="$T/jobs" FAKE_LIST="$T/list" RELEASE_CONFIRM_FROM="$T/answer"
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"; OLD=2026-01-01T00:00:00Z
# a run of every job (7): nothing skipped but release. partial: a branch push in which one sweep did not run
FULLJOBS="plan success
shared success
light success
capped-cage success
city-driver-starter success
ground-fault success
pig-chase-starter success
pup-patrol-starter success
sealed-count-proof success
$(for n in $(seq 1 16); do echo "ground-fault-sweep_($n) success"; done)
$(for n in $(seq 1 10); do echo "sealed-count-proof-goal_($n) success"; done)
capped-cage-allowance_(1) success
capped-cage-allowance_(2) success
check success
release skipped"
green() { echo "$1 check github-actions completed success" > "$T/runs"; echo "$1 .github/workflows/check.yml 7 completed success" > "$T/wf"; printf '%s\n' "$FULLJOBS" | sed 's/^/7 /' > "$T/jobs"; echo "$1 7 push $NOW" > "$T/list"; }
partial() { green "$1"; sed -i.b -e '/^7 sealed-count-proof-goal_/d' "$T/jobs"; echo "7 sealed-count-proof-goal skipped" >> "$T/jobs"; rm -f "$T/jobs.b"; }
red() { echo "$1 check github-actions completed failure" > "$T/runs"; echo "$1 .github/workflows/check.yml 7 completed failure" > "$T/wf"; }
run() { out="$(bash "$REL" "$@" 2>&1)"; code=$?; }
rmain() { git ls-remote origin refs/heads/main | cut -f1; }
rtag() { git ls-remote origin "refs/tags/$1" | cut -f1; }
rbranch() { git ls-remote origin "refs/heads/$1" | cut -f1; }
unchanged() { [ "$(rmain)" = "$MAIN0" ] && [ -z "$(rtag v0.2.0)" ] && [ "$(rbranch rel0)" = "$SHA" ] && ! git rev-parse -q --verify refs/tags/v0.2.0 >/dev/null; }

echo yes > "$T/answer"
run; t "no arguments → usage, exit 2" "$([ $code = 2 ]; echo $?)" "$out"
run rel0 0.2; t "a version that isn't X.Y.Z → usage, exit 2" "$([ $code = 2 ]; echo $?)" "$out"
run rel0 "0.2.0
x"; t "a version with a second line → usage, exit 2" "$([ $code = 2 ]; echo $?)" "$out"
run main 0.2.0; t "main itself → refused" "$([ $code = 1 ]; echo $?)" "$out"
run "+rel0:refs/heads/main" 0.2.0; t "a refspec as the branch → refused, nothing changed" "$([ $code = 1 ] && unchanged; echo $?)" "$out"
: > "$T/runs"; : > "$T/wf"; run rel0 0.2.0
t "no CI run for the sha → refused before the question, nothing changed" "$([ $code = 1 ] && grep -q 'no CI run of .github/workflows/check.yml' <<<"$out" && ! grep -q 'Type yes' <<<"$out" && unchanged; echo $?)" "$out"
partial "$SHA"; run rel0 0.2.0
t "a sweep was skipped and no run shows it passed before → refused, naming it, with the two lines that start and watch a run of every job" "$([ $code = 1 ] && grep -q '^MISSING sealed-count-proof-goal: no run was found where it passed' <<<"$out" && grep -q 'gh workflow run check.yml -R o/r --ref rel0' <<<"$out" && ! grep -q 'Type yes' <<<"$out" && unchanged; echo $?)" "$out"
# the push run (7) on the branch: every short job, no sweep. Run 5: every job, sweeps in parts, on the main it is built on
SHORT="plan shared light capped-cage city-driver-starter ground-fault pig-chase-starter pup-patrol-starter sealed-count-proof check"
short() { green "$1"; : > "$T/jobs"; for j in $SHORT; do echo "7 $j success"; done >> "$T/jobs"; for j in ground-fault-sweep capped-cage-allowance sealed-count-proof-goal release; do echo "7 $j skipped"; done >> "$T/jobs"; echo "$1 7 push $NOW" > "$T/list"; }
sweeps() { local n; for n in $(seq 1 16); do echo "$1 ground-fault-sweep_($n) success"; done; for n in $(seq 1 10); do echo "$1 sealed-count-proof-goal_($n) success"; done; echo "$1 capped-cage-allowance_(1) success"; echo "$1 capped-cage-allowance_(2) success"; }
before() { sweeps 5 >> "$T/jobs"; echo "$MAIN0 5 schedule $1" >> "$T/list"; }
echo no > "$T/answer"
short "$SHA"; before "$NOW"; run rel0 0.2.0
t "every short job passed here, and the three sweeps passed on main with nothing they read changed since → goes on to the question" "$([ $code = 1 ] && grep -q "every job that was due passed on ${SHA:0:7}" <<<"$out" && grep -q 'Type yes' <<<"$out"; echo $?)" "$out"
t "... and names each sweep that was not run, with the reason and the run; never as passed" "$([ "$(grep -c '^ *not run .*: nothing it reads changed since it passed on .* (run 5, ' <<<"$out")" = 3 ] && ! grep -q 'every job passed' <<<"$out"; echo $?)" "$out"
short "$SHA"; before "$OLD"; run rel0 0.2.0
t "... but they passed too long ago → refused" "$([ $code = 1 ] && grep -q '^MISSING ground-fault-sweep: it last passed over 15 days ago' <<<"$out" && ! grep -q 'Type yes' <<<"$out"; echo $?)" "$out"
short "$SHA"; before "$NOW"; sed -i.b 's/^5 ground-fault-sweep_(9) success$/5 ground-fault-sweep_(9) failure/' "$T/jobs"; run rel0 0.2.0
t "... but one part of a sweep failed there → refused, naming that sweep only" "$([ $code = 1 ] && grep -q '^MISSING ground-fault-sweep: its newest result is failure' <<<"$out" && [ "$(grep -c ^MISSING <<<"$out")" = 1 ]; echo $?)" "$out"
short "$SHA"; before "$NOW"; sed -i.b '/^7 light success$/d' "$T/jobs"; run rel0 0.2.0
t "... but a short job has no result on this commit → refused" "$([ $code = 1 ] && grep -q '^MISSING light: no result on this commit' <<<"$out"; echo $?)" "$out"
short "$SHA"; before "$NOW"; FAKE_LIST_DOWN=1 run rel0 0.2.0
t "... but GitHub doesn't answer → refused (can't tell is not a yes)" "$([ $code = 1 ] && grep -q "can't tell" <<<"$out" && unchanged; echo $?)" "$out"
green "$SHA"; : > "$T/list"; echo "$SHA .github/workflows/check.yml 7 completed success pull_request" > "$T/wf"; echo "$SHA 7 pull_request $NOW" > "$T/list"; run rel0 0.2.0
t "the only run of every job was a pull request's → refused (it tests another tree)" "$([ $code = 1 ] && ! grep -q 'Type yes' <<<"$out" && grep -q '^MISSING' <<<"$out"; echo $?)" "$out"
# a branch that makes its own plan say nothing is due: main's copy is asked, and it sees that a tool changed
git checkout -q -b sly rel0; printf 'console.log("ci-plan proof: every job that was due passed");\n' > tools/ci-plan.mjs; git commit -qam "plan"; git push -q origin sly
short "$(git rev-parse HEAD)"; before "$NOW"; run sly 0.2.0
t "a branch that changes the plan itself, and skipped the sweeps → refused: main's copy says they are due" "$([ $code = 1 ] && [ "$(grep -c '^MISSING .*a shared tool or the test setup changed: tools/ci-plan.mjs' <<<"$out")" = 3 ]; echo $?)" "$out"
git checkout -q rel0; git push -q origin --delete sly; git branch -q -D sly; : > "$T/list"
# a branch that takes a job out of CI, in a run where everything left passed
short "$(git rev-parse HEAD)"; sweeps 7 >> "$T/jobs"; sed -i.b -e '/^7 [a-z-]*sweep_/d' -e '/^7 .* skipped$/d' "$T/jobs"; run rel0 0.2.0
t "a branch whose CI has one job less, all of it green → refused: main knows the job" "$([ $code = 1 ] && grep -q '^MISSING ground-fault-sweep: no run was found where it passed' <<<"$out" && ! grep -q 'Type yes' <<<"$out"; echo $?)" "$out"
partial "$SHA"; printf '%s\n' "$FULLJOBS" | sed 's/^/6 /' >> "$T/jobs"; echo "$SHA .github/workflows/check.yml 6 completed success" >> "$T/wf"; echo "$SHA 6 workflow_dispatch $NOW" >> "$T/list"; echo no > "$T/answer"; run rel0 0.2.0
t "... an older full run (6) and a newer branch run (7), both green → goes on to the question, with nothing called not run" "$([ $code = 1 ] && grep -q 'every job that was due passed on' <<<"$out" && ! grep -q 'not run ' <<<"$out" && grep -q 'Type yes' <<<"$out"; echo $?)" "$out"
t "... and the plan says test settings are in use (only the ones set from outside: not LAND_REMOTE, which it sets itself)" "$(grep -q 'NOTE      test settings in use: .*LAND_GH' <<<"$out" && ! grep -q 'NOTE .*LAND_REMOTE' <<<"$out"; echo $?)" "$out"
echo yes > "$T/answer"
green "$SHA"; printf '%s .github/workflows/check.yml 9 completed failure\n' "$SHA" >> "$T/wf"; run rel0 0.2.0
t "a full run passed, but the latest run on the commit failed → refused" "$([ $code = 1 ] && grep -q 'the latest CI run on .* is failure' <<<"$out" && unchanged; echo $?)" "$out"
green "$SHA"; printf '%s .github/workflows/check.yml 9 in_progress null\n' "$SHA" >> "$T/wf"; run rel0 0.2.0
t "a full run passed, but a newer run on the commit is still running → refused: wait for it" "$([ $code = 1 ] && grep -q 'is still running (in_progress): wait for it' <<<"$out" && unchanged; echo $?)" "$out"
red "$SHA"; run rel0 0.2.0
t "CI failed → refused, nothing changed" "$([ $code = 1 ] && grep -q 'is failure' <<<"$out" && unchanged; echo $?)" "$out"
green "$SHA"; run rel0 0.3.0
t "plugin.json says another version → refused" "$([ $code = 1 ] && grep -q 'says version "0.2.0", not 0.3.0' <<<"$out" && unchanged; echo $?)" "$out"
run rel0 0.1.0; t "a version that's already tagged elsewhere → refused" "$([ $code = 1 ] && grep -q 'v0.1.0 is already on origin' <<<"$out" && unchanged; echo $?)" "$out"
run nobranch 0.2.0; t "a branch that isn't pushed → refused" "$([ $code = 1 ] && grep -q 'no branch nobranch' <<<"$out"; echo $?)" "$out"
echo no > "$T/answer"; run rel0 0.2.0
t "the plan names the shas, the steps and the notes" "$(grep -q "1. land   fast-forward origin/main ${MAIN0:0:7} → ${SHA:0:7}" <<<"$out" && grep -q "2. tag    v0.2.0 → ${SHA:0:7}" <<<"$out" && grep -q '3. delete rel0 on origin; the local rel0 stays' <<<"$out" && grep -q "4. update main in $T/main-wt" <<<"$out" && grep -q '^\*\*x 0.2.0\*\* adds x.$' <<<"$out" && grep -q '^- x.$' <<<"$out" && ! grep -q '^First.$' <<<"$out"; echo $?)" "$out"
t "answer no → exit 1, nothing changed" "$([ $code = 1 ] && grep -q 'not yes: nothing was changed' <<<"$out" && unchanged; echo $?)" "$out"
printf 'YES\n' > "$T/answer"; run rel0 0.2.0; t "answer YES (not exactly yes) → nothing changed" "$([ $code = 1 ] && unchanged; echo $?)" "$out"
: > "$T/answer"; run rel0 0.2.0; t "no answer at all → nothing changed" "$([ $code = 1 ] && unchanged; echo $?)" "$out"
RELEASE_CONFIRM_FROM="$T/no-such-file" run rel0 0.2.0; t "no terminal to ask → refused, nothing changed" "$([ $code = 1 ] && grep -q 'no answer could be read' <<<"$out" && unchanged; echo $?)" "$out"
echo yes > "$T/answer"
git tag v0.2.0 "$MAIN0"; run rel0 0.2.0
t "a local tag v0.2.0 on another commit → refused" "$([ $code = 1 ] && grep -q 'local tag v0.2.0' <<<"$out" && [ "$(rmain)" = "$MAIN0" ]; echo $?)" "$out"
git tag -d v0.2.0 >/dev/null
# a branch whose commit weakens a test, with CI green on it: main's guard refuses it before the question
git checkout -q -b weak rel0; printf "t('a', 1);\n" > skills/safe-logs/scripts/selftest.mjs; git commit -qam "drop b"; git push -q origin weak
WK="$(git rev-parse HEAD)"; green "$WK"
run weak 0.2.0
t "a commit without its Reviewed-by-spec: line → refused by release.sh's own guard check, even with CI green" "$([ $code = 1 ] && grep -q "refused: main's commit guard says" <<<"$out" && ! grep -q 'Type yes' <<<"$out" && [ "$(rmain)" = "$MAIN0" ] && [ -z "$(rtag v0.2.0)" ]; echo $?)" "$out"
git commit -q --amend -m "drop b

Reviewed-by-spec: a reviewer shown the spec and this test change"; git push -q -f origin weak
WK="$(git rev-parse HEAD)"; green "$WK"; echo no > "$T/answer"; run weak 0.2.0
t "... and gets to the question once the line is there" "$([ $code = 1 ] && grep -q "main's commit guard: clean (2 commit(s))" <<<"$out" && grep -q 'Type yes' <<<"$out"; echo $?)" "$out"
git checkout -q rel0; git push -q origin --delete weak; git branch -q -D weak
# a branch without its CHANGELOG section
git checkout -q -b nonotes "$MAIN0"; printf '{\n  "name": "x",\n  "version": "0.2.0"\n}\n' > .claude-plugin/plugin.json; git commit -qam "bump only"; git push -q origin nonotes
green "$(git rev-parse HEAD)"; echo yes > "$T/answer"; run nonotes 0.2.0
t "no CHANGELOG section for the version → refused" "$([ $code = 1 ] && grep -q 'no heading "## 0.2.0' <<<"$out" && [ "$(rmain)" = "$MAIN0" ]; echo $?)" "$out"
git checkout -q rel0; git push -q origin --delete nonotes; git branch -q -D nonotes
# two hands: the branch moves on the remote while release.sh waits for the answer → refused after yes, nothing changed
mkfifo "$T/fifo"; green "$SHA"
exec 3<>"$T/fifo"   # held open both ways: writing the answer never blocks, even if release.sh has already exited
( RELEASE_CONFIRM_FROM="$T/fifo" bash "$REL" rel0 0.2.0 > "$T/race.out" 2>&1; echo $? > "$T/race.code" ) &
for _ in $(seq 1 100); do grep -q 'Type yes' "$T/race.out" 2>/dev/null && break; sleep 0.1; done
git clone -q "$T/remote.git" "$T/other"; git -C "$T/other" checkout -q rel0
echo late > "$T/other/late"; git -C "$T/other" add late; git -C "$T/other" -c user.name=T -c user.email=1+t@users.noreply.github.com commit -qm late; git -C "$T/other" push -q origin rel0
echo yes >&3; wait; exec 3>&-
out="$(cat "$T/race.out")"; code="$(cat "$T/race.code")"
t "two hands: the branch moved while it waited for yes → refused, nothing landed or tagged" "$([ "$code" = 1 ] && grep -q 'rel0 moved on origin after the plan' <<<"$out" && [ "$(rmain)" = "$MAIN0" ] && [ -z "$(rtag v0.2.0)" ]; echo $?)" "$out"
git -C "$T/other" push -q -f origin "$SHA:refs/heads/rel0"; rm -rf "$T/other"
# the release: answer yes, from a third worktree (rel0 is checked out here, in $T/w)
green "$SHA"; echo yes > "$T/answer"; run rel0 0.2.0
t "yes → main is the branch's commit, read back from the remote" "$([ $code = 0 ] && [ "$(rmain)" = "$SHA" ] && grep -q "origin/main = ${SHA:0:7} (read back)" <<<"$out"; echo $?)" "$out"
t "... v0.2.0 is on the remote at that commit" "$([ "$(rtag v0.2.0)" = "$SHA" ] && grep -q "v0.2.0 = ${SHA:0:7} on origin (read back)" <<<"$out"; echo $?)" "$out"
t "... the branch is gone from the remote; the local one stays, it's checked out here" "$([ -z "$(rbranch rel0)" ] && git rev-parse -q --verify refs/heads/rel0 >/dev/null && grep -q 'local rel0 stays' <<<"$out"; echo $?)" "$out"
t "... main in the other worktree is fast-forwarded" "$([ "$(git -C "$T/main-wt" rev-parse HEAD)" = "$SHA" ]; echo $?)" "$out"
t "... and the last lines say how to watch the tag's CI run and the release" "$(grep -q 'gh run list -R .* --workflow check.yml --branch v0.2.0' <<<"$out" && grep -q 'gh release view v0.2.0' <<<"$out"; echo $?)" "$out"
run rel0 0.2.0
t "run again after it finished: refused (no branch), and it says only main could be left" "$([ $code = 1 ] && grep -q 'only your local main is left' <<<"$out" && [ "$(rmain)" = "$SHA" ]; echo $?)" "$out"
# halfway: landed by hand, never tagged. Run it again: no second landing; it tags, deletes, updates the ref main
git checkout -q --detach; git -C "$T/main-wt" checkout -q --detach; git branch -q -D main 2>/dev/null
git checkout -q -b rel1 "$SHA"; printf '{\n  "name": "x",\n  "version": "0.3.0"\n}\n' > .claude-plugin/plugin.json
printf '# Changelog\n\n## 0.3.0 (2026-12-21)\n\nThird.\n\n## 0.2.0 (2026-12-20)\n\nSecond.\n' > CHANGELOG.md
git commit -qam "Release 0.3.0"; git push -q origin rel1; R1="$(git rev-parse HEAD)"; git push -q origin "$R1:refs/heads/main"
git checkout -q --detach; git branch -q main "$SHA"
partial "$R1"; run rel1 0.3.0
t "landed by hand, but a sweep is missing → refused (a second run checks CI too)" "$([ $code = 1 ] && grep -q '^MISSING sealed-count-proof-goal' <<<"$out" && [ -z "$(rtag v0.3.0)" ]; echo $?)" "$out"
green "$R1"; run rel1 0.3.0
t "landed by hand, not tagged: run it → no second landing, tag pushed, branch deleted (local one too)" "$([ $code = 0 ] && grep -q '1. land   skipped' <<<"$out" && [ "$(rtag v0.3.0)" = "$R1" ] && [ -z "$(rbranch rel1)" ] && ! git rev-parse -q --verify refs/heads/rel1 >/dev/null; echo $?)" "$out"
t "... with no worktree on main, the ref main is fast-forwarded" "$([ "$(git rev-parse main)" = "$R1" ] && grep -q 'the local ref main is' <<<"$out"; echo $?)" "$out"
# the usual way: a push run in which no sweep was due, answered yes. Then the same once more, landed by hand
for v in 0.3.1 0.3.2; do
  git checkout -q -b "u$v" "$R1"; printf '{\n  "name": "x",\n  "version": "%s"\n}\n' "$v" > .claude-plugin/plugin.json
  printf '# Changelog\n\n## %s (2026-12-21)\n\nWords.\n' "$v" > CHANGELOG.md; git commit -qam "Release $v"; git push -q origin "u$v"; U="$(git rev-parse HEAD)"; git checkout -q --detach
  [ "$v" = 0.3.1 ] || git push -q origin "$U:refs/heads/main"
  short "$U"; before "$NOW"; run "u$v" "$v"
  t "$v, no sweep due$([ "$v" = 0.3.1 ] || echo ', already landed by hand') → released, the three named as not run" "$([ $code = 0 ] && [ "$(rmain)" = "$U" ] && [ "$(rtag "v$v")" = "$U" ] && [ "$(grep -c '^ *not run ' <<<"$out")" = 3 ]; echo $?)" "$out"
  R1="$U"
done
# a branch that takes a job out of CI, all green: main asks for the job, so it can't be released; landed first, it can
git checkout -q -b less "$R1"; sed -i.b "s/'ground-fault-sweep', //g; s/, 'ground-fault-sweep'//g" tools/ci-plan.mjs; rm -f tools/ci-plan.mjs.b; git commit -qam "One job less

Reviewed-by-spec: made-up"; printf '{\n  "name": "x",\n  "version": "0.3.3"\n}\n' > .claude-plugin/plugin.json
printf '# Changelog\n\n## 0.3.3 (2026-12-21)\n\nWords.\n' > CHANGELOG.md; git commit -qam "Release 0.3.3"; git push -q origin less; U="$(git rev-parse HEAD)"; git checkout -q --detach
green "$U"; sed -i.b '/ground-fault-sweep/d' "$T/jobs"; rm -f "$T/jobs.b"; run less 0.3.3
t "a job less in CI, the rest green → refused, the job named" "$([ $code = 1 ] && [ "$(rmain)" = "$R1" ] && grep -q '^MISSING ground-fault-sweep: ' <<<"$out"; echo $?)" "$out"
git push -q origin "$U:refs/heads/main"; run less 0.3.3; t "... landed by itself first → released by the new plan" "$([ $code = 0 ] && [ "$(rtag v0.3.3)" = "$U" ]; echo $?)" "$out"; R1="$U"
# a tag already on the remote at the commit: not made again
git checkout -q -b rel2 "$R1"; printf '{\n  "name": "x",\n  "version": "0.4.0"\n}\n' > .claude-plugin/plugin.json
printf '# Changelog\n\n## 0.4.0 (2026-12-22)\n\nFourth.\n' > CHANGELOG.md
git commit -qam "Release 0.4.0"; git push -q origin rel2; R2="$(git rev-parse HEAD)"; git checkout -q --detach
git push -q origin "$R2:refs/tags/v0.4.0"; green "$R2"; run rel2 0.4.0
t "a tag pushed before landing → refused (its CI run could not publish), nothing landed" "$([ $code = 1 ] && grep -q "main isn't there yet" <<<"$out" && [ "$(rmain)" = "$R1" ]; echo $?)" "$out"
git push -q origin :refs/tags/v0.4.0; run rel2 0.4.0
t "... with that tag gone: landed and tagged" "$([ $code = 0 ] && [ "$(rmain)" = "$R2" ] && [ "$(rtag v0.4.0)" = "$R2" ]; echo $?)" "$out"
# verify dead: the remote ends up with the tag somewhere else (a hook moves it) → step 2 stops and says so
git checkout -q -b rel3 "$R2"; printf '{\n  "name": "x",\n  "version": "0.4.1"\n}\n' > .claude-plugin/plugin.json
printf '# Changelog\n\n## 0.4.1 (2026-12-22)\n\nFix.\n' > CHANGELOG.md; git commit -qam "Release 0.4.1"; git push -q origin rel3; R3="$(git rev-parse HEAD)"; git checkout -q --detach
printf '#!/bin/sh\nwhile read o n r; do [ "$r" = refs/tags/v0.4.1 ] && git update-ref refs/tags/v0.4.1 %s; done\nexit 0\n' "$R1" > "$T/remote.git/hooks/post-receive"; chmod +x "$T/remote.git/hooks/post-receive"
green "$R3"; run rel3 0.4.1
t "the tag reads back at another commit after the push → stops at step 2, branch kept" "$([ $code = 1 ] && grep -q "STOPPED: step 2: origin's v0.4.1 reads" <<<"$out" && [ "$(rbranch rel3)" = "$R3" ]; echo $?)" "$out"
rm -f "$T/remote.git/hooks/post-receive"; git push -q origin --delete v0.4.1; git tag -d v0.4.1 >/dev/null
run rel3 0.4.1
t "... run again once the remote is right: finishes (no second landing)" "$([ $code = 0 ] && grep -q '1. land   skipped' <<<"$out" && [ "$(rtag v0.4.1)" = "$R3" ] && [ -z "$(rbranch rel3)" ]; echo $?)" "$out"
R2="$R3"
# step 3 deletes the branch only while it is the released commit: a hook pushes past it when the tag arrives
git checkout -q -b rel4 "$R2"; printf '{\n  "name": "x",\n  "version": "0.4.2"\n}\n' > .claude-plugin/plugin.json
printf '# Changelog\n\n## 0.4.2 (2026-12-23)\n\nMore.\n' > CHANGELOG.md; git commit -qam "Release 0.4.2"; git push -q origin rel4; R4="$(git rev-parse HEAD)"
echo late > late; git add late; git commit -qm late; LATE="$(git rev-parse HEAD)"; git push -q origin "$LATE:refs/heads/keep-late"; git checkout -q --detach; git branch -q -D rel4
printf '#!/bin/sh\nwhile read o n r; do [ "$r" = refs/tags/v0.4.2 ] && git update-ref refs/heads/rel4 %s; done\nexit 0\n' "$LATE" > "$T/remote.git/hooks/post-receive"; chmod +x "$T/remote.git/hooks/post-receive"
green "$R4"; run rel4 0.4.2
t "the branch moved after landing → step 3 stops, the new commit is kept on the remote" "$([ $code = 1 ] && grep -q 'STOPPED: step 3' <<<"$out" && [ "$(rbranch rel4)" = "$LATE" ] && [ "$(rmain)" = "$R4" ] && [ "$(rtag v0.4.2)" = "$R4" ]; echo $?)" "$out"
rm -f "$T/remote.git/hooks/post-receive"; git push -q origin :refs/heads/keep-late; R2="$R4"
# a version that isn't newer than the newest tag
git checkout -q -b old "$R2"; printf '{\n  "name": "x",\n  "version": "0.3.5"\n}\n' > .claude-plugin/plugin.json
printf '# Changelog\n\n## 0.3.5 (2026-12-23)\n\nOld.\n' > CHANGELOG.md; git commit -qam "0.3.5"; git push -q origin old; green "$(git rev-parse HEAD)"; git checkout -q --detach
run old 0.3.5
t "a version older than the newest tag → refused" "$([ $code = 1 ] && grep -q 'not newer than v0.4.2' <<<"$out" && [ "$(rmain)" = "$R2" ]; echo $?)" "$out"
# a branch not on top of main
git checkout -q -b side "$R1"; echo s > s; printf '{\n  "name": "x",\n  "version": "0.5.0"\n}\n' > .claude-plugin/plugin.json
printf '# Changelog\n\n## 0.5.0 (2026-12-24)\n\nFive.\n' > CHANGELOG.md; git add -A; git commit -qm "0.5.0"; git push -q origin side; green "$(git rev-parse HEAD)"
run side 0.5.0
t "a branch not on top of main → refused" "$([ $code = 1 ] && grep -q 'not on top of origin/main' <<<"$out" && [ "$(rmain)" = "$R2" ]; echo $?)" "$out"
# a local branch that isn't the pushed one
echo s2 > s2; git add s2; git commit -qm s2; run side 0.5.0
t "a local branch ahead of the pushed one → refused" "$([ $code = 1 ] && grep -q 'not the pushed one' <<<"$out"; echo $?)" "$out"
# run from standard input, as the sheet does with bash <(git show ...)
git checkout -q --detach; git branch -q -f side origin/side
out="$(bash <(cat "$REL") side 0.5.0 2>&1)"; code=$?
t "run through a process substitution (bash <(git show origin/main:tools/release.sh)) behaves the same" "$([ $code = 1 ] && grep -q 'not on top of origin/main' <<<"$out"; echo $?)" "$out"
echo "release test: $ok ok, $failed failed"
[ "$failed" = 0 ]
