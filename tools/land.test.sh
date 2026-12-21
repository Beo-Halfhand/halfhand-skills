#!/usr/bin/env bash
# tools/land.test.sh: tools/land.sh against a local bare repo and a stand-in gh. No network, never GitHub.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; LAND="$HERE/land.sh"
T="$(mktemp -d "${TMPDIR:-/tmp}/land-test-XXXXXX")"; trap 'rm -rf "$T"' EXIT
ok=0; failed=0
t() { if [ "$2" = 0 ]; then ok=$((ok+1)); echo "  ok   $1"; else failed=$((failed+1)); echo "  FAIL $1 :: $3"; fi; }
git init -q --bare -b main "$T/remote.git"
git init -q -b main "$T/w"; cd "$T/w"
git config user.name T; git config user.email 1+t@users.noreply.github.com
git remote add origin "$T/remote.git"
echo a > a; git add a; git commit -qm a; git push -q origin main
git checkout -qb feat; echo b > b; git add b; git commit -qm b; git push -q origin feat
SHA="$(git rev-parse HEAD)"
# the stand-in gh: answers the two GitHub API calls with JSON shaped like GitHub's, from $T/runs lines
# "<sha> <name> <app> <status> <conclusion>" (check runs) and $T/wf lines "<sha> <path> <run_number> <status> <conclusion>"
cat > "$T/gh" <<'GH'
#!/usr/bin/env bash
case "$2" in
  */check-runs*) sha="$(printf '%s' "$2" | sed -E 's#.*/commits/([0-9a-f]+)/check-runs.*#\1#')"
    grep "^$sha " "$FAKE_RUNS" 2>/dev/null | awk 'BEGIN{printf "{\"check_runs\":["} {printf "%s{\"head_sha\":\"%s\",\"name\":\"%s\",\"app\":{\"slug\":\"%s\"},\"status\":\"%s\",\"conclusion\":%s}", (n++?",":""), $1, $2, $3, $4, ($5=="null"?"null":"\"" $5 "\"")} END{print "]}"}' ;;
  */actions/runs*) sha="$(printf '%s' "$2" | sed -E 's#.*head_sha=([0-9a-f]+).*#\1#')"
    grep "^$sha " "$FAKE_WF" 2>/dev/null | awk 'BEGIN{printf "{\"workflow_runs\":["} {printf "%s{\"head_sha\":\"%s\",\"path\":\"%s\",\"run_number\":%s,\"run_attempt\":1,\"status\":\"%s\",\"conclusion\":%s}", (n++?",":""), $1, $2, $3, $4, ($5=="null"?"null":"\"" $5 "\"")} END{print "]}"}' ;;
  *) exit 1 ;;
esac
GH
chmod +x "$T/gh"
export LAND_GH="$T/gh" LAND_REPO="o/r" FAKE_RUNS="$T/runs" FAKE_WF="$T/wf"
green() { echo "$1 check github-actions completed success" > "$T/runs"; echo "$1 .github/workflows/check.yml 7 completed success" > "$T/wf"; }
run() { out="$(bash "$LAND" "$@" 2>&1)"; code=$?; }

