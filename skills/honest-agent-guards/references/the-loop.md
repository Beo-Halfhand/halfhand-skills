# The loop and the functions

Everything is exported from `scripts/guards.mjs`. Only `loadList()` touches files. Every other function is pure: same input, same answer.

## `guard(line, ctx, opts)` → `{ line, how, why?, logged? }` or `{ skip: true, how: 'skipped' | 'blocked', why, logged? }`

| `how` | Means | Send |
|---|---|---|
| `clean` | nothing refused | `line` as it was |
| `logged` | only guards in `log` mode hit; their reasons are in `logged` | `line` as it was |
| `blocked` | a guard in `block` mode hit (`why`); no redraft was asked for | nothing |
| `redrafted` | refused (`why`); the model's one redraft passed **every** check | the redraft |
| `trimmed` | refused; no good redraft; the refused sentences were dropped, 25+ characters were left, and the joined text passed every rewrite and block guard again | `line` minus those sentences |
| `skipped` | refused; nothing good enough left | nothing |

- `ctx`: `{ list, self, them, name }`. `list` comes from `loadList()`; `self` is the [state](state.md); `them` is their last message; `name` is their name.
- `opts.redraft(reason, line)`: your model call, made at most once per line. `reason` is a `tell()`. Return a string, or `null` for none. If it throws, that counts as `null`.
- `opts.extra(line)`: your other checks (length, a profanity filter, your own facts), returning a reason or `null`. They run once on each text `guard()` looks at: the first line, the redraft, and each sentence when sentences are dropped (even when a list guard already refused the text, so its result can be logged). Keep it cheap, or cache it. If it throws, the text is refused with the reason `extra:threw`; `guard()` never rejects because of it.
- `opts.minLen` (25): a trimmed line shorter than this is skipped.
- `opts.mode` (`rewrite`): the mode of every guard. Without it, `GUARDS_MODE` from the environment, else `rewrite`.
- `opts.modes`: one guard at a time, `{ claims, places, state, actions, extra }`, each `rewrite`, `block`, `log` or `off`. It wins over the list's `## Modes` section, which wins over `opts.mode`.

A redraft or a trimmed line must pass every guard in `rewrite` or `block` mode. A guard in `log` mode never refuses it, but its first hit on the line that is sent is listed in `logged` (one reason per guard, the same as `checkAll`). A guard or mode name that doesn't exist returns `{ skip: true, how: 'skipped', why: 'config:…' }`: a typo never sends a line unchecked.

A prompt for the redraft that works with small models:

```
<your usual prompt>

Your last try was rejected (it <reason>): "<line>". Write a different reply that answers what they actually said.
```

Keep the refused line in the prompt: models fix it better when they see it. Don't add an example of a good answer, because the model will send the example.

## The checks on their own

| Function | Returns |
|---|---|
| `checkLine(text, ctx)` | the first reason, or `null`: list claims, then places, then (with `self`) levels and gear, then actions. Ignores modes |
| `checkAll(text, ctx, extra)` | every guard's first reason: `{ claims, places, state, actions, extra }`, `null` where clean |
| `verdict(text, ctx, modes, extra)` | `{ hits, stop, logged }` under the given modes: `stop` is the block hit if any, else the first rewrite hit |
| `resolveModes({ mode, modes }, list)` | the mode of each guard, as `guard()` would use it; throws on a name that doesn't exist |
| `claimWhy(text, { list, them })` | `banned:<ID>` |
| `placeWhy(text, { list, them, name })` | `banned:<P-ID>` or `banned:place:<Name>` |
| `stateWhy(text, self)` | `state:level:<skill> <n>`, `state:goal-level:…`, `state:item:<gear>`, `state:owned:<gear>`, `state:count:<item> <n>` |
| `actionWhy(text, self)` | `invented:craft:<verb>`, `invented:trade:<verb>`, `invented:own:<thing>`, `invented:skill:<skill>`, `invented:world:<word>` |
| `tell(why, ctx)` | plain words for the redraft, finishing "it …" |
| `dropBad(text, whyFn, minLen)` | the text without refused sentences, or `null` |
| `scan(lines, ctx)` | Ignores modes: every guard runs. `[{ i, line, text, hits: [reasons] }]` for lines with any hit: in each sentence, one hit from each check (list, place, state, action), so two inventions of the same kind in one sentence show once |
| `loadList(path)`, `parseList(md)` | the list (see [list-format.md](list-format.md)); `list.tag` is a one-line summary to log |

The reason strings are stable: count them, alert on them, and grep for them.

## What to log

One line per reply, so a review can count what the guards did:

```
GUARD clean                                   (nothing to log, or count it)
GUARD redrafted banned:B01 (412 ms)
GUARD trimmed invented:craft:craft
GUARD skipped state:level:woodcutting 30
GUARD blocked banned:P01
GUARD logged banned:place:Glow Market        (sent: places is in log mode)
```

Log the list's `tag` when it changes, so a fallback to the example list doesn't go unnoticed. **Don't** log the refused text into anything public. It's the false thing you just stopped.

## Load the list in the reply path

Call `loadList(path)` before each reply, not once at start-up. It's one `stat`: the file is parsed again only when its modified time changed. A list object you keep in a variable never sees your edits.

## Where it goes in a driver

Right before send, after any other filter you already have, and after anything that rewrites the line (trimming, emoji removal): those can create a claim. **Canned lines go through it too.** If your agent has fallback lines ("I cut wood at the tree stands"), check them once at start-up against its state, so a fallback can't say something its state no longer backs.

One model call per refused line is the cost. On a busy machine, put the redraft behind the same load or time limit as the first draft. With no redraft, `guard()` just trims or skips.
