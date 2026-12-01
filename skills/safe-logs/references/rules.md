# The rules

One list, in [`scripts/redact.mjs`](../scripts/redact.mjs), applied in this order. Every value below is fake.

| Rule | Example | Becomes |
|---|---|---|
| `private-key` | `-----BEGIN … PRIVATE KEY-----` to `-----END …-----` | every line `<masked> (private key)`, even across reads |
| `url-password` | `https://deploy:<password>@git.example.com` | `https://deploy:<masked>@git.example.com` |
| `url-query` | `wss://rpc.example.com/?project_id=…: 1006` | `wss://rpc.example.com/?project_id=<masked>: 1006` |
| | any query name with a value of 16+ characters: `?sig=…` | `?sig=<masked>` |
| | percent-encoded: `%3Fproject_id%3D…%26a%3D1` | `%3Fproject_id%3D<masked>%26a%3D1` |
| `name-value` | `API_KEY=…`, `MY_SERVICE_TOKEN: …`, `"client_secret": "…"`, `Authorization: Bearer …` | `API_KEY=<masked>` (the name stays) |
| `auth-header` | `Bearer …`, `Basic …`, `Token …` (16+ characters) | `Bearer <masked>` |
| `known-shape` | AI provider keys (`sk-…`, `sk-ant-…`, `xai-…`), code host tokens (`ghp_…`, `github_pat_…`, `glpat-…`), `npm_…`, `hf_…`, `AKIA…`, `AIza…`, `xox?-…`, payment-style `sk_live_…`, JSON web tokens `eyJ….….…`, 64 hex digits, a network name + 32 letters and digits (`preprod…`, `mainnet…`) | `<masked>` |
| `exact` | the values of the variables in `SAFE_LOGS_SECRET_VARS` (6+ characters) | `<masked>` |
| `extra` | each regex in your `SAFE_LOGS_EXTRA` file, case-insensitive | `<masked>` |
| `seed-words` | 12 to 24 lower-case words of 3 to 8 letters in a row, at least 10 of them different | `<masked> (words)` |
| `home-path` | a home folder path: `/Users/<name>`, `/home/<name>`, `C:\Users\<name>` | `~` |
| `catch-all` | a run of letters, digits and `_ - + /` (with `=` padding at its end), wherever it starts, `FOO=…` and `x.…` included: 24+ characters with upper case, lower case and a digit; with `+` or padding (standard base64), upper and lower case are enough (20+ before the padding); 30+ random-looking characters need no digit. A run with `/` that reads like a path is judged part by part, and a run right before `=value` is a name and stays | `<masked>` |

**Name words** for `name-value`: anything containing `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`, `API_KEY`, `ACCESS_KEY`, `PRIVATE_KEY`, `SEED`, `MNEMONIC` (any case), plus `project_id`, `authorization`, `client_secret`, `cookie`, `set-cookie` and their spellings. The value must be 6+ characters, so `Password: ` (a prompt) and `tokens: 5` stay.

**Query names** masked at any length: `api_key`, `apikey`, `project_id`, `access_token`, `refresh_token`, `auth`, `token`, `secret`, `key`, `sig`, `signature`, `password`, `client_secret`, `code`. A value stops at `& # : , ; )`, quotes or spaces, so the text after the key survives.

## What it keeps

