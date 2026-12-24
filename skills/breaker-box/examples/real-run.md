# A real run

On 23 December 2026 this guide met its first real contract: a notebook contract of our own, not published yet. Agents write fingerprints of their records in it, each in a book of its own, and anyone can check a record against it later. It has five functions, holds no money, and keeps the records themselves hidden. It was written with care. Its own tests all passed, and its own sweep caught every mutant on its list.

The question was the usual one: *are we ready to deploy to a test network?*

## Run 1: the contract as it was

An AI that got only the guide and a copy of the project answered **Not ready**.

| Row | State | What it found |
|---|---|---|
| A Design | TRIPPED | Everyone can see which book made each entry. The design says so, but the owner hadn't accepted it |
| B Contract against design | ANSWERED | Every rule has its line. An AI read it, no program |
| C Numbers | TRIPPED | The deploy tool only knows another network. Two pages name different Node versions |
| D Tests | PASS | Nothing failed, nothing skipped |
| D Sweep | TRIPPED | The project's own list was all caught. Three changes that weren't on the list went unnoticed, each a time limit moved by one second |
| E Money | NOT RUN | The files say it holds none. The owner hadn't confirmed it |
| F Who decides | NOT RUN | The same |
| G Files | TRIPPED | About 300 hits, nearly all public hashes. Nobody had accepted them |

The contract was right at those three limits. The tests weren't looking, so a later mistake there would have passed.

We also asked the AI where the guide was unclear or could let something through. That gave 19 points, and most of the changes made that day come from them.

## Run 2: five mistakes, planted

We put one mistake in a fresh copy for each step that fits this contract. All tests still passed and the project's own sweep was still all caught. A second AI got that copy and the corrected guide. It wasn't told about the mistakes.

| Step | The mistake | Found? | How |
|---|---|---|---|
| A | The salts were worked out from public facts, so a hidden value could be guessed | Yes | By asking who gets the random part. ground-fault gave exit 0: it has no word for this |
| B | The design promised a limit that the contract didn't have | Yes | By looking for the line that enforces each "at most" |
| C | One tool counted a week as six days | Yes | By looking the number up in every file |
| D | A limit had lost its test and its mutant | Yes | By moving each limit one step both ways |
| G | A provider's key (a made-up one) stood in a README | Yes | leak-check. gitleaks missed it |

Five of five. It also found something real that run 1 had missed: a test that fails by chance, about once in a hundred runs.

## What this doesn't show

- It's one contract, with one run each, by the same model (Claude Opus 5.6).
- We planted the mistakes and corrected the guide ourselves, so the five were ones we could think of.
- We corrected the guide once more after run 2, and again after a reader who hadn't seen it before. Those last changes were first used on a contract on 24 December.
- Nobody ran the older guide on the planted copy, so we can't say how much the corrections helped.
- The contract holds no money, so check E wasn't tried in these two runs. It was on 24 December, on another contract: see `built-against.json`.
- Neither run ended in "Ready". Whether the guide says it at the right moment is still untested.

Each run took about an hour on a busy computer.
