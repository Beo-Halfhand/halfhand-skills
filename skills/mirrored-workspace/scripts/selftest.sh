#!/usr/bin/env bash
# selftest.sh: checks the masker, the logger (rotation, pruning, file modes), fail-closed behaviour,
# the tmux hooks and snapshots on a private tmux server, and the installer in a fake home folder.
#
#   bash selftest.sh        expect: "selftest: N ok, 0 failed"
#
# Never touches your own tmux server, ~/.tmux.conf or scheduler. tmux tests are skipped if tmux is
# missing. Every fake secret is built at run time, so this file holds nothing a scanner should flag.
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
sock="mw-selftest-$$"
cleanup() { tmux -L "$sock" kill-server 2>/dev/null; rm -rf "$tmp"; }
trap cleanup EXIT
export MW_HOME="$tmp/mwhome" XDG_CONFIG_HOME="$tmp/config" MW_TMUX_SOCKET="$sock"
unset MW_MASK_EXTRA MW_MASK_GENERIC MW_LOG_MAX_MB MW_SNAP_SKIP
mw="$here/mw"
# Log names carry the day, and this test looks for them by day. In its own time zone it is about noon, so no midnight passes while it runs
export TZ="NOON$((10#$(date -u +%H) - 12))"
ok=0 bad=0 skip=0
pass() { ok=$((ok + 1)); echo "ok    $1"; }
flop() { bad=$((bad + 1)); echo "FAIL  $1"; }
skp() { skip=$((skip + 1)); echo "skip  $1"; }
rep() { local s="" i; for ((i = 0; i < $2; i++)); do s+="$1"; done; printf '%s' "$s"; }
mask() { "$mw" mask; }
fmode() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }

# Fakes, built here (never real)
PID="$(printf 'pre%s' prod)$(rep 'Zq7' 10)Ab"           # network-prefixed project id
GH="$(printf 'gh%s_' p)$(rep 'Zx9' 12)"                 # code host token
HEX="$(rep 'a1b2c3d4' 8)"                                # 64 hex
GEN="$(rep 'Kp4m' 7)"                                    # 28 chars, upper+lower+digit, no known prefix
NM="$(printf 'API_%s' KEY)"                              # a secret-looking variable name
values=("$PID" "$GH" "$HEX" "$GEN" "hunter22x9")
leaks() { local f="$1" v; for v in "${values[@]}"; do grep -qF -- "$v" "$f" && return 0; done; return 1; }

# expect_mask <label> <input> <expected output>
expect_mask() { local got; got="$(printf '%b\n' "$2" | mask)"; [ "$got" = "$3" ] && pass "$1" || { flop "$1"; echo "      want: $3"; echo "      got:  $(printf '%s' "$got" | sed -E 's/[A-Za-z0-9]{12,}/<long>/g')"; }; }

