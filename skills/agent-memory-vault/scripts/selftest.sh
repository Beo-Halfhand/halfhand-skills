#!/usr/bin/env bash
# selftest.sh: make a vault in a temporary folder, check it is clean, then plant the
# main problems one at a time and check vault-check.pl catches each one without printing the value.
#
#   bash selftest.sh        expect: "selftest: N ok, 0 failed"
#
# The fake secrets are built here at run time, from repeated filler or from made-up parts, so this file
# itself holds nothing a secret scanner should flag.
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
# The vault names its day log by the local date. In this time zone the date is another one than in UTC, so a mix-up of the two shows, and
# midnight is at least two hours away, so the date stays the same while this runs
if [ "$(date -u +%H)" -lt 10 ]; then export TZ=FAR12; else export TZ=FAR-14; fi
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
ok=0 bad=0
pass() { ok=$((ok + 1)); echo "ok    $1"; }
flop() { bad=$((bad + 1)); echo "FAIL  $1"; }
rep() { [ "$1" = -- ] && shift; local s="" i; for ((i = 0; i < $2; i++)); do s+="$1"; done; printf '%s' "$s"; }

# Fakes (never real, never written to this file literally)
FAKE_PID="$(printf 'pre%s' 'prod')$(rep 'Ab3d' 8)"                 # network-prefixed project id shape
FAKE_GH="$(printf 'gh%s_' 'p')$(rep 'Zx9' 12)"                   # personal-access-token shape
FAKE_HEX="$(rep 'a1b2c3d4' 8)"                                     # 64 hex chars
FAKE_WORDS="$(rep 'apple ' 11)apple"                               # 12 lowercase words
FAKE_PW="$(rep 'Zq7&!' 4)"                                        # a password with other signs in it
FAKE_VAL="$(rep 'Qw7e' 6)"                                         # 24-char mixed value

new() { rm -rf "$tmp/v"; bash "$here/new-vault.sh" "$tmp/v" --agent helper --machine laptop >"$tmp/new.out" 2>&1; }
check() { perl "$here/vault-check.pl" "$tmp/v" >"$tmp/check.out" 2>&1; }
leaked() { grep -qF -e "$FAKE_PID" -e "$FAKE_GH" -e "$FAKE_HEX" -e "$FAKE_VAL" -e "$FAKE_PW" -e "$FAKE_WORDS" \
  -e "$(rep A7B2 4)" -e "$(rep qwertyui 3)" -e 'ub4dor' -e tulip42 -e 'lip9' -e 'Tail99' -e 739105882047 -e "${FAKE_VAL:0:9}" -e abc1-abc1 "$tmp/check.out"; }

# expect_fail <label> <rule text expected in output>
expect_fail() {
  if check; then flop "$1 (vault-check passed)"
  elif ! grep -qF "$2" "$tmp/check.out"; then flop "$1 (no '$2' in output)"; sed 's/^/      /' "$tmp/check.out"
  elif leaked; then flop "$1 (output printed the value)"
  else pass "$1"; fi
}

# 1. setup works and the fresh vault is clean
if new; then pass "new-vault.sh makes a vault"; else flop "new-vault.sh failed"; cat "$tmp/new.out"; fi
for f in ROUTER.md RULES.md CORE.md INBOX.md DECISIONS.md LESSONS.md KEY-INDEX.md HOME.md PASTE-INTO-YOUR-ASSISTANT.md \
         topics/README.md logs/README.md agents/README.md reports/README.md files/README.md files/_unsorted/.gitkeep .gitignore; do
  [ -e "$tmp/v/$f" ] || flop "missing $f"