Host names and URL paths, short query values (`?page=2&sort=asc`), git hashes (40 hex), UUIDs, numbers, times, file paths outside home folders, ordinary prose (which has 1- and 2-letter words, so it's never a word run), email addresses, and text that is already masked: masking twice changes nothing.

**Wrapped typed lines:** a shell (bash, zsh) that echoes a typed line longer than the terminal sends `<last column> \r<rest>` (bash 5.2 given a pasted line sends `<last column>\r<that character again><rest>`), so a key that crosses the edge arrives in two pieces. The rules run on the pieces joined the way the screen shows them, and what they find is masked in every piece. In log mode (and with `--cr-to-nl`) the pipe holds such a line until its end, up to 8 KB (no typed line is longer; past that it is let go, so a progress bar that looks like a wrap can't stall the log). Only that shell pattern is joined: a full-screen program redraws with cursor moves, and those pieces stay separate.

**Terminal colours:** a line with nothing to mask comes back byte for byte. A line with something to mask is matched with its escape codes removed (a key split by a colour code is still one key) and comes back masked, without colours. `--strip-ansi` (or `SAFE_LOGS_ANSI=strip`) removes them everywhere; log files always do.

## What it misses

- A short secret with no shape and no name next to it: `the password is tulip`. Name it in `SAFE_LOGS_SECRET_VARS`, or don't print it.
- A secret printed one character at a time with cursor moves between characters (a password prompt echoing): too short in pieces.
- Seed phrases with capitals, punctuation or numbers between the words.
- Anything in an image.
- Secrets in another encoding: hex of a short password, and base64 (below).
- A standard base64 key of 24 bytes (32 characters, so no `=` padding) that has a `/`, no `+`, and parts that happen to read like words: about 7 in 10,000 such keys. And a key with no capital letter or no small letter at all: about 1 in 50,000 16-byte keys. Measured on 100,000 random keys per kind on 30 November 2026 (0.12.1), alone, after `=` and in quotes: 32-byte standard and base64url keys 0 left in clear; 16-byte standard 3; 24-byte standard 73.
- 40 hex digits: the shape of a git hash, kept on purpose. A 20-byte secret printed in hex needs its name next to it, your terms or an exact value.
- A line wrapped by a full-screen program (an editor, an AI coding tool's own screen): only a shell's echo of a typed line is joined back together. And a key typed by hand with a pause of more than a read between keys can still arrive in pieces too short to match.

Fixed in 0.12.1 (30 November 2026): a long token right after `=`, `.` or `+`, base64 padding and `+` inside standard base64 (before: 438 of 500 random standard base64 keys stayed in clear); a key or seed phrase cut by a wrapped typed line; the import dropping the values named in `SAFE_LOGS_SECRET_VARS` when the terms file was missing or broken; a named recovery phrase (`MNEMONIC="…"`, `seed: …`), where the name took the first word and the other 11 stayed in clear (this one was in 0.12.0 too).

**What the 0.12.1 catch-all costs:** in a full-screen program's raw output, where the screen's spaces come out as cursor moves, words glued together right after a full stop can be masked too: 136 more masks in about 100 MB of real terminal logs. A snapshot of the screen (`tmux capture-pane`) keeps its spaces and isn't affected.

The catch-all makes misses rarer, at the cost of masking some harmless long ids. If it masks too much, turn it off and add your own terms instead.

## Options

| Environment | Flag (mask-pipe.mjs) | Option (redact.mjs) | Effect |
|---|---|---|---|
| `SAFE_LOGS_SECRET_VARS=A,B` | `--secret-vars A,B` | `secrets: [values]` | mask those values exactly |
| `SAFE_LOGS_EXTRA=<file>` | `--extra <file>` | `extra: loadExtra(text)` | your own regexes |
| `SAFE_LOGS_GENERIC=0` | `--no-generic` | `generic: false` | no catch-all |
| `SAFE_LOGS_KEEP_PATHS=1` | `--keep-paths` | `homePaths: false` | keep home folder names |
| `SAFE_LOGS_SEED_WORDS=0` | | `seedWords: false` | keep word runs |
| `SAFE_LOGS_ANSI=strip` | `--strip-ansi` | `ansi: 'strip'` | remove escape codes everywhere |
| `SAFE_LOGS_MARK=***` | | `mark: '***'` | the placeholder |
| `SAFE_LOGS_LOG_MAX_MB=5` | `--max-mb 5` | `openDailyLog(dir, name, { maxMb })` | log roll size |
| | `--cr-to-nl` | `crToNl: true` | `\r` becomes a new line (after masking, so a wrapped typed line is joined first) |
| | (on with `--cr-to-nl` and `--log`) | `joinWraps` | hold a shell-wrapped line until its end |
| | `--count` | `redactor.changed` | `masked-lines=N` on stderr |

The import and `mask-pipe.mjs` read the environment. The Node API (`redact`, `makeRedactor`, `maskPipe`, `createMaskTransform`) does not: pass the options, for example `maskPipe(child.stdout, process.stdout, { secrets: [process.env.MY_API_KEY], extra: loadExtra(text) })`.

## Your own terms file

```text
# ~/.config/safe-logs/terms  (outside any repo, mode 600)
# machine names
my-desk-box
build-\d+\.corp
# an account id format
acct_[0-9]{8}
```

One regular expression per line, case-insensitive; `#` lines and blank lines are skipped. A bad line makes `mask-pipe.mjs` exit 2 before writing anything. The error names the line number, never its text.
