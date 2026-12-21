#!/usr/bin/env bash
# tools/ci-compact-cache.test.sh: CI_COMPACT_CACHE in tools/ci-compact.sh, against a stub curl (no network). A cached file is
# used only when its sha256 is the expected one; anything else is downloaded again, checked, and replaces it.
#   bash tools/ci-compact-cache.test.sh        exit 0 when every case behaves
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
cat > "$T/bin/curl" <<'STUB'
#!/usr/bin/env bash
n=$(( $(cat "$STUB_COUNT" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$STUB_COUNT"
out=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && { out="$2"; shift; }; shift; done
printf 'payload' > "$out"
STUB
chmod +x "$T/bin/curl"
GOOD="$(printf 'payload' | openssl dgst -sha256 -binary | openssl base64 -A)"
C="$T/cache"; K="$C/f.zip"
bad=0
# try <name> <sum> <want exit> <want curl calls> <want file in cache: payload | none | <text>>
try() {
  rm -f "$T/count" "$T/out"
  ( export PATH="$T/bin:$PATH" STUB_COUNT="$T/count" CI_COMPACT_WAIT=0 CI_COMPACT_FUNCTIONS_ONLY=1 CI_COMPACT_CACHE="$C"
    . "$HERE/ci-compact.sh"; get "https://example.invalid/f.zip" "$T/out" "$2" ) 2>"$T/err"
  local code=$? calls kept; calls="$(cat "$T/count" 2>/dev/null || echo 0)"; kept="$(cat "$K" 2>/dev/null || echo none)"
  if [ "$code" = "$3" ] && [ "$calls" = "$4" ] && [ "$kept" = "$5" ]; then echo "ok   $1"
  else echo "FAIL $1 (exit $code, wanted $3; curl called $calls times, wanted $4; cache holds '$kept', wanted '$5')"; sed 's/^/     /' "$T/err"; bad=$((bad + 1)); fi
}
try "empty cache: downloads once, keeps a checked copy"            "$GOOD" 0 1 payload
try "file in the cache with the right sha256: no download"         "$GOOD" 0 0 payload
if grep -q 'from the cache (sha256 checked)' "$T/err" && [ "$(cat "$T/out")" = payload ]; then echo "ok   ... it says so, and the file it gives is the cached one"; else echo "FAIL the cached file was not given, or not said"; bad=$((bad + 1)); fi
printf 'tampered' > "$K"
try "a cached file with another sha256: ignored, downloaded again, replaced" "$GOOD" 0 1 payload
try "a new version (another expected sum): the cached file isn't used; a download that doesn't match stops, and isn't kept" "nope" 1 1 payload
rm -rf "$C"; mkdir -p "$C"; chmod 500 "$C"
try "a cache folder it can't write: the run goes on, with the checked download"  "$GOOD" 0 1 none
chmod 700 "$C"
[ "$bad" = 0 ] && echo "ci-compact cache: all cases behave" || { echo "ci-compact cache: $bad case(s) failed"; exit 1; }