done
[ -f "$tmp/v/logs/laptop/$(date +%Y-%m-%d).md" ] && pass "today's day log is in logs/<machine>/" || flop "no day log for today"
grep -rqF '{{' "$tmp/v" && flop "placeholders left after setup" || pass "every placeholder filled"
grep -qF "Your name in it is helper" "$tmp/new.out" && pass "prints the filled-in paste block" || flop "paste block not printed"
grep -qF "Your name in it is helper" "$tmp/v/PASTE-INTO-YOUR-ASSISTANT.md" && ! grep -qF '<VAULT PATH>' "$tmp/v/PASTE-INTO-YOUR-ASSISTANT.md" && pass "the vault's own paste file is filled in" || flop "vault paste file still has placeholders"
if check; then pass "fresh vault is clean"; else flop "fresh vault not clean"; cat "$tmp/check.out"; fi
size=$(wc -c <"$tmp/v/ROUTER.md" | tr -d " "); [ "$size" -lt 8192 ] && pass "router under 8 KB ($size bytes)" || flop "router is $size bytes"

[ -s "$tmp/v/PASTE-INTO-YOUR-ASSISTANT.md" ] && [ -s "$tmp/new.out" ] && ! grep -qE '<[A-Z][A-Z ]+>' "$tmp/v/PASTE-INTO-YOUR-ASSISTANT.md" "$tmp/new.out" && pass "no <VALUE> left to fill in, in the vault's copy or on screen" || flop "a <VALUE> was left in the paste block"
[ "$(grep -cF "/v/logs/laptop/<YYYY-MM-DD>.md" "$tmp/new.out")" = 2 ] && [ "$(grep -cF "/v/logs/laptop/<YYYY-MM-DD>.md" "$tmp/v/PASTE-INTO-YOUR-ASSISTANT.md")" = 2 ] && pass "the paste block names the day log's folder, both times, on screen and in the vault" || flop "the paste block has the wrong log folder"

# 2. setup refuses a non-empty folder
mkdir -p "$tmp/full" && echo x >"$tmp/full/note.md"
if bash "$here/new-vault.sh" "$tmp/full" >/dev/null 2>&1; then flop "wrote into a non-empty folder"; else pass "refuses a non-empty folder"; fi
[ "$(cat "$tmp/full/note.md")" = x ] && pass "left the existing note alone" || flop "changed the existing note"
if bash "$here/new-vault.sh" "$tmp/x" --machine "My Laptop" >/dev/null 2>&1; then flop "accepted a machine name with spaces"; else pass "rejects a machine name with spaces"; fi

bash "$here/new-vault.sh" "$tmp/a&b|c d" >"$tmp/amp.out" 2>&1; [ "$(grep -cF "/a&b|c d/ROUTER.md" "$tmp/amp.out")" = 1 ] && grep -qF "/a&b|c d/ROUTER.md" "$tmp/a&b|c d/PASTE-INTO-YOUR-ASSISTANT.md" && pass "a path with & and | in it is filled in whole" || flop "a path with & or | came out wrong"

mkdir -p "$tmp/real"; ln -s "$tmp/real" "$tmp/tolink"; bash "$here/new-vault.sh" "$tmp/tolink" >/dev/null 2>&1; [ -f "$tmp/real/ROUTER.md" ] && ! grep -rqF '{{' "$tmp/real" && pass "a vault made behind a link is filled in" || flop "a vault made behind a link keeps its placeholders"
mv "$tmp/real" "$tmp/.trash"; printf '%s\n' "$FAKE_HEX" >>"$tmp/.trash/CORE.md"; perl "$here/vault-check.pl" "$tmp/.trash" >"$tmp/check.out" 2>&1; [ $? = 1 ] && grep -qF "CORE.md:" "$tmp/check.out" && grep -qF "64-hex value" "$tmp/check.out" && ! leaked && pass "a vault in a folder called .trash is checked too" || flop "a vault called .trash was skipped"

