# A witness can answer twice

A `witness` is answered by the caller's own program. It is asked again each time a line with its name runs, and the proof uses whatever [that call returned](https://docs.midnight.network/guides/private-state-witnesses#troubleshooting-and-best-practices). So a dishonest caller can give the true answer to the line that checks it, and another answer to the line that uses it.

[`two-answers.compact`](two-answers.compact) has a sealed limit of 1000 and the same rule written three times:

| Circuit | How it reads the limit | Spending 5000 with one lie |
|---|---|---|
| `spendAskedTwice` | a helper asks and checks, then the rule asks again | **goes through** when the second answer is the lie |
| `spendUsedFirst` | the rule asks, then the helper asks again and checks | **goes through** when the first answer is the lie |
| `spendAskedOnce` | once, into a `const` | refused |

The real circuit accepts both lies. All three have the same `assert` on the amount, and all three pass an honest test. A sweep that takes that `assert` out doesn't show the hole either: an honest over-spend catches it in all three.

## Run it

You need what [sealed-count-proof's kit](../../../sealed-count-proof/references/kit.md) needs: Node 22 or newer and Compact 0.37.0. In the `halfhand-skills` folder:

```sh
cp -R skills/sealed-count-proof/scripts/kit ../two-answers
cp skills/breaker-box/examples/two-answers/two-answers.* ../two-answers/
cd ../two-answers
npm ci --ignore-scripts
compact compile +0.37.0 --skip-zk two-answers.compact managed/two-answers
node --test two-answers.test.mjs
```

It ends with `pass 12` and `fail 0`.

## In your own contract

1. For each exported circuit, list every witness it asks. Follow the helper circuits it calls: that's where the second question usually hides. A loop asks again at every turn. Two sides of a choice don't both run.
2. A witness that's asked twice in one call: what could a false answer change, at each of the places?
3. If both answers are meant to be the same value, ask once, into a `const`, and hand that value to the helpers.
4. Write the test. Copy `answer` and `lieAt` from [`two-answers.test.mjs`](two-answers.test.mjs), and lie at one question at a time, the first one too.

**Don't do this with salts.** Two seals need two different ones, so there the contract is right to ask twice. With one salt, two seals of the same value look the same, and everybody sees it.

Otherwise, asking twice does no harm only where every answer has to match the same single value on the ledger, like the owner's key hash. A list of members isn't that: two different answers can both be on it. Somebody could show one key to the check, and leave the mark "has voted" on another.
