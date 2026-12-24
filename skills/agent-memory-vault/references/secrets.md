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
It looks for shapes. These are examples of what it catches; **other spellings can get through**, so a clean result never proves that there is no secret.

| Shape | Examples it catches |
|---|---|
| A private key block | the line it begins with |
| A key with a known beginning | the usual ones of cloud, code host, package, chat, mail, payment and AI services (there are many more), and `preprod`, `preview` or `mainnet` with 32 letters and digits behind it |
| A name and a value of 12 or more letters and digits (a name in plain words, such as `API key:`, or one with more behind it, such as `password-prod:`, needs a digit in the value; right behind `API key:`, 16 letters in a row will do) | `WEATHER_TOKEN=…`, `"api_key": "…"`, `**password:** …`, `client_secret: …`, `API key: …`, `x-api-key: …` |
| A key or password inside a web address | `?api_key=…`, `&token=…`, from 8 characters (names such as `sort_key` are left alone); a password of 6 or more characters, with no slash in it, between `//name:` and `@` |
| A bearer token, a JSON web token | `Authorization: Bearer …`, from 20 characters; written as `bearer` or `BEARER`, only when a letter and a digit stand side by side in it |
| 64 hex characters | with or without `0x` |
| A seed phrase in lowercase | 12, 15, 18, 21 or 24 words alone on a line, or 12 and more after `seed:`, `mnemonic:` or `recovery phrase:` |
| A file whose name gives it away | `.env`, `prod.env`, `*.pem`, `id_rsa`, `wallet.json`, `credentials.json`, or a key or a seed phrase in the name of a file, or of a folder with a file in it |

**What gets through,** as far as we know:
- **Files it doesn't read:** binary ones (a file with a zero byte in it, such as most images and PDFs; its last line counts them: "1 binary, not read"). It does read UTF-16 text, and notes, `.txt`, `.json`, `.csv`, `.yaml`, `.toml`, `.env` and `.log` files with a stray zero byte. Not read either: anything in a `.git`, `.obsidian`, `.trash` or `node_modules` folder inside the vault, or behind a link to a folder in it.
- **Lines that name a key instead of giving it,** on purpose: a variable (`DB_PASSWORD=$OTHER_NAME`, `//user:$DB_PASS@host`), and names that say whose or where it is (`API-key-owner:`, `private-key-location:`). A real key written behind those can pass too, unless it has one of the other shapes in the table, such as a known beginning or 64 hex characters.
- **Short or spoken passwords:** `DB_PASSWORD=tulip42`, "the wifi password is tulip42".
- **A password with signs such as `&` or `!` after a colon.** After a `=` it is caught, from 12 characters.
- **Keys in none of the shapes above, with other words around them:** "weather key: …", "API key (weather): …", "the API key is …", "passphrase: …", or such a key by itself, outside `KEY-INDEX.md`.
- **Seed words with nothing like `seed phrase:` in front of them,** in a bullet, in a signed line, with capital letters, joined with hyphens, or one to a line.

The rules above are what stop those; the checker is the net, not the wall.

**What it flags though it's harmless:** an ordinary line of 12 short lowercase words, a public 64-hex value such as a transaction's hash (shorten it: `3fa9…c1`), a setting with a name like the ones above and a long value (`token: weather-dashboard`), and a token's public address (`token: 0x…`).

## If the owner pasted a key in the chat, and it never got into the vault
The vault is clean, but the key isn't secret any more: the chat has it. Don't repeat it. Offer the `KEY-INDEX.md` line, tell the owner to replace the key where it was made, and add that to the "Hygiene to-dos" at the bottom of `KEY-INDEX.md`.

## If a secret got in
1. **Replace it first** (the owner does, where the key was made). Assume it has been copied: sync history, backups and the assistant's chat all have it.
2. Remove it from the note (replace with a KEY-INDEX pointer). Whoever finds it does this, also in `INBOX.md` or another agent's note: a secret is the one exception to "never edit a line".
3. Remove it from history: git (rewrite or start a fresh history) and the sync service's version history for that file.
4. Add a LESSONS line: how it got in, and the rule that stops it next time.