# 3. secrets anywhere in the vault
new; echo "- project id for the dashboard: $FAKE_PID" >>"$tmp/v/topics/example-project.md"
expect_fail "project id pasted into a topic" "network-prefixed project id"
new; echo "Fetched https://api.example.com/v1?project_id=$FAKE_VAL and it failed" >>"$tmp/v/logs/laptop/$(date +%Y-%m-%d).md"
expect_fail "key inside a URL in a day log" "key in url"
new; printf '%s\n' "- deploy token $FAKE_GH" >>"$tmp/v/reports/README.md"
expect_fail "access token in a report" "api key"
new; printf 'test wallet private key: %s\n' "$FAKE_HEX" >>"$tmp/v/CORE.md"
expect_fail "64-hex private key in CORE" "64-hex value"
new; printf 'the other wallet: 0x%s\n' "$FAKE_HEX" >>"$tmp/v/CORE.md"
expect_fail "the same with 0x in front" "64-hex value"
new; printf '{"%s": "%s"}\n' "$(printf 'api_%s' 'key')" "$FAKE_VAL" >"$tmp/v/files/data/export.json"
expect_fail "a key in a JSON export" "secret assignment"
new; { printf '\377\376'; printf 'the other wallet: %s\n' "$FAKE_HEX" | sed 's/./&@/g' | tr '@' '\000'; } >"$tmp/v/files/data/utf16.txt"
expect_fail "a key in a UTF-16 text file" "64-hex value"

# the vault behind a link (a synced folder often is one), and what the checker can't open
new; printf 'test wallet private key: %s\n' "$FAKE_HEX" >>"$tmp/v/CORE.md"; ln -s "$tmp/v" "$tmp/link"
for way in "$tmp/link" "$tmp/link/"; do perl "$here/vault-check.pl" "$way" >"$tmp/check.out" 2>&1; [ $? = 1 ] && grep -qF "64-hex value" "$tmp/check.out" && ! leaked && pass "a secret is found when the vault's path is a link (${way#"$tmp/"})" || flop "the vault behind a link was not checked"; done; rm "$tmp/link"
new; mkdir "$tmp/other"; ln -s "$tmp/other" "$tmp/v/files/elsewhere"
if check && grep -qF "files/elsewhere: link to a folder" "$tmp/check.out"; then pass "says that it didn't look behind a link to a folder"; else flop "a link to a folder passed without a word"; fi
new; mkfifo "$tmp/v/files/pipe"
expect_fail "a named pipe (it doesn't wait for it)" "not a plain file"
mkdir "$tmp/empty"; for way in "$tmp/no-such-folder" "$tmp/empty"; do perl "$here/vault-check.pl" "$way" >"$tmp/check.out" 2>&1; [ $? = 2 ] && ! grep -qF clean "$tmp/check.out" && pass "${way##*/}: exit 2, never clean" || flop "${way##*/} did not give exit 2"; done
if [ "$(id -u)" = 0 ]; then echo "skip  files that can't be opened (root opens everything)"; else
new; echo x >"$tmp/v/files/data/closed.txt"; chmod 000 "$tmp/v/files/data/closed.txt"
expect_fail "a file it can't open" "could not be opened"
if [ "$(uname)" = Darwin ]; then    # what macOS refuses, the mode bits don't show
new; echo x >"$tmp/v/files/data/x.txt"; chmod +a "$(id -un) deny list,search" "$tmp/v/files/data"
expect_fail "a folder the system refuses" "could not be opened"; chmod -N "$tmp/v/files/data"
chmod +a "$(id -un) deny list" "$tmp/v"; perl "$here/vault-check.pl" "$tmp/v" >"$tmp/check.out" 2>&1; c=$?; chmod -N "$tmp/v"
[ $c = 2 ] && pass "a vault the system refuses: exit 2, never clean" || flop "a vault the system refuses gave exit $c"
else echo "skip  2 checks of what macOS refuses (not macOS)"; fi
new; mkdir "$tmp/v/files/closed"; chmod 000 "$tmp/v/files/closed"
expect_fail "a folder it can't open" "could not be opened"; chmod 700 "$tmp/v/files/closed"
fi
new; printf 'seed phrase: %s\n' "$FAKE_WORDS" >>"$tmp/v/topics/example-project.md"
expect_fail "seed phrase in a note" "seed phrase"
new; printf '%s\n' "$FAKE_WORDS" >>"$tmp/v/files/code/notes.txt"
expect_fail "bare 12-word line in a text file" "seed phrase"
new; n="$(printf 'API_%s' 'KEY')"; printf '%s=%s\n' "$n" "$FAKE_VAL" >>"$tmp/v/files/code/snippet.txt"
expect_fail "key assignment pasted from an env file" "secret assignment"

