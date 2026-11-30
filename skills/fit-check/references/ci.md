# fit-check as a deploy gate

Run it against the **preview** before you promote, and stop when it exits non-zero.

## A script

```sh
#!/bin/sh
# scripts/fit-check.sh [base-url]: check every path in scripts/fit-urls.txt on the preview
BASE=${1:-https://my-site-preview.example.com}
LIST=$(mktemp)
grep -v '^\s*#' scripts/fit-urls.txt | grep -v '^\s*$' | sed "s#^/#${BASE%/}/#" > "$LIST"
npx --yes https://github.com/Beo-Halfhand/fit-check/archive/19e69f791765249e002d45c2b7aa361fb0ec5cfc.tar.gz --quiet --urls-file "$LIST" --out fit-report
rc=$?
rm -f "$LIST"
[ $rc -eq 0 ] || echo "fit-check: not clean (exit $rc). See fit-report/report.md"
exit $rc
```

`scripts/fit-urls.txt` holds paths, one per line:

```text
# every page a visitor can reach, plus variants that render differently
/
/pricing
/shop?view=list
```

When you add a page to the site, add it here.

## npm script

```json
"scripts": { "fit": "fit-check --urls-file scripts/fit-urls.txt" },
"devDependencies": { "fit-check": "github:Beo-Halfhand/fit-check#19e69f791765249e002d45c2b7aa361fb0ec5cfc" }
```

## GitHub Actions

```yaml
jobs:
  fit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09   # v5.1.0
      - uses: actions/setup-node@a0853c24544627f65ddf259abe73b1d18a591444   # v5.0.0
        with: { node-version: 22 }
      - run: npx --yes playwright-core@1.64.1 install --with-deps chromium-headless-shell   # the revision fit-check uses; --with-deps uses sudo, which GitHub's runners have
      - run: npx --yes https://github.com/Beo-Halfhand/fit-check/archive/19e69f791765249e002d45c2b7aa361fb0ec5cfc.tar.gz --quiet --urls-file scripts/fit-urls.txt --out fit-report
      - if: failure()
        uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02   # v4.6.2
        with: { name: fit-report, path: fit-report }
```

The upload step makes the report and crops downloadable from the failed run. If the repo is public, so are its Actions artifacts. Don't do this for pages that shouldn't be seen.

## Rules for the gate

- Add `fit-report/` to `.gitignore`.
- Keep all nine widths in the gate. Use `--widths` only for quick local passes.
- Treat exit 2 as a failure, never as "flaky, retry until green".
- Check `httpStatus` in `report.json` if the URL list is generated. A typo gives a clean 404 page.
