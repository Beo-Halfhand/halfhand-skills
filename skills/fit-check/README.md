# fit-check skill

Teaches an AI agent to check web pages for text-fit bugs before they ship: words split mid-word, text overflowing or clipped, sideways scrolling on phones, and page errors, at nine widths from 320 to 1920 px.

The work is done by [fit-check](https://github.com/Beo-Halfhand/fit-check), pinned at **v0.1.3**. This folder adds when to run it, how to read the report, how to fix each kind of hit, when an allow-marker is honest, and how to make it a deploy gate.

## Quick start (5 minutes)

```sh
npx --yes playwright-core@1.64.1 install chromium-headless-shell   # once: the browser revision fit-check uses (on Linux, first install-deps as root: see SKILL.md)
npx --yes https://github.com/Beo-Halfhand/fit-check/archive/19e69f791765249e002d45c2b7aa361fb0ec5cfc.tar.gz --out fit-report https://your-preview.example.com/
```

The commit is the v0.1.3 tag, pinned so a moved tag can't change what runs. Exit 0 is no hits. Read `fit-report/report.md`; each kind of hit has its fix in `references/fixes.md`.

**Runs on:** fit-check v0.1.3 (commit `19e69f7`), Node 26.12.1, macOS arm64, measured 2026-11-29 (a local page at all nine widths: 0 hits, exit 0). Its CI example pins actions/checkout v5.1.0 and actions/setup-node v5.0.0 (v5 runs on GitHub's Node 24 action runtime); v7 is out. Its record: [`built-against.json`](built-against.json).

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, safety rules, what to report |
| `references/report-format.md` | `report.md` and `report.json`, field by field |
| `references/fixes.md` | The CSS fix for each kind of hit |
| `references/ci.md` | A deploy script, an npm script and a GitHub Actions job |

**Needs:** Node 20+ and the Chromium its playwright-core 1.64.1 asks for (`npx --yes playwright-core@1.64.1 install chromium-headless-shell`; on Linux, `install-deps` as root first). No keys, no accounts. It talks only to the URLs you give it and whatever those pages load.

**Status:** see the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