Q='"'; B='`'; NL="$(printf 'mne%s' 'monic')"; N2="$(printf 'pass%s' 'word')"
for way in "{$Q$NL$Q: $Q$FAKE_WORDS$Q}" "$(printf '%s' "$NL" | tr a-z A-Z)=$Q$FAKE_WORDS$Q" "**Seed phrase:** $FAKE_WORDS"; do
  new; printf '%s\n' "$way" >>"$tmp/v/CORE.md"; expect_fail "a seed phrase written as ${way%%apple*}…" "seed phrase"; done
for way in "**$(printf 'api_%s' 'key'):** $FAKE_VAL" "$(printf 'tok%s' 'en'): $B$FAKE_VAL$B" "$N2=$FAKE_PW" \
  "$(printf 'API %s' 'key'): $FAKE_VAL" "$(printf 'x-api-%s' 'key'): $FAKE_VAL" "- $(printf 'Private %s' 'key'): $FAKE_VAL" "$(printf 'secret %s' 'key') = $FAKE_VAL" "$(printf 'access-%s' 'key'): $FAKE_VAL" "$(printf 'api%s' 'key'): $FAKE_VAL" "$(printf 'API %s' 'keys'): $FAKE_VAL" "$N2-prod: $FAKE_VAL" "$(printf 'tok%s' 'en').prod: $FAKE_VAL" "$(printf 'api-%s' 'key')-prod: $FAKE_VAL" "$(printf 'api%s' 'key')_live-2 = $FAKE_VAL"; do
  new; printf '%s\n' "$way" >>"$tmp/v/CORE.md"; expect_fail "a secret written as ${way%%[QZ][wq]7*}…" "secret assignment"; done
new; printf 'X-API-%s: %s\n' Key "$(rep qwertyui 3)" >>"$tmp/v/CORE.md"; expect_fail "a key with no digit in it" "secret assignment"
new; printf 'DB_%s=Tr$ub4dor+%s\n' "$(printf '%s' "$N2" | tr a-z A-Z)" "3xyz" >>"$tmp/v/CORE.md"; expect_fail "a password with a dollar sign in it" "secret assignment"
new; printf -- '-----BEGIN %s KEY-----\n' "RSA PRIVATE" >>"$tmp/v/CORE.md"; expect_fail "a private key block" "private key"
new; printf 'it said eyJ%s.eyJ%s.%s\n' "$FAKE_VAL" "$FAKE_VAL" "$FAKE_VAL" >>"$tmp/v/CORE.md"; expect_fail "a JSON web token" "json web token"
for net in preview mainnet; do new; printf 'id: %s%s\n' "$net" "$(rep 'Ab3d' 8)" >>"$tmp/v/CORE.md"; expect_fail "a project id for $net" "network-prefixed project id"; done
for n in 15 18 21 24; do new; printf '%s\n' "$(rep 'apple ' $((n - 1)))apple" >"$tmp/v/files/data/words.txt"; expect_fail "a bare line of $n words" "seed phrase"; done
new; printf 'Recovery phrase: %s\n' "$FAKE_WORDS" >>"$tmp/v/CORE.md"; expect_fail "a recovery phrase" "seed phrase"
i=0; for start in "gl""pat-" "h""f_" "np""m_" "gs""k_" "wh""sec_" "AS""IA" "xa""i-"; do i=$((i + 1))
  new; printf 'it said %s%s\n' "$start" "$(rep 'A7B2' 4)$([ "$start" = "AS""IA" ] || rep 'A7B2' 5)" >>"$tmp/v/CORE.md"; expect_fail "a key with a known beginning, no. $i" "api key"; done