echo "--- masker"
expect_mask "disconnect message: key in a URL" "ws closed: wss://api.example.com/v0?project_id=$PID (retry 3)" "ws closed: wss://api.example.com/v0?project_id=<masked> (retry 3)"
expect_mask "header form: \"project_id\": \"...\"" "{\"project_id\": \"$PID\", \"ok\": false}" "{\"project_id\": \"<masked>\", \"ok\": false}"
expect_mask "bare network-prefixed id in an error" "Error: invalid project token $PID" "Error: invalid project token <masked>"
expect_mask "id split by colour codes" "id=\033[1mpre\033[0mprod$(rep 'Zq7' 10)Ab" "id=<masked>"
expect_mask "carriage-return redraw" "connecting...\rfailed ?key=$PID" "connecting...
failed ?key=<masked>"
expect_mask "bearer header" "Authorization: Bearer $GH" "Authorization: <masked>"
expect_mask "token by prefix alone" "pushed with $GH ok" "pushed with <masked> ok"
expect_mask "NAME=value from an env file" "$NM=$GEN" "$NM=<masked>"
expect_mask "64-hex private key" "key 0x$HEX loaded" "key <masked> loaded"
pw="hunter22x9"; expect_mask "password in a URL" "https://deploy:${pw}@git.example.com/repo" "https://deploy:<masked>@git.example.com/repo"
expect_mask "unknown key-shaped token (catch-all)" "using $GEN for this run" "using <masked> for this run"
B64="$(rep 'Ab3+Cd4/' 5)Ef5=";                            # standard base64 with + / and padding (0.12.1)
values+=("$B64"); expect_mask "a standard base64 key right after = (not a secret-sounding name)" "FOO=$B64" "FOO=<masked>"
got="$(printf 'using %s\n' "$GEN" | MW_MASK_GENERIC=0 "$mw" mask)"; [ "$got" = "using $GEN" ] && pass "MW_MASK_GENERIC=0 turns the catch-all off" || flop "MW_MASK_GENERIC=0"
got="$(printf -- '-----BEGIN OPENSSH %s KEY-----\nAAAAB3Nza\nmore\n-----END OPENSSH %s KEY-----\nafter\n' PRIVATE PRIVATE | mask)"
[ "$(printf '%s' "$got" | grep -c '<masked> (private key)')" = 4 ] && printf '%s' "$got" | tail -1 | grep -qx after && pass "private key block masked line by line, text after it kept" || flop "private key block"
for line in "commit 3f2a9c1e5b7d4f6a8c0e2b4d6f8a0c2e4b6d8f0a done" "pip install requests==2.31.0" "Password: " "GET https://example.com/a/b?page=2&sort=asc 200" "13:05:55 build step 41 done" "~/projects/app/src/index.ts:42:7"; do
  got="$(printf '%s\n' "$line" | mask)"; [ "$got" = "$line" ] || { flop "ordinary line changed: $line"; continue; }
done; pass "ordinary lines unchanged (git sha, package, prompt, plain URL, time, path)"
printf 'my-desk-box\nbuild-\\d+\\.corp\n' >"$tmp/extra"
got="$(printf 'ssh my-desk-box and build-7.corp\n' | MW_MASK_EXTRA="$tmp/extra" "$mw" mask)"; [ "$got" = "ssh <masked> and <masked>" ] && pass "your own terms (MW_MASK_EXTRA)" || flop "MW_MASK_EXTRA: $got"
printf '(unclosed\n' >"$tmp/badextra"
printf 'x\n' | MW_MASK_EXTRA="$tmp/badextra" "$mw" mask >/dev/null 2>&1 && flop "bad regex in MW_MASK_EXTRA accepted" || pass "a bad MW_MASK_EXTRA regex stops the masker"

