#!/usr/bin/env bash
# tools/ci-compact.test.sh: the download retry in tools/ci-compact.sh, against a stub curl (no network).
#   bash tools/ci-compact.test.sh        exit 0 when every case behaves
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
# stub curl: fails (exit 22, as curl -f does on an HTTP error) the first $FAILS calls, then writes "payload" to its -o file
cat > "$T/bin/curl" <<'STUB'
#!/usr/bin/env bash
n=$(( $(cat "$STUB_COUNT" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$STUB_COUNT"
out=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && { out="$2"; shift; }; shift; done
if [ "$n" -le "$FAILS" ]; then printf 'partial' > "$out"; echo "curl: (22) The requested URL returned error: 618" >&2; exit 22; fi
printf 'payload' > "$out"
STUB
chmod +x "$T/bin/curl"
GOOD="$(printf 'payload' | openssl dgst -sha256 -binary | openssl base64 -A)"
bad=0
# case <name> <fails> <sum> <want exit> <want calls>
case_() {
  rm -f "$T/count"
  ( export PATH="$T/bin:$PATH" STUB_COUNT="$T/count" FAILS="$2" CI_COMPACT_WAIT=0 CI_COMPACT_FUNCTIONS_ONLY=1
    . "$HERE/ci-compact.sh"; get "https://example.invalid/f" "$T/f" "$3" ) 2>"$T/err"
  local code=$? calls; calls="$(cat "$T/count" 2>/dev/null || echo 0)"
  if [ "$code" = "$4" ] && [ "$calls" = "$5" ]; then echo "ok   $1"; else echo "FAIL $1 (exit $code, wanted $4; curl called $calls times, wanted $5)"; sed 's/^/     /' "$T/err"; bad=$((bad + 1)); fi
}
case_ "first try works"                                0 "$GOOD" 0 1
case_ "two HTTP 618s, third try works"                 2 "$GOOD" 0 3
case_ "three failures: gives up after 3 tries"         3 "$GOOD" 1 3
case_ "wrong sha256: stops at once, never retried"     0 "nope"  1 1
case_ "a retried download is still sha256-checked"     1 "nope"  1 2
case_ "three failures leave no partial file behind"    3 "$GOOD" 1 3
if [ -e "$T/f" ]; then echo "FAIL a partial file was left behind after giving up"; bad=$((bad + 1)); else echo "ok   no partial file after giving up"; fi
# the script's own downloads go through get (a bare curl would skip the retry)
n_get=$(grep -c '^get "\$BASE/' "$HERE/ci-compact.sh"); n_curl=$(grep -v '^ *#' "$HERE/ci-compact.sh" | grep -c 'curl ')
if [ "$n_get" = 2 ] && [ "$n_curl" = 1 ]; then echo "ok   both downloads go through get, the only curl call"; else echo "FAIL downloads: $n_get through get, $n_curl curl lines (wanted 2 and 1)"; bad=$((bad + 1)); fi
# bad settings stop the script instead of looping
for v in "CI_COMPACT_TRIES=x" "CI_COMPACT_TRIES=9" "CI_COMPACT_WAIT=-1"; do
  if ( export "$v" CI_COMPACT_FUNCTIONS_ONLY=1; . "$HERE/ci-compact.sh" ) 2>/dev/null; then echo "FAIL $v was accepted"; bad=$((bad + 1)); else echo "ok   $v is refused"; fi
done
[ "$bad" = 0 ] && echo "ci-compact retry: all cases behave" || { echo "ci-compact retry: $bad case(s) failed"; exit 1; }
