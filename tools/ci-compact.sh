#!/usr/bin/env bash
# tools/ci-compact.sh: put the compact tool and one Compact compiler into a folder, for CI.
# Both files come from the midnightntwrk/compact releases on GitHub, at fixed versions, and each is checked against a
# sha256 written here before anything from it is unpacked or run. Linux only (x86_64 and arm64).
#
#   bash tools/ci-compact.sh <folder>
#   export PATH="<folder>/bin:$PATH" COMPACT_DIRECTORY="<folder>/toolchain"
#   compact compile +0.37.0 --skip-zk <source> <out>
#
# To move to a new version: change the numbers and the four sums together. A sum is the file's sha256 in base64, the form npm
# lockfiles use:  openssl dgst -sha256 -binary <file> | openssl base64 -A
# GitHub shows the same digests in hex (gh release view <tag> -R midnightntwrk/compact --json assets).
#
# A download that fails (CI run 46661896389: GitHub answered HTTP 618) is tried again: 3 tries, 5 s then 15 s apart
# (CI_COMPACT_TRIES, CI_COMPACT_WAIT to change them; tools/ci-compact.test.sh sets them). A partial file is removed
# between tries. A file that downloads but has the wrong sha256 is never retried: that stops at once.
# CI_COMPACT_CACHE=<folder> keeps the two downloaded files there (CI saves the folder with actions/cache, keyed on this
# file). A file found there is used only when its sha256 is the one written below, checked again on every run; one that
# differs is ignored, downloaded again and replaced (tools/ci-compact-cache.test.sh).
set -euo pipefail

TRIES="${CI_COMPACT_TRIES:-3}"; WAIT="${CI_COMPACT_WAIT:-5}"
case "$TRIES" in [1-5]) ;; *) echo "ci-compact.sh: CI_COMPACT_TRIES must be 1 to 5" >&2; exit 1 ;; esac
case "$WAIT" in ''|*[!0-9]*) echo "ci-compact.sh: CI_COMPACT_WAIT must be whole seconds" >&2; exit 1 ;; esac
[ "$WAIT" -le 60 ] || { echo "ci-compact.sh: CI_COMPACT_WAIT must be 60 or less" >&2; exit 1; }
# sum <file>: its sha256, in base64
sum() { openssl dgst -sha256 -binary "$1" | openssl base64 -A; }
# same <file> <sum>: stop unless the file's sha256 is the one written above
same() {
  local got; got="$(sum "$1")"
  [ "$got" = "$2" ] || { echo "ci-compact.sh: $(basename "$1") is not the file this script was written for (sha256 differs)" >&2; exit 1; }
}
# get <url> <file> <sum>: from $CI_COMPACT_CACHE when the file there has that sha256; else download with up to $TRIES
# tries, waiting $WAIT, then 3x$WAIT, ... seconds between them; then same, and keep a copy in $CI_COMPACT_CACHE
get() {
  local i=1 wait="$WAIT" kept=""
  if [ -n "${CI_COMPACT_CACHE:-}" ]; then
    kept="$CI_COMPACT_CACHE/$(basename "$1")"
    if [ -f "$kept" ] && [ "$(sum "$kept")" = "$3" ]; then
      cp "$kept" "$2"; same "$2" "$3"; echo "ci-compact.sh: $(basename "$1") from the cache (sha256 checked)" >&2; return 0
    fi
  fi
  while :; do
    rm -f "$2"
    if curl -sSfL --connect-timeout 20 --max-time 600 -o "$2" "$1"; then break; fi
    if [ "$i" -ge "$TRIES" ]; then echo "ci-compact.sh: $(basename "$2"): download failed $i times, giving up" >&2; rm -f "$2"; exit 1; fi
    echo "ci-compact.sh: $(basename "$2"): download try $i of $TRIES failed; trying again in ${wait}s" >&2
    sleep "$wait"; i=$((i + 1)); wait=$((wait * 3))
  done
  same "$2" "$3"
  if [ -n "$kept" ]; then { mkdir -p "$CI_COMPACT_CACHE" && cp "$2" "$kept.tmp" && mv "$kept.tmp" "$kept"; } || echo "ci-compact.sh: could not keep a copy in $CI_COMPACT_CACHE (the run goes on)" >&2; fi
}
# tools/ci-compact.test.sh sources this file for the two functions above and stops here.
[ "${CI_COMPACT_FUNCTIONS_ONLY:-}" = 1 ] && return 0

TOOL=0.5.3
COMPILER=0.37.0
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)
    TARGET=x86_64-unknown-linux-musl
    TOOL_SUM=36rszv4NdwlSkyCBcbzvxIUpuNCU2to2cLDgaEky1gU=
    COMPILER_SUM=iDFm1Pmv9OyiIXNygzXWaX3F/wDKRHiSkFtX2QM5Hyc= ;;
  Linux-aarch64 | Linux-arm64)
    TARGET=aarch64-unknown-linux-musl
    TOOL_SUM=j1pUoVcn6zyT/PBWftGklHhoLCPg3VmiFfpqPa38QdM=
    COMPILER_SUM=K78lsCJWghiTx6AnrkrySrbkiUPEusmzBgsLTf+hY9I= ;;
  *) echo "ci-compact.sh: no pinned files for $(uname -s) $(uname -m)" >&2; exit 1 ;;
esac

DIR="${1:?usage: bash tools/ci-compact.sh <folder>}"
BASE=https://github.com/midnightntwrk/compact/releases/download
mkdir -p "$DIR/dl" "$DIR/bin" "$DIR/toolchain/versions/$COMPILER/$TARGET"

get "$BASE/compact-v$TOOL/compact-$TARGET.tar.xz" "$DIR/dl/compact.tar.xz" "$TOOL_SUM"
tar -xJf "$DIR/dl/compact.tar.xz" -C "$DIR/dl"
install -m 755 "$(find "$DIR/dl" -type f -name compact | head -1)" "$DIR/bin/compact"

get "$BASE/compactc-v$COMPILER/compactc_v${COMPILER}_$TARGET.zip" "$DIR/dl/compactc.zip" "$COMPILER_SUM"
unzip -q -o "$DIR/dl/compactc.zip" -d "$DIR/toolchain/versions/$COMPILER/$TARGET"
rm -rf "$DIR/dl"

# The tool must find the compiler where it was put, without fetching anything.
COMPACT_DIRECTORY="$DIR/toolchain" "$DIR/bin/compact" list --installed | grep -q "$COMPILER" \
  || { echo "ci-compact.sh: the compact tool does not see compiler $COMPILER in $DIR/toolchain" >&2; exit 1; }
echo "compact $TOOL and compiler $COMPILER ($TARGET) are in $DIR, both checked against their sha256"