echo "--- logger"
printf 'one ?token=''%s\n\033[31mtwo\033[0m\n\n' "$PID" | "$mw" log tabA
f="$MW_HOME/logs/tabA-$(date +%Y%m%d).log"
[ -f "$f" ] && pass "log file is logs/<tab>-YYYYMMDD.log" || flop "no log file"
[ "$(cat "$f" 2>/dev/null)" = "one ?token=<masked>
two" ] && pass "log is masked, escape codes and blank lines dropped" || flop "log content"
[ "$(fmode "$f")" = 600 ] && [ "$(fmode "$MW_HOME/logs")" = 700 ] && pass "log 600, folder 700" || flop "modes: file $(fmode "$f"), folder $(fmode "$MW_HOME/logs")"
printf 'x\n' | "$mw" log 'we/ird name' && [ -f "$MW_HOME/logs/we_ird_name-$(date +%Y%m%d).log" ] && pass "odd tab names can't escape the logs folder" || flop "tab name sanitising"
yes "$(rep 'line of build output ' 4)" | head -n 3000 | MW_LOG_MAX_MB=0.05 "$mw" log big
parts="$(ls "$MW_HOME/logs" | grep -c "^big-$(date +%Y%m%d)")"
[ "$parts" -ge 2 ] && pass "rotation: a day past MW_LOG_MAX_MB rolls into $parts parts" || flop "rotation (parts: $parts)"
old="$MW_HOME/logs/old-20200101.log"; : >"$old"; touch -t 202001010000 "$old"
"$mw" prune >/dev/null; [ ! -e "$old" ] && [ -f "$f" ] && pass "prune: old logs deleted, today's kept" || flop "prune"
cp "$f" "$tmp/leaky.log"; printf 'later: GET /v0?project_id=%s\n' "$PID" >>"$tmp/leaky.log"
out="$("$mw" scrub "$tmp/leaky.log")"
! leaks "$tmp/leaky.log" && printf '%s' "$out" | grep -q '1 line(s) masked' && ! printf '%s' "$out" | grep -qF "$PID" && pass "scrub masks an old log in place and prints a count, not the value" || flop "scrub: $out"

echo "--- fail closed"
mkdir -p "$tmp/lonely" && cp "$mw" "$tmp/lonely/mw"
printf 'x ?token=%s\n' "$PID" | MW_HOME="$tmp/lonely-home" "$tmp/lonely/mw" log t1 2>/dev/null
[ -z "$(find "$tmp/lonely-home" -type f 2>/dev/null)" ] && pass "masker missing: logger writes nothing" || flop "masker missing: something was written"

if command -v tmux >/dev/null; then
  echo "--- tmux (private server, no config)"
  t() { tmux -L "$sock" "$@"; }
  t -f /dev/null start-server \; set -g exit-empty off
  sed -e "s|@MW@|$mw|g" "$here/../templates/tmux.conf" >"$tmp/hooks.conf"
  t source-file "$tmp/hooks.conf" && pass "rendered tmux.conf loads" || flop "tmux.conf did not load"
  t new-session -d -s hooked "printf 'hello from hooked ?key=%s\n' '$PID'; sleep 30"
  sleep 1.5
  [ "$(t display -p -t '=hooked:' '#{pane_pipe}')" = 1 ] && pass "hook: a new session is logged" || flop "hook did not pipe"
  t split-window -d -t '=hooked:' "sleep 30"; sleep 0.5
  [ "$(t list-panes -t '=hooked:' -F '#{pane_pipe}' | sort -u | tr -d '\n')" = 1 ] && pass "hook: a split pane is logged too" || flop "split not piped"
  MW_DETACHED=1 MW_NEW_CMD="printf 'chat up ?project_id=%s\n' '$PID'; sleep 30" "$mw" new chat; sleep 1.5
  [ "$(t display -p -t '=chat:' '#{pane_pipe}')" = 1 ] && pass "mw new: tab created with logging on" || flop "mw new"
  "$mw" new 'bad name' >/dev/null 2>&1 && flop "mw new accepted a bad tab name" || pass "mw new refuses a bad tab name"
  out="$(MW_NEW_CMD="sleep 30" "$mw" new solo </dev/null 2>&1)"; sleep 1
  [ "$(t display -p -t '=solo:' '#{pane_pipe}' 2>/dev/null)" = 1 ] && printf '%s' "$out" | grep -q 'detached' && pass "mw new with no terminal (an agent, a script) creates the tab detached, logging on" || flop "mw new without a terminal: $out"
  out="$("$mw" new solo </dev/null 2>&1)"; printf '%s' "$out" | grep -q 'already running' && pass "mw new with no terminal on an existing tab says so instead of failing" || flop "mw new existing, no terminal: $out"
  t kill-session -t '=solo'
  "$mw" pipe-all >/dev/null; "$mw" pipe-all >/dev/null
  [ "$(t list-panes -a -F '#{pane_pipe}' | sort -u | tr -d '\n')" = 1 ] && pass "pipe-all twice never toggles logging off" || flop "pipe-all toggled a pipe"
  MW_SNAP_SKIP="chat" "$mw" snap
  s="$MW_HOME/snapshots/hooked-w0p0.txt"
  [ -f "$s" ] && head -1 "$s" | grep -q '^# hooked-w0p0 · captured .* · masked$' && pass "snapshot written with a header line" || flop "snapshot"
  grep -q 'hello from hooked ?key=<masked>' "$s" 2>/dev/null && pass "snapshot is masked" || flop "snapshot not masked"
  [ ! -e "$MW_HOME/snapshots/chat-w0p0.txt" ] && pass "MW_SNAP_SKIP leaves a tab out" || flop "MW_SNAP_SKIP"
  grep -q '| hooked | w0p0 |' "$MW_HOME/snapshots/INDEX.md" && pass "INDEX.md lists the panes" || flop "INDEX.md"
  [ "$(fmode "$s")" = 600 ] && pass "snapshot is 600" || flop "snapshot mode $(fmode "$s")"
  before="$(sed -n 1p "$s")"; sleep 1.1; "$mw" snap; [ "$(sed -n 1p "$s")" != "$before" ] && pass "next round replaces the snapshot" || flop "snapshot not refreshed"
  env -i HOME="$tmp" PATH="/usr/bin:/bin" MW_HOME="$tmp/launchd-home" MW_TMUX="$(command -v tmux)" MW_TMUX_SOCKET="$sock" XDG_CONFIG_HOME="$tmp/none" "$mw" snap
  [ -f "$tmp/launchd-home/snapshots/hooked-w0p0.txt" ] && pass "snap works with a scheduler's bare environment" || flop "snap under env -i"
  MW_HOME="$tmp/lonely-home2" MW_TMUX_SOCKET="$sock" "$tmp/lonely/mw" snap 2>/dev/null
  [ -z "$(find "$tmp/lonely-home2" -type f 2>/dev/null)" ] && pass "masker missing: no snapshot written" || flop "masker missing: snapshot written"
  printf '(bad\n' >"$tmp/bad2"; MW_HOME="$tmp/badre-home" MW_MASK_EXTRA="$tmp/bad2" "$mw" snap 2>/dev/null
  [ -z "$(find "$tmp/badre-home/snapshots" -name '*.txt' 2>/dev/null)" ] && pass "masker fails to start: no snapshot written" || flop "bad masker still wrote snapshots"
  # A full-screen program moves the cursor and never ends a line: its rows reach the log from the snapshot, masked, each once
  SK1="Zt4$(rep 'Kd7' 4)" SK2="mQ9$(rep 'xR2v' 5)"   # one 38-character value that the program itself draws on two rows
  cat >"$tmp/full.sh" <<'FULL'
printf '\033[?1049h\033[2J\033[1;1Hfirst page of the program\033[2;1Hopened ?key=''%s\033[3;1Hrow that stays' "$1"
while [ ! -e "$2" ]; do sleep 0.2; done
printf '\033[1;1H\033[2Ksecond page of the program'
printf '\033[5;1Hwords above\033[7;1H│ token %s │\033[8;1H│ %s end │\033[10;1Hwords below' "$3" "$4"
printf '\033[12;1Hocean table garden silver planet\033[13;1Hwindow copper forest simple\033[14;1Hmarket bridge candle'
sleep 30
FULL
  t new-session -d -s fullscreen "sh '$tmp/full.sh' '$PID' '$tmp/turn' '$SK1' '$SK2'"; sleep 1.5
  fl="$MW_HOME/logs/fullscreen-$(date +%Y%m%d).log"
  [ "$(t display -p -t '=fullscreen:' '#{alternate_on}')" = 1 ] && [ ! -s "$fl" ] && pass "full screen: the program's own output alone puts nothing in the log" || flop "full screen: the test program is not the case it should be"
  "$mw" snap; "$mw" snap
  grep -q 'first page of the program' "$fl" 2>/dev/null && grep -q '^--- on screen .* full screen)$' "$fl" && pass "full screen: the rows are in the log while the program runs" || flop "full screen: no rows in the log"
  grep -q 'opened ?key=<masked>' "$fl" 2>/dev/null && pass "full screen: the rows are masked" || flop "full screen: rows not masked"
  : >"$tmp/turn"; sleep 1; "$mw" snap
  [ "$(grep -c 'row that stays' "$fl" 2>/dev/null)" = 1 ] && [ "$(grep -c 'first page' "$fl")" = 1 ] && [ "$(grep -c 'second page' "$fl")" = 1 ] && pass "full screen: a later round adds only the rows that are new" || flop "full screen: rows repeated or missing"
  ! grep -qF -e "$SK1" -e "$SK2" "$fl" && pass "full screen: a secret the program drew on two rows is left out, both halves" || flop "full screen: half a secret is in the log"
  ! grep -qE 'ocean table|window copper|market bridge' "$fl" && pass "full screen: twelve words on three rows are left out" || flop "full screen: part of a word list is in the log"
  grep -q 'words above' "$fl" && pass "full screen: other rows of that screen are still logged" || flop "full screen: too much was left out"
  cp "$fl" "$tmp/full.before"; rm -f "$MW_HOME"/snapshots/fullscreen-*; MW_LOG_SCREEN=0 "$mw" snap
  cmp -s "$fl" "$tmp/full.before" && [ -f "$MW_HOME/snapshots/fullscreen-w0p0.txt" ] && pass "MW_LOG_SCREEN=0: the snapshot is taken, the log gets no rows" || flop "MW_LOG_SCREEN=0"
  rm -f "$MW_HOME"/snapshots/fullscreen-*; MW_SNAP_SKIP=fullscreen "$mw" snap
  cmp -s "$fl" "$tmp/full.before" && [ ! -e "$MW_HOME/snapshots/fullscreen-w0p0.txt" ] && pass "MW_SNAP_SKIP: no rows of that tab reach the log" || flop "MW_SNAP_SKIP: a skipped tab was logged"
  MW_TMUX_SOCKET="$sock" "$tmp/lonely/mw" snap 2>/dev/null
  cmp -s "$fl" "$tmp/full.before" && pass "full screen, masker missing: no rows reach the log" || flop "full screen, masker missing: rows were logged"
  # every way to cut one 40-character value in two or three rows: no piece of it comes out
  rows() { ( mask() { "$mw" mask; }; SNAPDIR="$tmp"; eval "$(sed -n '/^screen_rows() {/,/^}/p' "$mw")"; screen_rows ); }
  V="$(rep 'Ab9Cd' 8)" left=""; for n in 8 12 15 16 17 20 23 25 28 32; do
    { printf 'words above\n\n| token %s |\n| %s |\n\nwords below\n' "${V:0:n}" "${V:n}"; } | "$mw" mask | rows | grep -q 'Ab9' && left="$left $n"; done
  printf 'words above\n\ntoken %s\n%s\n%s\n\nwords below\n' "${V:0:22}" "${V:22:9}" "${V:31}" | "$mw" mask | rows >"$tmp/cut.out"
  [ -z "$left" ] && ! grep -q 'Ab9\|b9C' "$tmp/cut.out" && grep -q 'words above' "$tmp/cut.out" && pass "full screen: wherever a secret is cut, no piece reaches the log" || flop "full screen: pieces left, cut at:$left"
  W1='ocean table garden silver planet window' W2='copper forest simple market bridge candle' left=""
  for l in 'seed: ' 'mnemonic: ' 'MNEMONIC=' 'Seed phrase: '; do printf 'words above\n\n%s%s\n%s\n\nwords below\n' "$l" "$W1" "$W2" | "$mw" mask | rows | grep -qE 'garden|market' && left="$left $l"; done
  [ -z "$left" ] && pass "full screen: the words after a seed or mnemonic label never reach the log" || flop "full screen: words left after:$left"
  t kill-session -t '=fullscreen'
  # A typed line longer than the pane: the shell echoes "<last column> \r<rest>", so the key crosses the wrap (0.12.1)
  WK="Wq3$(rep 'Ab9Cd' 5)Xy7"                          # 31 characters; "$ echo wrapped-line-test " puts it at column 25 of 40, so it splits 15/16
  values+=("$WK")
  for sh in bash zsh; do
    command -v "$sh" >/dev/null || { skp "wrapped typed line in $sh ($sh not installed)"; continue; }
    if [ "$sh" = zsh ]; then shcmd="env -i HOME=$tmp TERM=xterm-256color PS1='$ ' zsh -f"; else shcmd="env -i HOME=$tmp TERM=xterm-256color PS1='$ ' bash --norc --noprofile"; fi
    t new-session -d -s "narrow$sh" -x 40 -y 10 "$shcmd"; sleep 1.5
    w="$(t display -p -t "=narrow$sh:" '#{pane_width}')"
    t send-keys -t "=narrow$sh:" -l "echo wrapped-line-test $WK done"; sleep 0.7
    split=1; t capture-pane -p -t "=narrow$sh:" | grep -qF -- "$WK" && split=""   # on screen, no row holds the whole key
    t send-keys -t "=narrow$sh:" Enter; sleep 1.5
    t kill-session -t "=narrow$sh"; sleep 0.5
    wl="$MW_HOME/logs/narrow$sh-$(date +%Y%m%d).log"
    hit=""; for ((i = 0; i + 8 <= ${#WK}; i++)); do grep -qF -- "${WK:i:8}" "$wl" 2>/dev/null && { hit=1; break; }; done
    # the key must really cross the edge (40 columns, split over two rows), else the test proves nothing
    [ "$w" = 40 ] && [ -n "$split" ] && [ -f "$wl" ] && [ -z "$hit" ] && grep -q 'echo wrapped-line-test <masked>' "$wl" && pass "wrapped typed line ($sh, 40-column pane): no part of the key in the log" || flop "wrapped typed line ($sh): $( [ -f "$wl" ] && echo 'part of the key reached the log' || echo 'no log')"
  done
  sleep 1
  for f in "$MW_HOME"/logs/*.log "$MW_HOME"/snapshots/* "$tmp"/launchd-home/snapshots/*; do leaks "$f" && { flop "a fake value reached $f"; break; }; done && pass "no fake value anywhere on disk"
  t kill-server
else
  skp "tmux tests (tmux not installed)"
fi

echo "--- doctor"
sync="$tmp/$(printf 'Drop%s' box)/ws"; mkdir -p "$sync" && chmod 700 "$sync"
out="$(MW_HOME="$sync" "$mw" doctor 2>/dev/null)"; printf '%s\n' "$out" | grep -q 'inside a synced folder' && pass "doctor warns when MW_HOME is in a synced folder" || flop "doctor synced-folder warning"
mkdir -p "$tmp/plain-ws" && chmod 700 "$tmp/plain-ws"
out="$(MW_HOME="$tmp/plain-ws" "$mw" doctor 2>/dev/null)"; printf '%s\n' "$out" | grep -q 'not in a known synced folder' && pass "doctor: a plain folder is not flagged" || flop "doctor flagged a plain folder"

echo "--- installer (fake home)"
H="$tmp/home"; mkdir -p "$H"
run_install() { HOME="$H" XDG_CONFIG_HOME="$H/.config" MW_BIN_DIR="$H/bin" MW_HOME= bash "$here/install.sh" "$@"; }
out="$(run_install --dry-run --snapper launchd 2>&1)"
[ -z "$(find "$H" -mindepth 1 2>/dev/null)" ] && pass "--dry-run changes nothing" || flop "--dry-run wrote files"
plist="$(printf '%s\n' "$out" | awk '/^----- would write .*\.plist/{on=1;next} /^-----$/{on=0} on')"
printf '%s\n' "$plist" >"$tmp/snap.plist"
grep -q '@' "$tmp/snap.plist" && flop "plist has unfilled values" || pass "plist fully filled"
if command -v plutil >/dev/null; then plutil -lint "$tmp/snap.plist" >/dev/null && pass "plist lints (plutil)" || flop "plist lint"
elif command -v xmllint >/dev/null; then xmllint --noout "$tmp/snap.plist" && pass "plist is well-formed XML" || flop "plist XML"
else skp "plist lint (no plutil or xmllint)"; fi
out="$(run_install --dry-run --snapper systemd 2>&1)"
for u in service timer; do
  printf '%s\n' "$out" | awk -v u="$u" '$0 ~ "^----- would write .*snap\\." u {on=1;next} /^-----$/{on=0} on' >"$tmp/mw.$u"
  [ -s "$tmp/mw.$u" ] && ! grep -q '@[A-Z_]*@' "$tmp/mw.$u" && pass "systemd $u rendered" || flop "systemd $u"
done
if command -v systemd-analyze >/dev/null; then
  cp "$tmp/mw.service" "$tmp/mirrored-workspace-snap.service"; cp "$tmp/mw.timer" "$tmp/mirrored-workspace-snap.timer"
  if systemd-analyze verify --user "$tmp/mirrored-workspace-snap.timer" >/dev/null 2>&1; then pass "systemd-analyze verify"
  # no user manager (a container, a CI runner): system mode still checks every line of both units
  elif systemd-analyze verify "$tmp/mirrored-workspace-snap.timer" >"$tmp/sdv.out" 2>&1; then pass "systemd-analyze verify (system mode; no user manager here)"
  else flop "systemd-analyze verify: $(head -1 "$tmp/sdv.out")"; fi
fi
H2="$tmp/home2"; mkdir -p "$H2" "$tmp/stub"; printf '#!/bin/sh\nexit 1\n' >"$tmp/stub/systemctl"; chmod 755 "$tmp/stub/systemctl"
HOME="$H2" XDG_CONFIG_HOME="$H2/.config" MW_BIN_DIR="$H2/bin" MW_HOME= PATH="$tmp/stub:$PATH" bash "$here/install.sh" --snapper systemd >"$tmp/nosd.out" 2>&1; rc=$?
[ "$rc" = 1 ] && [ -z "$(find "$H2" -mindepth 1 2>/dev/null)" ] && grep -q 'snapper loop' "$tmp/nosd.out" && pass "install: no systemd user manager -> stops before writing anything, says to use --snapper loop" || flop "install without systemd (rc=$rc)"
run_install --snapper none >/dev/null 2>&1
grep -q '^: "\${MW_SNAPPER:=none}"' "$H/.config/mirrored-workspace/config" && pass "install: the config records which snapper it set up" || flop "install: MW_SNAPPER not recorded"
out="$(HOME="$H" XDG_CONFIG_HOME="$H/.config" MW_HOME="$tmp/plain-ws" "$H/bin/mw" doctor 2>/dev/null)"; printf '%s\n' "$out" | grep -q 'snapper: none' && pass "doctor: shows the snapper" || flop "doctor snapper line"
[ -x "$H/bin/mw" ] && [ -f "$H/bin/safe-logs/mask-pipe.mjs" ] && pass "install: mw and its masker installed together" || flop "install: binaries"
[ "$(grep -c 'mirrored-workspace >>>' "$H/.tmux.conf" 2>/dev/null)" = 1 ] && pass "install: one source-file block in ~/.tmux.conf" || flop "install: tmux.conf block"
[ "$(fmode "$H/mirrored-workspace")" = 700 ] && pass "install: MW_HOME is 700" || flop "install: MW_HOME mode"
run_install --snapper none >/dev/null 2>&1
[ "$(grep -c 'mirrored-workspace >>>' "$H/.tmux.conf")" = 1 ] && pass "install twice: still one block" || flop "install twice duplicated the block"
echo "keep me" >"$H/mirrored-workspace/logs/x.log"
run_install --uninstall >/dev/null 2>&1     # no --snapper: it reads the one recorded in the config
! grep -q 'mirrored-workspace' "$H/.tmux.conf" && [ ! -e "$H/bin/mw" ] && [ -f "$H/mirrored-workspace/logs/x.log" ] && pass "uninstall: block and binaries gone, logs kept" || flop "uninstall"
H3="$tmp/home3"; mkdir -p "$H3"; run3() { HOME="$H3" XDG_CONFIG_HOME="$H3/.config" MW_BIN_DIR="$H3/bin" MW_HOME= bash "$here/install.sh" "$@"; }
run3 --snapper none --home "$tmp/custom-home" >/dev/null 2>&1
out="$(run3 --uninstall 2>&1)"   # no --home: it must use the MW_HOME the install recorded (0.12.1)
printf '%s\n' "$out" | grep -qF "and $tmp/custom-home (your logs" && ! printf '%s\n' "$out" | grep -qF "$H3/mirrored-workspace" && pass "uninstall without --home names the MW_HOME the install recorded" || flop "uninstall named the wrong folder: $(printf '%s' "$out" | grep Kept)"
grep -rqF "$H" "$here/../templates" && flop "a test path leaked into templates" || true

echo "selftest: $ok ok, $bad failed, $skip skipped"
[ "$bad" -eq 0 ]