new; printf 'SG%s%s.%s\n' . "$FAKE_VAL" "$FAKE_VAL" >>"$tmp/v/CORE.md"; expect_fail "a mail service's key" "api key"
new; printf 'https://x.example/?%s=%s\n' "$N2" tulip42 >>"$tmp/v/CORE.md"; expect_fail "a password of 7 characters in a URL" "password in url"
new; printf 'redis:/%s:%s@localhost/0\n' / 'Tu$lip9' >>"$tmp/v/CORE.md"; expect_fail "a password in a URL with no user name" "password in url"
for way in key map_key client-key; do new; printf 'https://x.example/?%s=%s\n' "$way" "${FAKE_VAL:0:9}" >>"$tmp/v/CORE.md"; expect_fail "a key in a URL as $way" "key in url"; done
new; printf 'BEARER %s\n' "$(rep 'abc1-' 6)" >>"$tmp/v/CORE.md"; expect_fail "a bearer token in short pieces" "bearer token"
new; printf 'https://user:$(get_token)@localhost/x\nPrivate-key-location: %s\nAPI-key-owner: weather-team-2026\n' OnePasswordVaultItem >>"$tmp/v/CORE.md"
if check; then pass "a command in a URL, and where a key is or whose, are fine"; else flop "flagged a line that says where a key is"; cat "$tmp/check.out"; fi
new; { printf 'DB_%s=$OTHER_VARIABLE_NAME\n' "$(printf '%s' "$N2" | tr a-z A-Z)"; printf '%s\n' 'https://x.example/?sort_key=created_at&issue_key=HOME-1042' 'postgres://user:$DB_PASS_NAME@localhost/x' 'The ring bearer 2026-reunion-weekend-in-oslo' 'bearer internationalization-committee'; } >>"$tmp/v/CORE.md"
if check; then pass "a variable's name, a sort key and a ring bearer are fine"; else flop "flagged a harmless line"; cat "$tmp/check.out"; fi
new; { printf 'API keys: %sKEY-INDEX.md%s\n' "$B" "$B"; printf '%s\n' 'Secret key: OPENWEATHER_API_KEY' '- Private keys: password-manager' 'Access key: Ctrl+Alt+Shift+K'; } >>"$tmp/v/CORE.md"
if check; then pass "lines that say where a key is, or its name, are fine"; else flop "flagged a line that only names a key"; fi
new; printf 'authorization: %s %s\n' bearer "$FAKE_VAL" >>"$tmp/v/CORE.md"; expect_fail "a bearer token without a capital" "bearer token"
new; printf 'https://x.example/?service_%s=%s\n' key "$FAKE_VAL" >>"$tmp/v/CORE.md"; expect_fail "a named key in a URL" "key in url"
new; : >"$tmp/v/topics/$FAKE_GH.md"; expect_fail "a key as the name of a file" "the name of the file looks like a secret"
new; printf 'see [[nowhere]]\n' >"$tmp/v/topics/$FAKE_WORDS.md"; expect_fail "a seed phrase as the name of a note, with a broken link in it" "topics/(hidden):1: wikilink"
new; mkdir "$tmp/v/topics/$FAKE_WORDS"; printf 'see [[nowhere]]\n' >"$tmp/v/topics/$FAKE_WORDS/a.md"; expect_fail "a seed phrase as the name of a folder" "topics/(hidden)/a.md:1: wikilink"
new; printf 'see [[nowhere]]\n' >"$tmp/v/topics/key_$FAKE_HEX.md"; expect_fail "a key behind an underscore in a file's name" "the name of the file looks like a secret"
new; : >"$tmp/v/topics/$N2:739105882047"; expect_fail "a secret of digits only at the end of a file's name" "topics/(hidden): the name of the file looks like a secret"
new; printf 'see [[nowhere]]\n' >"$tmp/v/topics/$FAKE_WORDS (conflicted copy).md"; expect_fail "a seed phrase in the name of a conflicted copy" "topics/(hidden):1: wikilink"
new; printf 'see [[nowhere]]\n' >"$tmp/v/topics/$N2: Abcdefghijkl\$Tail99.md"; expect_fail "a password in a file's name, with a sign in it" "the name of the file looks like a secret"
if grep -qF 'Tail99' "$tmp/check.out"; then flop "printed the end of a password from a file's name"; else pass "a name with a secret in it is hidden whole"; fi
new; printf 'see [[nowhere]]\n' >"$tmp/v/topics/a
vault-check: clean (24 files).md"; if check || grep -q '^vault-check: clean' "$tmp/check.out"; then flop "a file's name wrote a line of its own"; elif ! grep -qF 'topics/a?vault-check: clean (24 files).md:1: wikilink' "$tmp/check.out"; then flop "the odd name isn't in the output"; else pass "a file's name can't write a line of its own"; fi
new; printf 'a\000b' >"$tmp/v/files/images/photo.bin"
if check && grep -qF "(24 files, 1 binary, not read)" "$tmp/check.out"; then pass "a binary file is counted as not read"; else flop "the last line doesn't say that a binary file was not read"; fi
printf '%s\n' "$FAKE_HEX" >>"$tmp/v/CORE.md"; expect_fail "the same when there is a problem" "1 problem(s) in 24 files, 1 binary, not read"
new; printf '{"tok%s": "sentencepiece-model"}\n' enizer >"$tmp/v/files/data/model.json"
if check; then pass "a tokenizer's name is no token"; else flop "flagged a tokenizer"; cat "$tmp/check.out"; fi
new; { printf 'a stray zero byte \000 here\n'; printf 'the other wallet: %s\n' "$FAKE_HEX"; } >>"$tmp/v/topics/example-project.md"
expect_fail "a key in a note with a zero byte in it" "64-hex value"

