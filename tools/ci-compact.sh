#!/usr/bin/env bash
# tools/ci-compact.sh: put the compact tool and one Compact compiler into a folder, for CI.
# Both files come from the midnightntwrk/compact releases on GitHub, at fixed versions, and each is checked against a
# sha256 written here before anything from it is unpacked or run. Linux only (x86_64 and arm64).
#
#   bash tools/ci-compact.sh <folder>
#   export PATH="<folder>/bin:$PATH" COMPACT_DIRECTORY="<folder>/toolchain"
#   compact compile +0.36.1 --skip-zk <source> <out>
#
# To move to a new version: change the numbers and the four sums together. A sum is the file's sha256 in base64, the form npm
# lockfiles use:  openssl dgst -sha256 -binary <file> | openssl base64 -A
# GitHub shows the same digests in hex (gh release view <tag> -R midnightntwrk/compact --json assets).
set -euo pipefail

TOOL=0.5.3
COMPILER=0.36.1
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)
    TARGET=x86_64-unknown-linux-musl
    TOOL_SUM=36rszv4NdwlSkyCBcbzvxIUpuNCU2to2cLDgaEky1gU=
    COMPILER_SUM=nV/t/smud1oeR9XG94UTCzFMHFxSzRpOufxW0fxh0jo= ;;
  Linux-aarch64 | Linux-arm64)
    TARGET=aarch64-unknown-linux-musl
    TOOL_SUM=j1pUoVcn6zyT/PBWftGklHhoLCPg3VmiFfpqPa38QdM=
    COMPILER_SUM=fwcwTYGNK6tvlgEyd3ISOLu5aQjti/eSc0BNg6ZFyEQ= ;;
  *) echo "ci-compact.sh: no pinned files for $(uname -s) $(uname -m)" >&2; exit 1 ;;
esac

DIR="${1:?usage: bash tools/ci-compact.sh <folder>}"
# same <file> <sum>: stop unless the file's sha256 is the one written above
same() {
  local got; got="$(openssl dgst -sha256 -binary "$1" | openssl base64 -A)"
  [ "$got" = "$2" ] || { echo "ci-compact.sh: $(basename "$1") is not the file this script was written for (sha256 differs)" >&2; exit 1; }
}
BASE=https://github.com/midnightntwrk/compact/releases/download
mkdir -p "$DIR/dl" "$DIR/bin" "$DIR/toolchain/versions/$COMPILER/$TARGET"

curl -sSfL -o "$DIR/dl/compact.tar.xz" "$BASE/compact-v$TOOL/compact-$TARGET.tar.xz"
same "$DIR/dl/compact.tar.xz" "$TOOL_SUM"
tar -xJf "$DIR/dl/compact.tar.xz" -C "$DIR/dl"
install -m 755 "$(find "$DIR/dl" -type f -name compact | head -1)" "$DIR/bin/compact"

curl -sSfL -o "$DIR/dl/compactc.zip" "$BASE/compactc-v$COMPILER/compactc_v${COMPILER}_$TARGET.zip"
same "$DIR/dl/compactc.zip" "$COMPILER_SUM"
unzip -q -o "$DIR/dl/compactc.zip" -d "$DIR/toolchain/versions/$COMPILER/$TARGET"
rm -rf "$DIR/dl"

# The tool must find the compiler where it was put, without fetching anything.
COMPACT_DIRECTORY="$DIR/toolchain" "$DIR/bin/compact" list --installed | grep -q "$COMPILER" \
  || { echo "ci-compact.sh: the compact tool does not see compiler $COMPILER in $DIR/toolchain" >&2; exit 1; }
echo "compact $TOOL and compiler $COMPILER ($TARGET) are in $DIR, both checked against their sha256"
