# Checking what a build puts out

`leak-check.mjs <folder> --served` reads a built folder the way a visitor could: every file in it, whatever git ignores. Your repo can be clean while the page isn't. A build adds things of its own, and copies things you forgot.

```sh
LEAK_TERMS=~/.leakterms node <skill>/scripts/leak-check.mjs dist --served --min-files 20; echo "exit=$?"
```

Your terms file must lie outside the folder: it lists what you hide, and a run that finds it inside stops.

Exit 0 is clean, 1 is findings, 2 means it could not check (too few files, an empty terms file, a bad allow file, a wrong option).

## What it looks at that a source check can't see

| A build puts out | So it |
|---|---|
| text in codes: `&#64;` for @, `%40`, `\u002F` or `\/` for a slash, `\"` and `\n` inside code, `\40` in CSS, `&shy;` and other invisible characters inside a word | reads each line twice, as it is and as a reader gets it. The second kind of hit says `(encoded)` |
| your name with an accent, or without one | finds your private terms either way. Such a hit says `(accents aside)` |
| source maps, as `.map` files or inside the script: often your whole source, comments and all | opens them and names the source file and line: `app.js.map > ../src/config.js:12: secret assignment`. A map that can't be read is a hit |
| `.gz`, `.br` and `.svgz` files, sometimes older than the file they copy | unpacks and reads them, up to 64 MB each; a bigger one is a hit |
| a recovery phrase as a list in a script or on a page | reads the words in any layout, `{"word": …}` and "Word 1: …" too, and checks the phrase's own checksum. The BIP39 word list that a wallet's code carries is not a phrase |
| names of files and folders | tests them against your private terms, pictures too. A folder path inside a source map counts as well, and is not printed |
| leftovers: `page.html.bak`, `app.js~`, `.DS_Store`, a `site.old/` folder, a `.git` folder | stops on them. Delete them from the built folder, or stop the build from copying them |
| links | stops on a link that leads out of the folder: what it points to would go online unread. One that stays inside is checked under its own name |

A line marked `leak-check: fake` gets no pass here: what is served is never a test file.

## What to do about a hit

Clean the source, empty the built folder and build again. If you only clean the built folder, the next build brings the hit back.

| Hit | Do |
|---|---|
| a key, a password, a token | if the site was ever online with it, it is burned: make a new one, revoke the old one. Then take it out of the code a browser gets; a server has to hold it |
| `seed phrase` | if a wallet ever used it, make a new wallet and move everything there. A phrase can't be revoked |
| anything in `x.map > …` | turn source maps off in the build (that also drops the `sourceMappingURL` line from the script). Fix the source too: the same text is often in the script |
| a `.gz` or `.br` copy | delete it and let the build make it again; if nothing makes it, nothing needs it |
| your name, a home folder, an address | change the text; for a file name, rename the file and what links to it |
| a backup, a `.git` folder, a link out | keep it out of the build's input folder |

One secret can give two hits (in the map as text, and in the source it carries).

## What it can't see

- Text in pictures, fonts, PDFs, office files, archives, WebAssembly (`.wasm`) and a Midnight page's key files. The output names the files it did not read, up to 12, and counts them all. Compiled WebAssembly often holds the folder paths of the machine that built it: `strings app.wasm | grep -E '/Users/|/home/'` shows them. Look at the pictures yourself, and take out what a photo says about itself (its author, its place).
- Text a script puts together while it runs (`'al' + 'ice'`), text that is encrypted or in base64 (other than a source map), and what your server or an API sends later.
- A code inside a code (`&amp;#64;`), a term split over two lines or by a tag in the middle (`Al<b>ice</b>`).
- Phrases that aren't BIP39 English. Electrum's are found only when the words stand in one line.

Comments are the usual place for a name or a folder path. Strip them from what you ship (a minifier does), and don't publish source maps unless you mean to.

## What you publish on purpose: the allow file

A contact address on a contact page is a hit, and so is every transaction hash. Name those in a JSON file **outside** the served folder, and pass it with `--allow <file>`. Keep it out of the repo too, next to your terms file: the repo check has no allow file, so there the address in it is a hit. (So is the same address in your site's source. If that repo is public too, let the build fill the address in from a setting that isn't in the repo. Published hashes in the source are hits there as well: let the build fetch or copy them from outside the repo.)

```json
[
  { "file": "contact.html", "rule": "email", "strings": ["<your public address>"], "why": "our public address" },
  { "file": "data/", "rule": "64-hex value", "strings": "any", "why": "transaction hashes" }
]
```

| Field | Means |
|---|---|
| `file` | one file, as the hit names it, or a folder ending in `/` |
| `rule` | the rule's name, without `(encoded)`. One of: `email`, `64-hex value`, `home path`, `home-built path`, `synced folder`, `sibling .env path`, `private network`, `machine name`, `scheduler label` |
| `strings` | the exact text, 5 characters or more each. `"any"` only for `64-hex value` |
| `why` | for whoever reads this next year. The run prints it |

- A line passes only if the rule finds nothing more in it once that exact text is cut out. A second address on the line, or a longer one that contains yours, is still a hit. So is a folder below a folder you named, or a page on a host you named: write the whole path.
- Keys, tokens, passwords, seed phrases and your private terms can't be allowed. If one of those is a false alarm, change the text.
- `"any"` for hashes has a price: a private key in hex looks the same. Give it to a data folder, never to your scripts.
- It counts for the text in the file as well as for the same text written in codes.
- Every entry is printed with the number of lines it let through. One that matched nothing is named too: take it out.