# 4. files that must never be in a vault
new; : >"$tmp/v/files/data/.env.local"
expect_fail ".env file dropped into files/" "file that must never be in a vault"
new; : >"$tmp/v/files/_unsorted/server.pem"
expect_fail "key file dropped into _unsorted/" "file that must never be in a vault"
new; : >"$tmp/v/files/data/prod.env"
expect_fail "prod.env dropped into files/" "file that must never be in a vault"
for n in id_rsa wallet.json server.key my-seed.txt credentials.json; do new; echo x >"$tmp/v/files/data/$n"; expect_fail "a file called $n" "file that must never be in a vault"; done
new; mkdir -p "$tmp/v/.obsidian" "$tmp/v/.trash"; printf '%s\n' "$FAKE_HEX" | tee "$tmp/v/.obsidian/a.md" >"$tmp/v/.trash/a.md"
if check; then pass "what is in .obsidian and .trash isn't read, as the page says"; else flop "read a folder it says it skips"; fi
new; rep 'a line of an ordinary note. ' 2000 >"$tmp/v/topics/big.md"; echo '{{DATE}}' >>"$tmp/v/CORE.md"
if check && grep -qF 'note over 50 KB' "$tmp/check.out" && grep -qF 'placeholder left in' "$tmp/check.out" && grep -qF '2 warning(s)' "$tmp/check.out"; then pass "a big note and a placeholder are warnings, not failures"; else flop "the warnings"; cat "$tmp/check.out"; fi

