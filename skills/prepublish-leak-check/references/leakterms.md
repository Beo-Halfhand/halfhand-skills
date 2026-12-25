# Your private terms file

The generic rules can't know what's private to *you*. Keep a list in a file outside every repo and pass it with `LEAK_TERMS=<file>`.

## What goes in it

One case-insensitive regex per line. Typical entries (placeholders here; put your real values in your file):

```text
your-real-first-name[^a-z]*your-real-last-name
your-real-last-name
your-handle-elsewhere
your-hostname(\.local)?
your-second-machine
your-agent-name-1|your-agent-name-2
your-project-codename
com\.your-label-prefix\.
your-employer
your-city
```

Good candidates: your real name and its variants, other handles, every hostname you own, internal service and agent names, project codenames, your scheduler label prefix, an employer or city you don't want tied to the public identity, and identifiers like wallet addresses or account ids that belong to your private setup.

## A name has many spellings

`first\s+last` finds "First Last" and misses `first-last.jpg`, `first_last`, `FirstLast` and "Last, First". So:

- between two parts, write `[^a-z]*`: nothing, a space, a hyphen, a dot or a code all fit;
- a page may say "Photos by First D.": if you must not appear at all, give the first name a line too, plainly: `first`;
- give the last name a line of its own if it is rare enough.
- **a name that is also part of ordinary words** (Mark, in "market"): `(^|[^a-z])mark([^a-z]|$)`. That finds `mark_studio.jpg` and `mark2.jpg`; it can't find `markstudio.jpg`. Not `\bmark\b`: to that, `_` and digits belong to the word, so it misses all three;
- **accents:** with `--served` a term is found with and without them, whichever way you or the page wrote it (such a hit says `(accents aside)`). In a repo check it isn't: write both, `dole[zž]al`. A short name can then also be an ordinary word without its accent (`josé` finds San Jose): give such a one company, `josé[^a-z]*lastname`.

Then test it with the spelling your files use, not only the plain one: a photo's file name, the credit line on your about page.

## Rules for the file

- Blank lines are skipped. A file with no terms at all looks for nothing: a repo check then says nothing about private terms in its last line, and `--served` stops with exit 2.
- **Escape dots** (`\.`) and other regex characters you mean literally.
- `chmod 600` it, and keep it out of every repo and synced folder you publish from. It's a list of exactly what you don't want published.
- The terms are reported as `private term N` (the Nth line that isn't blank; until December 2026 this page said the line number, which is the same only in a file with no blank lines), so the output never shows them either.

## Check it loads

```sh
grep -c . ~/.leakterms                                    # non-empty lines
mkdir -p /tmp/lt-probe && echo "test your-hostname here" > /tmp/lt-probe/probe.txt   # use one of your real terms
LEAK_TERMS=~/.leakterms node <skill>/scripts/leak-check.mjs /tmp/lt-probe
```

The run should report `probe.txt:1: private term N`. Delete `/tmp/lt-probe` afterwards.
