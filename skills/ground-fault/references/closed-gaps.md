# What earlier versions missed

Each case below was a design that leaked and passed, or failed on something that can't happen, and each is now a test. The first eight are from the outside reviews and tries of 0.2.0 and 0.2.1, closed in 0.2.1; the others are from the reviews of 0.1.0 and of 0.2.0 before it shipped.

| Gap | Now |
|---|---|
| `--shield` passed a contract whose sealed amounts anybody can open: the opening fixed or public inside a helper, a loop or a struct, cut down to a small number, published as a hash, compared with a public value by an `assert`, or used for two amounts or on two turns of a loop | The code is read with `--contract` and every opening is followed (GF-68). Without the code there is no pass (GF-66) |
| `assert(amount == price)` gives an amount away without a `disclose()`; nothing said so | A finding, and a note for limits (GF-66) |
| A disclosed hash or a caller's key without a label, and code midnight-shield can't read, passed with exit 0 and a note | A finding (GF-S04), or named like any other input (GF-66) |
| A SPEC card with a public total passed when the amount came from a coin, a witness, a struct, or an argument in its own backticks | A finding, unless the card says it is no amount (GF-69) |
| `in_range` beside a total, goal or cap: half the true chance, and no word about it | Not a full check, and the report says so (GF-70) |
| `per_action`: one person can fill a round alone | A note (GF-70) |
| Rows of a card's table without outer `\|` were dropped, and a second `--shield` replaced the first | Read (GF-39); refused (GF-66) |
| A card with `deposit` and `withdrawFunds`, or another remove circuit with an add word in its name, wasn't told that the two show the direction | Reported (GF-13) |
| A goal and a cap answered after every change, plus a total: the pair was skipped | Merged with the total and reported as GF-L01 (GF-40) |
| GF-L13 with revealed amounts behind the answer: always NARROWS, wrong hidden count | The finding names the revealed sum that leaves one value, and is a LEAK when that is likely (GF-41) |
| "Everyone paid" was not a bound; a yes over amounts of 0 or 1 passed | GF-L09 kind `floor`: NARROWS, LEAK when likely (GF-42) |
| A goal that takes several rounds to reach was never checked; a member's own amounts over several rounds were not counted | Checked over any number of rounds (GF-50) |
| With holders removing their own amounts, a net change was taken as −max to max | 0 to max (GF-51) |
| A goal set above the cap was not seen as a pair | "Not met" and "over the cap" pin the total the same way (GF-23, GF-28) |
| "Everyone paid" was not joined with a cap answered after every change | Joined inside the round (GF-52) |
| Findings about hidden amounts when amounts are public or every holder is revealed | None (GF-46) |
| A goal answered every round next to a total published only at the close | Each answer is checked against the later total (GF-53) |
| Known amounts added one at a time, each followed by an answer, leave more than one value of a hidden amount exact; the figure was low by that factor | Counted inside the round (GF-59); over many rounds, the hidden sum (GF-60) |
| "Everyone paid: no" beside a goal: the no counted apart from the goal's answers | Counted with them (GF-59) |
| `per_slot`: a slot's "not paid" is that actor's 0, reported as NARROWS | LEAK when likely for at least one hidden holder (GF-42) |
| A cap that three payers of 1 or more can't be under gave a LEAK that can't happen | Every actor of a paid round is 1 or more (GF-61) |
| Texts that disagreed with themselves ("about 17% (1 in 5)", "a round can hold one other actor" in rounds of 3) | One figure per text; a paid "no" says why it is about one actor (GF-42, GF-49) |
| A case that needs a rare earlier answer was scored as certain | Judged before any call, and named as a chain (GF-49, GF-58) |
| Three hidden amounts in a round, amounts 6 to 25: the joint chance was missed or low | Counted together (GF-63); the review's region is in the self-test |
| A goal or cap beside "everyone paid": a paid "no" was not counted with the goal's answers when a known amount stood between them | Counted with every placement of the known amounts (GF-63) |
| Many revealed amounts (tens of thousands) or amounts to a billion: a crash or minutes | Under a second; the review's large designs are in the self-test (GF-63) |
| Two rounds of 3 payers with a goal after every change and a total at the close: counted round by round (0.94%, NARROWS) | One run from the start (1.98%, LEAK), as the brute force (GF-63) |
| A ceiling that needs several earlier amounts at 0 was scored as if it needed one | The earlier amounts are counted round by round (GF-57) |
| A NARROWS found by counting several values showed the tightest window's figure | It shows the counted figure and how many values (GF-59) |
| A goal or cap answered at round ends, or once at the close, took a run's LEAK away | A run goes on across them, and each answer counts (GF-63) |
| A round after a round-end total was counted from one earlier round: 0.27% for a figure of 1.27% (three payers to 8, a goal of 55 after every change) | Counted over any number of earlier rounds (GF-63) |
| With removes, the hidden net changes of a round were not counted together, and a window after an answer was taken as too likely | Both counted, as the brute force (GF-63, GF-57) |
| A round after a round-end total with a known amount in it, at amounts past 40 or so: 0.08% for a figure of 1.64% (3 holders, 1 revealed, amounts to 50, a goal of 110) | The known amounts' likeliest placements are counted at every start (GF-63) |
| Five or more hidden amounts in a run were counted only up to a million ways | Up to 30 million, like the others (GF-63) |
| A run of rounds too big to count was left out without a word | A LIMIT finding and the last line say so (GF-L18, GF-64) |
| One hidden amount beside several known ones, with a goal and a cap: half the true figure (3 holders, 2 revealed, amounts to 120, a goal of 1 and a cap of 243: 0.83% for 1.65%, a missed LEAK) | Known amounts that take several large steps to reach an answer's edge are tried (GF-59) |
| A round after a round-end total with "everyone paid" and three hidden amounts: 0.96% for 1.12%, a missed LEAK (4 holders, amounts to 54, a goal of 232) | Counted (GF-63); larger ones are said to be counted in part (GF-L18) |
| "Everyone paid: no" after a goal turns: 1.5% for 0.12% for anyone reading the chain, a false LEAK (5 holders, 1 revealed, rounds of 4, amounts to 10, a goal of 41) | The amounts of one round only, and the 0 adds nothing (GF-L09 `floor`). For a member two rounds together are a LEAK there (at least 3.5%); they are too many to count, and the report says so (GF-L18) |
| A known sum that takes two rounds was judged with one round's hidden amounts behind it | Both rounds' amounts are counted (GF-57) |
| More revealed holders than an amount has values: a goal that takes hundreds of known amounts to come near was out of reach (600 revealed beside one hidden, amounts to 150, a goal of 50,000 and removes: 0.66%, NARROWS, for 100%) | Every number of known amounts before the hidden one is in reach (GF-59) |
| A goal and a cap far apart: the known amounts that lead from the one to the other were cut off at as many as an amount has values (300 revealed beside one hidden, amounts to 150, a cap of 0 and a goal of 30,000 at the round's end: 0.66%, NARROWS, for 1.32%) | All of them are in reach (GF-59) |
| One hidden amount beside 3 or more known ones, a goal and a cap, with removes: known amounts were taken to one answer's edge, never to both (amounts to 300, a goal of 299, a cap of 800 at the close: 0.9966% for 1.33%, a missed LEAK) | Both are tried, and what the search can't rule out is said (GF-L18, kind `two_answers`) |
| `per_slot` beside a goal and known amounts of 0: half the figure (30 holders, 29 revealed, amounts to 150, a goal of 30: 0.66% for 1.32%), no LEAK on the amount | A slot's own yes/no is joined with the goal whatever the known amounts are (GF-42, GF-63) |
| Over many rounds, a goal or cap was said to give away one hidden holder's amount whatever it was: a cap of 0 finds a 0 and nothing else (amounts to 150: 0.66%, called a LEAK) | Only amounts under the goal, or up to the cap, are found; NARROWS when that is rare (GF-60) |
| "Everyone paid" beside a goal, with more known payers than an amount has values: known amounts the round needs were left out (300 revealed, a goal of 299 at the round's end: 1.32%, a false LEAK, for 0.66%) | Each of them is there, at 1 or more (GF-59) |
| A SPEC card's `List<Maybe<Uint<64>>>` and `Maybe<Uint<64>>` running total were not read | Read as numbers (GF-L07, GF-L01) |