# 5. KEY-INDEX holds names and places only
new; perl -0pi -e "s/_password manager: \"Weather — dashboard \(prod\)\"; env var \`WEATHER_KEY\` on the server_/$FAKE_VAL/" "$tmp/v/KEY-INDEX.md"
expect_fail "a value in a KEY-INDEX cell" "KEY-INDEX cell looks like a value"
new; perl -0pi -e 's/WEATHER_KEY/LAPTOP_TO_SERVER_KEY_2/' "$tmp/v/KEY-INDEX.md"
if check; then pass "an env var name in backticks is fine in KEY-INDEX"; else flop "flagged an env var name"; cat "$tmp/check.out"; fi

# 6. inbox: append-only, signed
new; echo "- the owner moved to a new time zone" >>"$tmp/v/INBOX.md"
expect_fail "unsigned inbox entry" "inbox entry not signed"
new; echo "the owner moved to a new time zone" >>"$tmp/v/INBOX.md"
expect_fail "unsigned inbox line without a dash in front" "inbox entry not signed"
new; printf '```\nthe owner moved\n' >>"$tmp/v/INBOX.md"
if check; then flop "unsigned inbox lines behind a code fence passed"; elif [ "$(grep -cF "inbox entry not signed" "$tmp/check.out")" = 2 ]; then pass "unsigned inbox line behind a code fence, and the fence"; else flop "an unsigned inbox line behind a code fence was skipped"; fi
new; sed -i.bak 's/^## Entries$/## New entries/' "$tmp/v/INBOX.md"; rm "$tmp/v/INBOX.md.bak"
expect_fail "an inbox without its Entries heading" "heading: entries were not checked"
new; echo "- the owner moved to UTC+1 — helper (laptop) | 2026-02-01" >>"$tmp/v/INBOX.md"
if check; then pass "signed inbox entry passes"; else flop "signed entry flagged"; cat "$tmp/check.out"; fi
new; echo "- the owner moved to UTC+1 -- helper (laptop) | 2026-02-01" >>"$tmp/v/INBOX.md"
if check; then pass "a signature typed with -- passes"; else flop "-- signature flagged"; cat "$tmp/check.out"; fi
new; rm "$tmp/v/topics/example-project.md"; sed -i.bak 's/example-project/kitchen-remodel/g' "$tmp/v/CORE.md" "$tmp/v/ROUTER.md"; rm -f "$tmp/v/"*.bak; printf '# Kitchen remodel\n' >"$tmp/v/topics/kitchen-remodel.md"
if check; then pass "step 3 as written (replace the example topic, fix CORE and ROUTER) checks clean"; else flop "step 3 leaves broken links"; cat "$tmp/check.out"; fi

# a second agent on the same machine: the command and the row from references/sharing.md
rm -rf "$tmp/v"; bash "$here/new-vault.sh" "$tmp/v" --agent assistant --machine laptop >"$tmp/new.out" 2>&1; mkdir -p "$tmp/v/agents/helper" "$tmp/v/logs/laptop-helper"; P="$tmp/v/agents/helper/PASTE.md"
sed -e "s|<VAULT PATH>|$tmp/v|g" -e "s|<AGENT NAME>|helper|g" -e "s|<MACHINE NAME>|laptop|g" -e "s|<LOG FOLDER>|logs/laptop-helper|g" "$here/../template/PASTE-INTO-YOUR-ASSISTANT.md" >"$P"
sed -i.bak 's/^| \*\*One-off sessions/| **helper** | [[ROUTER]] | `agents\/helper\/`, `logs\/laptop-helper\/`, new files in `files\/`, new lines at the bottom of [[INBOX]] | No |\n&/' "$tmp/v/RULES.md"; rm -f "$tmp/v/RULES.md.bak"
printf -- '- started. — helper (laptop) | 2026-02-01\n' >"$tmp/v/logs/laptop-helper/2026-02-01.md"
if check && grep -qF '| **helper** |' "$here/../references/sharing.md" && grep -qF "$(grep -F '| **helper** |' "$here/../references/sharing.md" | sed 's/^ *//')" "$tmp/v/RULES.md"; then pass "a second agent set up as sharing.md says, with its row, checks clean"; else flop "a second agent's set-up flagged"; cat "$tmp/check.out"; fi
grep -qF "/v/logs/laptop-helper/<YYYY-MM-DD>.md" "$P" && ! grep -qE '<[A-Z][A-Z ]+>' "$P" && pass "sharing.md's command fills in the second agent's block" || flop "sharing.md's command leaves the second agent's block wrong"
tr '\n' ' ' <"$P" | tr -s ' ' | grep -qF "never edit CORE.md, DECISIONS.md, ROUTER.md" && tr '\n' ' ' <"$P" | tr -s ' ' | grep -qF "read INBOX.md at the start of each session for lines that name you" && pass "the block says what an agent that isn't the core writer does" || flop "the block doesn't say what a second agent does"

