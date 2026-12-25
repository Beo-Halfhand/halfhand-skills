# The rules

`leak-check.mjs` tests every line against each rule. The key shapes, the seed-phrase shape and the private-key header come from `redact.mjs`, which is safe-logs' rule list (the same file, byte for byte); the rest are in the script. This is what each one is for and where it goes wrong.

| Rule | Catches | False positives | Misses |
|---|---|---|---|
| `private key` | PEM private key headers (RSA, EC, OpenSSH, PKCS#8) | Docs that quote the header | Keys stored as bare base64 or hex (the 64-hex rule catches some) |
| `api key` | safe-logs' known shapes: Anthropic, OpenAI (including project keys), Google, GitHub (classic and fine-grained), GitLab, npm (`npm_`), Hugging Face, AWS access key ids, xAI, Slack, payment-style keys (`sk_live_`, `rk_test_` …), network-prefixed project ids, JSON web tokens | Rare; a JWT pasted in docs as an example | Most other providers: that's what gitleaks is for. A key with letters or digits run straight on after it (the shape must end there) |
| `seed phrase` | 12 to 24 lower-case words of 3 to 8 letters in a row, at least 10 different (safe-logs' shape), after cutting out the everyday words a recovery phrase can't hold (`the`, `and`, `with`, `from` … each checked against the BIP39 English list), so prose doesn't match but a phrase inside a sentence does | A list of 12+ plain words with none of those, such as a word list in a test | Words split by commas, numbered or capitalized, or one per line: strict mode finds those. Non-English word lists |
| `secret assignment` | A name holding `secret`, `token`, `password`, `passwd`, `api_key`/`apikey`, `private_key`/`privateKey`, `seed` or `mnemonic`, in any case, assigned a 12+ character value with `=`, `:` or `=>`: `AGENT_TOKEN=…`, `password = "…"`, `walletSeed: …`, `'password' => '…'`. A quoted value may hold any punctuation; an unquoted one is letters, digits and `+ / _ -` | Long placeholder values after the `=`: use `<your key>` instead | Skipped on purpose: a value that is an env-variable name (`apiKeyEnv: 'MY_MODEL_KEY'`, capitals joined by `_`, no digits), and for a name in lower or mixed case an unquoted value with no digit (a plain word, or a call like `token = getAccessTokenFrom(req)` or `apiToken = getTokenFrom(req)`). A call with a capitals name or a digit is flagged (a capitals `API_TOKEN` name set to a call of 12+ characters, such as `loadV2TokenFrom(req)`): read it and move on. So an unquoted lower-case `password =` value is found only if it has a digit; a value split over lines |
| `key in url` | `?api_key=`, `apikey`, `project_id`, `access_token`, `auth`, `token`, `secret`, `key` with an 8+ character value | Docs showing a URL shape: write `project_id=<your id>` | A key in the URL *path* (`/v1/<key>/…`); other parameter names |
| `password in url` | A user name and password written before the host in a URL | Rare | |
| `bearer token` | `Bearer <20+ characters>` in headers, curl lines, logs | Docs: write `Bearer <token>` | |
| `64-hex value` | 32-byte values in hex, with or without `0x`: seeds, private keys, also hashes and addresses | Many: transaction hashes, checksums, public addresses. Read each | Shorter or longer secrets |
| `home path` | `/Users/<name>` and `/home/<name>/`, any case | Docs about paths: use `~/` | Windows paths |
| `synced folder` | macOS's cloud-sync folder in any path, and the best-known sync service's name anywhere in a line, any case (0.15.1: the name alone, not only a path into it) | A note that mentions the service on purpose: reword it or keep it out of what you publish | Other sync services: add them to your terms |
| `home-built path` | A path built in code from the home folder, with no `/Users/` in it: `homedir()`, `os.homedir()`, `process.env.HOME`, Python's `Path.home()`, or `expanduser()` on a `~/` path, followed by a quoted folder name (a join of the home folder and `"workspace"`, or a template string that starts with the home folder). Added in 0.15.1, after a public repo shipped one | A documented default you mean to keep: make it a required setting or a path relative to the repo instead | Skipped: dot-folders (`.config`, `.local`) and the standard macOS folders tools write to (`Library/LaunchAgents`, `Caches`, `Logs`, `Preferences`, `Application Support`). Missed: a home path held in a variable first; shell `$HOME/` and `~/` |
| `sibling .env path` | A path that climbs one folder up into another project and names its `.env` file (`../<other repo>/` then `.env`), which names a private repo and where its secrets sit. Added in 0.15.1 | Rare | `.env` files further away, or named in prose without `../` |
| `private network` | Tailnet hostnames, the tailnet product's name, private IPv4 (10.x, 192.168.x, 172.16–31.x) | Example IPs in docs: use the documentation ranges (192.0.2.x) | IPv6, CGNAT ranges; add yours to your terms |
| `machine name` | Default macOS hostnames like `name-MacBook-Pro`, and hostnames ending in `.local` | Rare: `.env.local` and `settings.local.json` style file names are not flagged | Custom hostnames: add them to your terms |
| `scheduler label` | launchd-style labels ending in -sync, -watch, -digest or -agent, and LaunchAgents paths | | Other label shapes: add your prefix to your terms |
| `email` | Any email address except GitHub noreply, `example.com`/`example.org` and `anthropic.com` (for co-author lines). The part after the last dot must be letters, so `name@1.2.3` (a package version) is not an email | Public contact addresses you mean to publish: the rule can't know | Obfuscated addresses |

## Strict mode (release branches)

| Rule | Adds |
|---|---|
| `seed phrase (any layout)` | Each file read as one stream of words (numbers, punctuation, line breaks and capitals dropped): 12 or more words in a row that are **all** on the BIP39 English list, at least 10 different. Catches commas, numbering, capitals, one word per line, three to a row, tables, HTML lists, JSON and YAML lists, `\n` escapes, and short keys (`{ w: 'word' }`: words of one or two letters neither count nor break a run). Prose rarely has 12 list words in a row, but simple children's prose and word lists in code can: read each hit. Misses: a phrase with another word of three or more letters between its words, words run together (camelCase), a phrase with fewer than 10 different words (a real phrase can repeat words), a phrase split across two commits, and non-English word lists |
| history | Every commit on every branch and tag that isn't in the version tag before HEAD (so a release tagged at HEAD, and unmerged branches, are read in full), merges included, with the any-layout seed check on what each commit added; with `--history`, every commit. A shallow clone stops the run |

Turned on by `--strict`, `LEAK_STRICT=1`, a branch named `release/…`, `release-…`, `release_…`, `releases/…` or `rel/…`, a version tag at HEAD (`v1.2.3`, `1.2.3`, a package tag (its name, `@`, then the version)), or CI's `GITHUB_REF_NAME`, `GITHUB_BASE_REF` or `GITHUB_HEAD_REF` naming one of those.

The test-fake marker: a comment `leak-check: fake` at the very end of a line, in a test file only (a `test/`, `tests/`, `__tests__/`, `spec/` or `fixtures/` folder, or a `selftest`, `.test.` or `.spec.` file). The line's other rules are skipped; `private key` and `api key` still run. A phrase over several lines is skipped only if every one of its lines is marked. Every marked line is printed, also from files that exist only in history. GitLab's `CI_COMMIT_REF_NAME`, `CI_COMMIT_TAG` and `CI_MERGE_REQUEST_TARGET_BRANCH_NAME` turn strict on like GitHub's.

## A built folder (`--served`)

On top of the rules above, in [built-site.md](built-site.md):

| Finding | Means |
|---|---|
| any rule with `(encoded)` | the line matches once its codes are read: `&#64;`, `%40`, `\u002F`, `\/`, a word right after a written `\n`, a soft hyphen in the middle of a word |
| `file.js.map > src/x.js:12: …` | the hit is in a source that the map carries, at that line |
| `seed phrase (any layout)` | 12, 15, 18, 21 or 24 words of the BIP39 English list in a row, in any layout, whose checksum fits. Strict mode, for a repo, asks for no checksum: it flags any 12 such words. The two never run together (`--served` takes no `--strict`, and a release branch changes nothing for it) |
| `private term N (accents aside)` | your term, written with or without its accents |
| `… in the path of a source` | the path of a source inside a map holds it. The path is not printed; `source 3` is the third one in the map |
| `private term N in a file or folder name` | the name itself holds one of your terms (so this line shows it: it is the file's name) |
| `backup or system file` | `.bak`, `.orig`, `.old`, `.save`, `.swp`, a name ending in `~`, `.DS_Store`, `Thumbs.db`, a folder ending in `.bak`, `.old` or `.orig` |
| `version-control folder` | `.git`, `.svn` or `.hg` would be served |
| `link that leads out of the served folder` | what it points to would be uploaded or served, and was not read |
| `could not be unpacked` | a `.gz`, `.br` or `.svgz` that isn't one, or holds more than 64 MB |
| `source map that could not be read` | it says it is a map, but is damaged or cut off |
| `folder that could not be read` | no permission: what is in it was not checked |

The test-fake marker counts for nothing there.

## Files that must never ship

Whatever is inside them: `.env` and `.env.*`, `.dev.vars`, `*.plist`, `*.pem`, `*.key`, `*.p12`, files named `seed` or `*.seed`, any `*seed*`, `*mnemonic*` or `*wallet*` file ending in `.txt`, `.json` or `.hex`, and SSH private keys (`id_rsa`, `id_ed25519`, `id_ecdsa`). Ship an `example.env` with placeholders instead (it doesn't match).

In a git repo the check only sees files git would publish: an ignored `.env.local` isn't listed, because it won't be pushed. If you package the folder another way (zip, copy, paste), run the check on a copy without `.git`, so ignored files are included.

## Commit identities

Every author and committer address in `git log --all` must end in `@users.noreply.github.com`. Set it before the first commit:

```sh
git config user.email "<id>+<handle>@users.noreply.github.com"   # the address GitHub shows in Settings → Emails
```

Turn on "Keep my email addresses private" and "Block command line pushes that expose my email" on GitHub too.

## Why both this and gitleaks

They overlap on keys and differ on everything else. gitleaks knows hundreds of key formats and uses entropy, but it doesn't consider a home folder path or a tailnet hostname a leak. This script does, and it knows your private terms. Run both.
