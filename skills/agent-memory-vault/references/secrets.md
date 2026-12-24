# Keeping secrets out

A vault is plain text in a folder. Sync services keep version history, backup tools keep copies, desktop search indexes it, and every assistant you point at it reads it. So the only safe amount of secret in a vault is none.

## What counts
Passwords, API keys, access tokens, OAuth refresh tokens, private keys (SSH, TLS, signing, wallet), seed phrases and recovery codes, session cookies, webhook URLs with a token in them, database URLs with a password in them, project ids that work as keys (some services' "project id" is the credential).

## Names and places: the key index
`KEY-INDEX.md` gives an assistant what it needs without the value:

| Name | Where it is stored | Unlocks |
|---|---|---|
| weather API, read-only | password manager item `Weather — dashboard (prod)`; env var `WEATHER_KEY` on the server | reading forecasts |

Give every key a line the day it's made. Use one label pattern in your password manager (`<Service> — <purpose> (<environment>)`) so "where" is exact. `vault-check.pl` fails on a cell in a KEY-INDEX table that looks like a value: 20 or more letters and digits mixed, with no spaces. That rule doesn't look inside backticks, so never put a value in them. Names in backticks (`WEATHER_KEY`) are fine; a long name with a digit in it (`laptop-to-server-key-2`) needs them, or it is flagged too.

## How secrets usually get in
| Way in | Stop it |
|---|---|
| The owner pastes a key and says "remember this" | The assistant refuses and offers a KEY-INDEX line instead |
| A day log copies a command's output, and the output has a key in a URL or an error message | Log the conclusion, not raw output. If you mirror terminal output into the vault, mask it first with a tool that replaces key-shaped strings before anything is written |
| A config or `.env` file pasted "so the assistant can see the setup" | Paste names and structure only: `WEATHER_KEY=<set>` |
| A screenshot or export dropped into `files/` | Look before filing. The checker and the `.gitignore` refuse the usual names (`.env`, `prod.env`, `*.pem`, `*.key`, `id_rsa`, a wallet's `.json` or `.dat`, a seed's `.txt`, `.json` or `.hex`), not every name |
| A report from a one-off session | Put "names only, never values" in the session's prompt; check reports with `vault-check.pl` |

## What the checker catches, and what it doesn't
Catches: private key blocks, common key prefixes (the usual ones of cloud, code host, package, chat, mail, payment and AI services; there are many more), network-prefixed project ids, a setting whose name has secret, token, password, seed, mnemonic, `api_key`, `apikey`, `private_key` or `access_key` in it (`tokenizer` and `tokenize` don't count; `WEATHER_TOKEN=`, `"api_key": "…"`, `**password:**`) with a value of 12 or more characters (after a `:`, only letters, digits and `+ / _ . -` count), the same for "API key", "private key", "access key" and "secret key" with a space or a hyphen (`x-api-key:`) when the value has a digit in it, a file's name that has one of these shapes, keys of 8 or more and passwords of 6 or more characters inside URLs, bearer tokens of 20 or more (when "bearer" isn't written with a capital B, only with a digit in them), JSON web tokens, 64-hex values (with or without `0x`), seed phrases in plain lowercase words of 3 to 8 letters: 12, 15, 18, 21 or 24 of them alone on a line, or 12 and more after words like "seed:", "MNEMONIC=" or "recovery phrase:", in quotes, bold, backticks or not.

Misses: anything in a file that isn't plain text (the last line counts those: "1 binary, not read"; UTF-16 text, and a note with a stray zero byte in it, are read as text), anything in a `.git`, `.obsidian`, `.trash` or `node_modules` folder inside the vault or behind a link to a folder in it, a short password, in prose ("the wifi password is tulip42") or not (`DB_PASSWORD=tulip42`), seed words with no such word in front that stand in a bullet, in a signed line, with a capital letter or one to a line, a secret in a file with a name it doesn't know (`credentials.yml`) that has no known shape, a key with no recognisable shape (outside `KEY-INDEX.md`), also behind other words ("weather key: …", "API key (weather): …", "the API key is …", "passphrase: …") or in a table outside `KEY-INDEX.md`. The rules above are what stop those; the checker is the net, not the wall. It also flags some things that are harmless: an ordinary line of 12 lowercase words of 3 to 8 letters, a public 64-hex value such as a transaction's hash or a file's checksum (shorten it: `3fa9…c1`), and a harmless setting with one of the names above and a long value (`token: weather-dashboard`).

## If the owner pasted a key in the chat, and it never got into the vault
The vault is clean, but the key isn't secret any more: the chat has it. Don't repeat it. Offer the `KEY-INDEX.md` line, tell the owner to replace the key where it was made, and add that to the "Hygiene to-dos" at the bottom of `KEY-INDEX.md`.

## If a secret got in
1. **Replace it first** (the owner does, where the key was made). Assume it has been copied: sync history, backups and the assistant's chat all have it.
2. Remove it from the note (replace with a KEY-INDEX pointer). Whoever finds it does this, also in `INBOX.md` or another agent's note: a secret is the one exception to "never edit a line".
3. Remove it from history: git (rewrite or start a fresh history) and the sync service's version history for that file.
4. Add a LESSONS line: how it got in, and the rule that stops it next time.