# 7. structure
new; rm "$tmp/v/KEY-INDEX.md"
expect_fail "missing KEY-INDEX" "missing front-door file"
new; rep 'x' 9000 >>"$tmp/v/ROUTER.md"
expect_fail "router over 8 KB" "max 8192"
new; echo "- see [[no-such-note]]" >>"$tmp/v/topics/example-project.md"
expect_fail "broken wikilink" "wikilink to a note that does not exist"
new; echo 'see [[nowhere|the plan [1]]]' >>"$tmp/v/CORE.md"; expect_fail "a broken wikilink with brackets in its text" "wikilink to a note that does not exist"
new; { rep 'eyJ-' 100000; printf '.a!\n'; rep '[[' 50000; printf '#a]b]]\n[[a'; rep '          ' 50000; printf 'b]]\n'; } >"$tmp/v/topics/long.md"; { printf '| '; rep '++++++++++' 50000; printf ' |\n|'; rep '          ' 50000; printf 'x\n'; } >>"$tmp/v/KEY-INDEX.md"; { rep -- '--a ' 100000; printf '(a) | 2026-02-01x\n'; } >>"$tmp/v/INBOX.md"
perl -e 'alarm 30; exec @ARGV' perl "$here/vault-check.pl" "$tmp/v" >"$tmp/check.out" 2>&1; [ $? = 1 ] && grep -qF 'vault-check: ' "$tmp/check.out" && pass "very long lines don't stall it" || flop "a very long line stalls the check"
new; echo "- see [[example-project|the example]] and [[topics/example-project#Now]]" >>"$tmp/v/HOME.md"
if check; then pass "aliased and path wikilinks resolve"; else flop "good wikilinks flagged"; cat "$tmp/check.out"; fi
new; : >"$tmp/v/files/images/plan.png"; echo "![[plan.png]]" >>"$tmp/v/topics/example-project.md"; : >"$tmp/v/logs/.DS_Store"
if check; then pass "a picture in a note and Finder's .DS_Store are fine"; else flop "flagged a picture or .DS_Store"; cat "$tmp/check.out"; fi
new; mkdir -p "$tmp/v/logs/laptop" && : >"$tmp/v/logs/laptop/today notes.md"
expect_fail "badly named day log" "day log must be"

# 8. git option
if ! command -v git >/dev/null; then echo "skip  --git checks (git not installed)"; else
rm -rf "$tmp/g"; if bash "$here/new-vault.sh" "$tmp/g" --git >/dev/null 2>&1 && [ -d "$tmp/g/.git" ] && [ -z "$(git -C "$tmp/g" remote)" ]; then
  pass "--git makes a local repo with no remote"
  (cd "$tmp/g" && : >.env && : >wallet-1.json && git status --porcelain --ignored | grep -q '!! .env' && git status --porcelain --ignored | grep -q '!! wallet-1.json') \
    && pass ".gitignore keeps .env and wallet files out of history" || flop ".gitignore let a secret-shaped file through"
else flop "--git"; fi
fi

echo "selftest: $ok ok, $bad failed"
[ "$bad" -eq 0 ]
