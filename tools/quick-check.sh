#!/usr/bin/env bash
# tools/quick-check.sh: the check to run before you push a branch. Seconds, not hours: the repo checks and gitleaks here,
# and every self-test, held-out test and mutant sweep in CI, the sweeps when they are due (tools/ci-plan.mjs).
#
#   bash tools/quick-check.sh            in the branch's checkout, after the commits (and their review lines) are made
#
# It runs: tools/check.mjs; tools/requirements.mjs; tools/ci-plan.mjs --self-check; main's tools/commit-guard.mjs over
# everything the branch has that origin/main doesn't (as CI and land.sh do); gitleaks over history and tree; and, when
# tools/ or .github/ changed, the tools' own self-tests (not check-selftest, about 2 minutes: CI runs it every time).
# Then it says which sweeps the push will run (it asks GitHub what passed before), the version in plugin.json, and the commit addresses. It changes nothing.
# Exit 0 clean, 1 something failed (each line says what).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT" || exit 1
START=$SECONDS; failed=0; n=0
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
step() { # step <name> <cmd...>: run it, print ok/FAIL and its last line
  local name="$1"; shift; n=$((n + 1))
  if "$@" > "$T/out" 2>&1; then echo "ok    $name: $(tail -1 "$T/out")"
  else failed=$((failed + 1)); echo "FAIL  $name:"; tail -15 "$T/out" | sed 's/^/        /'; fi
}
git fetch --quiet origin main 2>/dev/null || echo "note  could not fetch origin/main; using the copy you have"
BASE="$(git merge-base origin/main HEAD 2>/dev/null)" || { echo "FAIL  no merge-base with origin/main"; exit 1; }
[ -z "$(git status --porcelain)" ] || echo "note  uncommitted changes: the checks below read them, but CI and the guard see only commits"

step "repo check" node tools/check.mjs
step "requirement ids" node tools/requirements.mjs
step "CI plan matches the repo" node tools/ci-plan.mjs --self-check
guard() {
  git show origin/main:tools/commit-guard.mjs > "$T/guard.mjs" || { echo "origin/main has no tools/commit-guard.mjs"; return 1; }
  node "$T/guard.mjs" --range "$BASE..HEAD" > "$T/g" 2>&1; local c=$?
  cat "$T/g"; [ "$c" = 0 ] && grep -q '^commit-guard: clean' "$T/g"
}
step "main's commit guard (review lines)" guard
leaks() {
  command -v gitleaks >/dev/null || { echo "gitleaks is not installed (brew install gitleaks)"; return 1; }
  gitleaks git . --redact --no-banner --log-level warn && gitleaks dir . --redact --no-banner --log-level warn && echo "no leaks found (history and tree)"
}
step "gitleaks" leaks
if git diff --name-only "$BASE" HEAD | grep -qE '^(tools|\.github)/'; then
  tools_tests() {
    node tools/commit-guard.test.mjs && node tools/requirements.test.mjs && node tools/freshness.test.mjs && bash tools/land.test.sh && bash tools/release.test.sh \
      && bash tools/ci-compact.test.sh && bash tools/ci-compact-cache.test.sh && node tools/ci-plan.test.mjs && node tools/sweep-shard.test.mjs \
      && node tools/changelog-section.test.mjs && echo "tools self-tests: all passed (check-selftest runs in CI)"
  }
  step "tools self-tests (tools/ or .github/ changed)" tools_tests
fi

echo "----- what CI will run for this branch -----"
node tools/ci-plan.mjs | sed 's/^/      /'
echo "----- facts for the sheet -----"
echo "      HEAD $(git rev-parse --short HEAD), $(git rev-list --count "$BASE..HEAD") commit(s) on origin/main $(git rev-parse --short origin/main)"
echo "      plugin.json version: $(node -p 'require("./.claude-plugin/plugin.json").version')"
echo "      commit addresses: $(git log "$BASE..HEAD" --format='%ae %ce' | tr ' ' '\n' | sort -u | tr '\n' ' ')"
if [ "$failed" = 0 ]; then echo "quick-check: clean ($n checks, $((SECONDS - START)) s)"; exit 0; fi
echo "quick-check: $failed of $n checks FAILED ($((SECONDS - START)) s)"; exit 1