: > "$T/runs"; : > "$T/wf"; run feat --dry-run
t "no CI run for the sha → refused" "$([ $code = 1 ] && grep -q 'no "check" run' <<<"$out"; echo $?)" "$out"
green "$SHA"; echo "$SHA check github-actions in_progress null" > "$T/runs"; run feat --dry-run
t "CI still running → refused" "$([ $code = 1 ] && grep -q 'not finished' <<<"$out"; echo $?)" "$out"
green "$SHA"; echo "$SHA check github-actions completed failure" > "$T/runs"; run feat
t "CI failed → refused, main unchanged" "$([ $code = 1 ] && [ "$(git ls-remote origin refs/heads/main | cut -f1)" != "$SHA" ]; echo $?)" "$out"
green 0000000000000000000000000000000000000000; run feat
t "a green run on another sha doesn't count" "$([ $code = 1 ]; echo $?)" "$out"
green "$SHA"
printf '%s check github-actions completed failure
%s check other-app completed success
' "$SHA" "$SHA" > "$T/runs"; run feat --dry-run
t "another app's green \"check\" can't hide a failed Actions one" "$([ $code = 1 ]; echo $?)" "$out"
printf '%s check github-actions completed success
%s check github-actions queued null
' "$SHA" "$SHA" > "$T/runs"; run feat --dry-run
t "a queued re-run is not a pass" "$([ $code = 1 ] && grep -q 'not finished' <<<"$out"; echo $?)" "$out"
echo "$SHA check other-app completed success" > "$T/runs"; run feat --dry-run
t "only another app's \"check\": refused" "$([ $code = 1 ] && grep -q 'no "check" run by GitHub Actions' <<<"$out"; echo $?)" "$out"
green "$SHA"; echo "$SHA .github/workflows/other.yml 9 completed success" > "$T/wf"; run feat --dry-run
t "a green run of another workflow doesn't count" "$([ $code = 1 ] && grep -q 'no run of .github/workflows/check.yml' <<<"$out"; echo $?)" "$out"
green "$SHA"; printf '%s .github/workflows/check.yml 7 completed success
%s .github/workflows/check.yml 8 completed failure
' "$SHA" "$SHA" > "$T/wf"; run feat --dry-run
t "the latest run of the workflow decides" "$([ $code = 1 ] && grep -q 'is failure' <<<"$out"; echo $?)" "$out"
green "$SHA"; run feat --dry-run
t "no commit guard on main: refused unless LAND_FIRST_GUARD names this sha" "$([ $code = 1 ] && grep -q 'no commit guard yet' <<<"$out"; echo $?)" "$out"
LAND_FIRST_GUARD=0000000 run feat --dry-run
t "... a LAND_FIRST_GUARD for another sha doesn't count" "$([ $code = 1 ]; echo $?)" "$out"
export LAND_FIRST_GUARD="$SHA"
green "$SHA"; run feat --dry-run
t "dry run: says what it would do, changes nothing" "$([ $code = 0 ] && grep -q 'dry run: would fast-forward' <<<"$out" && [ "$(git ls-remote origin refs/heads/main | cut -f1)" != "$SHA" ]; echo $?)" "$out"
echo c > c; git add c; git commit -qm c
run feat --dry-run
t "a local branch ahead of the pushed one → refused" "$([ $code = 1 ] && grep -q 'not the pushed one' <<<"$out"; echo $?)" "$out"
git reset -q --hard "$SHA"
green "$SHA"; LAND_EXPECT_SHA=1111111111111111111111111111111111111111 run feat
t "LAND_EXPECT_SHA names another commit → refused, main unchanged" "$([ $code = 1 ] && grep -q 'not the 1111111 expected' <<<"$out" && [ "$(git ls-remote origin refs/heads/main | cut -f1)" != "$SHA" ]; echo $?)" "$out"
green "$SHA"; LAND_EXPECT_SHA="$SHA" run feat --dry-run
t "LAND_EXPECT_SHA that is the pushed commit → goes on" "$([ $code = 0 ] && grep -q 'dry run: would fast-forward' <<<"$out"; echo $?)" "$out"
green "$SHA"; run feat
t "green on that exact sha → main fast-forwarded, read back from the remote" "$([ $code = 0 ] && [ "$(git ls-remote origin refs/heads/main | cut -f1)" = "$SHA" ] && grep -q 'landed:' <<<"$out"; echo $?)" "$out"
run feat
t "landing again: nothing to land" "$([ $code = 0 ] && grep -q 'nothing to land' <<<"$out"; echo $?)" "$out"
git checkout -q main; git pull -q origin main; echo d > d; git add d; git commit -qm d; git push -q origin main
git checkout -qb old "$SHA~0"; echo e > e; git add e; git commit -qm e; git push -q origin old
green "$(git rev-parse HEAD)"; run old
t "a branch not on top of main → refused (no merge, no force)" "$([ $code = 1 ] && grep -q 'not on top of' <<<"$out"; echo $?)" "$out"
# main now has the guard: a branch that weakens a test is refused even with CI green on it
unset LAND_FIRST_GUARD
git checkout -q main; git pull -q origin main
mkdir -p tools; cp "$HERE/commit-guard.mjs" tools/; mkdir -p skills/a/scripts; printf "t('a', 1);\nt('b', 2);\n" > skills/a/scripts/selftest.mjs
git add -A; git commit -qm "guard and a test"; git push -q origin main
git checkout -qb weak; printf "t('a', 1);\n" > skills/a/scripts/selftest.mjs; git add -A; git commit -qm "drop b"; git push -q origin weak
W="$(git rev-parse HEAD)"; green "$W"; run weak --dry-run
t "main's guard refuses a weakened test even when CI on the branch is green" "$([ $code = 1 ] && grep -q "main's commit guard refused" <<<"$out"; echo $?)" "$out"
git commit -q --amend -m "drop b

Reviewed-by-spec: a reviewer shown the spec and this test change"; git push -q -f origin weak
W="$(git rev-parse HEAD)"; green "$W"; run weak --dry-run
t "... and passes it once the commit carries a Reviewed-by-spec: line" "$([ $code = 0 ] && grep -q "main's commit guard passed" <<<"$out"; echo $?)" "$out"
printf '%s check github-actions completed success\n' 1111111111111111111111111111111111111111 > "$T/runs"; echo "$W .github/workflows/check.yml 7 completed success" > "$T/wf"; run weak --dry-run
t "a check run for another sha in the reply doesn't count" "$([ $code = 1 ]; echo $?)" "$out"
# main's guard that prints no verdict is a refusal, never a pass
git checkout -q main; git pull -q origin main; printf '#!/usr/bin/env node\n' > tools/commit-guard.mjs; git add -A; git commit -qm "a silent guard"; git push -q origin main
git checkout -qb quiet; echo q > q; git add q; git commit -qm q; git push -q origin quiet
Q="$(git rev-parse HEAD)"; green "$Q"; run quiet --dry-run
t "a guard on main that prints no verdict → refused" "$([ $code = 1 ] && grep -q 'gave no verdict' <<<"$out"; echo $?)" "$out"
out="$(bash -s -- quiet --dry-run < "$LAND" 2>&1)"; code=$?
t "run from stdin (as CONTRIBUTING says: git show origin/main:tools/land.sh | bash -s --) behaves the same" "$([ $code = 1 ] && grep -q 'gave no verdict' <<<"$out"; echo $?)" "$out"
run "+quiet" --dry-run; t "a name with + is refused" "$([ $code = 1 ] && grep -q 'not a plain branch name' <<<"$out"; echo $?)" "$out"
run; t "no branch → usage, exit 2" "$([ $code = 2 ]; echo $?)" "$out"
run main; t "main itself → refused" "$([ $code = 1 ]; echo $?)" "$out"
git branch -q victim main; before="$(git rev-parse victim)"
run "+feat:refs/heads/victim" --dry-run
t "a refspec as the branch name is refused and touches nothing" "$([ $code = 1 ] && [ "$(git rev-parse victim)" = "$before" ]; echo $?)" "$out"
echo "land test: $ok ok, $failed failed"
[ "$failed" = 0 ]
